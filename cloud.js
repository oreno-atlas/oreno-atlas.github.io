import {PublicClientApplication} from '@azure/msal-browser';
import {broadcastResponseToMainFrame} from '@azure/msal-browser/redirect-bridge';
import {Graph,GraphError} from './graph.js';
import {derive,freshSalt,envelope,sealJSON,openJSON,seal,unseal,rememberScope,remembered,remember,forget,readDisplay,writeDisplay} from './vault.js';
export const CLIENT='atlas-client-id',PIN='atlas-account',EVENT='atlas-session-event',AUTH_REV='atlas-auth-revision',INTENT='atlas-redirect-intent',SCOPES=['Files.ReadWrite.AppFolder'];
const AUTO_RECONNECT='atlas-startup-reconnect';
// Non-secret account routing metadata only; never store tokens or passphrases.
export const AUTH_HINT='atlas-account-hint';
const loginHint=a=>typeof a?.idTokenClaims?.login_hint==='string'&&a.idTokenClaims.login_hint||typeof a?.username==='string'&&a.username||'';
const lockMarker=scope=>'atlas-manually-locked:'+scope;
const enc=new TextEncoder(), uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const defaults={docs:['雇用・労働','保険','契約','証明書','保証書','その他'],history:['学歴','職歴','業務経歴','資格','居住歴','その他'],assets:['家電','デバイス','車両','その他']};
export const emptyGeneral=()=>({schema:1,categories:{assets:[...defaults.assets]},assets:[],manuals:[]});
export const emptyVault=()=>({schema:1,categories:{docs:[...defaults.docs],history:[...defaults.history]},docs:[],history:[],assetLinks:{}});
const copy=x=>structuredClone(x), json=x=>JSON.stringify(x);
const as=(x,keys)=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))throw Error('保存データの形式が不正です');return x};
const str=x=>typeof x==='string', fullDate=x=>x===''||str(x)&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x, month=x=>str(x)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(x), purchase=x=>x===''||fullDate(x)||month(x)||str(x)&&/^\d{4}$/.test(x), amount=x=>x===''||str(x)&&/^\d+(?:\.\d+)?$/.test(x)&&Number.isFinite(Number(x)), period=x=>amount(x)&&(x===''||Number(x)>0), arr=x=>Array.isArray(x), id=x=>str(x)&&uuid.test(x), ids=x=>arr(x)&&x.every(id), strings=x=>arr(x)&&x.length>0&&x.every(str);
const check=(ok)=>{if(!ok)throw Error('保存データの形式が不正です')};
function fields(x,required,optional=[]){as(x,[...required,...optional]);check(required.every(k=>str(x[k]))&&optional.every(k=>x[k]===undefined||str(x[k])));return x}
function records(xs,fn){check(arr(xs));const seen=new Set();for(const x of xs){check(id(x?.id)&&!seen.has(x.id));seen.add(x.id);fn(x)}return xs}
function docs(xs,storage){records(xs,d=>{as(d,['id','title','cat','issuer','owner','review','notes','links','favorite','versions','files','issued','storage','recordedAt']);check(d.storage===storage&&['title','cat','review','notes'].every(k=>str(d[k]))&&['issuer','owner','recordedAt'].every(k=>d[k]===undefined||str(d[k]))&&ids(d.links)&&(d.favorite===undefined||typeof d.favorite==='boolean'));check(fullDate(d.review));if(storage==='manual')check(d.cat==='取扱説明書'&&d.links.length===0);
 const file=f=>{as(f,['id','name','size']);check(str(f.name)&&/\.(pdf|png|jpe?g|webp|txt)$/i.test(f.name)&&Number.isSafeInteger(f.size)&&f.size>0&&f.size<=30*1024*1024)};
 if(Object.hasOwn(d,'versions')){
  check(!Object.hasOwn(d,'files')&&!Object.hasOwn(d,'issued'));
  records(d.versions,v=>{as(v,['id','title','start','end','issued','notes','files','recordedAt']);check(['title','issued','notes'].every(k=>str(v[k]))&&(v.recordedAt===undefined||str(v.recordedAt)));check(fullDate(v.start??'')&&fullDate(v.end??'')&&fullDate(v.issued));records(v.files,file)});
  const date=v=>v.issued||v.recordedAt||v.start||'';
  const all=[...d.versions].reverse().sort((a,b)=>date(b).localeCompare(date(a)));
  const seen=new Map(),notes=[];
  for(const v of all){
   const context=[v.title==='初版'?'':v.title,v.issued,v.start,v.end,v.notes].filter(Boolean);
   if(context.length)notes.push([...context,...v.files.map(f=>f.name)].join(' / '));
   for(const f of v.files){
    const old=seen.get(f.id);
    check(!old||old.size===f.size&&old.name===f.name);
    seen.set(f.id,f);
   }
  }
  d.issued=all[0]?.issued||all[0]?.start||'';
  d.recordedAt=d.recordedAt||all[0]?.recordedAt||'';
  if(notes.length)d.notes=[d.notes,...notes].filter(Boolean).join('\n');
  d.files=[...seen.values()];
  delete d.versions;
 }
 check(fullDate(d.issued??''));
 records(d.files,file);
})}
export function validateGeneral(g){as(g,['schema','categories','assets','manuals','instructions']);if(g.instructions!==undefined)records(g.instructions,x=>{fields(x,['id','title','body','updatedAt']);check(x.title.trim().length>0&&x.title.length<=200&&x.body.length<=200000&&Number.isFinite(Date.parse(x.updatedAt))) });check(g.schema===1);as(g.categories,['assets']);check(strings(g.categories.assets));docs(g.manuals,'manual');records(g.assets,a=>{as(a,['id','title','cat','maker','model','status','purchase','end','price','shop','warranty','standard','target','notes','links','tasks','events']);check(['title','cat','model','status','purchase','end','price','shop','warranty','standard','target','notes'].every(k=>str(a[k]))&&(a.maker===undefined||str(a.maker))&&ids(a.links));check(purchase(a.purchase)&&fullDate(a.end)&&fullDate(a.warranty)&&amount(a.price)&&period(a.target)&&period(a.standard)&&['使用中','保管中','譲渡済み','売却済み','廃棄済み'].includes(a.status));records(a.tasks,t=>{fields(t,['id','title','interval','last','next','notes']);check(period(t.interval)&&fullDate(t.last)&&fullDate(t.next))});records(a.events,e=>{fields(e,['id','title','date','type','cost','notes']);check(fullDate(e.date)&&e.date&&amount(e.cost))})});return g}
export function validateVault(v){as(v,['schema','categories','docs','history','assetLinks']);check(v.schema===1);as(v.categories,['docs','history']);check(strings(v.categories.docs)&&strings(v.categories.history)&&!v.categories.docs.includes('取扱説明書'));docs(v.docs,'vault');records(v.history,h=>{as(h,['id','title','cat','date','end','notes','links']);check(['title','cat','date','end','notes'].every(k=>str(h[k]))&&ids(h.links)&&month(h.date)&&(h.end===''||month(h.end)))});check(v.assetLinks&&typeof v.assetLinks==='object'&&!arr(v.assetLinks)&&Object.entries(v.assetLinks).every(([k,x])=>id(k)&&ids(x)));return v}
export function view(g,v){g=g||emptyGeneral();return {schema:1,categories:{assets:copy(g.categories.assets),docs:['取扱説明書',...(v?.categories.docs||[])],history:copy(v?.categories.history||defaults.history)},docs:copy([...g.manuals,...(v?.docs||[])]),history:copy(v?.history||[]),instructions:copy(g.instructions||[]),assets:copy(g.assets).map(a=>({...a,links:[...a.links,...(v?.assetLinks[a.id]||[])]}))}}
// Explicit storage class, never derived from editable category name.
export function split(s,g,v){const general={schema:1,categories:{assets:copy(s.categories.assets)},manuals:copy(s.docs.filter(d=>d.storage==='manual')),assets:copy(s.assets).map(a=>({...a,links:a.links.filter(l=>s.docs.some(d=>d.storage==='manual'&&d.id===l))}))};if(g?.instructions!==undefined||s.instructions?.length)general.instructions=copy(s.instructions||[]);validateGeneral(general);if(!v)return {general,vault:null};const knownVault=new Set(s.docs.filter(d=>d.storage==='vault').map(d=>d.id));const assetLinks=Object.fromEntries(Object.entries(v.assetLinks).map(([k,links])=>[k,links.filter(l=>knownVault.has(l))]).filter(([,links])=>links.length));for(const a of s.assets){const links=a.links.filter(l=>s.docs.some(d=>d.storage==='vault'&&d.id===l));if(links.length)assetLinks[a.id]=links;else delete assetLinks[a.id]};const vault={schema:1,categories:{docs:s.categories.docs.filter(c=>c!=='取扱説明書'),history:copy(s.categories.history)},docs:copy(s.docs.filter(d=>d.storage==='vault')),history:copy(s.history),assetLinks};return {general,vault:validateVault(vault)}}
const canonical=x=>JSON.stringify(x,(_,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
export function changedRegions(parts,g,v){return ['general','vault'].filter(k=>parts[k]!==null&&canonical(parts[k])!==canonical(k==='general'?g:v))}
export const rootURL=()=>`${location.origin}/`;
export async function bridgeIfNeeded(){const has=[location.search,location.hash].some(s=>new URLSearchParams(s.slice(1)).has('state'));if(has){await broadcastResponseToMainFrame();return true}if(window!==window.top)return true;return false}
// MSAL error codes, not arbitrary Graph/network errors, decide if interactive
// recovery could help. A bounded wait prevents an endless startup spinner.
const authKind=e=>{const code=[e?.errorCode,e?.subError,e?.name].filter(x=>typeof x==='string').join(' ').toLowerCase();return /interaction_required|login_required|consent_required|no_tokens_found|no_account_error|no_account_in_silent_request|no_account_found|invalid_grant|user_login_required|interactionrequiredautherror|silent_sso_error/.test(code)?'interaction':/timeout|timed_out|monitor_window|iframe_bridge/.test(code)?'timeout':'other'};
const authRecoverable=e=>authKind(e)!=='other';
function claimRecovery(marker){try{if(sessionStorage.getItem(AUTO_RECONNECT)===marker)return false;sessionStorage.setItem(AUTO_RECONNECT,marker);return true}catch{return false}}
async function silent(run,guard){let timer,active=true;const check=()=>{if(!active)throw Object.assign(Error('Microsoft認証がタイムアウトしました'),{errorCode:'auth_timeout'});guard()};try{return await Promise.race([(async()=>{check();try{const r=await run();check();return r}catch(e){check();if(authKind(e)!=='timeout'||e.errorCode==='auth_timeout')throw e}const r=await run();check();return r})(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Microsoft認証がタイムアウトしました'),{errorCode:'auth_timeout'})),30000)})])}finally{active=false;clearTimeout(timer)}}
export class Cloud{
 constructor({storage=localStorage,makeAuth=config=>new PublicClientApplication(config),makeGraph=(token,guard)=>new Graph(token,guard)}={}){this.storage=storage;this.makeAuth=makeAuth;this.makeGraph=makeGraph;this.epoch=0;this.vaultEpoch=0;this.clear()}
 clear(){this.epoch++;this.vaultEpoch++;this.auth=null;this.account=null;this.graph=null;this.general=null;this.vault=null;this.key=null;this.salt=null;this.scope=null;this.refs={general:null,vault:null};this.parents={general:null,vault:null};this.vaultExists=null;this.rememberState='unknown';this.ready=false}
 get client(){return this.storage.getItem(CLIENT)||''}
 async setClient(id){if(!uuid.test(id))throw Error('Client IDを確認してください');if(id!==this.client){const scope=this.scope,old=this.client,pinned=this.storage.getItem(PIN);this.clear();this.storage.removeItem(PIN);this.storage.removeItem(AUTH_HINT);this.storage.setItem(CLIENT,id);this.storage.setItem(AUTH_REV,crypto.randomUUID());sessionStorage.removeItem(AUTO_RECONNECT);this.signal('account');if(pinned)await forget(scope||await rememberScope(old,pinned))}}
 signal(type){try{this.storage.setItem(EVENT,`${type}:${crypto.randomUUID()}`)}catch{}}
 // A remembered identity is distinct from a cached token. Never silently select
 // a different account, and never start a fresh login after explicit sign-out.
 get hasAccount(){return !!this.storage.getItem(PIN)}
 hint(client,expected){try{const h=JSON.parse(this.storage.getItem(AUTH_HINT)||'null');return h?.client===client&&h.account===expected&&typeof h.hint==='string'?h.hint:''}catch{return ''}}
 storeHint(client,account){const hint=loginHint(account);if(hint)this.storage.setItem(AUTH_HINT,JSON.stringify({client,account:account.homeAccountId,hint}))}
 async init({startup=false,interactive=false,onProgress=()=>{}}={}){
  this.clear();const epoch=this.epoch,client=this.client,pinned=this.storage.getItem(PIN),rev=this.storage.getItem(AUTH_REV);
  const guard=()=>{if(epoch!==this.epoch||client!==this.client||rev!==this.storage.getItem(AUTH_REV))throw Error('接続が変更されました')};
  if(!client)return false;
  const auth=this.makeAuth({auth:{clientId:client,authority:'https://login.microsoftonline.com/consumers',redirectUri:rootURL(),postLogoutRedirectUri:rootURL(),navigateToLoginRequestUrl:false},cache:{cacheLocation:'localStorage'}});
  await auth.initialize();guard();this.auth=auth;
  let result;try{result=await auth.handleRedirectPromise({navigateToLoginRequestUrl:false})}catch(error){guard();sessionStorage.removeItem(INTENT);if(pinned&&authRecoverable(error))throw Error('Microsoftへの再接続が必要です');throw error}guard();
  let account=result?.account||null;
  if(account){let intent;try{intent=JSON.parse(sessionStorage.getItem(INTENT)||'null')}catch{}sessionStorage.removeItem(INTENT);
   if(!intent||intent.rev!==rev||intent.client!==client||(intent.expected&&intent.expected!==account.homeAccountId))throw Error('Microsoft認証の接続先が変更されました。再接続してください');
   if(pinned!==account.homeAccountId){this.storage.removeItem(AUTH_HINT);this.storage.setItem(PIN,account.homeAccountId);this.signal('account')}
  }else if(pinned)account=auth.getAllAccounts().find(a=>a.homeAccountId===pinned)||null;
  const expected=account?.homeAccountId||pinned;
  const accountGuard=()=>{guard();if(this.storage.getItem(PIN)!==expected)throw Error('Microsoftアカウントが変更されました')};
  const accept=r=>{accountGuard();if(!r?.accessToken||r.account?.homeAccountId!==expected)throw Error('同じMicrosoftアカウントで再接続してください');return r};
  // Startup only: one automatic top-level recovery per failed chain. The
  // session marker survives the redirect, and clears only after successful auth.
  const recover=async error=>{accountGuard();if(!authRecoverable(error))throw error;
   // A known account can recover with the same request as the reconnect button.
   // Do not force prompt:none: it rejects consent/interaction even when a
   // normal Microsoft redirect can recover the session. Pin the return identity
   // even for legacy profiles without a login hint. The new marker permits one
   // attempt after upgrading from a failed prompt:none recovery.
   const marker=client+':'+expected+':redirect';
   if(globalThis.navigator?.onLine!==false&&(interactive||startup&&!result?.account&&claimRecovery(marker))){
    await this.redirect(auth,account,false,expected);return 'redirecting';
   }this.clear();this.auth=auth;this.account=account;throw Error('Microsoftへの再接続が必要です');
  };
  if(!expected){if(interactive){await this.redirect(auth,null,false,null);return 'redirecting'}return false}
  this.account=account;
  // Reuse the identity hint even after MSAL's session-encrypted cache expires.
  // Never accept a different identity from an iframe or top-level redirect.
  const restore=async()=>{const hint=loginHint(account)||this.hint(client,expected);const r=accept(await silent(()=>auth.ssoSilent({scopes:SCOPES,...(hint?{loginHint:hint}:{})}),accountGuard));account=r.account;return r};
  let restored=false,startToken=null;
  if(!account){try{startToken=(await restore()).accessToken;restored=true}catch(error){return recover(error)}}
  const activate=()=>{accountGuard();auth.setActiveAccount(account);this.account=account;this.storeHint(client,account)};
  activate();this.scope=await rememberScope(client,account.homeAccountId);accountGuard();
  const token=async(forceRefresh=false)=>accept(await silent(()=>auth.acquireTokenSilent({scopes:SCOPES,account,...(forceRefresh?{forceRefresh:true}:{})}),accountGuard)).accessToken;
  try{if(!startToken)startToken=await token(interactive&&!restored)}catch(error){
   if(!authRecoverable(error)||restored)return recover(error);
   try{startToken=(await restore()).accessToken;activate()}catch(ssoError){return recover(ssoError)}
  }
  // Use only the freshly acquired token during the bounded initial read.
  // Subsequent operations always go through MSAL; no new persistent token cache.
  this.graph=this.makeGraph(()=>startToken||token(),accountGuard);
  try{
   try{await this.load(onProgress)}catch(error){
    // A rejected Graph token during loading is safe to retry once. Never
    // repeat a mutation or an ambiguous write as part of authentication.
    if(!(error instanceof GraphError)||error.status!==401)throw error;
    startToken=await token(true);accountGuard();await this.load(onProgress);
   }
  }catch(error){if(authRecoverable(error))return recover(error);throw error}finally{startToken=null}
  accountGuard();try{sessionStorage.removeItem(AUTO_RECONNECT)}catch{}return true;
 }
 async redirect(auth,account,select,expected){
  const client=this.client,previous=this.storage.getItem(PIN),scope=this.scope;this.clear();
  // Reconnecting the same account is not an account change. Keep its key and
  // avoid locking other tabs. Changing identity invalidates pending callbacks.
  let rev=this.storage.getItem(AUTH_REV);if(select||!expected||!rev){rev=crypto.randomUUID();this.storage.setItem(AUTH_REV,rev)}
  if(select){this.storage.removeItem(PIN);this.storage.removeItem(AUTH_HINT);sessionStorage.removeItem(AUTO_RECONNECT)}
  sessionStorage.setItem(INTENT,JSON.stringify({rev,client,expected}));
  if(select||!expected)this.signal('account');
  if(select&&previous)await forget(scope||await rememberScope(client,previous));
  const hint=loginHint(account)||this.hint(client,expected);
  await auth.loginRedirect({scopes:SCOPES,...(select?{prompt:'select_account'}:hint?{loginHint:hint}:{})});
 }
 async login(select=false){if(!select)return this.init({interactive:true});if(!this.auth){try{await this.init()}catch(e){if(!this.auth)throw e}}if(!this.auth)throw Error('Client IDを登録してください');await this.redirect(this.auth,this.account,true,null);return 'redirecting'}
 async logout(){const auth=this.auth,account=this.account,client=this.client,pinned=this.storage.getItem(PIN),scope=this.scope;this.clear();this.storage.removeItem(PIN);this.storage.removeItem(AUTH_HINT);this.storage.setItem(AUTH_REV,crypto.randomUUID());sessionStorage.removeItem(INTENT);sessionStorage.removeItem(AUTO_RECONNECT);this.signal('account');if(pinned)await forget(scope||await rememberScope(client,pinned));if(auth&&account)await auth.logoutRedirect({account,postLogoutRedirectUri:rootURL()})}
 async load(onProgress=()=>{}){const graph=this.graph,epoch=this.epoch,vaultEpoch=this.vaultEpoch;const guard=()=>{if(epoch!==this.epoch)throw Error('接続が変更されました')};const rememberedJob=this.scope?remembered(this.scope).catch(()=>undefined):Promise.resolve(undefined);const {general,vault}=await graph.regions();const generalJob=graph.readIndex(general,'data.json',5_000_000);const vaultJob=graph.readIndex(vault,'index.enc',8_000_000).then(value=>({value}),error=>({error,failed:true}));const read=await generalJob;guard();const g=read?validateGeneral(JSON.parse(read.text())):emptyGeneral();this.general=g;this.refs.general=read?.item||null;this.parents.general=general;this.ready=true;this.vaultExists=null;onProgress();const vaultResult=await vaultJob;guard();if(vaultResult.failed)throw vaultResult.error;const index=vaultResult.value;if(index)envelope(index.text(),'index');this.parents.vault=vault;this.vaultExists=!!index;if(!this.vaultExists||!this.scope||vaultEpoch!==this.vaultEpoch||this.storage.getItem(lockMarker(this.scope))){this.rememberState='not-remembered';return}const vEpoch=this.vaultEpoch;try{const saved=await rememberedJob;guard();if(vEpoch!==this.vaultEpoch||this.storage.getItem(lockMarker(this.scope)))return;this.rememberState=saved?'unavailable':'not-remembered';if(saved)await this.unlock(null,false,saved,index)}catch{if(epoch===this.epoch&&(vEpoch===this.vaultEpoch||vEpoch+1===this.vaultEpoch)&&!this.storage.getItem(lockMarker(this.scope)))this.rememberState='unavailable';/* A remembered key never initializes or overwrites a vault. */}}

 async displaySnapshot(){
  const client=this.client,account=this.storage.getItem(PIN),rev=this.storage.getItem(AUTH_REV),event=this.storage.getItem(EVENT);
  if(!client||!account||sessionStorage.getItem(INTENT))return null;
  const scope=await rememberScope(client,account),current=()=>client===this.client&&account===this.storage.getItem(PIN)&&rev===this.storage.getItem(AUTH_REV)&&event===this.storage.getItem(EVENT)&&!this.storage.getItem(lockMarker(scope));
  if(!current())return null;const saved=await remembered(scope);if(!current())return null;
  const value=await readDisplay(scope,saved);if(!value||!current()||value.format!=='atlas-display-v1'||!Number.isSafeInteger(value.confirmedAt)||value.confirmedAt<0)return null;
  return {general:validateGeneral(value.general),vault:validateVault(value.vault),confirmedAt:value.confirmedAt};
 }
 async publishDisplay(){
  try{const {scope,key,salt,epoch,vaultEpoch,general,vault}=this,event=this.storage.getItem(EVENT),rev=this.storage.getItem(AUTH_REV),account=this.storage.getItem(PIN),client=this.client;
  if(!scope||!key||!general||!vault||!this.ready||this.rememberState!=='remembered')return;
  const current=()=>epoch===this.epoch&&vaultEpoch===this.vaultEpoch&&event===this.storage.getItem(EVENT)&&rev===this.storage.getItem(AUTH_REV)&&account===this.storage.getItem(PIN)&&client===this.client&&!this.storage.getItem(lockMarker(scope));
  const at=Date.now(),value={format:'atlas-display-v1',confirmedAt:at,general:copy(general),vault:copy(vault)};
  const saved=await remembered(scope);if(saved?.salt===salt&&current())await writeDisplay(scope,saved,value,at,current)}catch{/* Optional cache must never break a confirmed operation. */}
 }
 async inspectVault(){const graph=this.graph,epoch=this.epoch;const parent=await graph.folder(['vault']);const read=await graph.readIndex(parent,'index.enc',8_000_000);if(epoch!==this.epoch)throw Error('接続が変更されました');if(read)envelope(read.text(),'index');this.parents.vault=parent;this.vaultExists=!!read;return read}
 async unlock(pass,keep=false,saved=null,discovered=undefined){const epoch=this.epoch,vEpoch=++this.vaultEpoch,scope=this.scope,event=this.storage.getItem(EVENT);const guard=()=>{if(epoch!==this.epoch||vEpoch!==this.vaultEpoch||this.storage.getItem(EVENT)!==event||saved&&this.storage.getItem(lockMarker(scope)))throw Error('保管庫がロックされました')};const read=discovered===undefined?await this.inspectVault():discovered;guard();const salt=read?envelope(read.text(),'index').salt:freshSalt();if(saved&&(!read||saved.salt!==salt))throw Error('保管庫が変更されています');const key=saved?.key||await derive(pass,salt);guard();const value=read?validateVault(await openJSON(read.text(),key,salt)):emptyVault();guard();if(!read){if(saved)throw Error('保管庫がありません');await this.writeIndex('vault',value,null,key,salt);guard();this.vaultExists=true}else this.refs.vault=read.item;if(keep){await remember(scope,key,salt);try{guard();this.storage.removeItem(lockMarker(scope))}catch(e){await forget(scope);throw e}}guard();this.key=key;this.salt=salt;this.vault=value;if(keep||saved)this.rememberState='remembered';else if(this.rememberState==='unknown')this.rememberState='not-remembered';return true}
 async rememberBrowser(){const {scope,key,salt,epoch,vaultEpoch}=this,event=this.storage.getItem(EVENT);if(!scope||!key||!this.vault)throw Error('保管庫を解除してください');await remember(scope,key,salt);if(epoch!==this.epoch||vaultEpoch!==this.vaultEpoch||event!==this.storage.getItem(EVENT)){await forget(scope);throw Error('保管庫がロックされました')}this.storage.removeItem(lockMarker(scope));this.rememberState='remembered'}
 lock({notify=true,forgetKey=true}={}){this.vaultEpoch++;this.vault=null;this.key=null;this.salt=null;this.refs.vault=null;this.rememberState='not-remembered';const scope=this.scope;if(forgetKey&&scope){try{this.storage.setItem(lockMarker(scope),'1')}catch{}}if(notify)this.signal('lock');return forgetKey&&scope?forget(scope):Promise.resolve()}
 async writeIndex(region,value,expected,key=this.key,salt=this.salt,newFiles=[],removed=[]){this.cleanupWarning=false;const graph=this.graph,epoch=this.epoch;const isVault=region==='vault';const vEpoch=this.vaultEpoch;const guard=()=>{if(epoch!==this.epoch||isVault&&vEpoch!==this.vaultEpoch)throw Error('接続または保管庫が変更されました')};guard();const parent=await graph.folder([region],true),name=isVault?'index.enc':'data.json';guard();const text=isVault?await sealJSON(validateVault(value),key,salt):json(validateGeneral(value));guard();const bytes=enc.encode(text);if(bytes.length>(isVault?8_000_000:5_000_000))throw Error('管理情報の容量上限を超えています');guard();
   const folderName=isVault?'files':'manuals';

   guard();
   if(newFiles.length){
    const originals=await graph.folder([region,folderName],true);
    const upload=async f=>{
     guard();const raw=new Uint8Array(await f.blob.arrayBuffer());const body=isVault?enc.encode(await seal(raw,key,salt,'original',f.id)):raw;guard();const filename=f.id+(isVault?'.enc':'.bin');try{await graph.writeVerified(originals,filename,body)}catch(error){if(!(error instanceof GraphError&&[409,412].includes(error.status)))throw error;const existing=await graph.read(originals,filename);if(!existing)throw error;const previous=isVault?await unseal(existing.text(),key,salt,'original',f.id):existing.bytes;if(previous.length!==raw.length||!previous.every((n,i)=>n===raw[i]))throw Error('原本IDが競合しています')}
    };
    // Keep concurrency bounded and drain both writes before reporting failure.
    for(let i=0;i<newFiles.length;i+=2){
     const results=await Promise.allSettled(newFiles.slice(i,i+2).map(upload));
     const failure=results.find(r=>r.status==='rejected');
     if(failure)throw failure.reason;
    }
   }
   guard();
   const receipt=await graph.commitIndex(parent,name,bytes,expected,guard);
   guard();
   const retained=new Set((isVault?value.docs:value.manuals).flatMap(d=>d.files.map(f=>f.id)));
   const obsolete=removed.filter(id=>!retained.has(id));
   if(obsolete.length){
    try{
     const folder=await graph.folder([region,folderName]);
     for(const id of obsolete){
      guard();
      const file=folder&&await graph.meta(folder,id+(isVault?'.enc':'.bin'));
      if(file)await graph.remove(file);
     }
    }catch{this.cleanupWarning=true}
   }
   guard();this.refs[region]=receipt;this.parents[region]=parent;if(region!=='vault'||this.key)this[region]=copy(value);return receipt}
 async save(region,value,files=[],removed=[]){if(!this.ready||region==='vault'&&!this.key)throw Error('保存先が利用できません');if(this.saving)throw Error('保存中です');
  this.saving=true;
  try{return await this.writeIndex(region,value,this.refs[region],this.key,this.salt,files,removed)}
  finally{this.saving=false}}
 async original(doc,f){const graph=this.graph,epoch=this.epoch,vEpoch=this.vaultEpoch,isVault=doc.storage==='vault',key=this.key,salt=this.salt;const guard=()=>{if(epoch!==this.epoch||isVault&&(vEpoch!==this.vaultEpoch||!key))throw Error('接続または保管庫が変更されました')};guard();const parent=await graph.folder([isVault?'vault':'general',isVault?'files':'manuals']);const file=await graph.read(parent,f.id+(isVault?'.enc':'.bin'));guard();if(!file)throw Error('原本が見つかりません');const bytes=isVault?await unseal(file.text(),key,salt,'original',f.id):file.bytes;guard();if(bytes.length!==f.size)throw Error('原本のサイズが一致しません');return new Blob([bytes])}
}
