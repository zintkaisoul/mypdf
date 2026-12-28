import {OCRWorker,renderSize,appendOCRPage,formatText} from './ocr-core.js?v=140';
const $=id=>document.getElementById(id),BASE=new URL('./vendor/ocr/',import.meta.url);
const abortCheck=signal=>{if(signal.aborted)throw new DOMException('Đã hủy OCR','AbortError')};
function modelDB(action,value){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('MyPDF-OCR-models',1);
  request.onupgradeneeded=()=>{request.result.createObjectStore('models')};
  request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Kho mô hình đang bận.'));
  request.onsuccess=()=>{const db=request.result;try{const tx=db.transaction('models',action==='get'?'readonly':'readwrite'),store=tx.objectStore('models'),q=action==='get'?store.get('vie'):action==='delete'?store.delete('vie'):store.put(value,'vie');let result;
    q.onsuccess=()=>{result=q.result};tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||q.error||new Error('Lỗi bộ nhớ'))};
   }catch(e){db.close();reject(e)}};
 });
}
function toPNG(canvas){return new Promise((resolve,reject)=>canvas.toBlob(async b=>{if(!b){reject(new Error('Không thể mã hóa ảnh.'));return}try{resolve(new Uint8Array(await b.arrayBuffer()))}catch(e){reject(e)}},'image/png'))}
async function imageInput(file,signal){
 const url=URL.createObjectURL(file);let canvas;
 try{
  const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('Không đọc được ảnh '+file.name+' (hãy thử JPG hoặc PNG).'));image.src=url});
  abortCheck(signal);const w=image.naturalWidth,h=image.naturalHeight,s=renderSize(w,h,1);
  canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.floor(w*s));canvas.height=Math.max(1,Math.floor(h*s));
  const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const ptScale=Math.min(595.28/w,841.89/h);return {image:await toPNG(canvas),width:w*ptScale,height:h*ptScale};
 }finally{URL.revokeObjectURL(url);if(canvas)canvas.width=canvas.height=1}
}
async function pdfInput(page,signal){
 const base=page.getViewport({scale:1}),v=page.getViewport({scale:renderSize(base.width,base.height)});
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(v.width));canvas.height=Math.max(1,Math.ceil(v.height));
 let task;
 const abort=()=>task?.cancel();
 try{
  task=page.render({canvas,canvasContext:canvas.getContext('2d',{alpha:false}),viewport:v,background:'#fff'});signal.addEventListener('abort',abort,{once:true});abortCheck(signal);await task.promise;abortCheck(signal);
  return {image:await toPNG(canvas),width:base.width,height:base.height};
 }finally{signal.removeEventListener('abort',abort);canvas.width=canvas.height=1;page.cleanup()}
}
export function createOCR({PDFLib,pdfjs,hasWorkspace,getWorkspace,onPDF,toast}){
 const panel=$('ocr-panel'),file=$('ocr-file'),model=$('ocr-model'),lang=$('ocr-language'),start=$('ocr-start'),stop=$('ocr-cancel'),status=$('ocr-status'),bar=$('ocr-progress'),area=$('ocr-text');
 let source=null,vie=null,working=false,loading=false,modelBusy=false,controller=null,output=null,text='',token=0;
 function controls(){
  start.disabled=working||loading||modelBusy||!source||(lang.value!=='eng'&&!vie);
  $('ocr-close').disabled=working;file.disabled=working;$('ocr-workspace').disabled=working||!hasWorkspace();
  lang.disabled=working||modelBusy;model.disabled=working||modelBusy;$('ocr-clear-model').disabled=working||modelBusy||!vie;
  stop.hidden=!working;$('ocr-export-pdf').disabled=working||!output;$('ocr-export-text').disabled=working||!text;$('ocr-copy').disabled=working||!text;
 }
 function refreshModel(note=''){
  for(const o of lang.options)if(o.value!=='eng')o.disabled=!vie;
  if(!vie)lang.value='eng';
  $('ocr-model-status').textContent=note||(vie?'Đã lưu mô hình tiếng Việt trên thiết bị.':'Tiếng Anh: sẵn sàng. Chưa cài mô hình tiếng Việt.');
  controls();
 }
 function clearResult(){output=null;text='';area.value='';$('ocr-result').hidden=true;bar.hidden=true;controls()}
 function setSource(s){source=s;clearResult();$('ocr-source').textContent=s?s.name:'Chưa chọn tài liệu';status.textContent='';controls()}
 async function chooseWorkspace(){const id=++token;loading=true;setSource(null);status.textContent='Đang chuẩn bị PDF…';try{const f=await getWorkspace();if(id===token)setSource({...f,type:'pdf'})}catch(e){if(id===token)status.textContent=e.message}finally{if(id===token){loading=false;controls()}}}
 async function open(){
  panel.hidden=false;document.body.classList.add('ocr-open');file.value='';model.value='';setSource(null);modelBusy=true;refreshModel();$('ocr-close').focus();
  const id=++token;try{const saved=await modelDB('get');if(id===token){vie=saved?new Uint8Array(saved):vie;lang.value=vie?'vie+eng':'eng';refreshModel()}}catch{if(id===token)refreshModel(vie?'Mô hình có trong phiên hiện tại.':'Không truy cập được bộ nhớ mô hình. Có thể cài cho phiên này.')}finally{modelBusy=false;controls()}
  if(id===token&&hasWorkspace())chooseWorkspace();
 }
 function hide(){token++;loading=false;panel.hidden=true;document.body.classList.remove('ocr-open');file.value='';setSource(null)}
 $('ocr-close').onclick=hide;$('ocr-workspace').onclick=chooseWorkspace;
 lang.onchange=()=>{clearResult();status.textContent='';controls()};
 file.onchange=async()=>{const files=[...(file.files||[])];if(!files.length)return;const id=++token;loading=true;setSource(null);status.textContent='Đang mở tệp…';
  try{const pdfs=files.filter(f=>/\.pdf$/i.test(f.name)||f.type==='application/pdf');if(pdfs.length){if(files.length!==1)throw new Error('Chọn một PDF hoặc nhiều ảnh, không chọn lẫn.');if(files[0].size>150*1024*1024)throw new Error('PDF quá 150 MB. Hãy chia nhỏ.');const bytes=new Uint8Array(await files[0].arrayBuffer());if(id===token)setSource({name:files[0].name,type:'pdf',bytes})}
   else{if(files.length>100)throw new Error('Tối đa 100 ảnh một lần.');if(files.some(f=>f.size>40*1024*1024))throw new Error('Một ảnh quá 40 MB.');if(id===token)setSource({name:files.length===1?files[0].name:files.length+' ảnh',type:'images',files})}
  }catch(e){if(id===token)status.textContent=e.message}finally{if(id===token){loading=false;controls()}}};
 model.onchange=async()=>{const f=model.files?.[0];if(!f)return;modelBusy=true;refreshModel('Đang đọc mô hình…');
  try{if(!/^vie\.traineddata(\.gz)?$/i.test(f.name))throw new Error('Vui lòng chọn đúng file vie.traineddata hoặc vie.traineddata.gz.');
   if(f.size<100000||f.size>50*1024*1024)throw new Error('Kích thước mô hình không hợp lệ.');
   const data=new Uint8Array(await f.arrayBuffer());if(!(data[0]===31&&data[1]===139)){const n=new DataView(data.buffer).getInt32(0,true);if(n<17||n>100)throw new Error('Không phải file dữ liệu Tesseract hợp lệ.')}
   vie=data;lang.value='vie+eng';clearResult();try{await modelDB('put',data);refreshModel('Đã cài mô hình tiếng Việt; sẽ kiểm tra khi OCR.')}catch{refreshModel('Mô hình chỉ dùng được trong phiên này (không lưu được trên thiết bị).')}
  }catch(e){refreshModel(e.message)}finally{modelBusy=false;model.value='';controls()}};
 $('ocr-clear-model').onclick=async()=>{modelBusy=true;try{await modelDB('delete');vie=null;refreshModel('Đã xóa mô hình tiếng Việt.');clearResult()}catch{refreshModel('Không thể xóa mô hình đã lưu.')}finally{modelBusy=false;controls()}};
 stop.onclick=()=>{controller?.abort();status.textContent='Đang dừng OCR…'};
 start.onclick=async()=>{
  if(working||!source)return;clearResult();working=true;controller=new AbortController();const signal=controller.signal;controls();bar.hidden=false;bar.value=0;status.textContent='Đang khởi động bộ OCR…';
  let engine,doc,count=0,index=0,results=[];
  try{
   if(source.type==='pdf'){doc=await pdfjs.getDocument({data:source.bytes.slice(),cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise;count=doc.numPages}else count=source.files.length;
   if(count>100)throw new Error('OCR tối đa 100 trang/lần. Hãy tách PDF trước.');
   const models=[];if(lang.value.includes('vie')){if(!vie)throw new Error('Chưa cài mô hình tiếng Việt.');models.push({code:'vie',data:vie})}
   if(lang.value.includes('eng')){const resp=await fetch(new URL('eng.traineddata.gz',BASE),{signal});if(!resp.ok)throw new Error('Không tải được mô hình tiếng Anh từ bộ cài.');models.push({code:'eng',data:new Uint8Array(await resp.arrayBuffer())})}
   abortCheck(signal);
   engine=new OCRWorker(new Worker(new URL('worker.min.js',BASE)),new URL('tesseract-core-lstm.js',BASE).href,{signal,onProgress:m=>{
    if(signal.aborted)return;if(m.status==='recognizing text'){status.textContent='Đang nhận diện trang '+(index+1)+'/'+count+' · '+Math.round((m.progress||0)*100)+'%';bar.value=5+90*(index+Math.max(0,Math.min(1,m.progress||0)))/count}else if(!index)status.textContent='Đang tải và khởi tạo mô hình…';
   }});
   await engine.init(models);const out=await PDFLib.PDFDocument.create();
   for(index=0;index<count;index++){
    abortCheck(signal);status.textContent='Đang chuẩn bị trang '+(index+1)+'/'+count;
    const page=doc?await pdfInput(await doc.getPage(index+1),signal):await imageInput(source.files[index],signal);
    abortCheck(signal);const result=await engine.recognize(page.image);abortCheck(signal);
    await appendOCRPage(out,PDFLib,result.pdf,page.width,page.height);results.push({text:result.text||'',confidence:result.confidence||0});
    bar.value=5+90*(index+1)/count;
   }
   abortCheck(signal);status.textContent='Đang tạo PDF có lớp chữ…';const bytes=await out.save();abortCheck(signal);
   output={bytes,pages:count};text=formatText(results);area.value=text;
   const avg=Math.round(results.reduce((a,r)=>a+r.confidence,0)/count);
   $('ocr-result-detail').textContent=count+' trang · Độ tin cậy ước tính '+avg+'% · '+(bytes.length/1024/1024).toFixed(2)+' MB';
   $('ocr-result').hidden=false;bar.value=100;status.textContent='Hoàn tất. Hãy rà soát chữ và dấu tiếng Việt.';
  }catch(e){status.textContent=signal.aborted?'Đã hủy OCR. Tệp gốc không thay đổi.':'OCR thất bại: '+(e.message||String(e));bar.hidden=true}
  finally{engine?.stop();try{await doc?.destroy()}catch{}controller=null;working=false;controls()}
 };
 $('ocr-copy').onclick=async()=>{try{await navigator.clipboard.writeText(text);toast('Đã sao chép văn bản.')}catch{area.focus();area.select();toast('Hãy chọn Sao chép để lưu văn bản.')}};
 const name=()=>source.type==='images'&&source.files.length>1?'MyPDF':source.name.replace(/\.[^.]+$/,'');
 $('ocr-export-text').onclick=()=>{const blob=new Blob(['\uFEFF',text],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name()+'-OCR.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)};
 $('ocr-export-pdf').onclick=()=>{if(output)onPDF(new File([output.bytes],name()+'-OCR.pdf',{type:'application/pdf'}),output.pages)};
 controls();return {open,hide};
}
