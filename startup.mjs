import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
assert.ok(html.includes('Atlas を読み込んでいます'));
assert.ok(html.includes('app.js?v=0.1.1'));
// Mock browser global restrictions and async IndexedDB boot sequence. Not browser E2E.
async function run({fail=false,stored,themeFails=false}={}){
 const elements=new Map();
 const get=id=>{if(!elements.has(id))elements.set(id,{innerHTML:'',addEventListener(){},dataset:{}});return elements.get(id)};
 let persisted=stored;
 const db={transaction(){const tx={objectStore(){return {get(){const r={result:persisted};queueMicrotask(()=>r.onsuccess());return r},put(s){persisted=structuredClone(s);queueMicrotask(()=>tx.oncomplete())}}}};return tx}};
 const nativeClose=()=>{},nativeConfirm=()=>{};
 const ctx=vm.createContext({console:{error(){},warn(){}},structuredClone,document:{querySelector:get,addEventListener(){},documentElement:{dataset:{}},title:''},localStorage:{getItem(){if(themeFails)throw Error('storage blocked');return 'dark'}},location:{hash:''},indexedDB:{open(){const r={result:db,error:new Error('blocked')};queueMicrotask(()=>fail?r.onerror():r.onsuccess());return r}},window:{addEventListener(){}}});
 Object.defineProperty(ctx,'top',{get(){return ctx},configurable:false});ctx.close=nativeClose;ctx.confirm=nativeConfirm;
 assert.throws(()=>vm.runInContext('function top(){}',ctx),/already been declared/);
 vm.runInContext(source,ctx);
 await new Promise(r=>setImmediate(r));
 assert.equal(ctx.close,nativeClose);assert.equal(ctx.confirm,nativeConfirm);
 assert.match(get('#main').innerHTML,fail?/起動できませんでした/:/期限・メンテナンス/);
 if(!fail){assert.match(get('#nav').innerHTML,/#assets/);assert.equal(persisted.schema,1);assert.match(get('#main').innerHTML,/お気に入り/)}
 return persisted;
}
const stored=await run();console.log('PASS startup with browser-like restricted global names, fresh database');
stored.docs[0].title='保存済みテスト文書';await run({stored});console.log('PASS startup with existing database');
await run({themeFails:true});console.log('PASS startup when theme preference unavailable');
await run({fail:true});console.log('PASS startup error renders visible message');
