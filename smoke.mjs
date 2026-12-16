import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fixture,id} from './tests/fixture.mjs';
import {view,split,changedRegions} from './cloud.js';
const {general,vault}=fixture();
const releases=JSON.parse(readFileSync(new URL('./release-notes.json',import.meta.url),'utf8'));
// Test pure display/data functions without browser or storage. This is not E2E.
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const dummy={addEventListener(){},innerHTML:'',dataset:{}};
class MockCloud{async publishDisplay(){}constructor(){this.general=general;this.vault=vault;this.ready=true}}
const ctx=vm.createContext({crypto:{randomUUID:()=>globalThis.crypto.randomUUID()},Cloud:MockCloud,view,split,changedRegions,fixture,releases,location:{origin:'https://atlas.test'},EVENT:'test-event',console,Intl,Date,Math,Number,String,Array,Object,structuredClone,document:{querySelector(){return dummy},addEventListener(){},documentElement:{dataset:{theme:'light'}}},window:{addEventListener(){}}});
const start=source.lastIndexOf('void startup();');assert(start>0);
vm.runInContext(source.slice(source.indexOf('(()=>{')+6,start)+`\nrefresh();`,ctx);
const cases=[
 ['fixture count',`S.docs.length===4&&S.history.length===4&&S.assets.length===4`],
 ['page headings and quick actions',`!home().includes('<div class="page-head"><div>')&&!home().includes('desktop-quick')&&home().includes('id="quick-toggle"')&&home().includes('aria-expanded="false"')&&navKinds.every(k=>quickRegistration().includes('data-k="'+k+'"'))&&!section('docs').includes('quick-toggle')&&!settings().includes('quick-toggle')&&settings().includes('release-history')`],
 ['home renders',`home().includes('期限・メンテナンス')&&home().includes('定期印刷')`],
 ['docs render',`section('docs').includes('版・改訂履歴')`],
 ['history render',`section('history').includes('関連文書')`],
 ['assets render',`section('assets').includes('メンテナンス')`],
 ['settings render',`settings().includes('Microsoftアカウント')&&settings().includes('settings-grid')&&settings().includes('暗号化保管庫')&&settings().includes('id="username" name="username" type="text"')&&settings().includes('autocomplete="username"')&&!settings().includes('autocomplete="off"')&&!settings().includes('表示テーマ')&&!settings().includes('試作版のブラウザ')`],
 ['version history',`docDetail(S.docs.find(d=>d.title==='労働条件通知書')).includes('2024年4月版')&&docDetail(S.docs.find(d=>d.title==='労働条件通知書')).includes('2024年10月版')`],
 ['cross links',`docDetail(S.docs[0]).includes('冷蔵庫')&&assetDetail(S.assets[0]).includes('冷蔵庫の取扱説明書')`],
 ['filter search',`F.assets.q='DEMO-P300'; filtered('assets').length===1&&filtered('assets')[0].model==='DEMO-P300'`],
 ['filter no results',`F.assets.q='no-such-item'; filtered('assets').length===0&&section('assets').includes('記録を選択してください')`],
 ['Gregorian display and sort controls',`month('2019-04')==='2019年4月'&&!toolbar('history').includes('era-filter')&&!toolbar('history').includes('copy-history')&&kinds.every(k=>!toolbar(k).includes('sort-filter'))&&filtered('history')[0].title==='参画'&&!toolbar('docs').includes('お気に入り')`],
 ['automatic names use a single date prefix and preserve manual suffix',`automaticName('report.pdf',false,'','2026-12-03')==='20261203_report'&&automaticName('20250102_report.pdf',false,'','2026-12-03')==='20250102_report'&&automaticName('20250102_report.pdf',true,'  MODEL-X  ','2026-12-03')==='20250102_MODEL-X_'&&automaticName('report.pdf',true,'','2026-12-03')==='20261203__'&&automaticName('',false,'','2026-12-03')===''`],
 ['calendar day rollover',`plus('2026-12-02',30)==='2027-01-01'&&plus('2028-02-28',1)==='2028-02-29'`],
 ['instruction display and removed favorites',`S.instructions=[{id:'test',title:'指示書テスト',body:'<script>example</script>',updatedAt:'2026-12-03T12:00:00Z'}];sel.instructions='test';instructionSection().includes('全文コピー')&&instructionSection().includes('TXT出力')&&instructionSection().includes('&lt;script&gt;')&&!instructionSection().includes('<script>')&&!home().includes('お気に入り')&&!docDetail(S.docs[0]).includes('favorite')&&!list('docs').includes('star')`],
 ['html escaping',`E('<img src=x onerror=1>')==='&lt;img src=x onerror=1&gt;'`],
 ['due sorting',`due().every((d,i,a)=>i===0||a[i-1][0]<=d[0])`],
 ['asset warranty',`S.assets[0].warranty='2027-01-01';due().some(d=>d[4]==='保証期限'&&d[0]==='2027-01-01')`],
 ['connection controls are settings only',`!home().includes('connection-status')&&!section('docs').includes('lock-vault')&&!section('assets').includes('connection-status')&&settings().includes('connection-status')&&settings().includes('auto-connection-status')&&settings().includes('remember-status')&&!home().includes('remember-status')&&!section('history').includes('remember-status')&&names.instructions==='指示書'`],
 ['attachment input',`attachmentField().includes('multiple')&&attachmentField().includes('.pdf')&&!attachmentField().includes('required')&&attachmentField(true).includes('required')`],
 ['locked scope',`cloud.vault=null;refresh();S.history.length===0&&S.docs.length===1&&!home().includes('テスト保険契約書')&&section('history').includes('解除')`],
 ['unverified vault is not an uncreated vault',`cloud.vaultExists=null;settings().includes('未確認')&&!settings().includes('未作成')&&!settings().includes('data-action="unlock-vault"')`],
 ['confirmed empty vault can be created',`cloud.vaultExists=false;settings().includes('未作成')&&settings().includes('data-action="unlock-vault"')`],
 ['partial purchase',`validPurchase('2024')&&validPurchase('2024-02')&&validPurchase('2024-02-29')&&!validPurchase('2023-02-29')&&ratio({purchase:'2024',target:'10'})===null`],
 ['removed asset fields',`!assetDetail(S.assets[0]).includes('使用開始日')&&!assetDetail(S.assets[0]).includes('設置場所')`],
 ['empty state',`S.docs=[];S.history=[];S.assets=[];['assets','docs'].every(k=>section(k).includes('該当する記録がありません'))&&home().includes('予定はありません')`]
];
for(const [name,expr] of cases){assert.equal(vm.runInContext(expr,ctx),true,name);console.log('PASS',name)}
// A queued write must not expose recovery actions before the outcome is known.
const pendingNode={hidden:true},statusNode={textContent:''};
ctx.document.querySelector=id=>id==='#pending-status'?pendingNode:id==='#connection-status'?statusNode:dummy;
ctx.setTimeout=()=>0;ctx.clearTimeout=()=>{};dummy.classList={add(){},remove(){}};
vm.runInContext(`let rejectWrite;cloud.save=()=>new Promise((_,reject)=>{rejectWrite=reject});pending={region:'general',value:{},files:[],removed:[],msg:'保存しました'};connection='接続済み';var attempt=retrySave();`,ctx);
assert.equal(pendingNode.hidden,true);assert.equal(statusNode.textContent,'処理中…');assert.equal(dummy.dataset.kind,'loading');assert.match(dummy.innerHTML,/通知を閉じる/);
assert.match(vm.runInContext('banner()',ctx),/id="pending-status" hidden>/);
vm.runInContext("rejectWrite(Error('通信失敗'))",ctx);
assert.equal(await vm.runInContext('attempt',ctx),false);
assert.equal(pendingNode.hidden,false);assert.equal(statusNode.textContent,'接続済み');assert.equal(dummy.dataset.kind,'error');
assert.match(vm.runInContext('banner()',ctx),/id="pending-status" >/);
assert.equal(vm.runInContext('pending!==null',ctx),true);
vm.runInContext('cloud.save=async()=>{}',ctx);
assert.equal(await vm.runInContext('retrySave()',ctx),true);
assert.equal(pendingNode.hidden,true);assert.equal(vm.runInContext('pending===null',ctx),true);assert.equal(dummy.dataset.kind,'success');
console.log('PASS pending recovery only after failed save, then retry success');
assert.equal(vm.runInContext(`prepareUploads([{name:'sample.pdf',size:8}])[0].name==='sample.pdf'&&prepareUploads([]).length===0&&prepareUploads([{name:'sample.exe',size:1}])===null`,ctx),true);console.log('PASS attachment validation');
// Exercise the actual editor callbacks, including the metadata/blob split used by save().
vm.runInContext(`
 const fresh=fixture();cloud.general=fresh.general;cloud.vault=fresh.vault;refresh();
 let editor, fields, write;form=(_,html,fn)=>{fields=html;editor=fn};goto=()=>{};
 save=async (_,uploads)=>{const parts=split(S,cloud.general,cloud.vault);const changed=changedRegions(parts,cloud.general,cloud.vault);if(changed.length!==1)throw Error('unexpected storage region');write={region:changed[0],uploads};cloud[write.region]=parts[write.region];refresh();return true};
 var sample={name:'sample.pdf',size:12};
 var common={title:'架空の文書',review:'',notes:''};
 editRecord('docs',null,'manual');
`,ctx);
assert.match(vm.runInContext('fields',ctx),/id="attach-input"/);assert.match(vm.runInContext('fields',ctx),/data-auto-name="title"/);assert.doesNotMatch(vm.runInContext('fields',ctx),/initialVersion|initialIssued/);
assert.equal(await vm.runInContext(`editor({...common,cat:'取扱説明書'},[sample])`,ctx),true);
assert.equal(vm.runInContext(`write.region==='general'&&write.uploads[0].blob===sample&&cloud.general.manuals.at(-1).versions[0].title==='初版'&&cloud.general.manuals.at(-1).versions[0].issued===''&&cloud.general.manuals.at(-1).versions[0].files[0].id===write.uploads[0].id&&!Object.hasOwn(cloud.general.manuals.at(-1).versions[0].files[0],'blob')`,ctx),true);
vm.runInContext(`editRecord('docs')`,ctx);
assert.equal(await vm.runInContext(`editor({...common,title:'架空の機密文書',cat:S.categories.docs.find(c=>c!=='取扱説明書')},[sample])`,ctx),true);
assert.equal(vm.runInContext(`write.region==='vault'&&write.uploads[0].blob===sample&&cloud.vault.docs.at(-1).versions[0].files[0].name==='sample.pdf'`,ctx),true);
vm.runInContext(`editVersion(S.docs.find(d=>d.title==='架空の機密文書'))`,ctx);
assert.match(vm.runInContext('fields',ctx),/id="attach-input"/);
assert.equal(await vm.runInContext(`editor({title:'改訂版',issued:'',notes:''},[sample])`,ctx),true);
assert.equal(vm.runInContext(`write.region==='vault'&&cloud.vault.docs.at(-1).versions.length===2&&cloud.vault.docs.at(-1).versions[1].files[0].id===write.uploads[0].id`,ctx),true);
vm.runInContext(`var doc=S.docs.find(d=>d.title==='架空の機密文書');editVersion(doc,doc.versions[0])`,ctx);
assert.equal(await vm.runInContext(`editor({title:'初版・編集',issued:'',notes:''},[sample])`,ctx),true);
assert.equal(vm.runInContext(`cloud.vault.docs.at(-1).versions[0].files.length===2&&write.uploads.length===1`,ctx),true);
console.log('PASS direct document and revision attachment callbacks preserve file metadata and storage region');
assert.equal(vm.runInContext(`filtered('docs')[0].title==='架空の機密文書'&&filtered('history')[0].title==='参画'&&!docDetail(cloud.vault.docs.at(-1)).includes('暗号化')&&!Object.hasOwn(cloud.vault.docs.at(-1),'issuer')&&!Object.hasOwn(cloud.vault.docs.at(-1).versions[1],'start')`,ctx),true);
// The asset and manual must be persisted together in the general region, even when locked.
vm.runInContext(`cloud.vault=null;refresh(); const previousForm=form; const prevQuery=document.querySelector; document.querySelector=id=>id.includes('select[name=status]')?{value:'使用中'}:id.includes('input[name=end]')?{closest:()=>({hidden:false})}:prevQuery(id);editRecord('assets');`,ctx);
assert.match(vm.runInContext('fields',ctx),/取扱説明書/);assert.equal(vm.runInContext(`fields.includes('name="purchase" type="date" value="'+today()+'"')`,ctx),true);assert.match(vm.runInContext('fields',ctx),/data-auto-name="manualTitle"/);assert.doesNotMatch(vm.runInContext('fields',ctx),/name="maker"/);
assert.equal(await vm.runInContext(`editor({title:'架空の家電',cat:'家電',model:'TEST',status:'使用中',purchase:'2026-11-01',price:'',shop:'',warranty:'',standard:'',target:'',notes:'',manualTitle:'20261203_TEST_取扱説明書'},[sample])`,ctx),true);
assert.equal(vm.runInContext(`write.region==='general'&&cloud.general.manuals.at(-1).title==='20261203_TEST_取扱説明書'&&!Object.hasOwn(cloud.general.assets.at(-1),'manualTitle')&&cloud.general.assets.at(-1).links[0]===cloud.general.manuals.at(-1).id&&cloud.general.manuals.at(-1).versions[0].files[0].id===write.uploads[0].id&&!Object.hasOwn(cloud.general.assets.at(-1),'maker')`,ctx),true);
vm.runInContext(`editRecord('assets',S.assets.at(-1))`,ctx);
assert.equal(await vm.runInContext(`editor({title:'架空の家電',cat:'家電',model:'TEST',status:'使用中',purchase:'2026-11-01',price:'',shop:'',warranty:'',standard:'',target:'',notes:'',manualTarget:cloud.general.manuals.at(-1).id},[sample])`,ctx),true);
assert.equal(vm.runInContext(`cloud.general.assets.at(-1).links.length===1&&cloud.general.manuals.at(-1).versions[0].files.length===2`,ctx),true);
console.log('PASS asset and manual are saved together with locked vault; existing attachment target reused');
vm.runInContext(`editInstruction()`,ctx);
assert.match(vm.runInContext('fields',ctx),/name="body"/);
assert.equal(await vm.runInContext(`editor({title:'架空の指示書',body:'\\n行1\\n  行2\\n'})`,ctx),true);
assert.equal(vm.runInContext(`write.region==='general'&&cloud.general.instructions.at(-1).body==='\\n行1\\n  行2\\n'`,ctx),true);
vm.runInContext(`editInstruction(S.instructions.at(-1))`,ctx);
assert.equal(await vm.runInContext(`editor({title:'改訂した指示書',body:'改訂本文'})`,ctx),true);
assert.equal(vm.runInContext(`cloud.general.instructions.length===1&&cloud.general.instructions[0].body==='改訂本文'`,ctx),true);
console.log('PASS instruction create/edit callbacks, locked general storage and whitespace');
console.log(`${cases.length+5} smoke checks passed (not browser E2E)`);
