// Tesseract.js v7 worker protocol: explicit local model bytes, cancellable jobs.
// Separate loadLanguage and initialize calls support imported language data.
export class OCRWorker{
 constructor(worker,corePath,{signal,onProgress=()=>{}}={}){
  this.worker=worker;this.corePath=corePath;this.signal=signal;this.onProgress=onProgress;this.seq=0;this.pending=new Map();this.closed=false;
  worker.addEventListener('message',event=>{
   const m=event.data,job=this.pending.get(m.jobId);
   if(!job)return;
   if(m.status==='progress'){onProgress(m.data);return}
   this.pending.delete(m.jobId);clearTimeout(job.timer);
   if(m.status==='resolve')job.resolve(m.data);else job.reject(new Error(String(m.data)));
  });
  worker.addEventListener('error',e=>this.stop(new Error(e.message||'Không thể chạy OCR.')));
  worker.addEventListener('messageerror',()=>this.stop(new Error('Lỗi trao đổi dữ liệu OCR.')));
  this.abort=()=>this.stop(new DOMException('Đã hủy OCR','AbortError'));
  signal?.addEventListener('abort',this.abort,{once:true});
  if(signal?.aborted)this.abort();
 }
 job(action,payload){
  if(this.closed)return Promise.reject(new Error('Bộ OCR đã dừng.'));
  const jobId=String(++this.seq);
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>this.stop(new Error('OCR quá thời gian chờ. Hãy thử giảm số trang hoặc chất lượng.')),180000);
   this.pending.set(jobId,{resolve,reject,timer});
   try{this.worker.postMessage({workerId:'mypdf-ocr',jobId,action,payload})}catch(e){this.stop(e)}
  });
 }
 async init(models){
  await this.job('load',{options:{lstmOnly:true,corePath:this.corePath,logging:false}});
  await this.job('loadLanguage',{langs:models,options:{lstmOnly:true,cacheMethod:'none',gzip:true}});
  await this.job('initialize',{langs:models.map(m=>m.code).join('+'),oem:1,config:{}});
  await this.job('setParameters',{params:{tessedit_pageseg_mode:'3',user_defined_dpi:'144'}});
 }
 recognize(image){return this.job('recognize',{image,options:{pdfTitle:'MyPDF OCR',pdfTextOnly:false},output:{text:true,pdf:true}})}
 stop(error=new DOMException('Đã dừng OCR','AbortError')){
  if(this.closed)return;this.closed=true;this.signal?.removeEventListener('abort',this.abort);this.worker.terminate();
  for(const job of this.pending.values()){clearTimeout(job.timer);job.reject(error)}this.pending.clear();
 }
}
export function renderSize(width,height,scale=2){
 return Math.min(scale,2600/Math.max(width,height),Math.sqrt(4200000/(width*height)));
}
export async function appendOCRPage(output,lib,pdfBytes,width,height){
 const doc=await lib.PDFDocument.load(new Uint8Array(pdfBytes),{updateMetadata:false});
 if(doc.getPageCount()!==1)throw new Error('Kết quả OCR không đúng số trang.');
 const [page]=await output.copyPages(doc,[0]);const size=page.getSize();
 if(width>0&&height>0)page.scale(width/size.width,height/size.height);
 output.addPage(page);
}
export function formatText(results){return results.map((r,i)=>(results.length>1?'--- Trang '+(i+1)+' ---\n':'')+r.text.trim()).join('\n\n')}
