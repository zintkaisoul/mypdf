// Pure geometry, range parsing and local conversion workflows.
export const IMAGE_QUALITY={
 small:{edge:1200,quality:.68,pixels:2500000},
 balanced:{edge:1800,quality:.85,pixels:3500000},
 high:{edge:3000,quality:.94,pixels:4200000}
};
export const PDF_RESOLUTION={small:96,balanced:144,high:216};
export const MAX_PAGES=100,MAX_OUTPUT=100*1024*1024;
export function checkAbort(signal){if(signal?.aborted)throw new DOMException('Đã hủy chuyển đổi','AbortError')}
export function pageRange(value,total){
 if(!Number.isSafeInteger(total)||total<1)throw new Error('PDF không có trang.');
 const s=String(value).trim();if(!s){if(total>MAX_PAGES)throw new Error('Tối đa '+MAX_PAGES+' trang/lần. Nhập phạm vi trang nhỏ hơn.');return Array.from({length:total},(_,i)=>i+1)}
 const result=[],seen=new Set();
 for(const token of s.split(',')){
  const m=token.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
  if(!m)throw new Error('Phạm vi chưa đúng. Ví dụ: 1, 3-5, 8.');
  const a=Number(m[1]),b=Number(m[2]||m[1]);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<1||b<a||b>total)throw new Error('Số trang không hợp lệ (1–'+total+').');
  for(let n=a;n<=b;n++)if(!seen.has(n)){result.push(n);seen.add(n);if(result.length>MAX_PAGES)throw new Error('Tối đa '+MAX_PAGES+' trang/lần.')}
 }
 return result;
}
export function imageDimensions(width,height,edge,pixels=4200000){
 if(!(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height)))throw new Error('Kích thước ảnh không hợp lệ.');
 const s=Math.min(1,edge/Math.max(width,height),Math.sqrt(pixels/(width*height)));
 return {width:Math.max(1,Math.floor(width*s)),height:Math.max(1,Math.floor(height*s))};
}
export function pdfRenderScale(width,height,dpi){
 return Math.min(dpi/72,3000/Math.max(width,height),Math.sqrt(4200000/(width*height)));
}
export function layoutImage(width,height,paper,marginMM=0){
 if(!(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height)))throw new Error('Ảnh không hợp lệ.');
 const margin=Math.max(0,Math.min(20,Number(marginMM)||0))*72/25.4;
 let w=595.28,h=841.89;
 if(paper==='landscape'||(paper==='auto'&&width>height))[w,h]=[h,w];
 else if(paper==='image'){const scale=Math.min((841.89-2*margin)/Math.max(width,height));w=width*scale+2*margin;h=height*scale+2*margin}
 const iw=w-2*margin,ih=h-2*margin;
 const s=Math.min(iw/width,ih/height),dw=width*s,dh=height*s;
 return {pageWidth:w,pageHeight:h,x:(w-dw)/2,y:(h-dh)/2,width:dw,height:dh};
}
export function baseName(name){return String(name||'MyPDF').replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim().slice(0,120)||'MyPDF'}
export function imageName(name,page,total,format){return baseName(name)+'-trang-'+String(page).padStart(Math.max(2,String(total).length),'0')+'.'+(format==='png'?'png':'jpg')}
export async function pdfToImages(doc,name,pages,{format='jpg',dpi=144,quality=.85,render,signal,progress=()=>{}}){
 const outputs=[];let totalBytes=0;
 for(const [i,n] of pages.entries()){
  checkAbort(signal);progress(i,pages.length,'Đang chuyển trang '+n+' ('+(i+1)+'/'+pages.length+')');
  const page=await doc.getPage(n);
  try{
   const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:pdfRenderScale(base.width,base.height,dpi)});
   const blob=await render(page,viewport,format,quality,signal);checkAbort(signal);
   totalBytes+=blob.size;
   if(totalBytes>MAX_OUTPUT)throw new Error('Ảnh kết quả vượt 100 MB. Hãy chọn ít trang hơn hoặc giảm độ phân giải.');
   outputs.push({name:imageName(name,n,doc.numPages,format),blob,page:n,width:Math.ceil(viewport.width),height:Math.ceil(viewport.height)});
  }finally{page.cleanup()}
 }
 return outputs;
}
export async function imagesToPDF(files,lib,{paper='auto',margin=8,quality=IMAGE_QUALITY.balanced,decode,signal,progress=()=>{}}){
 if(!files.length||files.length>MAX_PAGES)throw new Error('Chọn từ 1 đến '+MAX_PAGES+' ảnh.');
 const doc=await lib.PDFDocument.create();let bytesTotal=0;
 for(const [i,file] of files.entries()){
  checkAbort(signal);progress(i,files.length,'Đang xử lý ảnh '+(i+1)+'/'+files.length);
  const image=await decode(file,quality,signal);checkAbort(signal);
  bytesTotal+=image.bytes.length;if(bytesTotal>MAX_OUTPUT)throw new Error('PDF vượt 100 MB. Hãy chọn ít ảnh hơn hoặc giảm chất lượng.');
  const img=await doc.embedJpg(image.bytes),g=layoutImage(img.width,img.height,paper,margin);
  const page=doc.addPage([g.pageWidth,g.pageHeight]);page.drawImage(img,{x:g.x,y:g.y,width:g.width,height:g.height});
 }
 checkAbort(signal);progress(files.length,files.length,'Đang đóng gói PDF');
 const bytes=await doc.save();checkAbort(signal);
 return {bytes,pages:files.length};
}
// ZIP STORE (no recompression of JPG/PNG). Blob parts avoid copying every image into one buffer.
const CRC_TABLE=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
export function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=CRC_TABLE[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0}
export async function makeImageZip(files,{signal,progress=()=>{}}={}){
 if(!files.length||files.length>MAX_PAGES)throw new Error('Không có ảnh để tạo ZIP.');
 const parts=[],central=[],enc=new TextEncoder();let offset=0,centralSize=0;
 const date=new Date(),dosDate=((Math.max(1980,date.getFullYear())-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate(),dosTime=(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1);
 for(let i=0;i<files.length;i++){
  checkAbort(signal);const {name,blob}=files[i],fn=enc.encode(name),size=blob.size;
  if(offset+size>MAX_OUTPUT+1024*1024)throw new Error('ZIP quá lớn.');
  progress(i,files.length,'Đang đóng gói ảnh '+(i+1)+'/'+files.length);
  const crc=crc32(new Uint8Array(await blob.arrayBuffer()));checkAbort(signal);
  const l=new Uint8Array(30+fn.length),lv=new DataView(l.buffer);
  lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint16(10,dosTime,true);lv.setUint16(12,dosDate,true);lv.setUint32(14,crc,true);lv.setUint32(18,size,true);lv.setUint32(22,size,true);lv.setUint16(26,fn.length,true);l.set(fn,30);
  const c=new Uint8Array(46+fn.length),cv=new DataView(c.buffer);
  cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint16(12,dosTime,true);cv.setUint16(14,dosDate,true);cv.setUint32(16,crc,true);cv.setUint32(20,size,true);cv.setUint32(24,size,true);cv.setUint16(28,fn.length,true);cv.setUint32(42,offset,true);c.set(fn,46);
  parts.push(l,blob);central.push(c);offset+=l.length+size;centralSize+=c.length;
 }
 const end=new Uint8Array(22),v=new DataView(end.buffer);
 v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);
 checkAbort(signal);return new Blob([...parts,...central,end],{type:'application/zip'});
}
