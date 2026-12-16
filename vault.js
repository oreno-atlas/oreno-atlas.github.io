// Atlas-specific authenticated encryption. No passphrase or exportable key is stored.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
export const iterations=310000;
export const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s)};
const un64=s=>{if(typeof s!=='string'||s.length>60_000_000)throw Error('暗号形式が不正です');return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
export const freshSalt=()=>b64(crypto.getRandomValues(new Uint8Array(16)));
export async function derive(pass,salt){if(!pass||un64(salt).length!==16)throw Error('パスフレーズまたは暗号形式が不正です');const base=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt:un64(salt),iterations,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
export function envelope(text,kind){const e=JSON.parse(text);if(e?.format!==`atlas-${kind}-v1`||un64(e.iv).length!==12||un64(e.salt).length!==16||e.iterations!==iterations||un64(e.data).length<16)throw Error('対応していない暗号形式です');return e}
export async function seal(bytes,key,salt,kind,id=''){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(`Atlas:${kind}:v1:${id}`)},key,bytes);return JSON.stringify({format:`atlas-${kind}-v1`,iterations,salt,iv:b64(iv),data:b64(new Uint8Array(data))})}
export async function unseal(text,key,salt,kind,id=''){const e=envelope(text,kind);if(e.salt!==salt)throw Error('保管庫が変更されています');try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(e.iv),additionalData:enc.encode(`Atlas:${kind}:v1:${id}`)},key,un64(e.data)))}catch{throw Error('パスフレーズが違うか、暗号データが破損しています')}}
export const sealJSON=(value,key,salt)=>seal(enc.encode(JSON.stringify(value)),key,salt,'index');
export const openJSON=async(text,key,salt)=>JSON.parse(dec.decode(await unseal(text,key,salt,'index')));
// IndexedDB stores non-extractable keys and optional encrypted display snapshots.
// Cache updates never create or restore a deleted remembered-key record.
async function keyDB(scope,action,value){const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('atlas-remembered-key-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('keys');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});try{return await new Promise((resolve,reject)=>{const tx=db.transaction('keys',action==='get'?'readonly':'readwrite');const s=tx.objectStore('keys');let r;if(action==='cache'){r=s.get(scope);r.onsuccess=()=>{const current=r.result;if(current&&current.salt===value.salt&&current.revision===value.revision&&value.guard()&&(!current.displayAt||current.displayAt<=value.at)){s.put({...current,display:value.text,displayAt:value.at},scope)}}}else r=action==='get'?s.get(scope):action==='put'?s.put(value,scope):s.delete(scope);tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)})}finally{db.close()}}
export async function rememberScope(clientId,accountId){return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(`${clientId}:${accountId}`))))}
export const remembered=scope=>keyDB(scope,'get');
export const remember=(scope,key,salt)=>{if(key.extractable||key.algorithm.name!=='AES-GCM'||key.algorithm.length!==256)throw Error('鍵形式が不正です');return keyDB(scope,'put',{key,salt,revision:crypto.randomUUID()})};
export const forget=scope=>keyDB(scope,'delete');

// The AAD separates this optional snapshot from all OneDrive data and binds its account.
export async function readDisplay(scope,saved){if(!saved?.display)return null;return JSON.parse(dec.decode(await unseal(saved.display,saved.key,saved.salt,'display',scope)))}
export async function writeDisplay(scope,saved,value,at,guard){
 const bytes=enc.encode(JSON.stringify(value));if(bytes.length>16_000_000||!guard())return;
 const text=await seal(bytes,saved.key,saved.salt,'display',scope);if(!guard())return;
 await keyDB(scope,'cache',{salt:saved.salt,revision:saved.revision,text,at,guard});
}
