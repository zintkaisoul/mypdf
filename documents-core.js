// Local document library helpers and portable backup format (no cloud, no base64).
import {crc32} from './converter-core.js?v=150';
export const LIMITS={file:150*1024*1024,total:250*1024*1024,docs:500,folders:100,manifest:2*1024*1024};
const MAGIC=new TextEncoder().encode('MYPDFB1\n');
export function newId(){return globalThis.crypto.randomUUID?.()||Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')}
export function normalized(s){return String(s||'').normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().trim()}
export function folderKey(s){return String(s||'').normalize('NFC').trim().toLocaleLowerCase('vi')}
export function pdfName(n){const s=String(n||'').trim().replace(/\.pdf$/i,'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim();if(!s)throw new Error('Tên PDF không được để trống.');return s.slice(0,150)+'.pdf'}
export function folderName(n){const s=String(n||'').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim();if(!s)throw new Error('Tên thư mục không được để trống.');return s.slice(0,100)}
export function createFolder(name,id=newId(),now=Date.now()){name=folderName(name);return {id,name,nameKey:folderKey(name),createdAt:now}}
export function createDocument(name,blob,pages,folderId=null,id=newId(),now=Date.now()){
 if(!(blob instanceof Blob)||!blob.size||blob.size>LIMITS.file)throw new Error('PDF phải có dung lượng từ 1 byte đến 150 MB.');
 if(!Number.isSafeInteger(pages)||pages<1)throw new Error('PDF không có trang hợp lệ.');
 return {meta:{id,name:pdfName(name),folderId:folderId||null,size:blob.size,pages,createdAt:now,updatedAt:now,lastOpened:0,favorite:false},blob};
}
export function checkCapacity(existing,newRecords){
 if(existing.length+newRecords.length>LIMITS.docs)throw new Error('Kho tối đa '+LIMITS.docs+' tài liệu.');
 if([...existing,...newRecords].reduce((n,d)=>n+d.size,0)>LIMITS.total)throw new Error('Kho đã vượt giới hạn 250 MB. Hãy sao lưu và dọn bớt tài liệu.');
}
export function filterDocs(docs,folders,{query='',scope='all',folderId=null,sort='updated'}={}){
 const fNames=new Map(folders.map(f=>[f.id,f.name])),q=normalized(query);
 let list=docs.filter(d=>(scope==='favorites'?d.favorite:scope==='recent'?d.lastOpened>0:scope==='folder'?d.folderId===folderId:true)&&(!q||normalized(d.name+' '+(fNames.get(d.folderId)||'')).includes(q)));
 if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name,'vi',{numeric:true,sensitivity:'base'}));
 else if(sort==='size')list.sort((a,b)=>b.size-a.size||b.updatedAt-a.updatedAt);
 else if(sort==='recent'||scope==='recent')list.sort((a,b)=>b.lastOpened-a.lastOpened||b.updatedAt-a.updatedAt);
 else list.sort((a,b)=>b.updatedAt-a.updatedAt||a.name.localeCompare(b.name,'vi'));
 return list;
}
const abort=signal=>{if(signal?.aborted)throw new DOMException('Đã hủy','AbortError')};
function integer(n,min=0,max=Number.MAX_SAFE_INTEGER){return Number.isSafeInteger(n)&&n>=min&&n<=max}
function validId(id){return typeof id==='string'&&id.length>0&&id.length<=128}
function cleanTime(n){return integer(n,0,8640000000000000)?n:0}
export async function makeBackup(snapshot,{signal,progress=()=>{}}={}){
 const {documents,folders,files}=snapshot;checkCapacity([],documents);
 if(folders.length>LIMITS.folders)throw new Error('Quá nhiều thư mục.');
 const map=new Map(files.map(f=>[f.id,f.blob])),parts=[],manifest={version:1,folders:folders.map(f=>({id:f.id,name:f.name,createdAt:f.createdAt})),documents:[]};
 for(let i=0;i<documents.length;i++){
  abort(signal);const d=documents[i],blob=map.get(d.id);if(!(blob instanceof Blob)||blob.size!==d.size)throw new Error('Dữ liệu kho không đồng nhất. Không tạo sao lưu.');
  progress(i,documents.length,'Đang sao lưu '+(i+1)+'/'+documents.length+' PDF');
  const checksum=crc32(new Uint8Array(await blob.arrayBuffer()));abort(signal);
  manifest.documents.push({...d,checksum});parts.push(blob);
 }
 const json=new TextEncoder().encode(JSON.stringify(manifest));if(json.length>LIMITS.manifest)throw new Error('Danh mục sao lưu quá lớn.');
 const header=new Uint8Array(12);header.set(MAGIC);new DataView(header.buffer).setUint32(8,json.length,true);
 return new Blob([header,json,...parts],{type:'application/octet-stream'});
}
export async function parseBackup(file,{signal,progress=()=>{},validatePDF}={}){
 if(!(file instanceof Blob)||file.size<12||file.size>LIMITS.total+LIMITS.manifest+12)throw new Error('File sao lưu không hợp lệ hoặc quá lớn.');
 const h=new Uint8Array(await file.slice(0,12).arrayBuffer());if(MAGIC.some((b,i)=>b!==h[i]))throw new Error('Không phải file sao lưu MyPDF.');
 const len=new DataView(h.buffer).getUint32(8,true);if(!len||len>LIMITS.manifest||12+len>file.size)throw new Error('Danh mục sao lưu không hợp lệ.');
 let m;try{m=JSON.parse(await file.slice(12,12+len).text())}catch{throw new Error('Danh mục sao lưu bị lỗi.')}
 if(m?.version!==1||!Array.isArray(m.folders)||!Array.isArray(m.documents)||m.folders.length>LIMITS.folders||m.documents.length>LIMITS.docs)throw new Error('Phiên bản hoặc danh mục sao lưu không được hỗ trợ.');
 const ids=new Set(),folders=[],keys=new Set();
 for(const f of m.folders){if(!validId(f?.id)||ids.has(f.id)||typeof f.name!=='string'||!f.name.trim()||f.name.length>100)throw new Error('Thông tin thư mục không hợp lệ.');
  const item=createFolder(f.name,f.id,cleanTime(f.createdAt));if(keys.has(item.nameKey))throw new Error('Trùng tên thư mục trong sao lưu.');keys.add(item.nameKey);ids.add(item.id);folders.push(item)}
 const documents=[];let offset=12+len,total=0;const docIds=new Set();
 for(let i=0;i<m.documents.length;i++){
  abort(signal);const d=m.documents[i];
  if(!validId(d?.id)||docIds.has(d.id)||typeof d.name!=='string'||d.name.length>154||!d.name.trim()||!(d.folderId===null||ids.has(d.folderId))||!integer(d.size,1,LIMITS.file)||!integer(d.pages,1)||!integer(d.checksum,0,0xffffffff)||offset+d.size>file.size)throw new Error('Thông tin PDF trong sao lưu không hợp lệ.');
  total+=d.size;if(total>LIMITS.total)throw new Error('Kho sao lưu vượt 250 MB.');
  docIds.add(d.id);progress(i,m.documents.length,'Đang kiểm tra PDF '+(i+1)+'/'+m.documents.length);
  const blob=file.slice(offset,offset+d.size,'application/pdf');offset+=d.size;
  const bytes=new Uint8Array(await blob.arrayBuffer());abort(signal);if(crc32(bytes)!==d.checksum)throw new Error('File sao lưu bị lỗi ở PDF '+d.name+'.');
  const pages=validatePDF?await validatePDF(bytes):d.pages;abort(signal);if(pages!==d.pages)throw new Error('Số trang PDF không khớp: '+d.name);
  documents.push({meta:{id:d.id,name:pdfName(d.name),folderId:d.folderId,size:d.size,pages,createdAt:cleanTime(d.createdAt),updatedAt:cleanTime(d.updatedAt),lastOpened:cleanTime(d.lastOpened),favorite:d.favorite===true},blob});
 }
 if(offset!==file.size)throw new Error('File sao lưu có dữ liệu dư hoặc bị cắt.');
 return {folders,documents};
}
// Restore copies into existing library; same-name folders are reused, all PDF IDs are new.
export function planRestore(existingFolders,existingDocs,backup,idFactory=newId){
 const known=new Map(existingFolders.map(f=>[f.nameKey,f])),folderMap=new Map(),newFolders=[];
 for(const f of backup.folders){let dest=known.get(f.nameKey);if(!dest){dest={...f,id:idFactory()};known.set(dest.nameKey,dest);newFolders.push(dest)}folderMap.set(f.id,dest.id)}
 if(existingFolders.length+newFolders.length>LIMITS.folders)throw new Error('Kho tối đa '+LIMITS.folders+' thư mục.');
 const documents=backup.documents.map(({meta,blob})=>({meta:{...meta,id:idFactory(),folderId:meta.folderId?folderMap.get(meta.folderId)||null:null},blob}));
 checkCapacity(existingDocs,documents.map(d=>d.meta));return {folders:newFolders,documents};
}
