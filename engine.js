import {applyPageAnnotations} from './annotation-core.js';
// Page edits are non-destructive: original files stay untouched.
export function moveSelected(pages,selected,direction){
 const result=pages.slice(),step=direction<0?1:-1;
 for(let i=direction<0?1:result.length-2; i>=0&&i<result.length;i+=step){
   const j=i+direction;
   if(j>=0&&j<result.length&&selected.has(result[i].id)&&!selected.has(result[j].id)){
     [result[i],result[j]]=[result[j],result[i]];
   }
 }
 return result;
}
export async function buildPDF(pages,sources,lib=globalThis.PDFLib){
 if(!pages.length)throw new Error('Vui lòng chọn ít nhất một trang.');
 const result=await lib.PDFDocument.create(),annotationCache=new Map();
 // Copy runs of the same source at once to reduce duplicated shared resources.
 for(let i=0;i<pages.length;){
  const p=pages[i];
  if(!p.source){const copy=result.addPage([595.28,841.89]);copy.setRotation(lib.degrees(p.rotation));await applyPageAnnotations(result,copy,p.annotations,lib,annotationCache);i++;continue;}
  const src=sources.get(p.source);
  let end=i+1;while(end<pages.length&&pages[end].source===p.source)end++;
  const run=pages.slice(i,end),copies=await result.copyPages(src.doc,run.map(x=>x.index));
  for(let k=0;k<copies.length;k++){const copy=copies[k];copy.setRotation(lib.degrees((copy.getRotation().angle+run[k].rotation+360)%360));result.addPage(copy);await applyPageAnnotations(result,copy,run[k].annotations,lib,annotationCache);}
  i=end;
 }
 return result.save();
}
