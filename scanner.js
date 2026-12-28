import {detectDocument,validQuad,defaultCorners,rectify,makeScanPDF} from './scanner-core.js?v=110';

// The scan session owns its camera stream, image queue, and local Blob objects.
export function createScanner({PDFLib,onPDF,toast}){
 const $=id=>document.getElementById(id),root=$('scanner');
 const video=$('scan-video'),cameraFile=$('scan-camera-file'),galleryFile=$('scan-gallery-file'),stage=$('scan-crop-stage');
 const handles=[...stage.querySelectorAll('.crop-handle')];
 let scans=[],queue=[],source=null,corners=defaultCorners(),stream=null,timer=null,cameraGeneration=0,opened=false,screen='review',busy=false,previewURL=null,returnFocus=null,detectResult=null,cropRevision=0,transientPreview=null;
 const quality={small:{maxEdge:1200,jpeg:.72},standard:{maxEdge:1850,jpeg:.86},high:{maxEdge:2400,jpeg:.93}};
 const delay=()=>new Promise(resolve=>setTimeout(resolve,20));
 function makeCanvas(w,h){const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c}
 function asBlob(canvas,q){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Không tạo được ảnh JPEG.')),'image/jpeg',q))}
 function drawScaled(image,w,h,max=2600){if(!w||!h)throw Error('Ảnh không hợp lệ.');const scale=Math.min(1,max/Math.max(w,h),Math.sqrt(4200000/(w*h))),c=makeCanvas(w*scale,h*scale),ctx=c.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);return c}
 function analyze(canvas,max=360){const c=drawScaled(canvas,canvas.width,canvas.height,max),ctx=c.getContext('2d',{willReadFrequently:true});const data=ctx.getImageData(0,0,c.width,c.height);const result=detectDocument(data.data,c.width,c.height);c.width=0;c.height=0;return result}
 function updateCount(){ $('scan-count').textContent=scans.length+' trang';$('scan-finish').disabled=busy||!scans.length||screen!=='review';$('scan-empty').hidden=!!scans.length; }
 function updateBusy(value){
  busy=value;
  for(const id of ['scan-camera','scan-native','scan-gallery','scan-close','scan-skip','scan-auto','scan-full','scan-rotate-image','scan-test-crop','scan-add-page'])$(id).disabled=value;
  for(const h of handles)h.disabled=value;
  updateCount();
 }
 function stopCamera(){
  cameraGeneration++;clearInterval(timer);timer=null;
  if(stream){for(const track of stream.getTracks())track.stop();stream=null}
  video.pause();video.srcObject=null;$('scan-snap').disabled=true;$('scan-live-polygon').setAttribute('points','');
 }
 function clearPreview(){
  cropRevision++;if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null}
  transientPreview=null;$('scan-result-preview').hidden=true;$('scan-result-img').removeAttribute('src');
 }
 function releaseSource(){
  clearPreview();if(source){source.width=0;source.height=0;source=null}
  $('scan-preview').replaceChildren();
 }
 function show(which){
  screen=which;for(const key of ['review','live','edit'])$('scan-'+key).hidden=key!==which;
  if(which!=='live')stopCamera();updateCount();
  if(which==='review')renderScans();root.querySelector('#scan-'+which)?.scrollTo(0,0);
 }
 function setMessage(msg){$('scan-message').textContent=msg}
 function open(){
  if(opened)return;opened=true;returnFocus=document.activeElement;root.hidden=false;document.body.classList.add('scanner-open');show('review');$('scan-close').focus({preventScroll:true});
 }
 function discard(){
  stopCamera();releaseSource();for(const s of scans)URL.revokeObjectURL(s.url);scans=[];queue=[];opened=false;busy=false;root.hidden=true;document.body.classList.remove('scanner-open');updateBusy(false);
  if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
 }
 function close(){
  if(busy)return;
  if(source||queue.length||scans.length){if(!window.confirm('Đóng phiên scan? Các ảnh chưa lưu sẽ bị bỏ khỏi phiên làm việc.'))return;}
  discard();
 }
 function nativePick(){
  stopCamera();show('review');cameraFile.value='';cameraFile.click();
 }
 async function startCamera(){
  if(busy||!opened)return;show('live');$('scan-live-status').textContent='Đang mở camera…';
  const generation=++cameraGeneration;
  if(!navigator.mediaDevices?.getUserMedia){$('scan-live-status').textContent='Camera trực tiếp không khả dụng. Hãy dùng camera hệ thống.';return}
  try{
   const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}}});
   if(!opened||screen!=='live'||generation!==cameraGeneration||document.hidden){media.getTracks().forEach(t=>t.stop());if(opened&&screen==='live'&&generation===cameraGeneration){show('review');setMessage('Camera đã dừng khi ứng dụng chuyển nền.')}return}
   stream=media;video.srcObject=media;await video.play();
   if(generation!==cameraGeneration)return;
   $('scan-snap').disabled=false;$('scan-live-status').textContent='Đặt giấy đủ sáng và thấy rõ bốn góc, sau đó bấm chụp.';
   // Low-resolution live analysis at about 2 fps, then a separate sharper still analysis.
   timer=setInterval(()=>{
    if(!video.videoWidth||!video.videoHeight||!opened||screen!=='live')return;
    try{
     const c=drawScaled(video,video.videoWidth,video.videoHeight,280),ctx=c.getContext('2d',{willReadFrequently:true}),pixels=ctx.getImageData(0,0,c.width,c.height);
     const d=detectDocument(pixels.data,c.width,c.height);
     $('scan-live-outline').setAttribute('viewBox','0 0 '+c.width+' '+c.height);
     $('scan-live-polygon').setAttribute('points',d?d.corners.map(p=>p.x*c.width+','+p.y*c.height).join(' '):'');
     $('scan-live-status').textContent=d?'Đã thấy mép giấy. Giữ máy ổn định và bấm chụp.':'Chưa thấy rõ mép giấy. Bạn vẫn có thể chụp và chỉnh tay.';
     c.width=0;c.height=0;
    }catch(e){$('scan-live-status').textContent='Bấm chụp để nhận diện mép trên ảnh.'}
   },550);
  }catch(e){
   if(generation!==cameraGeneration)return;
   stopCamera();$('scan-live-status').textContent='Không mở được camera trực tiếp. Hãy cấp quyền hoặc dùng camera hệ thống.';
  }
 }
 function updateOutline(){
  const points=corners.map(p=>p.x*1000+','+p.y*1000).join(' ');
  $('scan-crop-polygon').setAttribute('points',points);
  $('scan-shade').setAttribute('d','M0 0H1000V1000H0Z M'+corners.map(p=>p.x*1000+' '+p.y*1000).join('L')+'Z');
  handles.forEach((h,i)=>{h.style.left=corners[i].x*100+'%';h.style.top=corners[i].y*100+'%'});
  const ok=validQuad(corners);$('scan-add-page').disabled=busy||!ok;$('scan-test-crop').disabled=busy||!ok;
  $('scan-crop-polygon').setAttribute('stroke',ok?'#43f6a1':'#ff5252');
 }
 function autoCorners(){
  if(!source||busy)return;
  clearPreview();
  try{detectResult=analyze(source);corners=detectResult?.corners||defaultCorners()}catch(e){detectResult=null;corners=defaultCorners()}
  $('scan-detect-status').textContent=detectResult?'Đã nhận diện mép giấy. Kiểm tra và chỉnh các góc nếu cần.':'Chưa nhận diện chắc chắn. Kéo bốn điểm tròn tới góc giấy.';
  updateOutline();
 }
 function presentSource(c){
  releaseSource();source=c;const ratio=c.width/c.height;
  stage.style.aspectRatio=ratio;stage.style.width='min(100%, '+Math.max(16,ratio*52)+'dvh)';
  $('scan-preview').replaceChildren(source);$('scan-filter').value='color';show('edit');autoCorners();
  $('scan-queue-status').textContent=queue.length?'Còn '+queue.length+' ảnh trong danh sách chờ.':'';
 }
 async function decodeFile(file){
  if(file.size>50*1024*1024)throw Error('Ảnh vượt 50 MB.');
  // createImageBitmap with EXIF orientation; HTML Image is the Safari fallback.
  if(typeof createImageBitmap==='function'){
   let bitmap;try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});return drawScaled(bitmap,bitmap.width,bitmap.height)}catch(e){}finally{bitmap?.close()}
  }
  const url=URL.createObjectURL(file);
  try{const img=new Image();await new Promise((res,rej)=>{img.onload=res;img.onerror=()=>rej(Error('Không mở được ảnh. Hãy thử JPG hoặc PNG.'));img.src=url});return drawScaled(img,img.naturalWidth,img.naturalHeight)}finally{URL.revokeObjectURL(url)}
 }
 async function nextImage(){
  if(!opened)return;
  if(!queue.length){show('review');return}
  updateBusy(true);const f=queue.shift();
  try{const c=await decodeFile(f);if(!opened){c.width=c.height=0;return}updateBusy(false);presentSource(c)}
  catch(e){updateBusy(false);toast(f.name+': '+e.message);nextImage()}
 }
 async function enqueue(files){
  if(!opened||busy||!files.length)return;
  stopCamera();queue.push(...files);await nextImage();
 }
 function moveCorner(index,x,y){
  if(!source||busy)return;
  corners[index]={x:Math.max(0,Math.min(1,x)),y:Math.max(0,Math.min(1,y))};clearPreview();updateOutline();
 }
 for(const [i,h] of handles.entries()){
  h.addEventListener('pointerdown',e=>{if(busy)return;h.setPointerCapture(e.pointerId);e.preventDefault()});
  h.addEventListener('pointermove',e=>{if(!h.hasPointerCapture(e.pointerId))return;const r=stage.getBoundingClientRect();moveCorner(i,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)});
  h.addEventListener('keydown',e=>{const d=e.shiftKey ? .025 : .005;let {x,y}=corners[i];if(e.key==='ArrowLeft')x-=d;else if(e.key==='ArrowRight')x+=d;else if(e.key==='ArrowUp')y-=d;else if(e.key==='ArrowDown')y+=d;else return;e.preventDefault();moveCorner(i,x,y)});
 }
 function rotateCanvas(c){const next=makeCanvas(c.height,c.width),ctx=next.getContext('2d');ctx.translate(next.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(c,0,0);return next}
 async function getCropped(preview=false){
  if(!source||!validQuad(corners))throw Error('Hãy chỉnh lại bốn góc giấy.');
  const opts=quality[$('scan-quality').value]||quality.standard,filter=$('scan-filter').value;
  const input=source.getContext('2d',{willReadFrequently:true}).getImageData(0,0,source.width,source.height);
  const result=rectify(input.data,input.width,input.height,corners,{maxEdge:preview?850:opts.maxEdge,filter});
  const c=makeCanvas(result.width,result.height),ctx=c.getContext('2d');ctx.putImageData(new ImageData(result.data,result.width,result.height),0,0);
  try{const blob=await asBlob(c,opts.jpeg);return {blob,width:result.width,height:result.height}}finally{c.width=c.height=0}
 }
 async function previewCrop(){
  if(busy)return;updateBusy(true);clearPreview();try{await delay();const result=await getCropped(true);previewURL=URL.createObjectURL(result.blob);$('scan-result-img').src=previewURL;$('scan-result-preview').hidden=false;$('scan-result-preview').scrollIntoView({behavior:'smooth',block:'nearest'});}
  catch(e){toast(e.message)}finally{updateBusy(false);updateOutline()}
 }
 async function addPage(){
  if(busy)return;updateBusy(true);
  try{await delay();const result=await getCropped();result.url=URL.createObjectURL(result.blob);scans.push(result);releaseSource();setMessage('Đã lưu '+scans.length+' trang. Có thể chụp thêm hoặc tạo PDF.');updateBusy(false);await nextImage()}
  catch(e){toast('Lỗi xử lý ảnh: '+e.message);updateBusy(false);updateOutline()}
 }
 function button(label,aria,fn,disabled=false){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.setAttribute('aria-label',aria);b.disabled=disabled;b.onclick=fn;return b}
 function renderScans(){
  const list=$('scan-pages');list.replaceChildren();updateCount();
  scans.forEach((s,i)=>{
   const card=document.createElement('article');card.className='scan-card';
   const img=document.createElement('img');img.src=s.url;img.alt='Trang scan '+(i+1);img.loading='lazy';
   const name=document.createElement('div');name.className='scan-card-info';name.textContent='Trang '+(i+1)+' · '+Math.round(s.blob.size/1024)+' KB';
   const actions=document.createElement('div');actions.className='scan-card-actions';
   actions.append(button('↑','Đưa trang lên trước',()=>{if(busy||!i)return;[scans[i-1],scans[i]]=[scans[i],scans[i-1]];renderScans()},i===0||busy),button('↓','Đưa trang ra sau',()=>{if(busy||i===scans.length-1)return;[scans[i+1],scans[i]]=[scans[i],scans[i+1]];renderScans()},i===scans.length-1||busy),button('↻','Xoay trang 90 độ',()=>rotateScan(i),busy),button('×','Xóa trang scan',()=>{if(busy)return;URL.revokeObjectURL(s.url);scans.splice(i,1);renderScans()},busy));
   card.append(img,name,actions);list.append(card);
  });
 }
 async function rotateScan(index){
  if(busy)return;updateBusy(true);renderScans();let sourceCanvas,rotated;
  try{const s=scans[index];sourceCanvas=await decodeFile(new File([s.blob],'scan.jpg',{type:'image/jpeg'}));rotated=rotateCanvas(sourceCanvas);const blob=await asBlob(rotated,(quality[$('scan-quality').value]||quality.standard).jpeg);URL.revokeObjectURL(s.url);scans[index]={blob,url:URL.createObjectURL(blob),width:rotated.width,height:rotated.height}}
  catch(e){toast(e.message)}finally{if(sourceCanvas)sourceCanvas.width=sourceCanvas.height=0;if(rotated)rotated.width=rotated.height=0;updateBusy(false);renderScans()}
 }
 async function finish(){
  if(busy||!scans.length||screen!=='review')return;
  updateBusy(true);renderScans();setMessage('Đang tạo PDF…');
  try{await delay();const bytes=await makeScanPDF(scans,PDFLib,{paper:$('scan-paper').value});const name='MyPDF-scan-'+new Date().toISOString().slice(0,10)+'.pdf';const file=new File([bytes],name,{type:'application/pdf'});setMessage('PDF đã sẵn sàng. Bạn có thể lưu hoặc mở trong MyPDF.');onPDF(file,scans.length,discard)}
  catch(e){setMessage('Không tạo được PDF: '+e.message)}finally{updateBusy(false);renderScans()}
 }
 $('scan-close').onclick=close;$('scan-camera').onclick=startCamera;$('scan-native').onclick=nativePick;$('scan-live-native').onclick=nativePick;$('scan-gallery').onclick=()=>{galleryFile.value='';galleryFile.click()};
 $('scan-back-camera').onclick=()=>show('review');$('scan-snap').onclick=()=>{if(!video.videoWidth||busy)return;const c=drawScaled(video,video.videoWidth,video.videoHeight);presentSource(c)};
 cameraFile.onchange=()=>enqueue([...cameraFile.files]);galleryFile.onchange=()=>enqueue([...galleryFile.files]);
 $('scan-auto').onclick=autoCorners;$('scan-full').onclick=()=>{corners=[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];clearPreview();updateOutline()};
 $('scan-rotate-image').onclick=()=>{if(!source||busy)return;const c=rotateCanvas(source);source.width=source.height=0;source=c;const ratio=c.width/c.height;stage.style.aspectRatio=ratio;stage.style.width='min(100%, '+Math.max(16,ratio*52)+'dvh)';$('scan-preview').replaceChildren(source);autoCorners()};
 $('scan-skip').onclick=()=>{if(busy)return;releaseSource();nextImage()};$('scan-test-crop').onclick=previewCrop;$('scan-add-page').onclick=addPage;$('scan-finish').onclick=finish;
 $('scan-filter').onchange=clearPreview;$('scan-quality').onchange=clearPreview;
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream){stopCamera();if(opened&&screen==='live'){show('review');setMessage('Camera đã dừng khi ứng dụng chuyển nền.')}}});
 window.addEventListener('pagehide',stopCamera);
 window.addEventListener('beforeunload',e=>{if(opened&&(scans.length||source||queue.length)){e.preventDefault();e.returnValue=''}});
 return {open,close,discard};
}
