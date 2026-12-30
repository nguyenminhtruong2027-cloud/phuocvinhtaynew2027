const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const source = require('node:fs').readFileSync('src/app/bed-management/components/BedManagementClient.tsx','utf8');
const body = source.slice(source.indexOf('async function fetchAllRows'), source.indexOf('function shortName'));
const read = new Function('PAGE', ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+';return fetchAllRows')(2);
const client = (pages) => ({
  from() {return this}, select(){return this}, order(){return this},
  range(start){return pages[start]}
});
test('Bed pages: an empty verified result is valid, a missing result is not', async()=>{
  assert.deepEqual(await read(client({0:{count:0,data:[]}})), []);
  await assert.rejects(read(client({0:{count:null,data:[]}})));
  await assert.rejects(read(client({0:{count:3,data:[]}})));
});
test('Bed pages: wait for the last page and reject failures, gaps and duplicates',async()=>{
  const first={count:3,data:[{id:'a'},{id:'b'}]};
  let release;
  const slow=new Promise(resolve=>{release=resolve});
  let finished=false;
  const pending=read(client({0:first,2:slow})).then(rows=>{finished=true;return rows});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(finished,false);
  release({data:[{id:'c'}]});
  assert.equal((await pending).length,3);
  for(const bad of [{error:true},{data:[]},{data:[{id:'a'}]}])
    await assert.rejects(read(client({0:first,2:bad})));
});
test('Bed counters require verified sources and allow verified empty lists',()=>{
  const expression=source.split('const readyForCounts = ')[1].split(';')[0];
  const flags={verifiedBeds:true,holdsVerified:true,roomsLoaded:true,workersLoading:false,catalogLoaded:true,needsFacilities:true,capacityState:'ready',liveHubOrAll:(k,f)=>f(k)?k:'all',hubVisible:()=>true,filterKtx:'PVT'};
  const check=new Function(...Object.keys(flags),'return '+expression);
  const ready=delta=>check(...Object.values({...flags,...delta}));
  assert.equal(ready({}),true);
  for(const delta of [{verifiedBeds:false},{holdsVerified:false},{roomsLoaded:false},{workersLoading:true},{catalogLoaded:false},{capacityState:'pending'},{capacityState:'error'},{hubVisible:()=>false}])
    assert.equal(ready(delta),false);
  assert.ok(source.includes("readyForCounts && workspaceTab === 'map'"));
});
