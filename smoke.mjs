import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
// Test pure display/data functions without browser or storage. This is not E2E.
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const dummy={addEventListener(){},innerHTML:'',dataset:{}};
const ctx=vm.createContext({console,Intl,Date,Math,Number,String,Array,Object,structuredClone,document:{querySelector(){return dummy},addEventListener(){},documentElement:{dataset:{theme:'light'}}},window:{addEventListener(){}}});
const start=source.lastIndexOf('(async()=>{try{try{document.documentElement.dataset.theme=');assert(start>0);
vm.runInContext(source.slice(source.indexOf('\n')+1,start)+`\nS=seed();`,ctx);
const cases=[
 ['sample count',`S.docs.length===4&&S.history.length===4&&S.assets.length===4`],
 ['home renders',`home().includes('期限・メンテナンス')&&home().includes('定期印刷')`],
 ['docs render',`section('docs').includes('版・改訂履歴')`],
 ['history render',`section('history').includes('関連文書')`],
 ['assets render',`section('assets').includes('メンテナンス')`],
 ['settings render',`settings().includes('OneDrive')`],
 ['version history',`docDetail(S.docs[0]).includes('2024年4月版')&&docDetail(S.docs[0]).includes('2024年10月版')`],
 ['cross links',`docDetail(S.docs[2]).includes('冷蔵庫')&&assetDetail(S.assets[0]).includes('冷蔵庫の取扱説明書')`],
 ['filter search',`F.assets.q='DEMO-P300'; filtered('assets').length===1&&filtered('assets')[0].id==='a3'`],
 ['filter no results',`F.assets.q='no-such-item'; filtered('assets').length===0&&section('assets').includes('記録を選択してください')`],
 ['calendar era boundary',`era='jp';month('2019-04').includes('平成31年')&&month('2019-05').includes('令和元年')`],
 ['calendar day rollover',`plus('2026-12-02',30)==='2027-01-01'&&plus('2028-02-28',1)==='2028-02-29'`],
 ['html escaping',`E('<img src=x onerror=1>')==='&lt;img src=x onerror=1&gt;'`],
 ['due sorting',`due().every((d,i,a)=>i===0||a[i-1][0]<=d[0])`],
 ['asset warranty',`S.assets[0].warranty='2027-01-01';due().some(d=>d[4]==='保証期限'&&d[0]==='2027-01-01')`],
 ['empty state',`S.docs=[];S.history=[];S.assets=[];kinds.every(k=>section(k).includes('該当する記録がありません'))&&home().includes('予定はありません')`]
];
for(const [name,expr] of cases){assert.equal(vm.runInContext(expr,ctx),true,name);console.log('PASS',name)}console.log(`${cases.length} smoke checks passed (not browser E2E)`);
