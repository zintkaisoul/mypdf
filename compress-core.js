// Local PDF compression. Adapters supply image decoding/rendering.
export const PRESETS={
 light:{label:'Nhẹ',edge:2400,quality:.86,dpi:180},
 balanced:{label:'Cân bằng',edge:1600,quality:.72,dpi:144},
 strong:{label:'Mạnh',edge:1050,quality:.52,dpi:96}
};
export function checkAbort(signal){if(signal?.aborted)throw new DOMException('Đã hủy nén PDF','AbortError')}
export function fitSize(w,h,maxEdge,maxPixels=3500000){
 const scale=Math.min(1,maxEdge/Math.max(w,h),Math.sqrt(maxPixels/(w*h)));
 return {width:Math.max(1,Math.floor(w*scale)),height:Math.max(1,Math.floor(h*scale))};
}
function result(original,output,extra){
 const smaller=output.length<original.length;
 return {...extra,bytes:smaller?output:original,before:original.length,after:smaller?output.length:original.length,changed:smaller};
}
export async function compressImages(bytes,lib,preset,reencode,{signal,progress=()=>{}}={}){
 checkAbort(signal);
 const doc=await lib.PDFDocument.load(bytes,{updateMetadata:false});
 const n=k=>lib.PDFName.of(k);
 const get=(d,k)=>d.lookup(n(k));
 const isName=(v,k)=>v instanceof lib.PDFName&&v.toString()==='/'+k;
 const objects=doc.context.enumerateIndirectObjects().filter(([,o])=>o instanceof lib.PDFRawStream&&isName(get(o.dict,'Subtype'),'Image'));
 let replaced=0,skipped=0;
 for(let i=0;i<objects.length;i++){
  checkAbort(signal);const [ref,stream]=objects[i],d=stream.dict;
  progress(i,objects.length,'Đang tối ưu ảnh');
  let filter=get(d,'Filter');if(filter instanceof lib.PDFArray&&filter.size()===1)filter=filter.lookup(0);
  const cs=get(d,'ColorSpace'),bits=get(d,'BitsPerComponent');
  if(!isName(filter,'DCTDecode')||!(isName(cs,'DeviceRGB')||isName(cs,'DeviceGray'))||
     !(bits instanceof lib.PDFNumber&&bits.asNumber()===8)||
     ['SMask','Mask','Decode','DecodeParms','ImageMask','SMaskInData','Alternates','OPI','OC'].some(k=>d.has(n(k)))){skipped++;continue}
  const old=stream.getContents();
  let img;
  try{img=await reencode(old,preset)}catch(e){checkAbort(signal);skipped++;continue}
  checkAbort(signal);
  if(!img?.bytes||img.bytes.length+64>=old.length){skipped++;continue}
  const dict=d.clone(doc.context);
  for(const [key,value] of Object.entries({Width:img.width,Height:img.height,BitsPerComponent:8,Length:img.bytes.length}))dict.set(n(key),lib.PDFNumber.of(value));
  dict.set(n('Filter'),n('DCTDecode'));dict.set(n('ColorSpace'),n('DeviceRGB'));
  doc.context.assign(ref,lib.PDFRawStream.of(dict,img.bytes));replaced++;
 }
 checkAbort(signal);progress(objects.length,objects.length,'Đang đóng gói PDF');
 const output=await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
 checkAbort(signal);
 return result(bytes,output,{mode:'preserve',replaced,skipped,pages:doc.getPageCount()});
}
export async function compressRaster(bytes,lib,preset,load,render,{signal,progress=()=>{}}={}){
 checkAbort(signal);
 const input=await load(bytes);try{
  const output=await lib.PDFDocument.create();
  for(let i=1;i<=input.numPages;i++){
   checkAbort(signal);progress(i-1,input.numPages,'Đang nén trang '+i+'/'+input.numPages);
   const page=await input.getPage(i),base=page.getViewport({scale:1});
   try{
    const desired=Math.min(preset.dpi/72,preset.edge/Math.max(base.width,base.height),Math.sqrt(3500000/(base.width*base.height)));
    const viewport=page.getViewport({scale:desired});
    const jpeg=await render(page,viewport,preset.quality,signal);
    checkAbort(signal);const img=await output.embedJpg(jpeg);
    const dst=output.addPage([base.width,base.height]);dst.drawImage(img,{x:0,y:0,width:base.width,height:base.height});
   }finally{page.cleanup()}
  }
  progress(input.numPages,input.numPages,'Đang đóng gói PDF');checkAbort(signal);
  const compressed=await output.save();checkAbort(signal);
  return result(bytes,compressed,{mode:'raster',pages:input.numPages});
 }finally{await input.destroy()}
}
