// Only app-folder-relative paths; signed transfer URLs never receive Graph tokens.
const BASE='https://graph.microsoft.com/v1.0', q=encodeURIComponent;
const fields='id,name,eTag,size,folder,parentReference';
export class GraphError extends Error{constructor(status,code=''){super(status===401?'Microsoftへの再接続が必要です':status===403?'OneDriveのアクセス権限を確認してください':status===409||status===412?'他の端末で更新されています。読み直してから再試行してください':`OneDrive通信エラー（HTTP ${status}）`);this.status=status;this.code=code}}
const rejected=e=>e instanceof GraphError&&[401,403,409,412,429].includes(e.status);
const safeURL=url=>{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error('OneDrive転送URLが不正です');return u.href};
export class Graph{
 constructor(token,guard=()=>{},fetcher=globalThis.fetch.bind(globalThis)){this.token=token;this.guard=guard;this.fetcher=fetcher;this.folders=new Map();this.completedLocks=new Map()}
 async request(path,options={}){this.guard();const token=await this.token();this.guard();const r=await this.fetcher(BASE+path,{...options,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(45000),headers:{...options.headers,Authorization:`Bearer ${token}`}});this.guard();if(!r.ok){let code='';try{code=(await r.json()).error?.code||''}catch{}throw new GraphError(r.status,code)}return r}
 async json(path,options){const r=await this.request(path,options);const value=await r.json();this.guard();return value}
 async signed(url,options={}){this.guard();const r=await this.fetcher(safeURL(url),{...options,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(120000)});this.guard();if(!r.ok)throw new GraphError(r.status);return r}
 async root(){if(!this.rootId){const item=await this.json('/me/drive/special/approot');if(!item.id||!item.folder)throw Error('Atlasの保存先を確認できません');this.rootId=item.id}return this.rootId}
 path(parent,name){return `/me/drive/items/${q(parent)}:/${q(name)}`}
 // OneDrive Personal can reject named-path reads of missing children (including
 // unreadable error bodies). Only a successful parent listing establishes absence.
 async findChildren(parent,names,downloadURL=false){
  const found=new Map();
  const base=`/me/drive/items/${q(parent)}/children`,target=new URL(BASE+base);let path=`${base}?$select=${fields}${downloadURL?",@microsoft.graph.downloadUrl":""}&$top=200`;const seen=new Set();
  while(path){if(seen.has(path))throw Error('OneDriveの一覧取得が循環しています');seen.add(path);const page=await this.json(path);
   if(!Array.isArray(page?.value)||page.value.some(x=>typeof x?.id!=='string'||!x.id||typeof x.name!=='string'))throw Error('OneDriveのフォルダー一覧の形式が不正です');
   for(const name of names){const matches=page.value.filter(x=>x.name.toLowerCase()===name.toLowerCase());if(matches.length>1||matches.length===1&&(matches[0].name!==name||found.has(name)))throw Error('OneDriveの保存名が一致しません');if(matches.length===1)found.set(name,matches[0])}if(found.size===names.length)return found;
   const next=page['@odata.nextLink'];if(next===undefined)return found;if(typeof next!=='string'||!next)throw Error('OneDriveの一覧継続情報が不正です');
   const u=new URL(next);if(u.origin!==target.origin||u.username||u.password||u.hash||decodeURIComponent(u.pathname)!==decodeURIComponent(target.pathname))throw Error('OneDriveの一覧継続先が不正です');path=u.pathname.slice(new URL(BASE).pathname.length)+u.search;
  }
 }
 async meta(parent,name,downloadURL=false){const selected=downloadURL&&!this.downloadSelectUnsupported;try{return (await this.findChildren(parent,[name],selected)).get(name)||null}catch(e){if(selected&&e instanceof GraphError&&e.status===400){this.downloadSelectUnsupported=true;return this.meta(parent,name)}throw e}}
 // One root listing establishes both regions; missing folders are never cached.
 async regions(){const root=await this.root(),names=['general','vault'],found=await this.findChildren(root,names);return Object.fromEntries(names.map(name=>{const item=found.get(name);if(item&&(!item.folder||!item.id))throw Error('保存先の形式が不正です');if(item)this.folders.set('/'+name,item.id);else this.folders.delete('/'+name);return [name,item?.id||null]}))}
 async item(id){return this.json(`/me/drive/items/${q(id)}`)}
 async createFolder(parent,name){const r=await this.request(`/me/drive/items/${q(parent)}/children`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,folder:{},'@microsoft.graph.conflictBehavior':'fail'})});const item=await r.json();this.guard();if(r.status!==201||!item.id||item.name!==name||!item.folder)throw Error('フォルダーの作成を確認できません');return item}
 async folder(parts,create=false){let parent=await this.root(),key='';for(const name of parts){key+='/'+name;if(this.folders.has(key)){parent=this.folders.get(key);continue}let item=await this.meta(parent,name);if(!item&&create){try{item=await this.createFolder(parent,name)}catch(e){if(e.status!==409&&e.status!==412)throw e;item=await this.meta(parent,name)}}if(!item)return null;if(!item.folder||!item.id)throw Error('保存先の形式が不正です');parent=item.id;this.folders.set(key,parent)}return parent}
 async read(parent,name,limit=60_000_000){if(!parent)return null;let item=await this.meta(parent,name,true);if(!item)return null;if(!item['@microsoft.graph.downloadUrl']){const fresh=await this.item(item.id);if(fresh.eTag!==item.eTag)throw Error('OneDriveの内容が変更されました');item=fresh}if(item.folder||!item.id||!item.eTag||!Number.isSafeInteger(item.size)||item.size<0||item.size>limit)throw Error('保存ファイルの形式またはサイズが不正です');const r=await this.signed(item['@microsoft.graph.downloadUrl']);const bytes=await this.readBytes(r,limit);this.guard();const current=await this.item(item.id);if(current.id!==item.id||current.eTag!==item.eTag||current.size!==item.size||bytes.length!==item.size)throw Error('読み込み中にOneDriveの内容が変更されました');return {item,bytes,text:()=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)}}
 async readBytes(r,limit){if(Number(r.headers.get('content-length')||0)>limit)throw Error('保存ファイルの容量上限を超えています');if(!r.body){const b=new Uint8Array(await r.arrayBuffer());if(b.length>limit)throw Error('保存ファイルの容量上限を超えています');return b}const reader=r.body.getReader(),chunks=[];let length=0;try{for(;;){const {done,value}=await reader.read();this.guard();if(done)break;length+=value.length;if(length>limit)throw Error('保存ファイルの容量上限を超えています');chunks.push(value)}}catch(e){await reader.cancel().catch(()=>{});throw e}finally{reader.releaseLock()}const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}return bytes}
 async writeVerified(parent,name,bytes,prior,prepared){try{return prior?await this.replace(prior,bytes,prepared):await this.putNew(parent,name,bytes)}catch(e){if(rejected(e))throw e;try{const r=await this.read(parent,name,Math.max(bytes.length,1));if(r&&(!prior||r.item.id===prior.id&&r.item.eTag!==prior.eTag)&&r.bytes.length===bytes.length&&r.bytes.every((b,i)=>b===bytes[i]))return r.item}catch{}throw e}}
 async putNew(parent,name,bytes){const r=await this.request(`${this.path(parent,name)}:/content?@microsoft.graph.conflictBehavior=fail`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:bytes});const item=await r.json();this.guard();if(r.status!==201||item.name!==name||!item.id||!item.eTag||item.size!==bytes.length||item.parentReference?.id!==parent)throw Error('OneDriveへの新規保存を確認できません');return item}
 async beginReplace(prior){return this.json(`/me/drive/items/${q(prior.id)}/createUploadSession`,{method:'POST',headers:{'Content-Type':'application/json','If-Match':prior.eTag},body:JSON.stringify({item:{'@microsoft.graph.conflictBehavior':'replace'}})})}
 // Under the region lock, overlap the conditional session handshake with the
 // listing. Neither request uploads data. Wait for both even on a conflict.
 async prepareIndex(parent,name,prior,folderName){
  const [listing,session]=await Promise.allSettled([
   this.findChildren(parent,folderName?[name,folderName]:[name]),
   prior?this.beginReplace(prior):null
  ]);
  if(listing.status==='rejected')throw listing.reason;
  const current=listing.value.get(name);
  if((current?.id||null)!==(prior?.id||null)||(current?.eTag||null)!==(prior?.eTag||null))throw Error('他の端末で更新されています。読み直してください');
  if(session.status==='rejected')throw session.reason;
  if(prior&&!session.value?.uploadUrl)throw Error('保存先の準備ができません');
  const folder=folderName&&listing.value.get(folderName);
  if(folder&&(!folder.folder||!folder.id))throw Error('保存先の形式が不正です');
  return {session:session.value,originals:folder?.id};
 }
 async replace(prior,bytes,prepared){const session=prepared||await this.beginReplace(prior);let item;for(let start=0;start<bytes.length;start+=3276800){const end=Math.min(start+3276800,bytes.length);const r=await this.signed(session.uploadUrl,{method:'PUT',headers:{'Content-Range':`bytes ${start}-${end-1}/${bytes.length}`},body:bytes.slice(start,end)});if(end<bytes.length){if(r.status!==202)throw Error('分割保存が中断しました')}else{if(r.status!==200&&r.status!==201)throw Error('保存完了を確認できません');item=await r.json()}}this.guard();if(item?.id!==prior.id||!item.eTag||item.eTag===prior.eTag||item.size!==bytes.length)throw Error('OneDriveの更新結果を確認できません');return item}
 async remove(item){await this.request(`/me/drive/items/${q(item.id)}`,{method:'DELETE',headers:{'If-Match':item.eTag}})}
 // Only a completed operation can leave a cleanup receipt. Never expire a lock by age.
 completed(parent,id){
  const key='atlas-completed-lock:'+parent;
  if(id===undefined){
   try{return this.completedLocks.get(parent)||sessionStorage.getItem(key)}catch{return this.completedLocks.get(parent)}
  }
  if(id)this.completedLocks.set(parent,id);else this.completedLocks.delete(parent);
  try{if(id)sessionStorage.setItem(key,id);else sessionStorage.removeItem(key)}catch{}
 }
 async cleanupLock(parent,id){
  const current=await this.meta(parent,'atlas-write-lock');
  if(current?.id===id){
   if(!current.eTag||current.folder?.childCount!==0)throw Error('空の保存ロックを確認できません');
   await this.remove(current);
  }
  this.completed(parent,null);
 }
 async locked(parent,operation){
  this.lockCleanupWarning=false;
  const name='atlas-write-lock',previous=this.completed(parent);
  if(previous)await this.cleanupLock(parent,previous);
  let lock;
  try{lock=await this.createFolder(parent,name)}
  catch(e){
   if(e.status===409||e.status===412)throw Error('別の端末で保存中か、前回の保存ロックが残っています。設定の復旧手順を確認してください');
   throw e;
  }
  let uncertain=false;
  const mutate=async fn=>{
   try{return await fn()}catch(e){if(!rejected(e))uncertain=true;throw e}
  };
  try{
   if(!lock.eTag){
    const current=await this.item(lock.id);
    if(current.id!==lock.id||!current.eTag||!current.folder||current.name!==name)throw Error('保存ロックを確認できません');
    lock=current;
   }
   return await operation(mutate);
  }finally{
   if(uncertain)this.lockCleanupWarning=true;
   else{
    this.completed(parent,lock.id);
    try{
     if(!lock.eTag)throw Error();
     await this.remove(lock);
     this.completed(parent,null);
    }catch{
     try{await this.cleanupLock(parent,lock.id)}catch{this.lockCleanupWarning=true}
    }
   }
  }
 }
}
