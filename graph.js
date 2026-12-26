// Only app-folder-relative paths; signed transfer URLs never receive Graph tokens.
const BASE='https://graph.microsoft.com/v1.0', q=encodeURIComponent;
const fields='id,name,eTag,size,folder,parentReference';
export class GraphError extends Error{constructor(status,code=''){super(status===401?'Microsoftへの再接続が必要です':status===403?'OneDriveのアクセス権限を確認してください':status===409||status===412?'他の端末で更新されています。読み直してから再試行してください':`OneDrive通信エラー（HTTP ${status}）`);this.status=status;this.code=code}}
const rejected=e=>e instanceof GraphError&&[401,403,409,412,429].includes(e.status);
const safeURL=url=>{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error('OneDrive転送URLが不正です');return u.href};
export class Graph{
 constructor(token,guard=()=>{},fetcher=globalThis.fetch.bind(globalThis)){this.token=token;this.guard=guard;this.fetcher=fetcher;this.folders=new Map()}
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
 async read(parent,name,limit=60_000_000,known){if(!parent)return null;let item=known||await this.meta(parent,name,true);if(!item)return null;if(!item['@microsoft.graph.downloadUrl']){const fresh=await this.item(item.id);if(fresh.eTag!==item.eTag)throw Error('OneDriveの内容が変更されました');item=fresh}if(item.folder||!item.id||!item.eTag||!Number.isSafeInteger(item.size)||item.size<0||item.size>limit)throw Error('保存ファイルの形式またはサイズが不正です');const r=await this.signed(item['@microsoft.graph.downloadUrl']);const bytes=await this.readBytes(r,limit);this.guard();const current=await this.item(item.id);if(current.id!==item.id||current.eTag!==item.eTag||current.size!==item.size||bytes.length!==item.size)throw Error('読み込み中にOneDriveの内容が変更されました');return {item,bytes,text:()=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)}}
 async readBytes(r,limit){if(Number(r.headers.get('content-length')||0)>limit)throw Error('保存ファイルの容量上限を超えています');if(!r.body){const b=new Uint8Array(await r.arrayBuffer());if(b.length>limit)throw Error('保存ファイルの容量上限を超えています');return b}const reader=r.body.getReader(),chunks=[];let length=0;try{for(;;){const {done,value}=await reader.read();this.guard();if(done)break;length+=value.length;if(length>limit)throw Error('保存ファイルの容量上限を超えています');chunks.push(value)}}catch(e){await reader.cancel().catch(()=>{});throw e}finally{reader.releaseLock()}const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}return bytes}
 async writeVerified(parent,name,bytes){
  try{return await this.putNew(parent,name,bytes)}
  catch(error){
   if(rejected(error))throw error;
   const result=await this.read(parent,name,bytes.length).catch(()=>null);
   if(result&&result.bytes.length===bytes.length&&result.bytes.every((b,i)=>b===bytes[i]))return result.item;
   throw error;
  }
 }
 async putNew(parent,name,bytes){const r=await this.request(`${this.path(parent,name)}:/content?@microsoft.graph.conflictBehavior=fail`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:bytes});const item=await r.json();this.guard();if(r.status!==201||item.name!==name||!item.id||!item.eTag||item.size!==bytes.length||item.parentReference?.id!==parent)throw Error('OneDriveへの新規保存を確認できません');return item}
 async remove(item){await this.request(`/me/drive/items/${q(item.id)}`,{method:'DELETE',headers:{'If-Match':item.eTag}})}
 // The immutable bootstrap selects one marker by ID. Its name is the current
 // snapshot. Concurrent initializers cannot both create the bootstrap.
 async indexState(parent,name){
  let list;
  try{list=await this.findChildren(parent,[name,'atlas-root.json'],!this.downloadSelectUnsupported)}
  catch(e){
   if(e.status!==400||this.downloadSelectUnsupported)throw e;
   this.downloadSelectUnsupported=true;
   list=await this.findChildren(parent,[name,'atlas-root.json']);
  }
  const legacy=list.get(name),root=list.get('atlas-root.json');
  if(root&&(!root.eTag||root.folder))throw Error('保存先の参照情報が不正です');
  if(legacy&&(!legacy.eTag||legacy.folder))throw Error('旧索引を確認できません');
  const source=legacy?[legacy.id,legacy.eTag]:null;
  if(!root)return {source,legacy};
  const manifest=await this.read(parent,root.name,4096,root);
  const {marker,origin}=JSON.parse(manifest.text());
  if(typeof marker!=='string'||!marker||JSON.stringify(source)!==JSON.stringify(origin))
   throw Error('旧アプリの更新と競合しました。両方のデータを保持しています');
  const head=await this.item(marker);
  if(head.id!==marker||!head.folder||!head.eTag||head.parentReference?.id!==parent||!/^atlas-head-[0-9a-f-]{36}$/.test(head.name))
   throw Error('保存先の識別情報が不正です');
  return {source,head,root:{id:root.id,eTag:root.eTag}};
 }
 async readIndex(parent,name,limit){
  if(!parent)return null;
  const {legacy,head,source,root}=await this.indexState(parent,name);
  if(!head)return legacy?this.read(parent,name,limit,legacy):null;
  const result=await this.read(parent,head.name.slice(11)+'-'+name,limit);
  if(!result)throw Error('最新の管理情報が見つかりません');
  result.item={...result.item,head,source,root};
  return result;
 }
 async commitIndex(parent,name,bytes,prior,guard){
  const source=prior?.head?prior.source:prior?[prior.id,prior.eTag]:null;
  const key=crypto.randomUUID(),next='atlas-head-'+key;
  guard();
  const snapshot=await this.writeVerified(parent,key+'-'+name,bytes);
  const dropUnused=()=>this.remove(snapshot).catch(()=>{});
  guard();
  let head,root=prior?.root;
  if(!prior?.head){
   head=await this.createFolder(parent,next);
   if(!head.eTag)head=await this.item(head.id);
   if(!head.eTag||head.name!==next||!head.folder)throw Error('保存先を確認できません');
   const state=await this.indexState(parent,name);
   if(state.root||JSON.stringify(state.source)!==JSON.stringify(source)){await dropUnused();throw new GraphError(412)}
   guard();
   const data=new TextEncoder().encode(JSON.stringify({marker:head.id,origin:source}));
   try{root=await this.writeVerified(parent,'atlas-root.json',data)}
   catch(error){if(rejected(error))await dropUnused();throw error}
  }else{
   // Check the frozen v1 source, then CAS the actual commit, never a session.
   const old=prior.head;
   const list=await this.findChildren(parent,[name,'atlas-root.json']);
   const legacy=list.get(name),current=list.get('atlas-root.json');
   if(current?.id!==root.id||current.eTag!==root.eTag||JSON.stringify(legacy?[legacy.id,legacy.eTag]:null)!==JSON.stringify(source)){
    await dropUnused();throw Error('旧アプリまたは保存先の更新と競合しました');
   }
   guard();
   try{
    head=await this.json('/me/drive/items/'+q(old.id),{method:'PATCH',headers:{'Content-Type':'application/json','If-Match':old.eTag},body:JSON.stringify({name:next})});
    if(head.id!==old.id||head.name!==next||!head.eTag||head.eTag===old.eTag)throw Error('保存結果を確認できません');
   }catch(error){
    if(rejected(error)){await dropUnused();throw error}
    head=await this.item(old.id);
    if(head.id!==old.id||head.name!==next||!head.eTag||head.eTag===old.eTag)throw error;
   }
   // The old snapshot is immutable. Only its successful successor can retire it.
   await this.remove(prior).catch(()=>{});
  }
  return {...snapshot,source,head,root};
 }
}
