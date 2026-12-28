// Layout in normalized displayed-page coordinates (top-left origin).
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export const quarterTurn=a=>((Math.round(Number(a||0)/90)*90)%360+360)%360;
export function pageGeometry(crop,rotation=0){
 const angle=quarterTurn(rotation);
 return {crop,angle,width:angle%180?crop.height:crop.width,height:angle%180?crop.width:crop.height};
}
export function getPageGeometry(page,source){
 const original=source?.doc?.getPage(page.index);
 const crop=original?original.getCropBox():{x:0,y:0,width:595.28,height:841.89};
 return pageGeometry(crop,(original?.getRotation().angle||0)+(page.rotation||0));
}
export function fitRect(rect){
 let {x,y,w,h}=rect;const scale=Math.min(1,1/Math.max(.00001,w),1/Math.max(.00001,h));w=Math.max(.002,w*scale);h=Math.max(.002,h*scale);
 return {x:clamp(x,0,1-w),y:clamp(y,0,1-h),w,h};
}
export function resizeAnnotation(a,newWidth,pageAspect){
 const centerX=a.x+a.w/2,centerY=a.y+a.h/2;
 const imageAspect=quarterTurn(a.angle)%180?1/a.aspect:a.aspect;
 let w=clamp(newWidth,.015,1),h=w*pageAspect/imageAspect;
 const scale=Math.min(1,.98/Math.max(w,h));w*=scale;h*=scale;
 return {...a,...fitRect({x:centerX-w/2,y:centerY-h/2,w,h})};
}
export function rotateAnnotation(a,pageAspect){
 const centerX=a.x+a.w/2,centerY=a.y+a.h/2;
 let w=a.h/pageAspect,h=a.w*pageAspect;
 const scale=Math.min(1,.98/Math.max(w,h));w*=scale;h*=scale;
 return {...a,angle:quarterTurn(a.angle+90),...fitRect({x:centerX-w/2,y:centerY-h/2,w,h})};
}
export function rotatePageAnnotations(page){
 for(const a of page.annotations||[]){const {x,y,w,h}=a;Object.assign(a,{x:1-y-h,y:x,w:h,h:w,angle:quarterTurn(a.angle+90)})}
}
export function toPDFPoint(u,v,{crop:c,angle}){
 switch(angle){
 case 90:return {x:c.x+v*c.width,y:c.y+u*c.height};
 case 180:return {x:c.x+(1-u)*c.width,y:c.y+v*c.height};
 case 270:return {x:c.x+(1-v)*c.width,y:c.y+(1-u)*c.height};
 default:return {x:c.x+u*c.width,y:c.y+(1-v)*c.height};
 }
}
// PDF drawImage expects the original image's bottom-left corner and a
// counterclockwise PDF-space rotation. Account for the visible page rotation.
export function placement(a,geometry){
 const turn=quarterTurn(a.angle),{x,y,w,h}=a;let u=x,v=y+h;
 if(turn===90){u=x;v=y}else if(turn===180){u=x+w;v=y}else if(turn===270){u=x+w;v=y+h}
 const p=toPDFPoint(u,v,geometry);
 return {...p,width:turn%180?h*geometry.height:w*geometry.width,height:turn%180?w*geometry.width:h*geometry.height,rotation:quarterTurn(geometry.angle-turn)};
}
export async function applyPageAnnotations(doc,page,annotations,lib,cache=new Map()){
 if(!annotations?.length)return;
 const geometry=pageGeometry(page.getCropBox(),page.getRotation().angle);
 for(const a of annotations){
  let img=cache.get(a.dataUrl);
  if(!img){img=await doc.embedPng(a.dataUrl);cache.set(a.dataUrl,img)}
  const p=placement(a,geometry);page.drawImage(img,{x:p.x,y:p.y,width:p.width,height:p.height,rotate:lib.degrees(p.rotation)});
 }
}
const decoded=new WeakMap();
export function decodeAnnotation(a){
 if(!decoded.has(a))decoded.set(a,new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=a.dataUrl}));
 return decoded.get(a);
}
export async function paintPageAnnotations(canvas,annotations){
 if(!annotations?.length)return;
 const ctx=canvas.getContext('2d'),cw=canvas.width,ch=canvas.height;
 for(const a of annotations){
  try{const img=await decodeAnnotation(a);ctx.save();ctx.translate((a.x+a.w/2)*cw,(a.y+a.h/2)*ch);const turn=quarterTurn(a.angle);ctx.rotate(turn*Math.PI/180);const w=turn%180?a.h*ch:a.w*cw,h=turn%180?a.w*cw:a.h*ch;ctx.drawImage(img,-w/2,-h/2,w,h);ctx.restore()}catch(e){}
 }
}
