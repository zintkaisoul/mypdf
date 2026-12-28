// Bounded, non-destructive undo/redo for page-level edits within a workspace.
export function captureWorkspace(pages,selected){
 return {pages:pages.map(p=>({...p,annotations:(p.annotations||[]).map(a=>({...a}))})),selected:[...selected]};
}
function clone(s){return captureWorkspace(s.pages,s.selected)}
function sameObject(a,b){const ka=Object.keys(a),kb=Object.keys(b);return ka.length===kb.length&&ka.every(k=>a[k]===b[k])}
export function samePages(a,b){
 if(a.pages.length!==b.pages.length)return false;
 return a.pages.every((p,i)=>{const q=b.pages[i],{annotations:pa,...pr}=p,{annotations:qa,...qr}=q;return sameObject(pr,qr)&&pa.length===qa.length&&pa.every((x,j)=>sameObject(x,qa[j]))});
}
export function createHistory(limit=20){
 let past=[],future=[];
 return {
  record(before,after){if(samePages(before,after))return false;past.push(clone(before));if(past.length>limit)past.shift();future=[];return true},
  undo(current){if(!past.length)return null;future.push(clone(current));return clone(past.pop())},
  redo(current){if(!future.length)return null;past.push(clone(current));if(past.length>limit)past.shift();return clone(future.pop())},
  clear(){past=[];future=[]},
  get canUndo(){return past.length>0},get canRedo(){return future.length>0}
 };
}
export function recentDocuments(docs,limit=5){
 return [...docs].sort((a,b)=>Math.max(b.lastOpened||0,b.updatedAt||0)-Math.max(a.lastOpened||0,a.updatedAt||0)||a.name.localeCompare(b.name,'vi')).slice(0,limit);
}
