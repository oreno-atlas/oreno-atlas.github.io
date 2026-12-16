import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {view,emptyGeneral} from './cloud.js';
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8').split('\n').slice(1).join('\n');
const releases=JSON.parse(readFileSync(new URL('./release-notes.json',import.meta.url),'utf8'));
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
assert.match(html,/Atlas を読み込んでいます/);assert.ok(html.includes('app.bundle.js?v='+releases[0].version));
// Verify the install contract, and ensure published icons are actual PNGs of the declared size.
const manifest=JSON.parse(readFileSync(new URL('./manifest.json',import.meta.url),'utf8'));
assert.match(html,/<link rel="manifest" href="manifest\.json">/);
assert.equal(manifest.id,'/');assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.display,'standalone');assert.equal(manifest.name,'Atlas');
for(const size of [192,512])assert.ok(manifest.icons.some(i=>i.sizes===`${size}x${size}`&&i.purpose==='any'));
assert.ok(manifest.icons.some(i=>i.purpose==='maskable'&&i.sizes==='512x512'));
for(const icon of manifest.icons){assert.match(icon.src,/^\/atlas-icon-(192|512|maskable-512)\.png$/);assert.equal(icon.type,'image/png');const bytes=readFileSync(new URL('.'+icon.src,import.meta.url));assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.subarray(12,16).toString(),'IHDR');assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`,icon.sizes)}
console.log('PASS standalone manifest and install icons');
async function run({connected=false,themeFails=false,fail=false,bridge=false}={}){
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',addEventListener(){},dataset:{},classList:{add(){},remove(){}}});return elements.get(id)};
 let initCalls=0;
 class Cloud{constructor(){this.clear()}clear(){this.general=null;this.vault=null;this.ready=false;this.client=''}async init(){initCalls++;if(fail)throw Error('通信失敗');if(connected){this.general=emptyGeneral();this.ready=true}return connected}}
 const nativeClose=()=>{},nativeConfirm=()=>{};
 const ctx=vm.createContext({Cloud,view,releases,EVENT:'test-event',bridgeIfNeeded:async()=>bridge,console,structuredClone,document:{querySelector:get,addEventListener(){},documentElement:{dataset:{}},title:''},localStorage:{getItem(){if(themeFails)throw Error('storage blocked');return 'dark'}},location:{hash:'',origin:'https://atlas.test'},window:{addEventListener(){},scrollTo(){}},setTimeout:()=>0,clearTimeout(){}});
 Object.defineProperty(ctx,'top',{get(){return ctx},configurable:false});ctx.close=nativeClose;ctx.confirm=nativeConfirm;
 assert.throws(()=>vm.runInContext('function top(){}',ctx),/already been declared/);
 vm.runInContext(source,ctx);await new Promise(r=>setImmediate(r));assert.equal(ctx.close,nativeClose);assert.equal(ctx.confirm,nativeConfirm);
 if(bridge){assert.equal(initCalls,0);return}
 assert.match(get('#main').innerHTML,connected?/期限・メンテナンス/:fail?/OneDriveへの再接続が必要/:/OneDriveに接続/);assert.match(get('#nav').innerHTML,/data-k="assets"/);assert.doesNotMatch(get('#nav').innerHTML,/#assets/);assert.equal(initCalls,1);assert.equal(get('meta[name="theme-color"]').content,themeFails?'#355d55':'#000000');assert.equal(ctx.document.documentElement.dataset.theme,themeFails?'light':'dark');
 assert.doesNotMatch(get('#main').innerHTML,/id="connection-status"/);assert.equal(get('#main').dataset.connection,fail?'再接続が必要':connected?'接続済み':'未接続');assert.match(get('#nav').innerHTML,/data-k="instructions"/);assert.doesNotMatch(html,/id="version-button"/);assert.doesNotMatch(get('#main').innerHTML,/release-history/);
}
for(const [name,opts] of [['disconnected',{}],['connected empty store',{connected:true}],['theme unavailable',{themeFails:true}],['connection failure',{fail:true}],['OAuth bridge does not initialize app',{bridge:true}]]){await run(opts);console.log('PASS startup '+name)}
