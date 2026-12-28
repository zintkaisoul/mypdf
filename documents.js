import {LIMITS,createDocument,filterDocs,makeBackup,parseBackup,pdfName} from './documents-core.js?v=160';
import {openStore} from './document-store.js?v=160';
const $=id=>document.getElementById(id),formatSize=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':(n/1024).toFixed(0)+' KB';
const asFile=(blob,name)=>new File([blob],name,{type:'application/pdf'});
const localDate=n=>n?new Date(n).toLocaleDateString('vi-VN'):'Chưa mở';
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
function share(blob,name,toast){const f=new File([blob],name,{type:blob.type});if(!navigator.share||!navigator.canShare?.({files:[f]})){download(blob,name);toast('Thiết bị không hỗ trợ chia sẻ tệp này; đã gửi yêu cầu tải xuống.');return}navigator.share({files:[f],title:name}).catch(e=>{if(e.name!=='AbortError')toast('Không chia sẻ được. Hãy tải xuống.')})}
const button=(label,action,cls='secondary')=>{const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.onclick=action;return b};
export function createDocumentManager({PDFLib,hasWorkspace,getWorkspace,onOpen,modal,toast,onLibraryChange=()=>{}}){
 const panel=$('docs-panel'),filter=$('docs-filter'),search=$('docs-search'),sort=$('docs-sort'),status=$('docs-status'),list=$('docs-list');
 let storePromise=null,docs=[],folders=[],busy=false,ready=false,controller=null,backupBlob=null,backupName='',externalSaving=false,externalOpening=false;
 const getStore=()=>storePromise||(storePromise=openStore().catch(e=>{storePromise=null;throw e}));
 const validatePDF=async bytes=>{const d=await PDFLib.PDFDocument.load(bytes,{updateMetadata:false});const n=d.getPageCount();if(n<1)throw new Error('PDF không có trang.');return n};
 function currentFolder(){return filter.value.startsWith('folder:')?filter.value.slice(7):null}
 function controls(){
  panel.querySelectorAll('button,input,select').forEach(el=>{if(el.id==='docs-cancel')return;el.disabled=busy||(!ready&&!['docs-close','docs-retry'].includes(el.id))});
  $('docs-close').disabled=busy;$('docs-cancel').hidden=!controller;$('docs-cancel').disabled=!controller;
  $('docs-save-current').disabled=busy||!ready||!hasWorkspace();
  $('docs-rename-folder').disabled=busy||!ready||!currentFolder();$('docs-delete-folder').disabled=busy||!ready||!currentFolder();
  $('docs-download-backup').disabled=busy||!backupBlob;$('docs-share-backup').disabled=busy||!backupBlob;
  $('docs-persist').disabled=busy||!ready||typeof navigator.storage?.persist!=='function';
 }
 function clearBackup(){backupBlob=null;backupName='';$('docs-backup-ready').hidden=true}
 function render(){
  const old=filter.value;filter.replaceChildren();
  for(const [v,label] of [['all','Tất cả tài liệu'],['recent','Mở gần đây'],['favorites','Yêu thích'],['root','Không thuộc thư mục']])filter.append(new Option(label,v));
  for(const f of folders.slice().sort((a,b)=>a.name.localeCompare(b.name,'vi')))filter.append(new Option('📁 '+f.name,'folder:'+f.id));
  filter.value=[...filter.options].some(o=>o.value===old)?old:'all';
  const selection=filter.value,scope=selection==='root'||selection.startsWith('folder:')?'folder':selection;
  const visible=filterDocs(docs,folders,{query:search.value,scope,folderId:currentFolder(),sort:sort.value});
  const total=docs.reduce((n,d)=>n+d.size,0);$('docs-count').textContent=docs.length+' PDF · '+folders.length+' thư mục';$('docs-size').textContent=formatSize(total)+' / 250 MB';$('docs-storage').value=total/LIMITS.total*100;$('docs-visible-count').textContent=visible.length+' tài liệu';
  const names=new Map(folders.map(f=>[f.id,f.name]));
  list.replaceChildren();
  if(!visible.length){const p=document.createElement('p');p.className='docs-empty';p.textContent=docs.length?'Không có tài liệu phù hợp.':'Kho đang trống. Thêm PDF hoặc lưu PDF đang mở.';list.append(p)}
  for(const d of visible){
   const row=document.createElement('article'),ico=document.createElement('div'),info=document.createElement('div'),name=document.createElement('strong'),sub=document.createElement('small'),folder=document.createElement('small'),actions=document.createElement('div');
   row.className='docs-item';ico.className='docs-file-icon';ico.textContent='PDF';info.className='docs-item-info';name.textContent=d.name;
   sub.textContent=d.pages+' trang · '+formatSize(d.size)+' · '+localDate(d.lastOpened||d.updatedAt);
   folder.textContent=names.get(d.folderId)||'Không thuộc thư mục';info.append(name,sub,folder);actions.className='docs-item-actions';
   const open=button('Mở',()=>openPDF(d.id),'primary'),fav=button(d.favorite?'★':'☆',()=>activity(async s=>{await s.update(d.id,{favorite:!d.favorite});clearBackup();await refresh();},d.favorite?'Đã bỏ yêu thích.':'Đã thêm yêu thích.')),more=button('•••',()=>details(d.id));
   fav.className='secondary docs-star'+(d.favorite?' is-favorite':'');fav.setAttribute('aria-label',(d.favorite?'Bỏ yêu thích ':'Yêu thích ')+d.name);fav.setAttribute('aria-pressed',String(d.favorite));more.setAttribute('aria-label','Tùy chọn '+d.name);open.setAttribute('aria-label','Mở '+d.name);actions.append(open,fav,more);row.append(ico,info,actions);list.append(row);
  }
  controls()
 }
 async function refresh(){const s=await getStore(),result=await s.snapshot();docs=result.documents;folders=result.folders;ready=true;render();onLibraryChange()}
 async function activity(fn,success='',cancelable=false){
  if(busy)return;busy=true;controller=cancelable?new AbortController():null;status.textContent='Đang xử lý…';controls();
  try{const s=await getStore();await fn(s,controller?.signal);if(success)status.textContent=success;else if(status.textContent==='Đang xử lý…')status.textContent='Hoàn tất.'}
  catch(e){status.textContent=controller?.signal.aborted?'Đã hủy.':'Không thực hiện được: '+(e?.message||String(e));}
  finally{controller=null;busy=false;controls()}
 }
 async function open(){panel.hidden=false;document.body.classList.add('docs-open');search.value='';status.textContent='Đang mở kho…';clearBackup();ready=false;controls();$('docs-close').focus();
  await activity(async()=>{await refresh();status.textContent='Kho lưu cục bộ đã sẵn sàng.';},'');
 }
 function hide(){if(busy)return;clearBackup();panel.hidden=true;document.body.classList.remove('docs-open')}
 async function saveExternal(file,pages){
  if(externalSaving||busy)throw new Error('Kho đang lưu dữ liệu khác. Vui lòng thử lại.');
  externalSaving=true;try{const s=await getStore();const record=createDocument(file.name,file,pages,null);await s.add([record]);if(!panel.hidden)await refresh();else onLibraryChange();return record.meta}
  finally{externalSaving=false}
 }
 function askName(title,value,action){
  const box=document.createElement('div'),input=document.createElement('input'),msg=document.createElement('p');input.value=value||'';input.type='text';input.placeholder='Tên';input.setAttribute('aria-label','Tên');msg.className='muted';box.append(input,msg);
  modal(title,box,[{label:'Hủy'},{label:'Lưu',primary:true,action:()=>{const n=input.value.trim();if(!n){msg.textContent='Vui lòng nhập tên.';return false}action(n)}}]);input.focus()
 }
 function confirm(title,message,action){modal(title,message,[{label:'Hủy'},{label:'Xác nhận',primary:true,action}])}
 async function openPDF(id){
  await activity(async s=>{const {meta,blob}=await s.get(id);await s.update(id,{lastOpened:true});onLibraryChange();const file=asFile(blob,meta.name);
   // Existing workspace pages are preserved; a copy is imported, never edited in-place.
   busy=false;hide();await onOpen(file);},'');
 }
 async function details(id){
  await activity(async s=>{const {meta,blob}=await s.get(id);
   const box=document.createElement('div'),nameLabel=document.createElement('label'),name=document.createElement('input'),folderLabel=document.createElement('label'),dest=document.createElement('select'),p=document.createElement('p');
   p.textContent=meta.pages+' trang · '+formatSize(meta.size);nameLabel.textContent='Tên PDF';name.type='text';name.value=meta.name;nameLabel.append(name);folderLabel.textContent='Thư mục';dest.append(new Option('Không thuộc thư mục',''));for(const f of folders)dest.append(new Option(f.name,f.id));dest.value=meta.folderId||'';folderLabel.append(dest);box.className='docs-detail-form';box.append(p,nameLabel,folderLabel);
   modal('Tùy chọn tài liệu',box,[
    {label:'Tải PDF',action:()=>{download(blob,meta.name);return false}},
    {label:'Chia sẻ / Lưu vào Tệp',action:()=>{share(blob,meta.name,toast);return false}},
    {label:'Xóa khỏi kho',action:()=>{confirm('Xóa PDF khỏi kho?',meta.name+' sẽ bị xóa khỏi kho MyPDF. File gốc bên ngoài và bản đã mở trong phiên không bị xóa.',()=>activity(async store=>{await store.remove(id);clearBackup();await refresh()},'Đã xóa PDF.'));return false}},
    {label:'Lưu thay đổi',primary:true,action:()=>{if(!name.value.trim()){name.focus();return false}activity(async store=>{await store.update(id,{name:name.value,folderId:dest.value||null});clearBackup();await refresh()},'Đã cập nhật tài liệu.');}}
   ]);
  },'');
 }
 $('docs-close').onclick=hide;$('docs-retry').onclick=open;
 filter.onchange=render;sort.onchange=render;search.oninput=render;
 $('docs-cancel').onclick=()=>controller?.abort();
 $('docs-import').onchange=()=>{const incoming=[...($('docs-import').files||[])];$('docs-import').value='';if(!incoming.length)return;
  const folderId=currentFolder();activity(async(s,signal)=>{
   if(incoming.length>LIMITS.docs)throw new Error('Chọn ít PDF hơn.');
   const records=[];let total=0;
   for(const [i,f] of incoming.entries()){if(signal.aborted)throw new DOMException('Đã hủy','AbortError');if(f.size>LIMITS.file||!f.size)throw new Error(f.name+': PDF phải nhỏ hơn 150 MB.');total+=f.size;if(total>LIMITS.total)throw new Error('Tổng PDF nhập vượt 250 MB.');
    status.textContent='Đang kiểm tra PDF '+(i+1)+'/'+incoming.length;const n=await validatePDF(new Uint8Array(await f.arrayBuffer()));records.push(createDocument(f.name,f,n,folderId))}
   if(signal.aborted)throw new DOMException('Đã hủy','AbortError');controller=null;controls();await s.add(records);clearBackup();await refresh();status.textContent='Đã lưu '+records.length+' PDF vào kho.';
  },'',true);
 };
 $('docs-save-current').onclick=()=>activity(async(s)=>{const w=await getWorkspace(),blob=new Blob([w.bytes],{type:'application/pdf'}),n=await validatePDF(w.bytes);await s.add([createDocument(w.name,blob,n,currentFolder())]);clearBackup();await refresh()},'Đã lưu bản sao PDF đang mở.');
 $('docs-new-folder').onclick=()=>askName('Tạo thư mục','',name=>activity(async s=>{const f=await s.addFolder(name);clearBackup();await refresh();filter.value='folder:'+f.id;render()},'Đã tạo thư mục.'));
 $('docs-rename-folder').onclick=()=>{const f=folders.find(f=>f.id===currentFolder());if(f)askName('Đổi tên thư mục',f.name,name=>activity(async s=>{await s.renameFolder(f.id,name);clearBackup();await refresh()},'Đã đổi tên thư mục.'))};
 $('docs-delete-folder').onclick=()=>{const f=folders.find(f=>f.id===currentFolder());if(f)confirm('Xóa thư mục?',f.name+' sẽ bị xóa; toàn bộ PDF bên trong được chuyển về nhóm Không thuộc thư mục, không bị xóa.',()=>activity(async s=>{await s.removeFolder(f.id);clearBackup();await refresh()},'Đã xóa thư mục và giữ lại PDF.'))};
 $('docs-make-backup').onclick=()=>activity(async(s,signal)=>{clearBackup();const snapshot=await s.snapshot(true);backupBlob=await makeBackup(snapshot,{signal,progress:(i,n,msg)=>{status.textContent=msg}});backupName='MyPDF-'+new Date().toISOString().slice(0,10)+'.mypdf-backup';$('docs-backup-summary').textContent=snapshot.documents.length+' PDF · '+formatSize(backupBlob.size);$('docs-backup-ready').hidden=false;status.textContent='Sao lưu sẵn sàng. Hãy tải về Tệp hoặc chia sẻ.'},'',true);
 $('docs-download-backup').onclick=()=>{if(backupBlob)download(backupBlob,backupName)};
 $('docs-share-backup').onclick=()=>{if(backupBlob)share(backupBlob,backupName,toast)};
 $('docs-restore').onchange=()=>{const f=$('docs-restore').files?.[0];$('docs-restore').value='';if(!f)return;
  confirm('Phục hồi bản sao lưu?', 'MyPDF sẽ kiểm tra file sao lưu, thêm bản sao mới của các PDF và dùng lại những thư mục có cùng tên. Tài liệu hiện tại không bị ghi đè. Phục hồi cùng file nhiều lần sẽ tạo bản trùng.',()=>activity(async(s,signal)=>{
   const backup=await parseBackup(f,{signal,validatePDF,progress:(i,n,msg)=>{status.textContent=msg}});
   if(signal.aborted)throw new DOMException('Đã hủy','AbortError');controller=null;controls();status.textContent='Đang ghi kho…';const count=await s.restore(backup);clearBackup();await refresh();filter.value='all';render();status.textContent='Đã phục hồi '+count+' PDF.';
  },'',true));
 };
 $('docs-persist').onclick=()=>activity(async()=>{const persisted=await navigator.storage.persist();status.textContent=persisted?'Trình duyệt đã cấp quyền lưu bền vững. Vẫn nên sao lưu định kỳ.':'Trình duyệt chưa cấp quyền lưu bền vững. Hãy sao lưu định kỳ.'});
 async function getHomeSnapshot(){const store=await getStore();return store.snapshot()}
 async function openSaved(id){if(externalOpening||busy)return;externalOpening=true;try{const store=await getStore(),{meta,blob}=await store.get(id);await store.update(id,{lastOpened:true});onLibraryChange();await onOpen(asFile(blob,meta.name))}catch(e){toast('Không thể mở PDF: '+(e.message||e))}finally{externalOpening=false}}
 controls();return {open,saveExternal,getHomeSnapshot,openSaved};
}
