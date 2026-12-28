// Pure, testable helpers for PDF text search and touch zoom. No network calls.
export const normalizeQuery = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
export const clampZoom = z => Math.max(.75,Math.min(3,Number.isFinite(z)?z:1));
export function pinchZoom(initialZoom,initialDistance,currentDistance) {
 return clampZoom(initialZoom*currentDistance/Math.max(1,initialDistance));
}
function needsSpace(prev,cur) {
 if(!prev||prev.hasEOL)return !!prev;
 if(/\s$/u.test(prev.str)||/^\s/u.test(cur.str))return false;
 if(!prev.transform||!cur.transform)return true;
 const [a,b,, ,x,y]=prev.transform;
 const len=Math.hypot(a,b)||1,ux=a/len,uy=b/len;
 const dx=cur.transform[4]-x,dy=cur.transform[5]-y;
 const size=Math.max(1,Math.hypot(prev.transform[2],prev.transform[3]));
 const line=Math.abs(dx*(-uy)+dy*ux);
 const gap=dx*ux+dy*uy-Math.abs(prev.width||0);
 return line>size*.5 || gap>size*.18 || gap< -size*.5;
}
export function indexTextItems(items) {
 let text='',map=[],prev=null;
 function add(ch,entry) {
  const c=/\s/u.test(ch)?' ':ch;
  if(c===' '&&(!text||text.endsWith(' ')))return;
  text+=c;for(let j=0;j<c.length;j++)map.push(entry);
 }
 for(const item of items){
  if(typeof item.str!=='string')continue;
  const normalized=item.str.normalize('NFKC').toLowerCase();
  if(normalized){
   if(needsSpace(prev,item))add(' ',null);
   let offset=0;for(const ch of normalized){add(ch,{item,a:offset/normalized.length,b:(offset+ch.length)/normalized.length});offset+=ch.length;}
  }
  prev=item;
 }
 return {text,map};
}
export function findTextMatches(items,query) {
 const term=normalizeQuery(query);if(!term)return [];
 const {text,map}=indexTextItems(items),matches=[];
 let cursor=0;
 while(cursor<text.length){
  const i=text.indexOf(term,cursor);if(i<0)break;
  const groups=new Map();
  for(let j=i;j<i+term.length;j++){
   const m=map[j];if(!m)continue;
   const g=groups.get(m.item);
   if(g){g.a=Math.min(g.a,m.a);g.b=Math.max(g.b,m.b);}
   else groups.set(m.item,{item:m.item,a:m.a,b:m.b});
  }
  matches.push([...groups.values()]);
  cursor=i+Math.max(1,term.length);
 }
 return matches;
}
export function highlightPolygon(segment,viewport,styles={}) {
 const {item}=segment;if(!item.transform||!item.width)return null;
 let {a,b}=segment;if(item.dir==='rtl'){[a,b]=[1-b,1-a];}
 const [tx,ty,vx,vy,x,y]=item.transform;
 const len=Math.hypot(tx,ty)||1,ux=tx/len,uy=ty/len;
 const style=styles[item.fontName]||{};
 const asc=Number.isFinite(style.ascent)?style.ascent:.85;
 const desc=Number.isFinite(style.descent)?style.descent:-.2;
 const width=Math.abs(item.width);
 const point=(f,h)=>viewport.convertToViewportPoint(x+ux*width*f+vx*h,y+uy*width*f+vy*h).map((v,i)=>v/(i?viewport.height:viewport.width));
 return [point(a,desc),point(b,desc),point(b,asc),point(a,asc)];
}
