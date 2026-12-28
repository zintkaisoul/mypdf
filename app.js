import * as pdfjs from './vendor/pdf.min.mjs';
import {buildPDF,moveSelected} from './engine.js?v=120';
import {normalizeQuery,findTextMatches,highlightPolygon,clampZoom,pinchZoom} from './reader-tools.js?v=103';
import {createScanner} from './scanner.js?v=110';
import {createDocumentManager} from './documents.js?v=200';
import {captureWorkspace,createHistory,recentDocuments} from './workspace-history.js?v=200';
import {createConverter} from './converter.js?v=150';
import {createCompressor} from './compressor.js?v=130';
import {createAnnotationEditor} from './annotations.js?v=120';
import {paintPageAnnotations,rotatePageAnnotations} from './annotation-core.js';
pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
const $=id=>document.getElementById(id),lib=globalThis.PDFLib;
const icons={moon:'<path d="M20.9 13.4A9 9 0 0 1 10.6 3.1 9 9 0 1 0 20.9 13.4Z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',phone:'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/>',plus:'<path d="M12 5v14M5 12h14"/>',file:'<path d="M6 2h8l6 6v14H6z M14 2v6h6 M9 13h8m-8 4h6"/>',layers:'<path d="M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',scissors:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 13 13M8 16 21 3"/>',grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',shield:'<path d="m12 2 8 4v6c0 5-8 10-8 10s-8-5-8-10V6l8-4Z"/><path d="m8 12 3 3 5-6"/>',upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',download:'<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',book:'<path d="M12 5C9 3 6 3 3 4v16c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v16"/>',left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',rotate:'<path d="M4 12a8 8 0 1 1 2 5.5M4 4v8h8"/>',trash:'<path d="M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/>'};
function icon(name){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">'+icons[name]+'</svg>'}
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
let theme=localStorage.getItem('mypdf-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
function applyTheme(){document.documentElement.dataset.theme=theme;$('theme').innerHTML=icon(theme==='dark'?'sun':'moon');document.querySelector('meta[name=theme-color]').content=theme==='dark'?'#11131a':'#f4f5f8'}
applyTheme();$('theme').onclick=()=>{theme=theme==='dark'?'light':'dark';localStorage.setItem('mypdf-theme',theme);applyTheme()};
const sources=new Map();let pages=[],selected=new Set(),id=0,readerIndex=0,view='pages',busy=false,observer=null,readerVersion=0,readerObserver=null,readerSlots=[],readerQueue=[],readerActive=0,readerFrame=0,readerReturnFocus=null,readerResizeTimer,readerScrollAnchor=null,toastTimer,dragId=null,installPrompt=null;
const uid=()=>String(++id);
const editHistory=createHistory(20);
let route='home',homeGeneration=0,thumbGeneration=0,thumbQueue=[],thumbActive=0,annotationBefore=null;
const snap=()=>captureWorkspace(pages,selected);
function editPages(fn){if(busy)return;const before=snap();fn();editHistory.record(before,snap());render()}
function applyHistory(s){if(!s)return;pages=s.pages;selected=new Set(s.selected);readerScrollAnchor=null;render();}
function updateHomeSession(){
 const active=pages.length>0||sources.size>0;
 $('home-session').hidden=!active;$('home-session-count').textContent=pages.length+' trang · '+sources.size+' tệp nguồn';
 $('workspace-summary').textContent=active?pages.length+' trang · '+sources.size+' tệp nguồn':'Chưa có tài liệu';
 $('nav-workspace-count').hidden=!pages.length;$('nav-workspace-count').textContent=pages.length>99?'99+':String(pages.length);
}
function stopThumbnails(){observer?.disconnect();thumbGeneration++;thumbQueue=[]}
function pumpThumbnails(){while(thumbActive<2&&thumbQueue.length){const job=thumbQueue.shift();if(job.generation!==thumbGeneration||!job.el.isConnected)continue;thumbActive++;thumb(job.p,job.el).finally(()=>{thumbActive--;pumpThumbnails()})}}
function showSection(next,renderNow=true){
 if(!['home','tools','workspace'].includes(next))return;
 const previous=route;route=next;
 if(next!=='workspace'){if(view==='reader')setView('pages');stopThumbnails();$('pages').replaceChildren();}
 for(const name of ['home','tools','workspace'])$(name+'-view').hidden=name!==next;
 document.querySelectorAll('.bottom-nav [data-route]').forEach(b=>{if(b.dataset.route===next)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
 if(previous!==next)window.scrollTo({top:0,behavior:'auto'});
 if(next==='workspace'&&renderNow)render();
 if(next==='home')refreshHome();
}
async function refreshHome(){
 if(route!=='home')return;const generation=++homeGeneration;
 try{
  const data=await documentManager.getHomeSnapshot();if(generation!==homeGeneration||route!=='home')return;
  const box=$('home-recent');box.replaceChildren();const docs=recentDocuments(data.documents),total=data.documents.reduce((a,d)=>a+d.size,0);
  $('home-doc-count').textContent=data.documents.length+' tài liệu đã lưu';
  $('home-storage-count').textContent=data.documents.length+' PDF · '+data.folders.length+' thư mục';
  $('home-storage-size').textContent=(total/1048576).toFixed(1)+' MB / 250 MB · trên thiết bị';
  if(!docs.length){const empty=document.createElement('div');empty.className='home-empty';const iconEl=document.createElement('span');iconEl.innerHTML=icon('file');const message=document.createElement('p');message.textContent='Chưa có PDF trong kho.';const b=document.createElement('button');b.className='secondary';b.textContent='Thêm vào kho';b.onclick=()=>documentManager.open();empty.append(iconEl,message,b);box.append(empty);return}
  const names=new Map(data.folders.map(f=>[f.id,f.name]));
  for(const d of docs){const b=document.createElement('button'),pic=document.createElement('span'),info=document.createElement('span'),name=document.createElement('strong'),meta=document.createElement('small'),arrow=document.createElement('span');
   b.className='home-recent-row';b.disabled=busy;pic.className='home-pdf-icon';pic.textContent='PDF';info.className='home-recent-info';name.textContent=d.name;meta.textContent=d.pages+' trang · '+(d.size>=1048576?(d.size/1048576).toFixed(1)+' MB':Math.round(d.size/1024)+' KB')+(d.folderId&&names.has(d.folderId)?' · '+names.get(d.folderId):'');
   info.append(name,meta);arrow.className='home-row-arrow';arrow.innerHTML=icon('right');if(d.favorite){const star=document.createElement('span');star.className='home-favorite';star.textContent='★';b.append(pic,info,star,arrow)}else b.append(pic,info,arrow);
   b.onclick=()=>{if(!busy)documentManager.openSaved(d.id)};box.append(b);
  }
 }catch(e){if(generation===homeGeneration&&route==='home'){$('home-doc-count').textContent='Kho chưa sẵn sàng';$('home-recent').textContent='Không mở được kho. Hãy thử lại trong Kho PDF.';$('home-storage-size').textContent='Kiểm tra bộ nhớ thiết bị.'}}
}
function clearWorkspace(){
 stopThumbnails();clearReader();for(const s of sources.values())s.preview?.then(d=>d.destroy()).catch(()=>{});
 sources.clear();pages=[];selected.clear();editHistory.clear();annotationBefore=null;readerIndex=0;readerScrollAnchor=null;setZoomValue(1);setView('pages');render();
}
async function openSavedFile(file,replace=false){
 showSection('workspace',false);if(replace)clearWorkspace();const empty=!pages.length;setView('pages');await importFiles([file]);if(empty&&pages.length)setView('reader',0);
}
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4500)}
function setBusy(value){busy=value;document.querySelectorAll('#import-main,#choose,#add-file,#demo,#blank,#workspace-add,#home-scan,#home-library,#home-storage-open,#nav-scan,#nav-docs,.tool,[data-route],[data-quick-tool],.home-recent-row').forEach(b=>b.disabled=value);updateControls()}
function updateControls(){
 $('count').textContent=pages.length+' trang';$('selected-count').textContent=selected.size+' đã chọn';$('select-all').checked=pages.length>0&&selected.size===pages.length;$('select-all').indeterminate=selected.size>0&&selected.size<pages.length;
 $('undo-edit').disabled=busy||!editHistory.canUndo;$('redo-edit').disabled=busy||!editHistory.canRedo;$('history-bar').hidden=!pages.length&&!editHistory.canUndo&&!editHistory.canRedo;$('workspace-clear').disabled=busy||(!pages.length&&!sources.size);updateHomeSession();
 ['left','right','rotate','remove','extract'].forEach(k=>$(k).disabled=busy||!selected.size);$('export-all').disabled=busy||!pages.length;$('annotate-page').disabled=busy||!pages.length;$('reader-annotate').disabled=busy||!pages.length;
 $('prev').disabled=readerIndex<=0;$('next').disabled=readerIndex>=pages.length-1;$('reader-export').disabled=busy||!pages.length;
}
function modal(title,body,buttons=[]){
 $('modal-title').textContent=title;$('modal-body').replaceChildren();typeof body==='string'?$('modal-body').append(Object.assign(document.createElement('p'),{textContent:body})):$('modal-body').append(body);
 $('modal-actions').replaceChildren();for(const b of buttons){let el=document.createElement('button');el.type='button';el.className=b.primary?'primary':'secondary';el.textContent=b.label;el.onclick=()=>{if(b.action?.()!==false)$('modal').close()};$('modal-actions').append(el)}if(!$('modal').open)$('modal').showModal();
}
function saveLibraryAction(fileFn,pageCount){return {label:'Lưu vào kho MyPDF',action:()=>{
 const btn=[...$('modal-actions').children].find(b=>b.textContent==='Lưu vào kho MyPDF');if(btn){btn.disabled=true;btn.textContent='Đang lưu…'}
 let file;try{file=fileFn()}catch(e){if(btn){btn.disabled=false;btn.textContent='Lưu vào kho MyPDF'}toast(e.message);return false}
 documentManager.saveExternal(file,pageCount).then(()=>{if(btn?.isConnected){btn.textContent='Đã lưu vào kho';btn.disabled=true}else toast('Đã lưu vào kho MyPDF')}).catch(e=>{if(btn?.isConnected){btn.textContent='Lưu vào kho MyPDF';btn.disabled=false;const p=document.createElement('p');p.textContent='Không lưu được: '+(e.message||e);$('modal-body').append(p)}else toast('Không lưu được: '+(e.message||e))});
 return false;
}}}
function confirmAction(title,msg,fn){modal(title,msg,[{label:'Hủy'},{label:'Xác nhận',primary:true,action:fn}])}
function sourceLabel(p){return p.source?sources.get(p.source)?.name||'PDF':'Trang trắng'}
function renderFiles(){
 const el=$('files');el.replaceChildren();if(!sources.size){el.innerHTML='<p class="muted">Chưa có tài liệu</p>';return}
 for(const [key,s] of sources){let row=document.createElement('div');row.className='file-item';let ico=document.createElement('span');ico.innerHTML=icon('file');let info=document.createElement('div');info.className='file-info';let title=document.createElement('strong');title.textContent=s.name;title.title=s.name;let sub=document.createElement('small');sub.textContent=pages.filter(p=>p.source===key).length+' trang · '+(s.size/1024).toFixed(0)+' KB';info.append(title,sub);let remove=document.createElement('button');remove.textContent='×';remove.title='Xóa tệp và các trang nguồn';remove.setAttribute('aria-label','Xóa '+s.name);remove.onclick=()=>{if(busy)return;confirmAction('Xóa tệp khỏi phiên làm việc?',s.name+' sẽ bị loại khỏi danh sách. File gốc không bị xóa.',()=>{pages=pages.filter(p=>{if(p.source===key){selected.delete(p.id);return false}return true});editHistory.clear();sources.delete(key);s.preview?.then(d=>d.destroy()).catch(()=>{});render()})};row.append(ico,info,remove);el.append(row)}
}
function getPreview(s){if(!s.preview){s.preview=pdfjs.getDocument({data:s.bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise;}return s.preview}
async function draw(p,container,width,thumbnail=false,includeAnnotations=true){
 const cnv=document.createElement('canvas');let ratio=Math.min(devicePixelRatio||1,thumbnail?1.5:2);let viewport,task;
 if(!p.source){let landscape=p.rotation%180!==0;let h=width*(landscape?595/842:842/595);ratio=Math.min(ratio,Math.sqrt(3500000/(width*h)),4096/Math.max(width,h));cnv.width=width*ratio;cnv.height=h*ratio;cnv.style.width=width+'px';cnv.style.height=h+'px';cnv.getContext('2d').fillStyle='#fff';cnv.getContext('2d').fillRect(0,0,cnv.width,cnv.height)}
 else{let source=sources.get(p.source);if(!source)return;const doc=await getPreview(source);const page=await doc.getPage(p.index+1);const rotation=(page.rotate+p.rotation+360)%360;let base=page.getViewport({scale:1,rotation});const scale=Math.min(width/base.width,thumbnail?220/base.height:5);const cssView=page.getViewport({scale,rotation});ratio=Math.min(ratio,Math.sqrt(3500000/(cssView.width*cssView.height)),4096/Math.max(cssView.width,cssView.height));viewport=page.getViewport({scale:scale*ratio,rotation});cnv.width=Math.ceil(viewport.width);cnv.height=Math.ceil(viewport.height);cnv.style.width=Math.round(viewport.width/ratio)+'px';cnv.style.height=Math.round(viewport.height/ratio)+'px';task=page.render({canvas:cnv,canvasContext:cnv.getContext('2d'),viewport});await task.promise}
 if(includeAnnotations&&p.annotations?.length)await paintPageAnnotations(cnv,p.annotations);
 if(container.isConnected)container.replaceChildren(cnv);
}
async function thumb(p,el){try{await draw(p,el,160,true)}catch(e){if(el.isConnected)el.textContent='Không xem được'} }
function select(p,el){if(busy)return;if(selected.has(p.id))selected.delete(p.id);else selected.add(p.id);el.classList.toggle('selected',selected.has(p.id));el.setAttribute('aria-pressed',selected.has(p.id));updateControls()}
function renderPages(){
 stopThumbnails();if(route!=='workspace'||view!=='pages')return;const generation=thumbGeneration;observer=new IntersectionObserver(entries=>{if(generation!==thumbGeneration)return;for(const e of entries){if(e.isIntersecting){observer.unobserve(e.target);const p=pages.find(x=>x.id===e.target.dataset.id);if(p)thumbQueue.push({p,el:e.target,generation})}}pumpThumbnails()},{rootMargin:'160px'});
 const root=$('pages');root.replaceChildren();
 pages.forEach((p,i)=>{let card=document.createElement('button');card.type='button';card.className='page'+(selected.has(p.id)?' selected':'');card.setAttribute('aria-pressed',selected.has(p.id));card.setAttribute('aria-label','Chọn trang '+(i+1));card.draggable=true;let visual=document.createElement('div');visual.className='thumb';visual.dataset.id=p.id;visual.textContent='Đang tải…';let check=document.createElement('span');check.className='page-check';check.textContent='✓';let info=document.createElement('div');info.className='page-info';let num=document.createElement('span');num.textContent='Trang '+(i+1);let origin=document.createElement('small');origin.textContent=sourceLabel(p);info.append(num,origin);card.append(visual,check,info);card.onclick=()=>select(p,card);card.ondblclick=()=>setView('reader',i);card.ondragstart=e=>{dragId=p.id;e.dataTransfer.setData('text/plain',p.id);e.dataTransfer.effectAllowed='move'};card.ondragover=e=>{if(dragId)e.preventDefault()};card.ondrop=e=>{if(!dragId||busy)return;e.preventDefault();e.stopPropagation();const from=pages.findIndex(x=>x.id===dragId),to=pages.indexOf(p);if(from>=0&&to>=0&&from!==to){editPages(()=>{let [item]=pages.splice(from,1);pages.splice(to,0,item)})}dragId=null};card.ondragend=()=>dragId=null;root.append(card);observer.observe(visual)});
}
// Continuous reader: fixed-size placeholders retain position while only nearby
// pages are rendered, with two concurrent render jobs and recycled offscreen canvases.
function pageRatio(p){
 if(!p.source)return p.rotation%180===0?841.89/595.28:595.28/841.89;
 const src=sources.get(p.source)?.doc.getPage(p.index);
 if(!src)return 841.89/595.28;
 const crop=src.getCropBox(),rot=(src.getRotation().angle+p.rotation+360)%360;
 const ratio=rot%180===0?crop.height/crop.width:crop.width/crop.height;return Number.isFinite(ratio)&&ratio>0?Math.min(15,Math.max(.07,ratio)):841.89/595.28;
}
let readerZoom=1,readerStack=null,pinch=null,searchGeneration=0,searchTimer=null,searchResults=[],searchByPage=new Map(),searchActive=-1,searchRunning=false,searchTerm='';
function readerWidth(){return Math.max(140,Math.min(880,$('reader-canvas').clientWidth-24))*readerZoom}
function setZoomValue(value){
 readerZoom=clampZoom(value);
 const select=$('zoom'),custom=$('zoom-custom');
 const standard=[1,1.25,1.5,2,3].find(z=>Math.abs(z-readerZoom)<.005);
 if(standard!==undefined){readerZoom=standard;custom.hidden=true;select.value=String(standard);}
 else{custom.hidden=false;custom.textContent=Math.round(readerZoom*100)+'%';select.value='custom';}
}
function updateReaderCounter(){
 const input=$('reader-jump');input.max=pages.length;
 if(document.activeElement!==input)input.value=readerIndex+1;
 $('reader-count').textContent='/ '+pages.length;
 $('reader-progress-bar').style.width=(100*(readerIndex+1)/Math.max(1,pages.length))+'%';
 $('reader-title').textContent=pages[readerIndex]?sourceLabel(pages[readerIndex]):'PDF';
 updateControls();
}
function anchorFromScroll(){
 const wrap=$('reader-canvas');if(!readerSlots.length)return {id:pages[readerIndex]?.id,fraction:0};
 const point=wrap.scrollTop+16;
 // Binary search the ordered page offsets.
 let low=0,high=readerSlots.length-1;
 while(low<high){const mid=Math.floor((low+high+1)/2);if(readerSlots[mid].el.offsetTop<=point)low=mid;else high=mid-1;}
 const slot=readerSlots[low];return {id:slot.p.id,index:low,fraction:Math.max(0,Math.min(0.99,(wrap.scrollTop-slot.el.offsetTop)/Math.max(1,slot.el.offsetHeight)))};
}
function releaseSlot(slot){
 slot.near=false;slot.token++;
 if(slot.state==='ready'||slot.state==='error'){const cv=slot.el.querySelector('canvas');if(cv){cv.width=0;cv.height=0}slot.el.replaceChildren(slot.label);slot.state='idle';}
 if(slot.state==='queued')slot.state='idle';
}
function queueSlot(slot){
 slot.near=true;if(slot.state!=='idle')return;slot.label.textContent='Trang '+slot.number;slot.state='queued';readerQueue.push(slot);pumpReader();
}
function pumpReader(){
 while(readerActive<2&&readerQueue.length){
  const slot=readerQueue.shift();if(!slot.near||slot.state!=='queued'||slot.version!==readerVersion)continue;
  slot.state='loading';readerActive++;
  const token=slot.token,holder=document.createElement('div');holder.className='reader-sheet-content';slot.el.replaceChildren(holder);
  draw(slot.p,holder,slot.width).then(()=>{
   if(slot.version!==readerVersion||slot.token!==token||!slot.near){const cv=holder.querySelector('canvas');if(cv){cv.width=0;cv.height=0}holder.remove();slot.state='idle';if(slot.version===readerVersion&&slot.el.isConnected){slot.el.replaceChildren(slot.label);if(slot.near)queueSlot(slot);}return;}
   if(!holder.querySelector('canvas'))throw Error('Không thể hiển thị trang');
   slot.state='ready';paintHighlights(slot);
  }).catch(()=>{if(slot.version!==readerVersion||!slot.el.isConnected)return;slot.state='error';slot.el.replaceChildren(slot.label);slot.label.textContent='Trang '+slot.number+' · Không thể hiển thị';}).finally(()=>{readerActive--;pumpReader()});
 }
}
function clearReader(){
 readerVersion++;readerObserver?.disconnect();readerObserver=null;readerQueue=[];
 for(const slot of readerSlots)releaseSlot(slot);
 readerSlots=[];readerStack=null;$('reader-canvas').replaceChildren();
}
function goToReaderPage(index,fraction=0){
 if(!readerSlots.length)return;
 readerIndex=Math.min(readerSlots.length-1,Math.max(0,index));
 const wrap=$('reader-canvas'),slot=readerSlots[readerIndex];
 wrap.scrollTop=slot.el.offsetTop+Math.max(0,fraction)*slot.el.offsetHeight;
 updateReaderCounter();
}
function renderReader(anchor=null){
 const wrap=$('reader-canvas');
 if(!pages.length){clearReader();document.body.classList.remove('reader-open');$('reader-mode').hidden=true;return;}
 $('reader-mode').hidden=false;document.body.classList.add('reader-open');
 observer?.disconnect();
 const restore=anchor||readerScrollAnchor||{id:pages[readerIndex]?.id,fraction:0};
 clearReader();const version=readerVersion,width=readerWidth();
 const fragment=document.createDocumentFragment();
 readerStack=document.createElement('div');readerStack.className='reader-stack';readerStack.style.width=Math.max(width,wrap.clientWidth-24)+'px';
 pages.forEach((p,index)=>{
  const el=document.createElement('section');el.className='reader-sheet';el.style.width=width+'px';el.style.height=Math.max(30,width*pageRatio(p))+'px';el.setAttribute('aria-label','Trang '+(index+1));
  const label=document.createElement('span');label.className='reader-placeholder';label.textContent='Trang '+(index+1);el.append(label);
  const slot={el,label,p,number:index+1,width,near:false,token:0,state:'idle',version};readerSlots.push(slot);fragment.append(el);
 });
 readerStack.append(fragment);wrap.append(readerStack);
 // Extra space after a short final page allows it to align at the top.
 const tail=document.createElement('div');tail.setAttribute('aria-hidden','true');tail.style.height=Math.max(0,wrap.clientHeight-readerSlots[readerSlots.length-1].el.offsetHeight-24)+'px';readerStack.append(tail);
 const slotMap=new Map(readerSlots.map(slot=>[slot.el,slot]));
 readerObserver=new IntersectionObserver(entries=>{for(const entry of entries){const slot=slotMap.get(entry.target);if(entry.isIntersecting)queueSlot(slot);else releaseSlot(slot);}},{root:wrap,rootMargin:'750px 0px 750px 0px'});
 readerSlots.forEach(slot=>readerObserver.observe(slot.el));
 const target=readerSlots.findIndex(x=>x.p.id===restore.id);goToReaderPage(target>=0?target:readerIndex,restore.fraction||0);
 if(Number.isFinite(restore.focusY)){
  const slot=readerSlots[readerIndex];wrap.scrollTop=slot.el.offsetTop+restore.fraction*slot.el.offsetHeight-restore.focusY;
  wrap.scrollLeft=slot.el.offsetLeft+restore.xFraction*slot.el.offsetWidth-restore.focusX;
 }else if(Number.isFinite(restore.scrollX))wrap.scrollLeft=restore.scrollX;

}
$('reader-canvas').addEventListener('scroll',()=>{
 if(readerFrame||pinch)return;readerFrame=requestAnimationFrame(()=>{readerFrame=0;if(view!=='reader'||!readerSlots.length||pinch)return;readerScrollAnchor=anchorFromScroll();readerIndex=readerScrollAnchor.index;updateReaderCounter();});
},{passive:true});
function render(){for(const k of selected)if(!pages.some(p=>p.id===k))selected.delete(k);readerIndex=Math.max(0,Math.min(readerIndex,pages.length-1));$('empty').hidden=pages.length>0;$('editor').hidden=!pages.length;renderFiles();updateControls();if(view==='pages')renderPages();else if(pages.length)renderReader();else setView('pages')}
function setView(v,explicitIndex=null){
 const previous=view;
 if(previous==='reader'&&v==='pages'&&readerSlots.length)readerScrollAnchor=anchorFromScroll();
 if(v==='reader'&&route!=='workspace')showSection('workspace',false);view=v;$('pages-tab').classList.toggle('active',v==='pages');$('reader-tab').classList.toggle('active',v==='reader');$('page-mode').hidden=v!=='pages';$('reader-mode').hidden=v!=='reader'||!pages.length;
 if(v==='reader'){
  stopThumbnails();$('pages').replaceChildren();
  if(previous!=='reader')readerReturnFocus=document.activeElement;
  if(explicitIndex!==null){readerIndex=explicitIndex;readerScrollAnchor=null;}
  else if(!readerScrollAnchor){const chosen=pages.findIndex(p=>selected.has(p.id));if(chosen>=0)readerIndex=chosen;}
  if(pages.length){renderReader();$('reader-close').focus({preventScroll:true})}
 }else{closeSearch(false);cancelPinch();clearReader();document.body.classList.remove('reader-open');renderPages();if(previous==='reader'&&readerReturnFocus?.isConnected)readerReturnFocus.focus({preventScroll:true})}
}
$('pages-tab').onclick=()=>setView('pages');$('reader-tab').onclick=()=>setView('reader');$('reader-close').onclick=()=>setView('pages');
$('reader-export').onclick=()=>prepareExport(pages,'MyPDF-ket-qua.pdf');
$('prev').onclick=()=>goToReaderPage(readerIndex-1);
$('next').onclick=()=>goToReaderPage(readerIndex+1);
$('reader-jump').onchange=e=>{const n=Number(e.target.value);if(Number.isFinite(n)&&n>=1&&n<=pages.length){goToReaderPage(Math.floor(n)-1);e.target.blur()}else e.target.value=readerIndex+1};
$('reader-jump').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur()}});
$('zoom').onchange=()=>{const val=Number($('zoom').value);if(!Number.isFinite(val))return;const wrap=$('reader-canvas'),anchor=anchorFromScroll();anchor.scrollX=wrap.scrollLeft*val/readerZoom;setZoomValue(val);renderReader(anchor)};


// Touch zoom uses a cheap visual transform during the gesture; high-DPI canvases
// are regenerated only at gesture end, preserving the point between the fingers.
const scrollReader=$('reader-canvas');
function touchCenter(t){return {x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2,d:Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY)}}
function pinchAnchor(center){
 const wr=scrollReader.getBoundingClientRect(),x=center.x-wr.left,y=center.y-wr.top;
 const globalY=scrollReader.scrollTop+y;
 let low=0,high=readerSlots.length-1;
 while(low<high){let mid=Math.floor((low+high+1)/2);if(readerSlots[mid].el.offsetTop<=globalY)low=mid;else high=mid-1;}
 const sl=readerSlots[low];
 return {id:sl.p.id,index:low,fraction:Math.max(0,Math.min(1,(globalY-sl.el.offsetTop)/Math.max(1,sl.el.offsetHeight))),xFraction:Math.max(0,Math.min(1,(scrollReader.scrollLeft+x-sl.el.offsetLeft)/Math.max(1,sl.el.offsetWidth))),focusX:x,focusY:y};
}
function cancelPinch(){if(pinch&&readerStack){readerStack.style.transform='';readerStack.style.transformOrigin='';readerStack.classList.remove('pinching')}pinch=null;}
function finishPinch(){
 if(!pinch)return;
 const p=pinch;cancelPinch();
 if(Math.abs(p.zoom-readerZoom)<.005)return;
 const rect=scrollReader.getBoundingClientRect();p.anchor.focusX=p.last.x-rect.left;p.anchor.focusY=p.last.y-rect.top;
 setZoomValue(p.zoom);renderReader(p.anchor);
}
scrollReader.addEventListener('touchstart',e=>{
 if(view!=='reader'||e.touches.length<2||!readerSlots.length||!readerStack)return;
 if(e.cancelable)e.preventDefault();
 if(pinch)return;
 const c=touchCenter(e.touches),r=readerStack.getBoundingClientRect();
 pinch={start:c,last:c,zoom:readerZoom,initial:readerZoom,anchor:pinchAnchor(c)};
 readerStack.classList.add('pinching');readerStack.style.transformOrigin=(c.x-r.left)+'px '+(c.y-r.top)+'px';
},{passive:false});
scrollReader.addEventListener('touchmove',e=>{
 if(!pinch||e.touches.length<2||!readerStack)return;
 if(e.cancelable)e.preventDefault();
 const c=touchCenter(e.touches);pinch.last=c;pinch.zoom=pinchZoom(pinch.initial,pinch.start.d,c.d);
 readerStack.style.transform='translate('+(c.x-pinch.start.x)+'px,'+(c.y-pinch.start.y)+'px) scale('+(pinch.zoom/pinch.initial)+')';
},{passive:false});
scrollReader.addEventListener('touchend',e=>{if(pinch&&e.touches.length<2){if(e.cancelable)e.preventDefault();finishPinch()}},{passive:false});
scrollReader.addEventListener('touchcancel',()=>{if(pinch)finishPinch()},{passive:true});
// Safari's gesture event is non-standard but can otherwise zoom the whole web app.
for(const type of ['gesturestart','gesturechange','gestureend'])scrollReader.addEventListener(type,e=>{if(view==='reader'&&e.cancelable)e.preventDefault()},{passive:false});

// PDF search: scan the text layer in page order, keep polygon locations only.
// Search runs locally and is cancellable; image-only PDFs have no searchable text.
function paintHighlights(slot){
 const holder=slot.el.querySelector('.reader-sheet-content');
 if(!holder||!holder.querySelector('canvas'))return;
 holder.querySelector('.pdf-highlights')?.remove();
 const results=searchByPage.get(slot.p.id);
 if(!results?.length)return;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 1 1');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');svg.classList.add('pdf-highlights');
 for(const result of results)for(const poly of result.polygons){
  const el=document.createElementNS(ns,'polygon');el.setAttribute('points',poly.map(p=>p.join(',')).join(' '));el.classList.add(result===searchResults[searchActive]?'highlight-active':'highlight-match');svg.append(el);
 }
 holder.append(svg);
}
function refreshHighlights(){for(const sl of readerSlots)if(sl.state==='ready')paintHighlights(sl)}
function searchStatus(message){
 $('reader-search-status').textContent=message;
 $('search-prev').disabled=!searchResults.length;
 $('search-next').disabled=!searchResults.length;
}
function clearSearch(){
 ++searchGeneration;clearTimeout(searchTimer);searchTimer=null;searchResults=[];searchByPage=new Map();searchActive=-1;searchRunning=false;searchTerm='';refreshHighlights();searchStatus('Nhập từ khóa để tìm kiếm.');
}
function closeSearch(focus=true){clearSearch();$('reader-search-panel').hidden=true;$('reader-search-toggle').setAttribute('aria-expanded','false');$('reader-search-input').value='';if(focus)$('reader-search-toggle').focus({preventScroll:true});}
function openSearch(){
 $('reader-search-panel').hidden=false;$('reader-search-toggle').setAttribute('aria-expanded','true');$('reader-search-input').focus({preventScroll:true});
}
function goToResult(index){
 if(!searchResults.length)return;
 searchActive=(index+searchResults.length)%searchResults.length;
 const result=searchResults[searchActive],target=readerSlots.findIndex(s=>s.p.id===result.pageId);
 if(target<0)return;
 const slot=readerSlots[target],wrap=$('reader-canvas');
 const poly=result.polygons[0];
 if(poly?.length){
  const x=poly.reduce((sum,p)=>sum+p[0],0)/poly.length,y=poly.reduce((sum,p)=>sum+p[1],0)/poly.length;
  wrap.scrollTop=slot.el.offsetTop+y*slot.el.offsetHeight-wrap.clientHeight*.35;
  if(slot.el.offsetWidth>wrap.clientWidth)wrap.scrollLeft=slot.el.offsetLeft+x*slot.el.offsetWidth-wrap.clientWidth*.5;
  readerIndex=target;updateReaderCounter();
 }else goToReaderPage(target);
 refreshHighlights();
 searchStatus((searchActive+1)+' / '+searchResults.length+' kết quả · Trang '+(target+1)+(searchRunning?' · Đang tìm…':''));
}
async function runSearch(){
 const term=normalizeQuery($('reader-search-input').value);
 clearSearch();if(!term)return;
 searchTerm=term;const generation=searchGeneration;
 const list=pages.slice();searchRunning=true;
 let textPages=0,errors=0;
 for(let i=0;i<list.length;i++){
  if(generation!==searchGeneration)return;
  const p=list[i];searchStatus('Đang tìm '+(i+1)+'/'+list.length+' trang · '+searchResults.length+' kết quả');
  if(p.source){
   try{
    const src=sources.get(p.source);if(!src)continue;
    const doc=await getPreview(src),page=await doc.getPage(p.index+1),content=await page.getTextContent();
    if(generation!==searchGeneration)return;
    if(content.items.some(item=>typeof item.str==='string'&&item.str.trim()))textPages++;
    const viewport=page.getViewport({scale:1,rotation:(page.rotate+p.rotation+360)%360});
    const matches=findTextMatches(content.items,term);
    const pageResults=matches.map(segments=>({pageId:p.id,polygons:segments.map(seg=>highlightPolygon(seg,viewport,content.styles)).filter(Boolean)}));
    if(pageResults.length){
     searchByPage.set(p.id,pageResults);searchResults.push(...pageResults);
     const slot=readerSlots.find(s=>s.p.id===p.id);if(slot?.state==='ready')paintHighlights(slot);
     if(searchActive<0)goToResult(0);
    }
   }catch(e){errors++}
  }
  if(i%4===3)await new Promise(resolve=>setTimeout(resolve,0));
 }
 if(generation!==searchGeneration)return;
 searchRunning=false;
 if(searchResults.length)searchStatus((searchActive+1)+' / '+searchResults.length+' kết quả'+(errors?' · '+errors+' trang lỗi':''));
 else if(errors)searchStatus('Không tìm thấy · '+errors+' trang không đọc được chữ');
 else if(!textPages)searchStatus('PDF ảnh scan không có lớp văn bản để tìm kiếm.');
 else searchStatus('Không tìm thấy "'+$('reader-search-input').value.trim()+'"');
}
$('reader-search-toggle').onclick=()=>{$('reader-search-panel').hidden?openSearch():closeSearch()};
$('reader-search-close').onclick=()=>closeSearch();
$('reader-search-form').onsubmit=e=>{e.preventDefault();$('reader-search-input').blur();runSearch()};
$('reader-search-input').oninput=()=>{clearSearch();if($('reader-search-input').value.trim())searchTimer=setTimeout(runSearch,350)};
$('search-prev').onclick=()=>goToResult(searchActive-1);
$('search-next').onclick=()=>goToResult(searchActive+1);
window.addEventListener('resize',()=>{clearTimeout(readerResizeTimer);readerResizeTimer=setTimeout(()=>{if(view==='reader'&&!pinch&&readerSlots.length&&Math.abs(readerSlots[0].width-readerWidth())>3)renderReader(anchorFromScroll())},120)});
window.addEventListener('keydown',e=>{if(view==='reader'&&e.key==='Escape'&&!$('modal').open){if(!$('reader-search-panel').hidden)closeSearch();else setView('pages')}if(view==='reader'&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();openSearch()}});
async function importFiles(files){if(busy||!files.length)return;setBusy(true);let failures=[],added=0;
 for(const f of files){try{if(f.size>150*1024*1024)throw new Error('File quá 150 MB. Hãy chia nhỏ trước.');const bytes=new Uint8Array(await f.arrayBuffer());const doc=await lib.PDFDocument.load(bytes,{updateMetadata:false});const key=uid();sources.set(key,{name:f.name,bytes,doc,size:f.size});for(let i=0;i<doc.getPageCount();i++)pages.push({id:uid(),source:key,index:i,rotation:0});added++}catch(e){failures.push(f.name+': '+(/encrypt|password/i.test(e.message)?'PDF có mật khẩu hoặc mã hóa, chưa hỗ trợ.':e.message))}}
 setBusy(false);if(added){editHistory.clear();showSection('workspace',false);render();toast('Đã thêm '+added+' tệp PDF');if(view!=='reader')$('workspace').scrollIntoView({behavior:'smooth',block:'nearest'})}if(failures.length){modal('Không thể mở một số file',failures.join(' · '),[{label:'Đóng',primary:true}])}
}
const input=$('file-input');function pick(){if(!busy){input.value='';input.click()}}input.onchange=()=>importFiles([...input.files]);['import-main','choose','add-file','workspace-add'].forEach(k=>$(k).onclick=pick);
$('blank').onclick=()=>{if(busy)return;editPages(()=>pages.push({id:uid(),source:null,index:0,rotation:0}));toast('Đã thêm trang A4 trắng')};
$('demo').onclick=async()=>{if(busy)return;setBusy(true);try{const doc=await lib.PDFDocument.create();const font=await doc.embedFont(lib.StandardFonts.Helvetica);for(let i=1;i<=3;i++){const p=doc.addPage([595.28,841.89]);p.drawRectangle({x:40,y:735,width:515,height:58,color:lib.rgb(.78,.2,.22)});p.drawText('MyPDF | SAMPLE DOCUMENT',{x:60,y:756,size:17,font,color:lib.rgb(1,1,1)});p.drawText('Page '+i,{x:60,y:680,size:32,font});p.drawText('Try rotate, reorder, extract or merge pages.',{x:60,y:640,size:14,font});for(let j=0;j<5;j++)p.drawRectangle({x:60,y:585-j*36,width:400-j*22,height:9,color:lib.rgb(.86,.88,.91)})}const bytes=await doc.save();setBusy(false);await importFiles([new File([bytes],'MyPDF-mau.pdf',{type:'application/pdf'})])}catch(e){setBusy(false);toast('Không tạo được tài liệu mẫu: '+e.message)}};
$('select-all').onchange=e=>{selected=e.target.checked?new Set(pages.map(p=>p.id)):new Set();renderPages();updateControls()};
$('left').onclick=()=>editPages(()=>{pages=moveSelected(pages,selected,-1)});$('right').onclick=()=>editPages(()=>{pages=moveSelected(pages,selected,1)});
$('rotate').onclick=()=>editPages(()=>{pages.forEach(p=>{if(selected.has(p.id)){p.rotation=(p.rotation+90)%360;rotatePageAnnotations(p)}})});
$('remove').onclick=()=>confirmAction('Xóa '+selected.size+' trang?','Chỉ loại trang khỏi phiên làm việc, không thay đổi file gốc.',()=>{editPages(()=>{pages=pages.filter(p=>!selected.has(p.id));selected.clear()});toast('Đã xóa trang')});
async function prepareExport(items,defaultName){if(busy||!items.length)return;setBusy(true);try{const bytes=await buildPDF(items,sources);const blob=new Blob([bytes],{type:'application/pdf'});const name=document.createElement('input');name.type='text';name.value=defaultName;name.setAttribute('aria-label','Tên file PDF');let content=document.createElement('div');let desc=document.createElement('p');desc.textContent=items.length+' trang · '+(blob.size/1024).toFixed(1)+' KB. Chọn tải xuống hoặc chia sẻ để lưu vào Tệp trên iPhone.';content.append(desc,name);
 const filename=()=>((name.value.trim()||'MyPDF').replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'')+'.pdf');
 const buttons=[{label:'Tải xuống',primary:true,action:()=>{const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Đã gửi yêu cầu tải PDF')}}];
 if(navigator.share&&navigator.canShare){buttons.unshift({label:'Chia sẻ / Lưu vào Tệp',action:()=>{const file=new File([blob],filename(),{type:'application/pdf'});if(!navigator.canShare({files:[file]})){toast('Thiết bị không hỗ trợ chia sẻ file; hãy tải xuống.');return false}navigator.share({files:[file],title:file.name}).catch(err=>{if(err.name!=='AbortError')toast('Không thể chia sẻ. Hãy dùng tải xuống.')});return false}})}
 buttons.unshift(saveLibraryAction(()=>new File([blob],filename(),{type:'application/pdf'}),items.length));
 modal('Xuất PDF',content,buttons);
 }catch(e){modal('Xuất PDF thất bại',e.message,[{label:'Đóng',primary:true}])}finally{setBusy(false)}}
$('export-all').onclick=()=>prepareExport(pages,'MyPDF-ket-qua.pdf');$('extract').onclick=()=>prepareExport(pages.filter(p=>selected.has(p.id)),'MyPDF-tach-trang.pdf');
// The scanner exports a local PDF independent of other open PDF documents.
const scanner=createScanner({PDFLib:lib,toast,onPDF:(file,pageCount,discard)=>{
 const content=document.createElement('div'),desc=document.createElement('p'),name=document.createElement('input');
 desc.textContent=pageCount+' trang · '+(file.size/1024).toFixed(1)+' KB. Chọn tải xuống, chia sẻ hoặc thêm vào phiên chỉnh sửa.';name.type='text';name.value=file.name;name.setAttribute('aria-label','Tên PDF scan');content.append(desc,name);
 const filename=()=>((name.value.trim()||'MyPDF-scan').replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'')+'.pdf');
 const newFile=()=>new File([file],filename(),{type:'application/pdf'});
 const actions=[
  {label:'Mở trong MyPDF',action:()=>{const f=newFile();discard();setView('pages');importFiles([f]);}},
  {label:'Tải xuống',primary:true,action:()=>{const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=filename();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Đã gửi yêu cầu tải PDF scan');}}
 ];
 if(navigator.share&&navigator.canShare)actions.splice(1,0,{label:'Chia sẻ / Lưu vào Tệp',action:()=>{const f=newFile();if(!navigator.canShare({files:[f]})){toast('Thiết bị không hỗ trợ chia sẻ. Hãy tải xuống.');return false;}navigator.share({files:[f],title:f.name}).catch(e=>{if(e.name!=='AbortError')toast('Không chia sẻ được PDF. Hãy tải xuống.');});return false;}});
 actions.unshift(saveLibraryAction(newFile,pageCount));
 modal('PDF scan đã sẵn sàng',content,actions);
}});
const annotationEditor=createAnnotationEditor({getPages:()=>pages,getSource:key=>sources.get(key),draw,modal,toast,onChange:()=>{if(annotationBefore){editHistory.record(annotationBefore,snap());annotationBefore=null}render()}});
async function getWorkspacePDF(){
 const list=pages.slice();if(!list.length)throw new Error('Chưa có trang PDF.');
 const src=sources.get(list[0].source);
 if(src&&list.length===src.doc.getPageCount()&&list.every((p,i)=>p.source===list[0].source&&p.index===i&&p.rotation===0&&!p.annotations?.length))return {name:src.name,bytes:src.bytes};
 return {name:'MyPDF-da-chinh-sua.pdf',bytes:await buildPDF(list,sources),edited:true};
}
function exportToolPDF(file,pageCount,hide,title){
 const content=document.createElement('div'),desc=document.createElement('p'),name=document.createElement('input');
 desc.textContent=pageCount+' trang · '+(file.size/1024).toFixed(1)+' KB';name.type='text';name.value=file.name;name.setAttribute('aria-label','Tên PDF');content.append(desc,name);
 const filename=()=>((name.value.trim()||'MyPDF').replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'')+'.pdf');
 const newFile=()=>new File([file],filename(),{type:'application/pdf'});
 const actions=[
  {label:'Mở trong MyPDF',action:()=>{const f=newFile();hide();setView('pages');importFiles([f]);}},
  {label:'Tải xuống',primary:true,action:()=>{const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=filename();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Đã gửi yêu cầu tải PDF');}}
 ];
 if(navigator.share&&navigator.canShare)actions.splice(1,0,{label:'Chia sẻ / Lưu vào Tệp',action:()=>{const f=newFile();if(!navigator.canShare({files:[f]})){toast('Thiết bị không hỗ trợ chia sẻ. Hãy tải xuống.');return false;}navigator.share({files:[f],title:f.name}).catch(e=>{if(e.name!=='AbortError')toast('Không chia sẻ được PDF. Hãy tải xuống.');});return false;}});
 actions.unshift(saveLibraryAction(newFile,pageCount));
 modal(title,content,actions);
}
const compressor=createCompressor({PDFLib:lib,pdfjs,toast,hasWorkspace:()=>pages.length>0,getWorkspace:getWorkspacePDF,onPDF:(f,n)=>exportToolPDF(f,n,()=>compressor.hide(),'Xuất PDF đã nén')});
const converter=createConverter({PDFLib:lib,pdfjs,toast,hasWorkspace:()=>pages.length>0,getWorkspace:getWorkspacePDF,onPDF:(f,n)=>exportToolPDF(f,n,()=>converter.hide(),'Xuất PDF từ ảnh')});
const documentManager=createDocumentManager({PDFLib:lib,toast,modal,hasWorkspace:()=>pages.length>0,getWorkspace:getWorkspacePDF,onLibraryChange:refreshHome,onOpen:async file=>{
 if(!pages.length)return openSavedFile(file);
 modal('Mở PDF đã lưu','Phiên đang mở có '+pages.length+' trang. Bạn có thể thêm tài liệu vào phiên hiện tại hoặc mở riêng. Mở riêng sẽ bỏ thay đổi chưa lưu trong phiên, nhưng không xóa PDF trong kho.',[{label:'Hủy'},{label:'Thêm vào phiên',action:()=>openSavedFile(file)},{label:'Mở riêng',primary:true,action:()=>openSavedFile(file,true)}]);
}});
function openAnnotation(i){if(!pages.length)return;annotationBefore=snap();annotationEditor.open(i)}
function annotateSelected(){const chosen=pages.findIndex(p=>selected.has(p.id));openAnnotation(chosen>=0?chosen:Math.max(0,readerIndex));}
$('annotate-page').onclick=annotateSelected;
$('reader-annotate').onclick=()=>openAnnotation(readerIndex);
function runTool(a){
 if(busy)return;
 if(a==='documents'){documentManager.open();return}
 if(a==='convert'){converter.open();return}
 if(a==='compress'){compressor.open();return}
 if(a==='scan'){scanner.open();return}
 showSection('workspace',false);
 if(a==='annotate'){if(!pages.length){setView('pages');toast('Chọn PDF rồi mở Ký & đóng dấu.');pick()}else{setView('pages');annotateSelected()}return}
 if(a==='merge'){setView('pages');pick();return}
 if(!pages.length){setView(a==='open'?'reader':'pages');pick();return}
 if(a==='open')setView('reader');else{setView('pages');if(a==='split')toast('Chọn các trang cần tách rồi bấm Tách.')}
}
document.querySelectorAll('.tool').forEach(b=>b.onclick=()=>runTool(b.dataset.action));
document.querySelectorAll('[data-quick-tool]').forEach(b=>b.onclick=()=>runTool(b.dataset.quickTool));
document.querySelectorAll('[data-route]').forEach(b=>b.onclick=()=>{if(!busy)showSection(b.dataset.route)});
$('brand-home').onclick=e=>{e.preventDefault();if(!busy)showSection('home')};
$('home-scan').onclick=$('nav-scan').onclick=()=>runTool('scan');
$('home-library').onclick=$('home-storage-open').onclick=$('nav-docs').onclick=()=>runTool('documents');
$('undo-edit').onclick=()=>{if(!busy)applyHistory(editHistory.undo(snap()))};
$('redo-edit').onclick=()=>{if(!busy)applyHistory(editHistory.redo(snap()))};
$('workspace-clear').onclick=()=>{if(busy)return;confirmAction('Bắt đầu phiên mới?','Phiên đang làm việc sẽ được đóng. Thay đổi chưa xuất hoặc lưu vào kho sẽ mất; PDF đã lưu và file gốc không bị xóa.',()=>{clearWorkspace();toast('Đã bắt đầu phiên mới.')})};

const workspace=$('workspace');workspace.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();workspace.classList.add('dragover')}};workspace.ondragleave=e=>{if(!workspace.contains(e.relatedTarget))workspace.classList.remove('dragover')};workspace.ondrop=e=>{workspace.classList.remove('dragover');if(e.dataTransfer.files.length){e.preventDefault();importFiles([...e.dataTransfer.files])}};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e});
$('install').onclick=()=>{if(installPrompt){installPrompt.prompt();return}const body=document.createElement('div');body.innerHTML='<p>Trên iPhone, mở địa chỉ app bằng Safari.</p><ol><li>Chạm nút Chia sẻ.</li><li>Chọn Thêm vào màn hình chính.</li><li>Bật Mở dưới dạng ứng dụng web nếu có, rồi chạm Thêm.</li></ol><p>Đợi trạng thái “Sẵn sàng offline” trước khi tắt mạng. File đang làm không tự lưu; hãy xuất PDF trước khi đóng.</p>';modal('Cài MyPDF',body,[{label:'Đã hiểu',primary:true}])};
let offlineGeneration=0;
async function verifyOffline(){
 const generation=++offlineGeneration,worker=navigator.serviceWorker.controller;
 if(!worker){$('offline').textContent='Đang chuẩn bị offline…';return}
 const version=await new Promise(resolve=>{const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();resolve(null)},1800);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data?.version)};try{worker.postMessage({type:'MYPDF_VERSION'},[channel.port2])}catch{clearTimeout(timer);channel.port1.close();resolve(null)}});
 if(generation!==offlineGeneration)return;
 $('offline').textContent=version==='mypdf-v2.0.0'?'✓ V2.0 sẵn sàng offline':'Đang cập nhật bộ nhớ offline…';
}
if('serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('controllerchange',verifyOffline);
 navigator.serviceWorker.register('./sw.js').then(reg=>{verifyOffline();navigator.serviceWorker.ready.then(verifyOffline);reg.addEventListener('updatefound',()=>{const w=reg.installing;w?.addEventListener('statechange',()=>{if(w.state==='activated')verifyOffline();else if(w.state==='redundant')$('offline').textContent='Cập nhật offline chưa hoàn tất. Hãy thử mở lại.'})})}).catch(()=>{$('offline').textContent='Không thể bật offline'});
}else $('offline').textContent='Offline cần HTTPS hoặc localhost';
window.addEventListener('beforeunload',e=>{if(pages.length){e.preventDefault();e.returnValue=''}});
render();setView('pages');showSection('home');
