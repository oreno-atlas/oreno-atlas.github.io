import assert from 'node:assert/strict';
import {Cloud,view,split,changedRegions,emptyGeneral,emptyVault,validateGeneral,validateVault,CLIENT,PIN,AUTH_REV,INTENT,EVENT,AUTH_HINT} from './cloud.js';
import {Graph,GraphError} from './graph.js';
import {freshSalt,derive,sealJSON,openJSON,seal,unseal,envelope,rememberScope,remember,remembered} from './vault.js';
import {fixture,id} from './tests/fixture.mjs';
const cases=[];const test=(name,fn)=>cases.push([name,fn]);
const {general,vault}=fixture(),copy=structuredClone,enc=new TextEncoder(),dec=new TextDecoder();
const salt=freshSalt(),key=await derive('synthetic-test-passphrase',salt);
test('AES-GCM roundtrip, random IV, wrong passphrase and tamper',async()=>{const text=await sealJSON(vault,key,salt),other=await sealJSON(vault,key,salt);assert.notEqual(text,other);assert.notEqual(envelope(text,'index').iv,envelope(other,'index').iv);assert.deepEqual(await openJSON(text,key,salt),vault);assert(!text.includes('労働条件通知書'));assert.equal(key.extractable,false);await assert.rejects(openJSON(text,await derive('wrong',salt),salt));const bad=JSON.parse(text);bad.data=(bad.data[0]==='A'?'B':'A')+bad.data.slice(1);await assert.rejects(openJSON(JSON.stringify(bad),key,salt));assert.throws(()=>envelope('{}','index'))});
test('original ciphertext binds the original ID and kind',async()=>{const bytes=enc.encode('test original');const text=await seal(bytes,key,salt,'original',id(99));assert.deepEqual(await unseal(text,key,salt,'original',id(99)),bytes);await assert.rejects(unseal(text,key,salt,'original',id(98)));await assert.rejects(unseal(text,key,salt,'index'))});
test('instructions are optional for old data and roundtrip only in general',()=>{const old=view(general,null);assert.deepEqual(old.instructions,[]);assert.deepEqual(changedRegions(split(old,general,null),general,null),[]);const s=view(general,vault);const text='\n架空の指示書\n  行末  \n';s.instructions.push({id:id(91),title:'架空の指示書',body:text,updatedAt:'2026-12-03T12:00:00.000Z'});const parts=split(s,general,vault);assert.deepEqual(changedRegions(parts,general,vault),['general']);assert.deepEqual(parts.vault,vault);assert.equal(view(parts.general,null).instructions[0].body,text);assert.throws(()=>validateGeneral({...parts.general,instructions:[{...parts.general.instructions[0],body:123}]}));const locked=view(parts.general,null);locked.instructions=[];assert.deepEqual(split(locked,parts.general,null).general.instructions,[])});
test('split and merge roundtrip preserves both regions',()=>{const s=view(general,vault);assert.deepEqual(split(s,general,vault),{general,vault});assert.deepEqual(changedRegions(split(s,general,vault),general,vault),[])});
test('locked general edit does not write or reveal vault',()=>{const s=view(general,null);assert.equal(s.history.length,0);assert.equal(s.docs.length,1);assert(!JSON.stringify(s).includes(id(4)));s.assets[0].title='変更済み';const parts=split(s,general,null);assert.equal(parts.vault,null);assert.deepEqual(changedRegions(parts,general,vault),['general']);assert(!JSON.stringify(parts.general).includes(id(4)))});
test('unlocked general edit preserves private links',()=>{const s=view(general,vault);s.assets[0].title='変更済み';const p=split(s,general,vault);assert.deepEqual(p.vault,vault);assert.deepEqual(changedRegions(p,general,vault),['general'])});
test('vault links remain encrypted even when asset is plain',()=>{const s=view(general,vault);s.assets[0].links.push(id(1));const p=split(s,general,vault);assert.deepEqual(p.general,general);assert.deepEqual(p.vault.assetLinks[id(21)],[id(4),id(1)]);assert(!JSON.stringify(p.general).includes(id(1)))});
test('document storage category does not change storage class',()=>{const s=view(general,vault);s.docs.find(d=>d.storage==='vault').cat='変更分類';assert.equal(split(s,general,vault).vault.docs.length,3);assert.equal(split(s,general,vault).general.manuals.length,1)});
test('unknown/corrupt schema rejected',()=>{assert.throws(()=>validateGeneral({...emptyGeneral(),schema:2}));assert.throws(()=>validateVault({...emptyVault(),history:[{}]}));const g=copy(general);g.assets[0].purchase='<img>';assert.throws(()=>validateGeneral(g));g.assets[0].purchase='2024';assert.equal(validateGeneral(g),g);g.assets[0].owner='obsolete';assert.throws(()=>validateGeneral(g))});
// Graph transport model: no Microsoft traffic, no real credentials.
class MemoryGraph{
 constructor(){this.folders=new Map();this.items=new Map();this.counter=0;this.writes=[];this.failWrite=false;this.failRead=false;this.lockedParents=new Set()}
 async regions(){return {general:await this.folder(['general']),vault:await this.folder(['vault'])}}
 async folder(parts,create=false){const p=parts.join('/');if(create)this.folders.set(p,p);return this.folders.get(p)||null}
 async read(parent,name){if(this.failRead)throw new GraphError(403);if(!parent)return null;const f=this.items.get(parent+'/'+name);if(!f)return null;return {item:copy(f.item),bytes:f.bytes.slice(),text:()=>dec.decode(f.bytes)}}
 async meta(parent,name){return (await this.read(parent,name))?.item||null}
 async prepareIndex(parent,name,prior,folderName){
  const current=await this.meta(parent,name);
  if((current?.id||null)!==(prior?.id||null)||(current?.eTag||null)!==(prior?.eTag||null))throw Error('他の端末で更新されています');
  return {originals:folderName?await this.folder([parent,folderName]):null};
 }
 async locked(parent,fn){if(this.lockedParents.has(parent))throw new GraphError(409);this.lockedParents.add(parent);try{return await fn(f=>f())}finally{this.lockedParents.delete(parent)}}
 async writeVerified(parent,name,bytes,prior){if(this.failWrite)throw new GraphError(503);const path=parent+'/'+name,old=this.items.get(path);if((old?.item.eTag||null)!==(prior?.eTag||null))throw new GraphError(412);const item={id:old?.item.id||'file-'+(++this.counter),eTag:'tag-'+(++this.counter),name,size:bytes.length,parentReference:{id:parent}};this.items.set(path,{item,bytes:bytes.slice()});this.writes.push(path);return copy(item)}
 async remove(item){for(const [path,x] of this.items)if(x.item.id===item.id&&x.item.eTag===item.eTag)this.items.delete(path)}
}
const fakeStore=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
function session(graph){const c=new Cloud({storage:fakeStore()});c.graph=graph;c.ready=true;c.general=emptyGeneral();return c}
test('new vault, general save while locked, wrong passphrase, original save/read/delete',async()=>{const graph=new MemoryGraph(),c=session(graph);await c.unlock('pass');assert(c.key&&c.vault);const original=new Blob(['synthetic original']);const d=copy(vault.docs[0]),f={id:id(99),name:'original.txt',size:original.size};d.versions[0].files.push(f);const v=copy(c.vault);v.docs.push(d);await c.save('vault',v,[{...f,blob:original}]);assert.equal(await (await c.original(d,f)).text(),'synthetic original');assert(!dec.decode(graph.items.get('vault/files/'+f.id+'.enc').bytes).includes('synthetic original'));const writes=graph.writes.length;await c.lock();assert.equal(c.vault,null);const g=copy(general);await c.save('general',g);assert.deepEqual(graph.writes.slice(writes),['general/data.json']);await assert.rejects(c.unlock('wrong'));assert.equal(c.vault,null);await c.unlock('pass');assert.equal(c.vault.docs[0].id,d.id);const v2=copy(c.vault);v2.docs=[];await c.save('vault',v2,[],[f.id]);assert.equal(await graph.read('vault/files',f.id+'.enc'),null)});
test('conflict prevents stale index overwrite, failed writes leave committed value',async()=>{const graph=new MemoryGraph(),a=session(graph),b=session(graph);await a.save('general',general);await assert.rejects(b.save('general',general),/更新/);const previous=copy(a.general);const update=copy(general);update.assets[0].title='変更済み';graph.failWrite=true;await assert.rejects(a.save('general',update));assert.deepEqual(a.general,previous);graph.failWrite=false;await a.save('general',update);assert.deepEqual(a.general,update)});
test('read failure and corrupt encrypted index never initialize',async()=>{const graph=new MemoryGraph(),c=session(graph);graph.failRead=true;await assert.rejects(c.unlock('pass'));assert.equal(graph.writes.length,0);graph.failRead=false;const parent=await graph.folder(['vault'],true);await graph.writeVerified(parent,'index.enc',enc.encode('{}'),null);const n=graph.writes.length;await assert.rejects(c.unlock('pass'));assert.equal(graph.writes.length,n)});
test('late unlock after lock is rejected',async()=>{const graph=new MemoryGraph(),c=session(graph);await c.unlock('pass');await c.lock();const old=graph.read.bind(graph);let resume;graph.read=async(...args)=>{await new Promise(r=>resume=r);return old(...args)};const p=c.unlock('pass');while(!resume)await new Promise(r=>setImmediate(r));await c.lock();resume();await assert.rejects(p,/ロック/);assert.equal(c.vault,null)});
test('default Graph transport preserves the native fetch receiver',async()=>{const original=globalThis.fetch;let calls=0;try{globalThis.fetch=async function(url,opts){assert.equal(this,globalThis,'native fetch receiver');calls++;if(url.endsWith('/special/approot')){assert.equal(opts.headers.Authorization,'Bearer test-token');return Response.json({id:'root',folder:{}})}assert.equal(opts.headers?.Authorization,undefined);return new Response('test')};const graph=new Graph(async()=>'test-token');assert.equal(await graph.root(),'root');assert.equal(await (await graph.signed('https://test.1drv.com/file')).text(),'test');assert.equal(calls,2)}finally{globalThis.fetch=original}});
test('actual Graph transport conditional session and signed URL token isolation',async()=>{const calls=[];const g=new Graph(async()=>'test-token',()=>{},async(url,opts)=>{calls.push([url,opts]);if(url.includes('createUploadSession'))return Response.json({uploadUrl:'https://test.1drv.com/upload'});if(url.includes('/upload'))return Response.json({id:'item',eTag:'next',size:3},{status:200});throw Error('unexpected')});const item=await g.replace({id:'item',eTag:'prior'},new Uint8Array([1,2,3]));assert.equal(item.eTag,'next');assert.equal(calls[0][1].headers['If-Match'],'prior');assert.equal(calls[0][1].headers.Authorization,'Bearer test-token');assert.equal(calls[1][1].headers.Authorization,undefined);assert.equal(calls[1][1].headers['Content-Range'],'bytes 0-2/3');const reject=new Graph(async()=>'test-token',()=>{},async()=>Response.json({error:{code:'preconditionFailed'}},{status:412}));await assert.rejects(reject.replace({id:'item',eTag:'prior'},new Uint8Array([1])),e=>e.status===412)});
test('Graph read requests a signed URL in the listing and preserves final version verification',async()=>{
 const calls=[],item={id:'file',name:'data.json',eTag:'tag',size:3,parentReference:{id:'folder'}},download='https://test.1drv.com/file';
 const g=new Graph(async()=>'test-token',()=>{},async(url,opts)=>{calls.push(url);const u=new URL(url);if(u.pathname.endsWith('/children')){assert(u.searchParams.get('$select').includes('@microsoft.graph.downloadUrl'));return Response.json({value:[{...item,'@microsoft.graph.downloadUrl':download}]})}if(url===download){assert.equal(opts.headers?.Authorization,undefined);return new Response('abc')}return Response.json(item)});
 assert.equal((await g.read('folder','data.json')).text(),'abc');assert.equal(calls.length,3);assert(calls[2].endsWith('/items/file'));
});
test('Graph absence requires a successful listing; failed or malformed listing never initializes',async()=>{for(const [status,body,absent] of [[200,{value:[]},true],[403,{error:{code:'accessDenied'}},false],[404,{error:{code:'itemNotFound'}},false],[404,{},false],[200,{},false],[200,{value:[{}]},false]]){const g=new Graph(async()=>'test-token',()=>{},async(url)=>{assert(new URL(url).pathname.endsWith('/children'));return Response.json(body,{status})});if(absent)assert.equal(await g.meta('folder','data.json'),null);else await assert.rejects(g.meta('folder','data.json'))}});
test('Graph listing resolves later pages and rejects foreign or cyclic continuations',async()=>{const base='https://graph.microsoft.com/v1.0/me/drive/items/folder/children',next=base+'?$skiptoken=next',item={id:'found',name:'data.json',eTag:'tag',size:3};let calls=0;const g=new Graph(async()=>'test-token',()=>{},async(url)=>{calls++;return Response.json(url===next?{value:[item]}:{value:[],'@odata.nextLink':next})});assert.deepEqual(await g.meta('folder','data.json'),item);assert.equal(calls,2);for(const link of ['https://other.example/v1.0/me/drive/items/folder/children',base.replace('/folder/','/other/'),next]){let count=0;const bad=new Graph(async()=>'test-token',()=>{},async()=>{count++;return Response.json({value:[],'@odata.nextLink':link})});await assert.rejects(bad.meta('folder','data.json'));assert(count<=2)}});
test('fresh app folder can initialize vault through actual Graph transport',async()=>{const items=new Map([['root',{id:'root',name:'Atlas',folder:{}}]]),body=new Map(),requests=[];let n=0;const g=new Graph(async()=>'test-token',()=>{},async(url,opts)=>{const u=new URL(url),p=decodeURIComponent(u.pathname),method=opts.method||'GET';requests.push([method,p]);if(p.endsWith('/special/approot'))return Response.json(items.get('root'));const m=p.match(/\/items\/([^/]+)(?:\/children|:\/([^/]+):\/content)?$/);assert(m,p);const parent=m[1];if(p.endsWith('/children')){assert(items.has(parent));if(method==='GET')return Response.json({value:[...items.values()].filter(x=>x.parentReference?.id===parent)});const request=JSON.parse(opts.body),item={id:'i'+(++n),name:request.name,folder:{},eTag:'tag'+n,parentReference:{id:parent}};items.set(item.id,item);return Response.json(item,{status:201})}if(method==='PUT'){const item={id:'i'+(++n),name:m[2],size:opts.body.length,eTag:'tag'+n,parentReference:{id:parent}};items.set(item.id,item);body.set(item.id,opts.body);return Response.json(item,{status:201})}if(method==='DELETE'){items.delete(parent);return new Response(null,{status:204})}throw Error('unexpected '+p)});const c=session(g);await c.load();assert.equal(c.ready,true);assert.equal(c.vaultExists,false);assert.equal(items.size,1);assert.deepEqual(requests.map(([,p])=>p),['/v1.0/me/drive/special/approot','/v1.0/me/drive/items/root/children']);await c.unlock('test-pass');assert(c.vaultExists);assert(c.key);const index=[...items.values()].find(x=>x.name==='index.enc');assert(index);assert.equal(envelope(dec.decode(body.get(index.id)),'index').format,'atlas-index-v1');assert(![...items.values()].some(x=>x.name==='atlas-write-lock'))});
test('startup discovers both regions once and reads concurrently without writing',async()=>{
 const graph=new MemoryGraph(),c=session(graph);await graph.folder(['general'],true);await graph.folder(['vault'],true);
 const started=[],finish=[];graph.read=async(parent,name)=>{started.push([parent,name]);return new Promise(resolve=>finish.push(resolve))};
 let progress=false;const job=c.load(()=>{progress=true});await new Promise(r=>setImmediate(r));const parallel=started.length===2;finish[0](null);await new Promise(r=>setImmediate(r));assert.equal(progress,true);assert.equal(c.ready,true);assert.equal(c.vaultExists,null);for(const resolve of finish.slice(1))resolve(null);if(!parallel){await new Promise(r=>setImmediate(r));for(const resolve of finish)resolve(null)}await job;assert(parallel);assert.deepEqual(started,[['general','data.json'],['vault','index.enc']]);assert.equal(c.vaultExists,false);assert.deepEqual(c.general,emptyGeneral());assert.equal(graph.writes.length,0);
 const failure=new GraphError(403);graph.read=async(parent)=>{if(parent==='vault')throw failure;return null};await assert.rejects(c.load(),e=>e===failure);assert.equal(c.ready,true);assert.equal(c.vaultExists,null);assert.equal(graph.writes.length,0);
});
// The same browser retains its client and pinned account even if the SDK
// cache is evicted. All auth inputs here are synthetic; no real Microsoft I/O.
function authHarness({pinned=true,mode='ok',cached=true}={}){
 const storage=fakeStore(),tab=fakeStore(),graph=new MemoryGraph(),calls=[],a={homeAccountId:'mock-account-a',username:'mock-user-a'},b={homeAccountId:'mock-account-b',username:'mock-user-b'};
 const state={mode,cached,redirect:null};storage.setItem(CLIENT,id(1));storage.setItem(AUTH_REV,'revision-a');if(pinned)storage.setItem(PIN,a.homeAccountId);
 globalThis.sessionStorage=tab;globalThis.location={origin:'http://localhost:5400'};
 const msal={async initialize(){},async handleRedirectPromise(){const result=state.redirect;state.redirect=null;if(result?.errorCode)throw result;return result},getAllAccounts(){return state.cached?[a,b]:[]},setActiveAccount(x){calls.push(['active',x.homeAccountId])},async ssoSilent(r){calls.push(['sso',r]);if(state.mode==='silent-recover'){state.mode='ok';return {account:a,accessToken:'mock'}}if(state.mode==='wrong')return {account:b,accessToken:'mock'};if(state.mode==='interaction')throw {errorCode:'interaction_required'};return {account:a,accessToken:'mock'}},async acquireTokenSilent(r){calls.push(['silent',r]);if(state.mode==='interaction'||state.mode==='silent-recover')throw {errorCode:'interaction_required'};if(state.mode==='network')throw {errorCode:'network_error'};return {account:r.account,accessToken:'mock'}},async loginRedirect(r){calls.push(['redirect',r])},async logoutRedirect(){calls.push(['logout'])}};
 const cloud=new Cloud({storage,makeAuth:config=>{assert.equal(config.cache.cacheLocation,'localStorage');return msal},makeGraph:token=>{graph.authToken=token;return graph}});const read=graph.read.bind(graph);graph.read=async(...args)=>{await graph.authToken();return read(...args)};return {cloud,storage,tab,graph,calls,a,b,state};
}
test('startup uses the pinned MSAL cache, explicit reconnect silently refreshes',async()=>{const h=authHarness();assert.equal(await h.cloud.init({startup:true}),true);assert.equal(h.cloud.account.homeAccountId,h.a.homeAccountId);assert.equal(h.calls.filter(([k])=>k==='silent').length,1);await h.graph.authToken();assert.equal(h.calls.filter(([k])=>k==='silent').length,2);assert.equal(await h.cloud.init({interactive:true}),true);assert(h.calls.some(([k,r])=>k==='silent'&&r.forceRefresh));assert(!h.calls.some(([k])=>k==='redirect'));assert.equal(h.storage.getItem(EVENT),null);h.state.mode='silent-recover';assert.equal(await h.cloud.init({startup:true}),true);assert(h.calls.some(([k,r])=>k==='sso'&&r.loginHint===h.a.username));assert(!h.calls.some(([k])=>k==='redirect'));h.state.mode='silent-recover';assert.equal(await h.cloud.init({interactive:true}),true);assert(!h.calls.some(([k])=>k==='redirect'))});
test('missing MSAL cache restores only the pinned identity through SSO',async()=>{const h=authHarness({cached:false});assert.equal(await h.cloud.init({startup:true}),true);assert(h.calls.some(([k])=>k==='sso'));assert(!h.calls.some(([k])=>k==='redirect'));h.state.mode='wrong';await assert.rejects(h.cloud.init({startup:true}),/同じMicrosoft/);assert.equal(h.cloud.ready,false);assert.equal(h.storage.getItem(PIN),h.a.homeAccountId);assert(!h.calls.some(([k])=>k==='redirect'));h.state.mode='ok';assert.equal(await h.cloud.init({startup:true}),true);h.state.mode='interaction';assert.equal(await h.cloud.init({startup:true}),'redirecting');assert.deepEqual(h.calls.filter(([k])=>k==='redirect').at(-1)[1],{scopes:['Files.ReadWrite.AppFolder'],loginHint:h.a.username});assert(h.calls.some(([k,r])=>k==='sso'&&r.loginHint===h.a.username));const legacy=authHarness({cached:false,mode:'interaction'});legacy.storage.setItem(AUTH_HINT,JSON.stringify({client:id(1),account:legacy.b.homeAccountId,hint:legacy.b.username}));legacy.tab.setItem('atlas-startup-reconnect',id(1)+':'+legacy.a.homeAccountId);assert.equal(await legacy.cloud.init({startup:true}),'redirecting');assert.deepEqual(legacy.calls.find(([k])=>k==='redirect')[1],{scopes:['Files.ReadWrite.AppFolder']});assert(legacy.calls.filter(([k])=>k==='sso').every(([,r])=>!r.loginHint));assert.equal(JSON.parse(legacy.tab.getItem(INTENT)).expected,legacy.a.homeAccountId);legacy.state.redirect={account:legacy.b};await assert.rejects(legacy.cloud.init({startup:true}),/接続先/);assert.equal(legacy.storage.getItem(PIN),legacy.a.homeAccountId)});
test('startup interaction redirects once without account picker and accepts only same-account return',async()=>{const h=authHarness({mode:'interaction'});assert.equal(await h.cloud.init({startup:true}),'redirecting');const r=h.calls.find(([k])=>k==='redirect')[1];assert.equal(r.loginHint,h.a.username);assert.equal(r.prompt,undefined);assert.equal(h.storage.getItem(EVENT),null);assert.equal(h.storage.getItem(PIN),h.a.homeAccountId);assert.equal(JSON.parse(h.tab.getItem(INTENT)).expected,h.a.homeAccountId);h.state.redirect={errorCode:'login_required'};await assert.rejects(h.cloud.init({startup:true}),/再接続/);assert.equal(h.tab.getItem(INTENT),null);await assert.rejects(h.cloud.init({startup:true}),/再接続/);assert.equal(h.calls.filter(([k])=>k==='redirect').length,1);assert.equal(await h.cloud.init({interactive:true}),'redirecting');assert.deepEqual(h.calls.filter(([k])=>k==='redirect').at(-1)[1],r);h.state.mode='ok';h.state.redirect={account:h.a};assert.equal(await h.cloud.init({startup:true}),true);assert.equal(h.storage.getItem(EVENT),null);h.state.mode='interaction';assert.equal(await h.cloud.init({startup:true}),'redirecting');assert.equal(h.calls.filter(([k])=>k==='redirect').length,3);h.state.redirect={account:h.b};await assert.rejects(h.cloud.init({startup:true}),/接続先/);assert.equal(h.storage.getItem(PIN),h.a.homeAccountId)});
test('network failure or explicit sign-out never triggers automatic new login',async()=>{const h=authHarness({mode:'network'});await assert.rejects(h.cloud.init({startup:true}));assert(!h.calls.some(([k])=>k==='redirect'));h.storage.removeItem(PIN);assert.equal(await h.cloud.init({startup:true}),false);assert(!h.calls.some(([k])=>k==='sso'||k==='redirect'));assert.equal(await h.cloud.init({interactive:true}),'redirecting');assert.equal(h.calls.filter(([k])=>k==='redirect').length,1)});
test('Graph 401 during startup retries read once with a forced silent token',async()=>{const h=authHarness();const read=h.graph.read.bind(h.graph);let n=0;h.graph.read=async(...args)=>{if(n++===0)throw new GraphError(401);return read(...args)};assert.equal(await h.cloud.init({startup:true}),true);assert(h.calls.some(([k,r])=>k==='silent'&&r.forceRefresh));assert(!h.calls.some(([k])=>k==='redirect'));assert.equal(h.graph.writes.length,0)});
test('remembered key survives same-account redirect and silently decrypts only its own vault',async()=>{
 // Async IndexedDB contract fake for Node; actual browser storage is covered by E2E.
 const keys=new Map();globalThis.indexedDB={open(){const request={};queueMicrotask(()=>{request.result={close(){},transaction(){let pending=0;const tx={objectStore(){const run=(action,k,value)=>{const r={};pending++;queueMicrotask(()=>{if(action==='put')keys.set(k,value);else if(action==='delete')keys.delete(k);else r.result=keys.get(k);r.onsuccess?.();if(--pending===0)tx.oncomplete()});return r};return {get:k=>run('get',k),put:(v,k)=>run('put',k,v),delete:k=>run('delete',k)}}};return tx}};request.onsuccess()});return request}};
 try{const h=authHarness();assert.equal(await h.cloud.init({startup:true}),true);const scope=await rememberScope(id(1),h.a.homeAccountId);await h.cloud.unlock('synthetic passphrase');assert.equal(h.cloud.rememberState,'not-remembered');assert.equal(await remembered(scope),undefined);await h.cloud.rememberBrowser();assert.equal(h.cloud.rememberState,'remembered');const v=structuredClone(h.cloud.vault);v.history=copy(vault.history);await h.cloud.save('vault',v);const writes=h.graph.writes.length;await h.cloud.publishDisplay();const saved=await remembered(scope);assert(saved&&!saved.key.extractable);assert.equal(typeof saved.display,'string');assert.equal(envelope(saved.display,'display').format,'atlas-display-v1');const preview=await h.cloud.displaySnapshot();assert.deepEqual(preview.vault,v);assert.deepEqual(preview.general,h.cloud.general);h.state.cached=false;assert.equal(await h.cloud.init({startup:true}),true);assert.equal(h.cloud.rememberState,'remembered');assert.deepEqual(h.cloud.vault,v);assert(h.calls.some(([k,r])=>k==='sso'&&r.loginHint===h.a.username));await h.cloud.unlock('synthetic passphrase',false);assert.equal((await remembered(scope)).key,saved.key);h.state.mode='interaction';assert.equal(await h.cloud.init({startup:true}),'redirecting');assert.equal((await remembered(scope)).key,saved.key);h.state.mode='ok';h.state.redirect={account:h.a};assert.equal(await h.cloud.init({startup:true}),true);assert.deepEqual(h.cloud.vault,v);assert.equal(h.cloud.rememberState,'remembered');assert.equal(h.graph.writes.length,writes);await h.cloud.lock();assert.equal(h.cloud.rememberState,'not-remembered');assert.equal(await remembered(scope),undefined);assert.equal(await h.cloud.displaySnapshot(),null);assert.equal(await h.cloud.init({startup:true}),true);assert.equal(h.cloud.vault,null);assert.equal(h.graph.writes.length,writes);await h.cloud.unlock('synthetic passphrase',true);await h.cloud.logout();assert.equal(h.storage.getItem(AUTH_HINT),null);assert.equal(await remembered(scope),undefined);assert.equal(await h.cloud.init({startup:true}),false)}finally{delete globalThis.indexedDB}
});
function lockHarness(){
 const g=new Graph(async()=>'',()=>{},()=>{throw Error('unexpected network')});
 const lock={id:'own',name:'atlas-write-lock',folder:{childCount:0},eTag:'old'};
 g.createFolder=async()=>lock;
 g.meta=async()=>({...lock,eTag:'fresh'});
 return g;
}
test('failed parallel originals drain under lock without publishing the index',async()=>{
 const graph=new MemoryGraph(),c=session(graph),files=[id(111),id(112)].map(id=>({id,blob:new Blob(['sample'])}));
 let release,notify;
 const gate=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{notify=resolve});
 const writes=[];
 graph.writeVerified=async(parent,name)=>{
  writes.push(name);
  if(name===files[0].id+'.bin')throw new GraphError(403);
  notify();await gate;
 };
 const job=c.save('general',copy(general),files);
 const rejected=assert.rejects(job,e=>e.status===403);
 await Promise.race([started,job]);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert(graph.lockedParents.has('general'));
 release();await rejected;
 assert.equal(graph.lockedParents.size,0);
 assert.deepEqual(writes,files.map(f=>f.id+'.bin'));
});
test('index preparation overlaps requests but rejects stale writes before upload',async()=>{
 const prior={id:'i',name:'index.enc',eTag:'v1'},g=new Graph(async()=>'test');
 let finishListing,started=0,puts=0;
 g.findChildren=()=>new Promise(resolve=>{finishListing=resolve});
 g.beginReplace=async()=>{started++;return {uploadUrl:'https://test.1drv.com/upload'}};
 g.signed=async()=>{puts++;return Response.json({id:'i',eTag:'v2',size:1})};
 const job=g.prepareIndex('parent',prior.name,prior,'files');
 assert.equal(started,1);assert.equal(puts,0);
 finishListing(new Map([[prior.name,prior],['files',{id:'f',folder:{}}]]));
 const ready=await job;assert.equal(ready.originals,'f');
 await g.writeVerified('parent',prior.name,new Uint8Array([1]),prior,ready.session);
 assert.equal(started,1);assert.equal(puts,1);
 const conflict=g.prepareIndex('parent',prior.name,prior);
 finishListing(new Map([[prior.name,{...prior,eTag:'v2'}]]));
 await assert.rejects(conflict,/更新/);assert.equal(puts,1);
});
test('two saves, no redundant lock reads',async()=>{
 const g=lockHarness();let deletes=0,reads=0;
 g.meta=async()=>{reads++};g.remove=async()=>{deletes++};
 for(let i=0;i<2;i++)await g.locked('general',async()=>{});
 assert.equal(deletes,2);assert.equal(reads,0);
});
test('lost DELETE response after success does not warn or repeat data write',async()=>{
 const g=lockHarness();let writes=0;
 g.remove=async()=>{throw Error('offline')};g.meta=async()=>null;
 await g.locked('vault',m=>m(async()=>writes++));
 assert.equal(writes,1);assert.equal(g.lockCleanupWarning,false);
});
test('stale lock tag uses fresh conditional delete only for own empty folder',async()=>{
 for(const [id,childCount,count] of [['own',0,2],['other',0,1],['own',1,1]]){
  const g=lockHarness(),tags=[];
  g.meta=async()=>({id,folder:{childCount},eTag:'fresh'});
  g.remove=async item=>{tags.push(item.eTag);if(tags.length===1)throw new GraphError(412)};
  await g.locked('general',async()=>{});
  assert.deepEqual(tags,['old','fresh'].slice(0,count));assert.equal(g.lockCleanupWarning,!!childCount);
 }
});
test('uncertain write never leaves a cleanup receipt',async()=>{
 const g=lockHarness();let deletes=0;g.remove=async()=>deletes++;
 await assert.rejects(g.locked('vault',m=>m(async()=>{throw Error('timeout')})));
 assert.equal(deletes,0);assert(!g.completed('vault'));
});
test('reload recovers completed cleanup before acquiring next lock',async()=>{
 const store=new Map();globalThis.sessionStorage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)};
 try{
  const g=lockHarness();g.remove=async()=>{throw Error('offline')};
  await g.locked('vault',async()=>{});assert(g.lockCleanupWarning);
  const next=lockHarness(),tags=[];next.remove=async i=>tags.push(i.eTag);
  await next.locked('vault',async()=>{});assert.deepEqual(tags,['fresh','old']);assert.equal(store.size,0);
 }finally{delete globalThis.sessionStorage}
});
for(const [name,fn] of cases){await fn();console.log('PASS',name)}console.log(`${cases.length} cloud checks passed`);
