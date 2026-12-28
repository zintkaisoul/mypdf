// Document scanner: all computations are local, with no external services.
// Coordinates returned by detection and used by the crop UI are normalized 0..1.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export function polygonArea(points){return Math.abs(points.reduce((a,p,i)=>{const q=points[(i+1)%points.length];return a+p.x*q.y-p.y*q.x},0))/2}
export function validQuad(q){return q?.length===4&&q.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1)&&polygonArea(q)>.004&&q.every((p,i)=>cross(p,q[(i+1)%4],q[(i+2)%4])>.0003)}
export const defaultCorners=()=>[{x:.035,y:.035},{x:.965,y:.035},{x:.965,y:.965},{x:.035,y:.965}];
function hull(points){
 points.sort((a,b)=>a.x-b.x||a.y-b.y);
 const half=arr=>{const h=[];for(const p of arr){while(h.length>=2&&cross(h[h.length-2],h[h.length-1],p)<=0)h.pop();h.push(p)}return h}
 const a=half(points),b=half(points.slice().reverse());a.pop();b.pop();return a.concat(b);
}
function quadFromHull(h){
 if(h.length<4)return null;
 while(h.length>4){let min=Infinity,idx=0;for(let i=0;i<h.length;i++){const area=Math.abs(cross(h[(i+h.length-1)%h.length],h[i],h[(i+1)%h.length]));if(area<min){min=area;idx=i}}h.splice(idx,1)}
 // Hull runs clockwise in image coordinates; use top-left (smallest x+y).
 let start=0;for(let i=1;i<4;i++)if(h[i].x+h[i].y<h[start].x+h[start].y)start=i;
 const q=Array.from({length:4},(_,i)=>h[(i+start)%4]);
 return cross(q[0],q[1],q[2])>0?q:[q[0],q[3],q[2],q[1]];
}
function grayFromRGBA(rgba){const g=new Uint8Array(rgba.length/4);for(let i=0,k=0;i<g.length;i++,k+=4)g[i]=(rgba[k]*77+rgba[k+1]*150+rgba[k+2]*29+128)>>8;return g}
function otsu(gray){
 const hist=new Uint32Array(256);let total=0;for(const v of gray){hist[v]++;total+=v}
 let leftCount=0,leftSum=0,best=-1,cut=127;
 for(let i=0;i<256;i++){leftCount+=hist[i];leftSum+=i*hist[i];const right=gray.length-leftCount;if(!leftCount||!right)continue;const delta=leftSum/leftCount-(total-leftSum)/right,score=leftCount*right*delta*delta;if(score>best){best=score;cut=i}}
 return cut;
}
function candidates(mask,w,h,edge=false){
 const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length),out=[],min=Math.max(25,mask.length*(edge?.006:.065));
 for(let i=0;i<mask.length;i++){
  if(!mask[i]||seen[i])continue;let head=0,end=1;queue[0]=i;seen[i]=1;
  let minX=w,maxX=0,minY=h,maxY=0,points=[];
  while(head<end){
   const pos=queue[head++],x=pos%w,y=Math.floor(pos/w);
   minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);
   let border=false;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;
    if(nx<0||nx>=w||ny<0||ny>=h){border=true;continue}
    const n=ny*w+nx;if(!mask[n]){border=true;continue}
    if(!seen[n]){seen[n]=1;queue[end++]=n}
   }
   if(border)points.push({x,y});
  }
  if(end<min||(maxX-minX)*(maxY-minY)<w*h*.075)continue;
  const hullPoints=hull(points),hullArea=polygonArea(hullPoints),q=quadFromHull(hullPoints.slice());if(!q)continue;
  const area=polygonArea(q);
  const fill=end/Math.max(1,hullArea);
  if(area/(w*h)<.075||area/(w*h)>.965||area/hullArea<.70||(!edge&&fill<.60))continue;
  out.push({q,area,fit:area/hullArea,fill,edge});
 }
 return out;
}
function sample(g,w,h,x,y){return g[clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1)]}
function scoreQuad(candidate,g,w,h){
 const {q,area,fit,fill,edge}=candidate,norm=q.map(p=>({x:p.x/(w-1),y:p.y/(h-1)}));
 if(!validQuad(norm))return null;
 let support=0,contrasts=0,minSupport=1;
 const sides=q.map((a,i)=>distance(a,q[(i+1)%4]));
 if(Math.min(...sides)<Math.min(w,h)*.13||Math.max(...sides)/Math.min(...sides)>5)return null;
 for(let i=0;i<4;i++){
  const a=q[i],b=q[(i+1)%4],len=sides[i],nx=-(b.y-a.y)/len,ny=(b.x-a.x)/len;let count=0,avg=0;
  for(let j=1;j<=16;j++){
   const t=j/17,x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
   let contrast=0;
   // Edge candidates may be dilated and threshold masks may sit one pixel inward.
   for(let k=-2;k<=2;k++){const cx=x+nx*k,cy=y+ny*k;contrast=Math.max(contrast,Math.abs(sample(g,w,h,cx+nx*3,cy+ny*3)-sample(g,w,h,cx-nx*3,cy-ny*3)))}
   avg+=contrast;if(contrast>=18)count++;
  }
  const sideSupport=count/16;support+=sideSupport;minSupport=Math.min(minSupport,sideSupport);contrasts+=avg/16;
 }
 support/=4;contrasts/=4;
 const confidence=.46*support+.19*Math.min(contrasts/65,1)+.14*fit+.15*Math.min(area/(w*h)/.55,1)+.06*(edge?1:Math.min(fill,1));
 if(support<.52||minSupport<.25||contrasts<15||confidence<.61)return null;
 return {corners:norm,confidence,score:confidence+.07*Math.sqrt(area/(w*h))};
}
export function detectDocument(rgba,w,h){
 if(w<30||h<30||rgba.length!==w*h*4)return null;
 const gray=grayFromRGBA(rgba),threshold=otsu(gray),bright=new Uint8Array(gray.length),dark=new Uint8Array(gray.length);
 for(let i=0;i<gray.length;i++){bright[i]=gray[i]>threshold?1:0;dark[i]=1-bright[i]}
 const grad=new Uint16Array(gray.length),hist=new Uint32Array(2048);let n=0;
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const p=y*w+x,gx=gray[p-w+1]+2*gray[p+1]+gray[p+w+1]-gray[p-w-1]-2*gray[p-1]-gray[p+w-1],gy=gray[p+w-1]+2*gray[p+w]+gray[p+w+1]-gray[p-w-1]-2*gray[p-w]-gray[p-w+1];
  const v=Math.abs(gx)+Math.abs(gy);grad[p]=v;hist[v]++;n++;
 }
 let perc=0,sum=0;while(perc<hist.length-1&&sum<n*.88)sum+=hist[perc++];
 const cutoff=Math.max(55,Math.min(200,perc*.65)),edge=new Uint8Array(gray.length);
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(grad[y*w+x]>=cutoff){for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)edge[(y+dy)*w+x+dx]=1;}
 let best=null;
 for(const c of [...candidates(bright,w,h),...candidates(dark,w,h),...candidates(edge,w,h,true)]){
  const res=scoreQuad(c,gray,w,h);if(res&&(!best||res.score>best.score))best=res;
 }
 return best;
}
// Homography mapping a unit output rectangle to four source corners (TL TR BR BL).
export function homography(q){
 const [a,b,c,d]=q,dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;
 let g=0,h=0;const det=dx1*dy2-dx2*dy1;
 if(Math.abs(dx3)+Math.abs(dy3)>1e-9){if(Math.abs(det)<1e-10)throw Error('Bốn góc không tạo thành một vùng hợp lệ.');g=(dx3*dy2-dx2*dy3)/det;h=(dx1*dy3-dx3*dy1)/det}
 return [b.x-a.x+g*b.x,d.x-a.x+h*d.x,a.x,b.y-a.y+g*b.y,d.y-a.y+h*d.y,a.y,g,h];
}
export function projectPoint(m,u,v){const den=m[6]*u+m[7]*v+1;return {x:(m[0]*u+m[1]*v+m[2])/den,y:(m[3]*u+m[4]*v+m[5])/den}}
export function outputSize(corners,w,h,maxEdge=2000,maxPixels=3200000){
 const q=corners.map(p=>({x:p.x*(w-1),y:p.y*(h-1)}));
 let width=Math.max(distance(q[0],q[1]),distance(q[3],q[2])),height=Math.max(distance(q[0],q[3]),distance(q[1],q[2]));
 const scale=Math.min(1,maxEdge/Math.max(width,height),Math.sqrt(maxPixels/(width*height)));
 return {width:Math.max(2,Math.round(width*scale)),height:Math.max(2,Math.round(height*scale))};
}
export function rectify(rgba,w,h,corners,{maxEdge=2000,filter='color'}={}){
 if(!validQuad(corners))throw Error('Bốn góc không hợp lệ. Hãy kéo lại các góc.');
 const {width,height}=outputSize(corners,w,h,maxEdge),m=homography(corners),data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++){const v=y/(height-1);for(let x=0;x<width;x++){
  const u=x/(width-1),p=projectPoint(m,u,v),sx=clamp(p.x*(w-1),0,w-1),sy=clamp(p.y*(h-1),0,h-1),ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy,ix1=Math.min(w-1,ix+1),iy1=Math.min(h-1,iy+1),a=(iy*w+ix)*4,b=(iy*w+ix1)*4,c=(iy1*w+ix)*4,d=(iy1*w+ix1)*4,k=(y*width+x)*4;
  for(let j=0;j<3;j++)data[k+j]=(rgba[a+j]*(1-fx)+rgba[b+j]*fx)*(1-fy)+(rgba[c+j]*(1-fx)+rgba[d+j]*fx)*fy;
  data[k+3]=255;
 }}
 if(filter==='gray'||filter==='bw'||filter==='enhance'){
  const gray=grayFromRGBA(data);
  if(filter==='bw'){
   const stride=width+1,integral=new Uint32Array((width+1)*(height+1));
   for(let y=1;y<=height;y++){let row=0;for(let x=1;x<=width;x++){row+=gray[(y-1)*width+x-1];integral[y*stride+x]=integral[(y-1)*stride+x]+row}}
   const radius=Math.max(12,Math.round(Math.min(width,height)/35));
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const l=Math.max(0,x-radius),r=Math.min(width,x+radius+1),t=Math.max(0,y-radius),b=Math.min(height,y+radius+1),mean=(integral[b*stride+r]-integral[t*stride+r]-integral[b*stride+l]+integral[t*stride+l])/((r-l)*(b-t)),k=(y*width+x)*4,v=gray[y*width+x]<mean-12?0:255;data[k]=data[k+1]=data[k+2]=v
   }
  }else if(filter==='gray'){for(let i=0,k=0;i<gray.length;i++,k+=4)data[k]=data[k+1]=data[k+2]=gray[i]}
  else{const hist=new Uint32Array(256);for(const v of gray)hist[v]++;let low=0,high=255,n=0;while(low<255&&n<gray.length*.01)n+=hist[low++];n=0;while(high>0&&n<gray.length*.02)n+=hist[high--];if(high-low>35)for(let k=0;k<data.length;k+=4)for(let c=0;c<3;c++)data[k+c]=clamp((data[k+c]-low)*255/(high-low),0,255)}
 }
 return {data,width,height};
}
export async function makeScanPDF(scans,PDFLib,{paper='a4'}={}){
 if(!scans.length)throw Error('Chưa có trang scan.');
 const pdf=await PDFLib.PDFDocument.create();
 for(const scan of scans){
  const jpg=await pdf.embedJpg(await scan.blob.arrayBuffer());
  const iw=jpg.width,ih=jpg.height,landscape=iw>ih;
  const [pw,ph]=paper==='image'?[iw*.36,ih*.36]:landscape?[841.89,595.28]:[595.28,841.89];
  const margin=paper==='image'?0:12,page=pdf.addPage([pw,ph]),scale=Math.min((pw-2*margin)/iw,(ph-2*margin)/ih),dw=iw*scale,dh=ih*scale;
  page.drawImage(jpg,{x:(pw-dw)/2,y:(ph-dh)/2,width:dw,height:dh});
 }
 return pdf.save();
}
