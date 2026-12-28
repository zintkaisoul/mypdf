import {IMAGE_QUALITY,PDF_RESOLUTION,MAX_PAGES,checkAbort,pageRange,imageDimensions,baseName,pdfToImages,imagesToPDF,makeImageZip} from './converter-core.js?v=150';
const $=id=>document.getElementById(id);
const size=n=>n>=1048576?(n/1048576).toFixed(2)+' MB':(n/1024).toFixed(0)+' KB';
function canvasBlob(canvas,mime,quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b&&b.type===mime?resolve(b):reject(new Error('Không thể xuất ảnh '+mime+'.')),mime,quality))}
async function renderPage(page,viewport,format,quality,signal){
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
 let task;const cancel=()=>task?.cancel();
 try{
  const ctx=canvas.getContext('2d',{alpha:false});task=page.render({canvas,canvasContext:ctx,viewport,background:'#fff'});
  signal?.addEventListener('abort',cancel,{once:true});checkAbort(signal);await task.promise;checkAbort(signal);
  return await canvasBlob(canvas,format==='png'?'image/png':'image/jpeg',quality);
 }finally{signal?.removeEventListener('abort',cancel);canvas.width=canvas.height=1}
}
async function decodeImage(file,preset,signal){
 const url=URL.createObjectURL(file);let canvas,image;
 try{
  image=new Image();await new Promise((res,rej)=>{image.onload=res;image.onerror=()=>rej(new Error('Không đọc được ảnh “'+file.name+'”. Thử chuyển sang JPG hoặc PNG trước.'));image.src=url});
  checkAbort(signal);const {width,height}=imageDimensions(image.naturalWidth,image.naturalHeight,preset.edge,preset.pixels);
  canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);
  const b=await canvasBlob(canvas,'image/jpeg',preset.quality);checkAbort(signal);return {bytes:new Uint8Array(await b.arrayBuffer())};
 }finally{URL.revokeObjectURL(url);if(image)image.src='';if(canvas)canvas.width=canvas.height=1}
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
async function share(blob,name,toast){
 try{const f=new File([blob],name,{type:blob.type});if(!navigator.share||!navigator.canShare?.({files:[f]})){download(blob,name);toast('Thiết bị không hỗ trợ chia sẻ file. Đã gửi yêu cầu tải xuống.');return}await navigator.share({files:[f],title:name})}catch(e){if(e.name!=='AbortError')toast('Không thể chia sẻ. Hãy thử tải xuống.')}
}
export function createConverter({PDFLib,pdfjs,hasWorkspace,getWorkspace,onPDF,toast}){
 const panel=$('convert-panel'),pdfFile=$('convert-pdf-file'),imagesFile=$('convert-image-file'),workspace=$('convert-workspace'),start=$('convert-start'),stop=$('convert-cancel'),bar=$('convert-progress'),status=$('convert-status');
 let source=null,pdfDoc=null,files=[],mode='pdf',busy=false,loading=false,token=0,controller=null,outputs=[],pdfResult=null,zip=null,zipName='';
 function controls(){
  start.disabled=busy||loading||(mode==='pdf'?!pdfDoc:!files.length);
  $('convert-close').disabled=busy;$('convert-tab-pdf').disabled=busy;$('convert-tab-images').disabled=busy;pdfFile.disabled=busy;imagesFile.disabled=busy;workspace.disabled=busy||!hasWorkspace();stop.hidden=!busy;
  panel.querySelectorAll('.convert-settings input,.convert-settings select,.convert-file-list button').forEach(el=>el.disabled=busy||el.dataset.boundary==='true');
  $('convert-save-all').disabled=busy||!outputs.length;$('convert-share-all').disabled=busy||!outputs.length;$('convert-export-pdf').disabled=busy||!pdfResult;
  $('convert-results').querySelectorAll('.convert-result-item button').forEach(b=>b.disabled=busy);
 }
 function clearResult(){outputs=[];pdfResult=null;zip=null;zipName='';$('convert-results').hidden=true;$('convert-pdf-result').hidden=true;$('convert-result-list').replaceChildren();bar.hidden=true;controls()}
 function clearPDF(){const old=pdfDoc;pdfDoc=null;source=null;$('convert-source').textContent='Chưa chọn PDF';$('convert-range').value='';$('convert-range').placeholder='Ví dụ: 1, 3-5';old?.destroy().catch(()=>{});}
 function updateMode(next){if(mode!==next){token++;loading=false;clearPDF();files=[];pdfFile.value='';imagesFile.value='';renderList()}mode=next;
  $('convert-tab-pdf').setAttribute('aria-pressed',String(mode==='pdf'));$('convert-tab-images').setAttribute('aria-pressed',String(mode==='images'));
  $('convert-pdf-options').hidden=mode!=='pdf';$('convert-image-options').hidden=mode!=='images';clearResult();status.textContent='';controls();
 }
 function open(){panel.hidden=false;document.body.classList.add('convert-open');mode='pdf';updateMode('pdf');clearPDF();files=[];renderList();pdfFile.value='';imagesFile.value='';$('convert-format').value='jpg';$('convert-resolution').value='balanced';$('convert-paper').value='auto';$('convert-margin').value='8';$('convert-quality').value='balanced';$('convert-close').focus();controls();if(hasWorkspace())choosePDF(true)}
 function hide(){token++;loading=false;clearPDF();files=[];renderList();pdfFile.value='';imagesFile.value='';clearResult();panel.hidden=true;document.body.classList.remove('convert-open');status.textContent=''}
 async function choosePDF(fromWorkspace=false,file=null){
  const id=++token;loading=true;clearPDF();clearResult();status.textContent='Đang mở PDF…';controls();
  let doc;
  try{
   let s;
   if(fromWorkspace)s=await getWorkspace();else{if(!file)return;if(file.size>150*1024*1024)throw new Error('PDF quá 150 MB. Hãy chia nhỏ trước.');s={name:file.name,bytes:new Uint8Array(await file.arrayBuffer())}}
   if(id!==token)return;
   if(s.bytes.length>150*1024*1024)throw new Error('PDF quá 150 MB. Hãy chia nhỏ trước.');
   doc=await pdfjs.getDocument({data:s.bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise;
   if(id!==token){await doc.destroy();return}
   pdfDoc=doc;source=s;$('convert-source').textContent=s.name+' · '+doc.numPages+' trang · '+size(s.bytes.length);
   $('convert-range').placeholder='Để trống: tất cả '+doc.numPages+' trang';status.textContent='';
  }catch(e){if(doc&&doc!==pdfDoc)await doc.destroy().catch(()=>{});if(id===token)status.textContent='Không thể mở PDF: '+(e.message||e)}
  finally{if(id===token){loading=false;controls()}}
 }
 function renderList(){
  const list=$('convert-file-list');list.replaceChildren();$('convert-image-count').textContent=files.length?files.length+' ảnh · '+size(files.reduce((a,f)=>a+f.size,0)):'Chưa chọn ảnh';
  for(const [i,f] of files.entries()){
   const li=document.createElement('li'),label=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small'),actions=document.createElement('div');li.className='convert-file-item';label.className='convert-file-name';title.textContent=f.name;sub.textContent=size(f.size);label.append(title,sub);actions.className='convert-file-actions';
   for(const [txt,aria,d,disabled] of [['↑','Đưa ảnh lên',-1,i===0],['↓','Đưa ảnh xuống',1,i===files.length-1],['×','Xóa ảnh',0,false]]){
    const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=txt;b.setAttribute('aria-label',aria+' '+f.name);b.dataset.boundary=String(disabled);b.onclick=()=>{if(busy)return;if(!d)files.splice(i,1);else [files[i],files[i+d]]=[files[i+d],files[i]];clearResult();renderList()};actions.append(b)
   }
   li.append(label,actions);list.append(li)
  }
  controls()
 }
 pdfFile.onchange=()=>{const f=pdfFile.files?.[0];if(f)choosePDF(false,f);pdfFile.value=''};
 workspace.onclick=()=>choosePDF(true);
 imagesFile.onchange=()=>{const incoming=[...(imagesFile.files||[])];imagesFile.value='';if(!incoming.length)return;
  if(files.length+incoming.length>MAX_PAGES){status.textContent='Tối đa '+MAX_PAGES+' ảnh/lần. Bạn hãy chọn ít ảnh hơn.';return}
  if(incoming.some(f=>f.size>40*1024*1024)){status.textContent='Mỗi ảnh tối đa 40 MB.';return}
  if([...files,...incoming].reduce((a,f)=>a+f.size,0)>150*1024*1024){status.textContent='Tổng ảnh đầu vào tối đa 150 MB.';return}
  files.push(...incoming);clearResult();renderList();status.textContent='';
 };
 $('convert-close').onclick=hide;$('convert-tab-pdf').onclick=()=>updateMode('pdf');$('convert-tab-images').onclick=()=>updateMode('images');
 panel.querySelectorAll('.convert-settings input,.convert-settings select').forEach(e=>e.addEventListener('change',()=>{clearResult();status.textContent=''}));
 stop.onclick=()=>{controller?.abort();status.textContent='Đang dừng…'};
 start.onclick=async()=>{
  if(busy||loading)return;clearResult();busy=true;controller=new AbortController();const signal=controller.signal;controls();bar.hidden=false;bar.value=0;
  const progress=(n,total,label)=>{status.textContent=label;bar.value=total?Math.min(98,n/total*95):0};
  try{
   if(mode==='pdf'){
    const pages=pageRange($('convert-range').value,pdfDoc.numPages),format=$('convert-format').value,res=$('convert-resolution').value;
    outputs=await pdfToImages(pdfDoc,source.name,pages,{format,dpi:PDF_RESOLUTION[res],quality:IMAGE_QUALITY[res].quality,render:renderPage,signal,progress});
    checkAbort(signal);if(outputs.length>1){zip=await makeImageZip(outputs,{signal,progress:(n,t,label)=>{bar.value=90+8*n/t;status.textContent=label}});zipName=baseName(source.name)+'-anh.zip'}checkAbort(signal);$('convert-result-summary').textContent=outputs.length+' ảnh · '+size(outputs.reduce((a,o)=>a+o.blob.size,0));const list=$('convert-result-list');list.replaceChildren();
    for(const o of outputs){const row=document.createElement('div'),text=document.createElement('div'),title=document.createElement('strong'),desc=document.createElement('small'),b=document.createElement('button');row.className='convert-result-item';title.textContent=o.name;desc.textContent=o.width+' × '+o.height+' px · '+size(o.blob.size);text.append(title,desc);b.textContent='Tải';b.className='secondary';b.onclick=()=>download(o.blob,o.name);const actions=document.createElement('div'),shareButton=document.createElement('button');actions.className='convert-result-actions';shareButton.className='secondary';shareButton.textContent='Chia sẻ';shareButton.onclick=()=>share(o.blob,o.name,toast);actions.append(b,shareButton);row.append(text,actions);list.append(row)}
    $('convert-save-all').textContent=outputs.length===1?'Tải ảnh':'Tải tất cả (ZIP)';$('convert-share-all').textContent=outputs.length===1?'Chia sẻ ảnh':'Chia sẻ ZIP';$('convert-results').hidden=false;
   }else{
    const r=await imagesToPDF(files,PDFLib,{paper:$('convert-paper').value,margin:Number($('convert-margin').value),quality:IMAGE_QUALITY[$('convert-quality').value],decode:decodeImage,signal,progress});
    pdfResult=r;$('convert-pdf-summary').textContent=r.pages+' trang · '+size(r.bytes.length);$('convert-pdf-result').hidden=false;
   }
   checkAbort(signal);bar.value=100;status.textContent='Hoàn tất.';
  }catch(e){clearResult();status.textContent=signal.aborted?'Đã hủy. File gốc vẫn nguyên vẹn.':'Không thể chuyển đổi: '+(e.message||String(e));}
  finally{controller=null;busy=false;controls()}
 };
 async function saveAll(sharing){
  if(!outputs.length||busy)return;
  if(outputs.length===1){const o=outputs[0];if(sharing)await share(o.blob,o.name,toast);else download(o.blob,o.name);return}
  // ZIP creation may outlive a browser's user activation; use a second click to share/download.
  if(zip){if(sharing)await share(zip,zipName,toast);else download(zip,zipName);return}
  busy=true;controller=new AbortController();controls();bar.hidden=false;bar.value=0;
  try{zip=await makeImageZip(outputs,{signal:controller.signal,progress:(n,t,label)=>{bar.value=n/t*95;status.textContent=label}});zipName=baseName(source.name)+'-anh.zip';bar.value=100;status.textContent='Đã tạo ZIP. Chạm lại nút tải hoặc chia sẻ để lưu.';$('convert-save-all').textContent='Tải ZIP';$('convert-share-all').textContent='Chia sẻ ZIP';}
  catch(e){zip=null;status.textContent=controller.signal.aborted?'Đã hủy tạo ZIP.':'Không tạo được ZIP: '+(e.message||e)}
  finally{controller=null;busy=false;controls()}
 }
 $('convert-save-all').onclick=()=>saveAll(false);$('convert-share-all').onclick=()=>saveAll(true);
 $('convert-export-pdf').onclick=()=>{if(pdfResult)onPDF(new File([pdfResult.bytes],'MyPDF-tu-anh.pdf',{type:'application/pdf'}),pdfResult.pages)};
 controls();return {open,hide};
}
