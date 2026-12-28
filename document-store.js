// IndexedDB: metadata and PDF blobs are separate, updated atomically.
import {LIMITS,checkCapacity,createFolder,folderName,folderKey,pdfName,planRestore} from './documents-core.js?v=160';
const ALL=['documents','files','folders'];
export function openStore(factory=globalThis.indexedDB,name='MyPDF-Documents-v1'){
 return new Promise((resolve,reject)=>{
  if(!factory){reject(new Error('Trình duyệt không hỗ trợ lưu trữ IndexedDB.'));return}
  let request;try{request=factory.open(name,1)}catch(e){reject(e);return}
  request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('documents',{keyPath:'id'});db.createObjectStore('files',{keyPath:'id'});const f=db.createObjectStore('folders',{keyPath:'id'});f.createIndex('nameKey','nameKey',{unique:true});};
  request.onerror=()=>reject(request.error||new Error('Không mở được kho tài liệu.'));
  request.onblocked=()=>reject(new Error('Kho đang được mở ở phiên khác. Hãy đóng tab cũ rồi thử lại.'));
  request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>db.close();resolve(new DocumentStore(db))};
 });
}
export class DocumentStore{
 constructor(db){this.db=db}
 close(){this.db.close()}
 run(stores,mode,schedule){
  return new Promise((resolve,reject)=>{
   let tx;try{tx=this.db.transaction(stores,mode)}catch(e){reject(e);return}
   let result,error;
   const fail=e=>{error=e;try{tx.abort()}catch{reject(e)}};
   const guard=fn=>()=>{try{fn()}catch(e){fail(e)}};
   const ctx={store:n=>tx.objectStore(n),done:v=>{result=v},fail,guard};
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(error||tx.error||new Error('Giao dịch lưu trữ bị hủy.'));
   tx.onerror=()=>{}; // default IndexedDB behavior aborts the full transaction
   try{schedule(ctx)}catch(e){fail(e)}
  });
 }
 snapshot(includeFiles=false){return this.run(includeFiles?ALL:['documents','folders'],'readonly',c=>{
  const docs=c.store('documents').getAll(),folders=c.store('folders').getAll(),files=includeFiles?c.store('files').getAll():null;
  const finish=c.guard(()=>{if(docs.readyState==='done'&&folders.readyState==='done'&&(!files||files.readyState==='done'))c.done({documents:docs.result,folders:folders.result,files:files?.result||[]})});
  docs.onsuccess=folders.onsuccess=finish;if(files)files.onsuccess=finish;
 })}
 get(id){return this.run(['documents','files'],'readonly',c=>{const d=c.store('documents').get(id),b=c.store('files').get(id);const finish=c.guard(()=>{if(d.readyState==='done'&&b.readyState==='done'){if(!d.result||!b.result)throw new Error('Tài liệu không còn tồn tại.');c.done({meta:d.result,blob:b.result.blob})}});d.onsuccess=b.onsuccess=finish})}
 add(records){return this.run(ALL,'readwrite',c=>{
  const ds=c.store('documents'),fs=c.store('files'),folders=c.store('folders').getAll(),docs=ds.getAll();
  const finish=c.guard(()=>{if(folders.readyState!=='done'||docs.readyState!=='done')return;
   const ids=new Set(folders.result.map(f=>f.id));checkCapacity(docs.result,records.map(r=>r.meta));
   for(const {meta,blob} of records){if(meta.folderId&&!ids.has(meta.folderId))throw new Error('Thư mục không còn tồn tại.');if(blob.size!==meta.size)throw new Error('Kích thước PDF không khớp.');ds.add(meta);fs.add({id:meta.id,blob})}
   c.done(records.length);
  });folders.onsuccess=docs.onsuccess=finish;
 })}
 update(id,patch){return this.run(['documents','folders'],'readwrite',c=>{
  const s=c.store('documents'),req=s.get(id),folder=patch.folderId?c.store('folders').get(patch.folderId):null;
  const finish=c.guard(()=>{if(req.readyState!=='done'||(folder&&folder.readyState!=='done'))return;const d=req.result;if(!d)throw new Error('Tài liệu không còn tồn tại.');if(folder&&!folder.result)throw new Error('Thư mục không còn tồn tại.');
   if('name' in patch){d.name=pdfName(patch.name);d.updatedAt=Date.now()}
   if('folderId' in patch){d.folderId=patch.folderId||null;d.updatedAt=Date.now()}
   if('favorite' in patch)d.favorite=!!patch.favorite;
   if('lastOpened' in patch)d.lastOpened=Date.now();
   s.put(d);c.done(d);
  });req.onsuccess=finish;if(folder)folder.onsuccess=finish;
 })}
 remove(id){return this.run(['documents','files'],'readwrite',c=>{c.store('documents').delete(id);c.store('files').delete(id);c.done(true)})}
 addFolder(name){return this.run(['folders'],'readwrite',c=>{const s=c.store('folders'),req=s.getAll();req.onsuccess=c.guard(()=>{const f=createFolder(name);if(req.result.length>=LIMITS.folders)throw new Error('Kho tối đa '+LIMITS.folders+' thư mục.');if(req.result.some(x=>x.nameKey===f.nameKey))throw new Error('Tên thư mục đã tồn tại.');s.add(f);c.done(f)})})}
 renameFolder(id,name){return this.run(['folders'],'readwrite',c=>{const s=c.store('folders'),req=s.getAll();req.onsuccess=c.guard(()=>{const f=req.result.find(f=>f.id===id);if(!f)throw new Error('Thư mục không còn tồn tại.');const n=folderName(name),key=folderKey(n);if(req.result.some(x=>x.id!==id&&x.nameKey===key))throw new Error('Tên thư mục đã tồn tại.');f.name=n;f.nameKey=key;s.put(f);c.done(f)})})}
 removeFolder(id){return this.run(['folders','documents'],'readwrite',c=>{const docs=c.store('documents'),req=docs.getAll();req.onsuccess=c.guard(()=>{for(const d of req.result)if(d.folderId===id){d.folderId=null;d.updatedAt=Date.now();docs.put(d)}c.store('folders').delete(id);c.done(true)})})}
 restore(backup){return this.run(ALL,'readwrite',c=>{const f=c.store('folders'),d=c.store('documents'),b=c.store('files'),fr=f.getAll(),dr=d.getAll();
  const finish=c.guard(()=>{if(fr.readyState!=='done'||dr.readyState!=='done')return;const plan=planRestore(fr.result,dr.result,backup);for(const x of plan.folders)f.add(x);for(const x of plan.documents){d.add(x.meta);b.add({id:x.meta.id,blob:x.blob})}c.done(plan.documents.length)});
  fr.onsuccess=dr.onsuccess=finish;
 })}
}
