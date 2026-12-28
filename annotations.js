import {getPageGeometry,fitRect,resizeAnnotation,rotateAnnotation,quarterTurn} from './annotation-core.js';
const makeCanvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.round(w)),height:Math.max(1,Math.round(h))});
function fromCanvas(canvas,label){
 return {dataUrl:canvas.toDataURL('image/png'),aspect:canvas.width/canvas.height,label};
}
function cropAlpha(canvas,padding=9){
 const ctx=canvas.getContext('2d',{willReadFrequently:true}),{width:w,height:h}=canvas,data=ctx.getImageData(0,0,w,h).data;
 let left=w,top=h,right=0,bottom=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>10){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
 if(left>right||top>bottom)return null;
 left=Math.max(0,left-padding);top=Math.max(0,top-padding);right=Math.min(w-1,right+padding);bottom=Math.min(h-1,bottom+padding);
 const out=makeCanvas(right-left+1,bottom-top+1);out.getContext('2d').drawImage(canvas,left,top,out.width,out.height,0,0,out.width,out.height);return out;
}
function textAsset(text,color,stamp=false,bold=false){
 const probe=makeCanvas(1,1),ctx=probe.getContext('2d');const font=(stamp||bold?'700 ':'400 ')+'64px -apple-system, BlinkMacSystemFont, Arial, sans-serif';ctx.font=font;
 const lines=[];for(const raw of text.split(/\r?\n/)){
  let line='';for(const char of raw){if(line&&ctx.measureText(line+char).width>1450){lines.push(line);line=char}else line+=char;}lines.push(line);
 }
 const padding=stamp?36:14,width=Math.max(50,...lines.map(l=>ctx.measureText(l).width))+2*padding,height=lines.length*82+padding*2;
 const canvas=makeCanvas(width,height),c=canvas.getContext('2d');c.font=font;c.fillStyle=color;c.textBaseline='middle';c.textAlign=stamp?'center':'left';
 if(stamp){c.strokeStyle=color;c.lineWidth=8;c.strokeRect(12,12,canvas.width-24,canvas.height-24)}
 lines.forEach((l,i)=>c.fillText(l,stamp?canvas.width/2:padding,padding+i*82+41));
 return fromCanvas(canvas,stamp?'Dấu chữ':'Chữ');
}
function makeField(label,element){
 const wrap=document.createElement('label');wrap.className='ann-form-field';const title=document.createElement('span');title.textContent=label;wrap.append(title,element);return wrap;
}
export function createAnnotationEditor({getPages,getSource,draw,modal,toast,onChange}){
 const $=id=>document.getElementById(id),root=$('annotation-editor'),stage=$('ann-stage'),objectLayer=$('ann-object-layer'),pdfLayer=$('ann-pdf-layer');
 let open=false,index=0,selected=null,version=0,serial=0,returnFocus=null,lastSignature=null,geometry=null,loading=false;
 const pages=()=>getPages(),current=()=>pages()[index];
 const annotations=()=>{const p=current();if(!p)return [];return p.annotations||(p.annotations=[])};
 const selectedAnnotation=()=>annotations().find(x=>x.id===selected);
 function setControls(){
  const count=pages().length,a=selectedAnnotation();$('ann-page-label').textContent='Trang '+(index+1)+' / '+count;$('ann-page-number').textContent=(index+1)+' / '+count;
  $('ann-prev').disabled=index===0;$('ann-next').disabled=index>=count-1;
  for(const k of ['ann-text','ann-sign','ann-stamp','ann-image'])$(k).disabled=loading;
  $('ann-options').hidden=!a;$('ann-selection-name').textContent=a?.label||'';
  if(a){$('ann-size').value=Math.round(a.w*100);$('ann-size-value').textContent=Math.round(a.w*100)+'%'}
  $('ann-tip').textContent=a?'Kéo để di chuyển. Dùng thanh kích thước hoặc xoay để chỉnh vị trí.':'Thêm nội dung, chạm để chọn và kéo đến vị trí mong muốn.';
 }
 function setItemStyle(el,a){
  el.style.left=a.x*100+'%';el.style.top=a.y*100+'%';el.style.width=a.w*100+'%';el.style.height=a.h*100+'%';
  const img=el.querySelector('img'),turn=quarterTurn(a.angle),aspect=geometry.width/geometry.height;
  img.style.width=(turn%180?a.h/(a.w*aspect)*100:100)+'%';img.style.height=(turn%180?a.w*aspect/a.h*100:100)+'%';img.style.transform='translate(-50%,-50%) rotate('+turn+'deg)';
 }
 function refreshSelection(){for(const el of objectLayer.children){const active=el.dataset.annId===selected;el.classList.toggle('selected',active);el.setAttribute('aria-pressed',String(active))}setControls()}
 function renderItems(){
  objectLayer.replaceChildren();
  for(const a of annotations()){
   const el=document.createElement('button');el.type='button';el.className='ann-object';el.dataset.annId=a.id;el.setAttribute('aria-label',a.label+' trên trang');const img=document.createElement('img');img.src=a.dataUrl;img.alt='';img.draggable=false;el.append(img);setItemStyle(el,a);
   let drag=null;
   el.onclick=e=>{e.stopPropagation();selected=a.id;refreshSelection()};
   el.onpointerdown=e=>{if(e.button!==0&&e.pointerType==='mouse')return;e.preventDefault();selected=a.id;refreshSelection();const r=stage.getBoundingClientRect();drag={startX:e.clientX,startY:e.clientY,x:a.x,y:a.y,w:r.width,h:r.height};el.setPointerCapture(e.pointerId)};
   el.onpointermove=e=>{if(!drag||!el.hasPointerCapture(e.pointerId))return;Object.assign(a,fitRect({x:drag.x+(e.clientX-drag.startX)/drag.w,y:drag.y+(e.clientY-drag.startY)/drag.h,w:a.w,h:a.h}));setItemStyle(el,a)};
   el.onpointerup=el.onpointercancel=()=>{drag=null};
   el.onkeydown=e=>{const d=e.shiftKey ? .02 : .004;let x=a.x,y=a.y;if(e.key==='ArrowLeft')x-=d;else if(e.key==='ArrowRight')x+=d;else if(e.key==='ArrowUp')y-=d;else if(e.key==='ArrowDown')y+=d;else return;e.preventDefault();Object.assign(a,fitRect({x,y,w:a.w,h:a.h}));setItemStyle(el,a)};
   objectLayer.append(el);
  }
  refreshSelection();
 }
 async function showPage(){
  const p=current();if(!p){close();return}selected=null;loading=true;geometry=getPageGeometry(p,getSource(p.source));
  const token=++version;stage.style.aspectRatio=geometry.width/geometry.height;stage.style.width='min(100%, 800px)';
  const holder=document.createElement('div');holder.className='ann-render-holder';holder.textContent='Đang tải trang…';pdfLayer.replaceChildren(holder);renderItems();setControls();
  $('ann-canvas-wrap').scrollTop=0;$('ann-canvas-wrap').scrollLeft=0;
  try{await draw(p,holder,Math.max(180,stage.clientWidth),false,false);if(token!==version)return;if(!holder.querySelector('canvas'))throw Error('Không thể xem trang');}
  catch(e){if(token===version){holder.textContent='Không xem được trang: '+e.message;toast('Trang PDF không thể hiển thị.');}}
  finally{if(token===version){loading=false;setControls();}}
 }
 function openEditor(pageIndex=0){
  if(!pages().length){toast('Hãy mở PDF trước khi ký hoặc chèn chữ.');return}
  if(!open)returnFocus=document.activeElement;
  open=true;index=Math.max(0,Math.min(pages().length-1,pageIndex));root.hidden=false;document.body.classList.add('annotation-open');showPage();
 }
 function close(){
  if(!open)return;open=false;version++;root.hidden=true;document.body.classList.remove('annotation-open');pdfLayer.replaceChildren();objectLayer.replaceChildren();selected=null;onChange();
  if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
 }
 function addAsset(asset){
  if(!open||!current()||loading)return;
  const base={id:'ann-'+Date.now()+'-'+(++serial),...asset,angle:0,x:.32,y:.53,w:.36,h:.1};
  const desired=asset.label==='Chữ ký' ? .35 : asset.label==='Dấu ảnh' ? .28 : .40;
  const a=resizeAnnotation(base,desired,geometry.width/geometry.height);annotations().push(a);selected=a.id;renderItems();
 }
 function textDialog(stamp=false){
  const wrap=document.createElement('div'),text=document.createElement('textarea'),color=document.createElement('input'),bold=document.createElement('input');
  text.rows=3;text.maxLength=300;text.placeholder=stamp?'VD: ĐÃ DUYỆT':'Nhập nội dung tiếng Việt…';text.value=stamp?'ĐÃ DUYỆT':'';color.type='color';color.value=stamp?'#c02626':'#111827';bold.type='checkbox';bold.checked=stamp;
  wrap.append(makeField(stamp?'Nội dung dấu':'Nội dung chữ',text),makeField('Màu',color));
  if(!stamp)wrap.append(makeField('In đậm',bold));
  modal(stamp?'Tạo dấu chữ':'Chèn chữ',wrap,[{label:'Hủy'},{label:'Thêm vào trang',primary:true,action:()=>{const content=text.value.trim();if(!content){toast('Hãy nhập nội dung.');return false}addAsset(textAsset(content,color.value,stamp,bold.checked));}}]);
 }
 function signDialog(){
  const wrap=document.createElement('div'),canvas=makeCanvas(900,300),ctx=canvas.getContext('2d'),color=document.createElement('input'),clear=document.createElement('button'),help=document.createElement('p');
  canvas.className='sign-pad';canvas.setAttribute('aria-label','Vùng vẽ chữ ký');color.type='color';color.value='#153b87';clear.type='button';clear.className='secondary';clear.textContent='Xóa nét';help.textContent='Dùng ngón tay hoặc chuột vẽ chữ ký. Đây là chữ ký hình ảnh, không phải chữ ký số.';
  let drawing=false,prev=null,pointer=null;
  function point(e){const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}}
  function segment(a,b){ctx.strokeStyle=color.value;ctx.lineWidth=6;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x+.01,b.y+.01);ctx.stroke()}
  canvas.onpointerdown=e=>{e.preventDefault();if(drawing)return;drawing=true;pointer=e.pointerId;canvas.setPointerCapture(pointer);prev=point(e);segment(prev,prev)};
  canvas.onpointermove=e=>{if(!drawing||e.pointerId!==pointer)return;e.preventDefault();const p=point(e);segment(prev,p);prev=p};
  canvas.onpointerup=canvas.onpointercancel=e=>{if(e.pointerId===pointer){drawing=false;prev=null;pointer=null}};
  clear.onclick=()=>ctx.clearRect(0,0,canvas.width,canvas.height);
  wrap.append(help,canvas,makeField('Màu nét ký',color),clear);
  const buttons=[{label:'Hủy'}];
  if(lastSignature)buttons.push({label:'Dùng lại chữ ký',action:()=>addAsset({...lastSignature})});
  buttons.push({label:'Thêm chữ ký',primary:true,action:()=>{const cropped=cropAlpha(canvas);if(!cropped){toast('Hãy vẽ chữ ký trước.');return false}lastSignature=fromCanvas(cropped,'Chữ ký');addAsset({...lastSignature});}});
  modal('Ký tên bằng tay',wrap,buttons);
 }
 async function imageAsset(file){
  if(!file)return;if(file.size>20*1024*1024){toast('Ảnh dấu quá 20 MB.');return}
  loading=true;setControls();const token=version;let bitmap,url;
  try{
   if(typeof createImageBitmap==='function'){try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'})}catch(e){}}
   let img=bitmap;if(!img){url=URL.createObjectURL(file);img=new Image();await new Promise((res,rej)=>{img.onload=res;img.onerror=()=>rej(Error('Ảnh không được hỗ trợ.'));img.src=url})}
   if(!open||token!==version)return;const w=img.width,h=img.height,scale=Math.min(1,1200/Math.max(w,h)),c=makeCanvas(w*scale,h*scale);c.getContext('2d').drawImage(img,0,0,c.width,c.height);loading=false;addAsset(fromCanvas(c,'Dấu ảnh'));
  }catch(e){toast('Không mở được ảnh dấu: '+e.message)}finally{bitmap?.close();if(url)URL.revokeObjectURL(url);if(token===version){loading=false;setControls()}}
 }
 $('ann-close').onclick=close;$('ann-done').onclick=close;$('ann-prev').onclick=()=>{if(index>0){index--;showPage()}};$('ann-next').onclick=()=>{if(index<pages().length-1){index++;showPage()}};
 $('ann-text').onclick=()=>textDialog(false);$('ann-stamp').onclick=()=>textDialog(true);$('ann-sign').onclick=signDialog;
 $('ann-image').onclick=()=>{$('ann-image-input').value='';$('ann-image-input').click()};$('ann-image-input').onchange=e=>imageAsset(e.target.files[0]);
 $('ann-size').oninput=e=>{const a=selectedAnnotation();if(!a)return;Object.assign(a,resizeAnnotation(a,Number(e.target.value)/100,geometry.width/geometry.height));const el=[...objectLayer.children].find(el=>el.dataset.annId===a.id);if(el)setItemStyle(el,a);$('ann-size-value').textContent=Math.round(a.w*100)+'%'};
 $('ann-size').onchange=setControls;
 $('ann-rotate').onclick=()=>{const a=selectedAnnotation();if(a){Object.assign(a,rotateAnnotation(a,geometry.width/geometry.height));renderItems()}};
 $('ann-delete').onclick=()=>{const i=annotations().findIndex(a=>a.id===selected);if(i>=0)annotations().splice(i,1);selected=null;renderItems()};
 objectLayer.onclick=e=>{if(e.target===objectLayer){selected=null;refreshSelection()}};
 window.addEventListener('keydown',e=>{if(open&&e.key==='Escape'&&!$('modal').open){e.stopImmediatePropagation();close()}},true);
 return {open:openEditor,close};
}
