import * as pdfjs from './vendor/pdf.min.mjs';
import {buildPDF,moveSelected} from './engine.js';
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
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4500)}
function setBusy(value){busy=value;document.querySelectorAll('#import-main,#choose,#add-file,#demo,#blank,.tool').forEach(b=>b.disabled=value);updateControls()}
function updateControls(){
 $('count').textContent=pages.length+' trang';$('selected-count').textContent=selected.size+' đã chọn';$('select-all').checked=pages.length>0&&selected.size===pages.length;$('select-all').indeterminate=selected.size>0&&selected.size<pages.length;
 ['left','right','rotate','remove','extract'].forEach(k=>$(k).disabled=busy||!selected.size);$('export-all').disabled=busy||!pages.length;
 $('prev').disabled=readerIndex<=0;$('next').disabled=readerIndex>=pages.length-1;$('reader-export').disabled=busy||!pages.length;
}
function modal(title,body,buttons=[]){
 $('modal-title').textContent=title;$('modal-body').replaceChildren();typeof body==='string'?$('modal-body').append(Object.assign(document.createElement('p'),{textContent:body})):$('modal-body').append(body);
 $('modal-actions').replaceChildren();for(const b of buttons){let el=document.createElement('button');el.type='button';el.className=b.primary?'primary':'secondary';el.textContent=b.label;el.onclick=()=>{if(b.action?.()!==false)$('modal').close()};$('modal-actions').append(el)}if(!$('modal').open)$('modal').showModal();
}
function confirmAction(title,msg,fn){modal(title,msg,[{label:'Hủy'},{label:'Xác nhận',primary:true,action:fn}])}
function sourceLabel(p){return p.source?sources.get(p.source)?.name||'PDF':'Trang trắng'}
function renderFiles(){
 const el=$('files');el.replaceChildren();if(!sources.size){el.innerHTML='<p class="muted">Chưa có tài liệu</p>';return}
 for(const [key,s] of sources){let row=document.createElement('div');row.className='file-item';let ico=document.createElement('span');ico.innerHTML=icon('file');let info=document.createElement('div');info.className='file-info';let title=document.createElement('strong');title.textContent=s.name;title.title=s.name;let sub=document.createElement('small');sub.textContent=pages.filter(p=>p.source===key).length+' trang · '+(s.size/1024).toFixed(0)+' KB';info.append(title,sub);let remove=document.createElement('button');remove.textContent='×';remove.title='Xóa tệp và các trang nguồn';remove.setAttribute('aria-label','Xóa '+s.name);remove.onclick=()=>{if(busy)return;confirmAction('Xóa tệp khỏi phiên làm việc?',s.name+' sẽ bị loại khỏi danh sách. File gốc không bị xóa.',()=>{pages=pages.filter(p=>{if(p.source===key){selected.delete(p.id);return false}return true});sources.delete(key);s.preview?.then(d=>d.destroy()).catch(()=>{});render()})};row.append(ico,info,remove);el.append(row)}
}
function getPreview(s){if(!s.preview){s.preview=pdfjs.getDocument({data:s.bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise;}return s.preview}
async function draw(p,container,width,thumbnail=false){
 const cnv=document.createElement('canvas');let ratio=Math.min(devicePixelRatio||1,thumbnail?1.5:2);let viewport,task;
 if(!p.source){let landscape=p.rotation%180!==0;let h=width*(landscape?595/842:842/595);cnv.width=width*ratio;cnv.height=h*ratio;cnv.style.width=width+'px';cnv.style.height=h+'px';cnv.getContext('2d').fillStyle='#fff';cnv.getContext('2d').fillRect(0,0,cnv.width,cnv.height)}
 else{let source=sources.get(p.source);if(!source)return;const doc=await getPreview(source);const page=await doc.getPage(p.index+1);const rotation=(page.rotate+p.rotation+360)%360;let base=page.getViewport({scale:1,rotation});const scale=Math.min(width/base.width,thumbnail?220/base.height:5);const cssView=page.getViewport({scale,rotation});ratio=Math.min(ratio,Math.sqrt(3500000/(cssView.width*cssView.height)),4096/Math.max(cssView.width,cssView.height));viewport=page.getViewport({scale:scale*ratio,rotation});cnv.width=Math.ceil(viewport.width);cnv.height=Math.ceil(viewport.height);cnv.style.width=Math.round(viewport.width/ratio)+'px';cnv.style.height=Math.round(viewport.height/ratio)+'px';task=page.render({canvas:cnv,canvasContext:cnv.getContext('2d'),viewport});await task.promise}
 if(container.isConnected)container.replaceChildren(cnv);
}
async function thumb(p,el){try{await draw(p,el,160,true)}catch(e){if(el.isConnected)el.textContent='Không xem được'} }
function select(p,el){if(busy)return;if(selected.has(p.id))selected.delete(p.id);else selected.add(p.id);el.classList.toggle('selected',selected.has(p.id));el.setAttribute('aria-pressed',selected.has(p.id));updateControls()}
function renderPages(){
 observer?.disconnect();observer=new IntersectionObserver(entries=>{for(const e of entries){if(e.isIntersecting){observer.unobserve(e.target);const p=pages.find(x=>x.id===e.target.dataset.id);if(p)thumb(p,e.target)}}},{rootMargin:'160px'});
 const root=$('pages');root.replaceChildren();
 pages.forEach((p,i)=>{let card=document.createElement('button');card.type='button';card.className='page'+(selected.has(p.id)?' selected':'');card.setAttribute('aria-pressed',selected.has(p.id));card.setAttribute('aria-label','Chọn trang '+(i+1));card.draggable=true;let visual=document.createElement('div');visual.className='thumb';visual.dataset.id=p.id;visual.textContent='Đang tải…';let check=document.createElement('span');check.className='page-check';check.textContent='✓';let info=document.createElement('div');info.className='page-info';let num=document.createElement('span');num.textContent='Trang '+(i+1);let origin=document.createElement('small');origin.textContent=sourceLabel(p);info.append(num,origin);card.append(visual,check,info);card.onclick=()=>select(p,card);card.ondblclick=()=>setView('reader',i);card.ondragstart=e=>{dragId=p.id;e.dataTransfer.setData('text/plain',p.id);e.dataTransfer.effectAllowed='move'};card.ondragover=e=>{if(dragId)e.preventDefault()};card.ondrop=e=>{if(!dragId||busy)return;e.preventDefault();e.stopPropagation();const from=pages.findIndex(x=>x.id===dragId),to=pages.indexOf(p);if(from>=0&&to>=0){let [item]=pages.splice(from,1);pages.splice(to,0,item);render()}dragId=null};card.ondragend=()=>dragId=null;root.append(card);observer.observe(visual)});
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
function readerWidth(){return Math.max(140,Math.min(880,$('reader-canvas').clientWidth-24))*Number($('zoom').value)}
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
   slot.state='ready';
  }).catch(()=>{if(slot.version!==readerVersion||!slot.el.isConnected)return;slot.state='error';slot.el.replaceChildren(slot.label);slot.label.textContent='Trang '+slot.number+' · Không thể hiển thị';}).finally(()=>{readerActive--;pumpReader()});
 }
}
function clearReader(){
 readerVersion++;readerObserver?.disconnect();readerObserver=null;readerQueue=[];
 for(const slot of readerSlots)releaseSlot(slot);
 readerSlots=[];$('reader-canvas').replaceChildren();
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
 pages.forEach((p,index)=>{
  const el=document.createElement('section');el.className='reader-sheet';el.style.width=width+'px';el.style.height=Math.max(30,width*pageRatio(p))+'px';el.setAttribute('aria-label','Trang '+(index+1));
  const label=document.createElement('span');label.className='reader-placeholder';label.textContent='Trang '+(index+1);el.append(label);
  const slot={el,label,p,number:index+1,width,near:false,token:0,state:'idle',version};readerSlots.push(slot);fragment.append(el);
 });
 wrap.append(fragment);
 // Extra space after a short final page allows it to align at the top.
 const tail=document.createElement('div');tail.setAttribute('aria-hidden','true');tail.style.height=Math.max(0,wrap.clientHeight-readerSlots[readerSlots.length-1].el.offsetHeight-24)+'px';wrap.append(tail);
 const slotMap=new Map(readerSlots.map(slot=>[slot.el,slot]));
 readerObserver=new IntersectionObserver(entries=>{for(const entry of entries){const slot=slotMap.get(entry.target);if(entry.isIntersecting)queueSlot(slot);else releaseSlot(slot);}},{root:wrap,rootMargin:'750px 0px 750px 0px'});
 readerSlots.forEach(slot=>readerObserver.observe(slot.el));
 const target=readerSlots.findIndex(x=>x.p.id===restore.id);goToReaderPage(target>=0?target:readerIndex,restore.fraction||0);
}
$('reader-canvas').addEventListener('scroll',()=>{
 if(readerFrame)return;readerFrame=requestAnimationFrame(()=>{readerFrame=0;if(view!=='reader'||!readerSlots.length)return;readerScrollAnchor=anchorFromScroll();readerIndex=readerScrollAnchor.index;updateReaderCounter();});
},{passive:true});
function render(){for(const k of selected)if(!pages.some(p=>p.id===k))selected.delete(k);readerIndex=Math.max(0,Math.min(readerIndex,pages.length-1));$('empty').hidden=pages.length>0;$('editor').hidden=!pages.length;renderFiles();updateControls();if(view==='pages')renderPages();else if(pages.length)renderReader();else setView('pages')}
function setView(v,explicitIndex=null){
 const previous=view;
 if(previous==='reader'&&v==='pages'&&readerSlots.length)readerScrollAnchor=anchorFromScroll();
 view=v;$('pages-tab').classList.toggle('active',v==='pages');$('reader-tab').classList.toggle('active',v==='reader');$('page-mode').hidden=v!=='pages';$('reader-mode').hidden=v!=='reader'||!pages.length;
 if(v==='reader'){
  if(previous!=='reader')readerReturnFocus=document.activeElement;
  if(explicitIndex!==null){readerIndex=explicitIndex;readerScrollAnchor=null;}
  else if(!readerScrollAnchor){const chosen=pages.findIndex(p=>selected.has(p.id));if(chosen>=0)readerIndex=chosen;}
  if(pages.length){renderReader();$('reader-close').focus({preventScroll:true})}
 }else{clearReader();document.body.classList.remove('reader-open');renderPages();if(previous==='reader'&&readerReturnFocus?.isConnected)readerReturnFocus.focus({preventScroll:true})}
}
$('pages-tab').onclick=()=>setView('pages');$('reader-tab').onclick=()=>setView('reader');$('reader-close').onclick=()=>setView('pages');
$('reader-export').onclick=()=>prepareExport(pages,'MyPDF-ket-qua.pdf');
$('prev').onclick=()=>goToReaderPage(readerIndex-1);
$('next').onclick=()=>goToReaderPage(readerIndex+1);
$('reader-jump').onchange=e=>{const n=Number(e.target.value);if(Number.isFinite(n)&&n>=1&&n<=pages.length){goToReaderPage(Math.floor(n)-1);e.target.blur()}else e.target.value=readerIndex+1};
$('reader-jump').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur()}});
$('zoom').onchange=()=>renderReader(anchorFromScroll());
window.addEventListener('resize',()=>{clearTimeout(readerResizeTimer);readerResizeTimer=setTimeout(()=>{if(view==='reader'&&readerSlots.length&&Math.abs(readerSlots[0].width-readerWidth())>3)renderReader(anchorFromScroll())},120)});
window.addEventListener('keydown',e=>{if(view==='reader'&&e.key==='Escape'&&!$('modal').open)setView('pages')});
async function importFiles(files){if(busy||!files.length)return;setBusy(true);let failures=[],added=0;
 for(const f of files){try{if(f.size>150*1024*1024)throw new Error('File quá 150 MB. Hãy chia nhỏ trước.');const bytes=new Uint8Array(await f.arrayBuffer());const doc=await lib.PDFDocument.load(bytes,{updateMetadata:false});const key=uid();sources.set(key,{name:f.name,bytes,doc,size:f.size});for(let i=0;i<doc.getPageCount();i++)pages.push({id:uid(),source:key,index:i,rotation:0});added++}catch(e){failures.push(f.name+': '+(/encrypt|password/i.test(e.message)?'PDF có mật khẩu hoặc mã hóa, chưa hỗ trợ.':e.message))}}
 setBusy(false);render();if(added){toast('Đã thêm '+added+' tệp PDF');if(view!=='reader')$('workspace').scrollIntoView({behavior:'smooth',block:'nearest'})}if(failures.length){modal('Không thể mở một số file',failures.join(' · '),[{label:'Đóng',primary:true}])}
}
const input=$('file-input');function pick(){if(!busy){input.value='';input.click()}}input.onchange=()=>importFiles([...input.files]);['import-main','choose','add-file'].forEach(k=>$(k).onclick=pick);
$('blank').onclick=()=>{if(busy)return;pages.push({id:uid(),source:null,index:0,rotation:0});render();toast('Đã thêm trang A4 trắng')};
$('demo').onclick=async()=>{if(busy)return;setBusy(true);try{const doc=await lib.PDFDocument.create();const font=await doc.embedFont(lib.StandardFonts.Helvetica);for(let i=1;i<=3;i++){const p=doc.addPage([595.28,841.89]);p.drawRectangle({x:40,y:735,width:515,height:58,color:lib.rgb(.78,.2,.22)});p.drawText('MyPDF | SAMPLE DOCUMENT',{x:60,y:756,size:17,font,color:lib.rgb(1,1,1)});p.drawText('Page '+i,{x:60,y:680,size:32,font});p.drawText('Try rotate, reorder, extract or merge pages.',{x:60,y:640,size:14,font});for(let j=0;j<5;j++)p.drawRectangle({x:60,y:585-j*36,width:400-j*22,height:9,color:lib.rgb(.86,.88,.91)})}const bytes=await doc.save();setBusy(false);await importFiles([new File([bytes],'MyPDF-mau.pdf',{type:'application/pdf'})])}catch(e){setBusy(false);toast('Không tạo được tài liệu mẫu: '+e.message)}};
$('select-all').onchange=e=>{selected=e.target.checked?new Set(pages.map(p=>p.id)):new Set();renderPages();updateControls()};
$('left').onclick=()=>{pages=moveSelected(pages,selected,-1);render()};$('right').onclick=()=>{pages=moveSelected(pages,selected,1);render()};
$('rotate').onclick=()=>{pages.forEach(p=>{if(selected.has(p.id))p.rotation=(p.rotation+90)%360});render()};
$('remove').onclick=()=>confirmAction('Xóa '+selected.size+' trang?','Chỉ loại trang khỏi phiên làm việc, không thay đổi file gốc.',()=>{pages=pages.filter(p=>!selected.has(p.id));selected.clear();render();toast('Đã xóa trang')});
async function prepareExport(items,defaultName){if(busy||!items.length)return;setBusy(true);try{const bytes=await buildPDF(items,sources);const blob=new Blob([bytes],{type:'application/pdf'});const name=document.createElement('input');name.type='text';name.value=defaultName;name.setAttribute('aria-label','Tên file PDF');let content=document.createElement('div');let desc=document.createElement('p');desc.textContent=items.length+' trang · '+(blob.size/1024).toFixed(1)+' KB. Chọn tải xuống hoặc chia sẻ để lưu vào Tệp trên iPhone.';content.append(desc,name);
 const filename=()=>((name.value.trim()||'MyPDF').replace(/[\\/:*?"<>|]/g,'_').replace(/\.pdf$/i,'')+'.pdf');
 const buttons=[{label:'Tải xuống',primary:true,action:()=>{const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename();document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Đã gửi yêu cầu tải PDF')}}];
 if(navigator.share&&navigator.canShare){buttons.unshift({label:'Chia sẻ / Lưu vào Tệp',action:()=>{const file=new File([blob],filename(),{type:'application/pdf'});if(!navigator.canShare({files:[file]})){toast('Thiết bị không hỗ trợ chia sẻ file; hãy tải xuống.');return false}navigator.share({files:[file],title:file.name}).catch(err=>{if(err.name!=='AbortError')toast('Không thể chia sẻ. Hãy dùng tải xuống.')});return false}})}
 modal('Xuất PDF',content,buttons);
 }catch(e){modal('Xuất PDF thất bại',e.message,[{label:'Đóng',primary:true}])}finally{setBusy(false)}}
$('export-all').onclick=()=>prepareExport(pages,'MyPDF-ket-qua.pdf');$('extract').onclick=()=>prepareExport(pages.filter(p=>selected.has(p.id)),'MyPDF-tach-trang.pdf');
document.querySelectorAll('.tool').forEach(b=>b.onclick=()=>{const a=b.dataset.action;if(a==='merge'){setView('pages');pick();return}if(!pages.length){if(a==='open')setView('reader');pick();return}if(a==='open')setView('reader');else{setView('pages');if(a==='split')toast('Chọn các trang cần tách rồi bấm Tách.')} if(view!=='reader')$('workspace').scrollIntoView({behavior:'smooth'})});
const workspace=$('workspace');workspace.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();workspace.classList.add('dragover')}};workspace.ondragleave=e=>{if(!workspace.contains(e.relatedTarget))workspace.classList.remove('dragover')};workspace.ondrop=e=>{workspace.classList.remove('dragover');if(e.dataTransfer.files.length){e.preventDefault();importFiles([...e.dataTransfer.files])}};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e});
$('install').onclick=()=>{if(installPrompt){installPrompt.prompt();return}const body=document.createElement('div');body.innerHTML='<p>Trên iPhone, mở địa chỉ app bằng Safari.</p><ol><li>Chạm nút Chia sẻ.</li><li>Chọn Thêm vào màn hình chính.</li><li>Bật Mở dưới dạng ứng dụng web nếu có, rồi chạm Thêm.</li></ol><p>Đợi trạng thái “Sẵn sàng offline” trước khi tắt mạng. File đang làm không tự lưu; hãy xuất PDF trước khi đóng.</p>';modal('Cài MyPDF',body,[{label:'Đã hiểu',primary:true}])};
if('serviceWorker' in navigator){navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{$('offline').textContent='✓ Sẵn sàng offline'}).catch(()=>{$('offline').textContent='Không thể bật offline'})}else $('offline').textContent='Offline cần HTTPS hoặc localhost';
window.addEventListener('beforeunload',e=>{if(pages.length){e.preventDefault();e.returnValue=''}});
render();setView('pages');
