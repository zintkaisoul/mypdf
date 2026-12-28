import {PRESETS,checkAbort,fitSize,compressImages,compressRaster} from './compress-core.js?v=130';
const $=id=>document.getElementById(id);
const size=n=>n>=1048576?(n/1048576).toFixed(2)+' MB':(n/1024).toFixed(1)+' KB';
async function jpegBytes(canvas,quality){
 const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Không thể mã hóa ảnh.')),'image/jpeg',quality));
 return new Uint8Array(await blob.arrayBuffer());
}
async function reencode(bytes,preset){
 const blob=new Blob([bytes],{type:'image/jpeg'});let image,url,canvas;
 try{
  if(typeof createImageBitmap==='function')try{image=await createImageBitmap(blob,{imageOrientation:'none'})}catch{}
  if(!image){url=URL.createObjectURL(blob);image=new Image();await new Promise((res,rej)=>{image.onload=res;image.onerror=rej;image.src=url})}
  const {width,height}=fitSize(image.naturalWidth||image.width,image.naturalHeight||image.height,preset.edge);
  canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);
  return {bytes:await jpegBytes(canvas,preset.quality),width,height};
 }finally{image?.close?.();if(url)URL.revokeObjectURL(url);if(canvas)canvas.width=canvas.height=1}
}
async function renderJpeg(page,viewport,quality,signal){
 const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
 const ctx=canvas.getContext('2d',{alpha:false});
 try{
  const task=page.render({canvas,canvasContext:ctx,viewport,background:'#ffffff'});
  const abort=()=>task.cancel();signal?.addEventListener('abort',abort,{once:true});
  try{await task.promise;checkAbort(signal);return await jpegBytes(canvas,quality)}finally{signal?.removeEventListener('abort',abort)}
 }finally{canvas.width=canvas.height=1}
}
export function createCompressor({PDFLib,pdfjs,getWorkspace,hasWorkspace,onPDF,toast}){
 const panel=$('compress-panel'),file=$('compress-file'),workspace=$('compress-workspace'),start=$('compress-start'),cancel=$('compress-cancel'),done=$('compress-output'),close=$('compress-close'),status=$('compress-status'),bar=$('compress-progress');
 let input=null,output=null,controller=null,working=false,token=0,loading=false;
 function controls(){start.disabled=working||loading||!input;file.disabled=working;workspace.disabled=working||!hasWorkspace();close.disabled=working;cancel.hidden=!working;done.disabled=working||!output;panel.querySelectorAll('input[type=radio]').forEach(x=>x.disabled=working);}
 function clearResult(){output=null;$('compress-result').hidden=true;bar.hidden=true;status.textContent='';controls()}
 function select(source){input=source;clearResult();$('compress-source').textContent=source?source.name+' · '+size(source.bytes.length)+(source.edited?' · bản từ phiên chỉnh sửa':''):'Chưa chọn PDF';}
 function hide(){token++;loading=false;panel.hidden=true;document.body.classList.remove('compress-open');file.value='';select(null)}
 async function chooseWorkspace(){const generation=++token;loading=true;select(null);status.textContent='Đang tạo bản PDF từ phiên làm việc…';try{const s=await getWorkspace();if(generation===token)select(s)}catch(e){if(generation===token)status.textContent='Không thể lấy PDF: '+e.message}finally{if(generation===token){loading=false;controls()}}}
 function open(){panel.hidden=false;document.body.classList.add('compress-open');file.value='';$('compress-preserve').checked=true;$('compress-balanced').checked=true;select(null);updateMode();close.focus();if(hasWorkspace())chooseWorkspace();}
 function updateMode(){$('compress-raster-warning').hidden=!$('compress-raster').checked;clearResult()}
 panel.querySelectorAll('input[type=radio]').forEach(x=>x.onchange=updateMode);
 file.onchange=async()=>{const f=file.files?.[0];if(!f)return;const generation=++token;loading=true;select(null);status.textContent='Đang mở tệp…';try{if(f.size>150*1024*1024)throw new Error('File quá 150 MB. Hãy chia nhỏ trước.');const bytes=new Uint8Array(await f.arrayBuffer());if(generation===token)select({name:f.name,bytes})}catch(e){if(generation===token)status.textContent='Không thể đọc tệp: '+(e.message||'Lỗi không xác định')}finally{if(generation===token){loading=false;controls()}}};
 workspace.onclick=chooseWorkspace;close.onclick=hide;cancel.onclick=()=>{controller?.abort();status.textContent='Đang dừng…';};
 start.onclick=async()=>{
  if(working||!input)return;
  clearResult();working=true;controller=new AbortController();controls();bar.hidden=false;bar.value=0;
  const signal=controller.signal,preset=PRESETS[panel.querySelector('input[name=compress-level]:checked').value];
  const progress=(n,total,label)=>{bar.value=total?Math.min(98,n/total*95):5;status.textContent=label;};
  try{
   const options={signal,progress};
   const r=$('compress-raster').checked?await compressRaster(input.bytes,PDFLib,preset,async bytes=>pdfjs.getDocument({data:bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise,renderJpeg,options):await compressImages(input.bytes,PDFLib,preset,reencode,options);
   checkAbort(signal);output=r;bar.value=100;$('compress-before').textContent=size(r.before);$('compress-after').textContent=size(r.after);$('compress-saving').textContent=r.changed?'Giảm '+((1-r.after/r.before)*100).toFixed(1)+'%':'0% · giữ nguyên bản';
   $('compress-result-detail').textContent=!r.changed?'Không tạo được bản nhỏ hơn. File xuất sẽ giữ nguyên đầu vào.':r.mode==='raster'?'Đã chuyển '+r.pages+' trang thành ảnh. Không còn lớp văn bản có thể tìm kiếm.':'Đã tối ưu '+r.replaced+' ảnh JPEG; '+r.skipped+' ảnh bỏ qua. Giữ nguyên các đối tượng văn bản.';
   $('compress-result').hidden=false;status.textContent='Hoàn tất.';
  }catch(e){status.textContent=signal.aborted?'Đã hủy. File đầu vào vẫn nguyên vẹn.':'Không thể nén: '+(e.message||'Lỗi không xác định');bar.hidden=true;}
  finally{working=false;controller=null;controls()}
 };
 done.onclick=()=>{if(!output||!input)return;const name=input.name.replace(/\.pdf$/i,'')+(output.changed?'-nen':'-goc')+'.pdf';onPDF(new File([output.bytes],name,{type:'application/pdf'}),output.pages);};
 controls();return {open,hide};
}
