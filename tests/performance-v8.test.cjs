const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const source=require('node:fs').readFileSync('src/lib/supabase/sameTurnReads.ts','utf8');
const lib={};
new Function('exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(lib);
const url='https://example.invalid/rest/v1/beds?select=id';
const get={method:'GET'};
function setup(){
  let count=0;
  return lib.sameTurnReads(async()=>new Response(String(++count)));
}
test('V8 shares identical concurrent reads, both bodies usable, never caches results',async()=>{
  const read=setup();
  const responses=await Promise.all([read(url,get),read(url,get),read(url,get)]);
  assert.deepEqual(await Promise.all(responses.map(r=>r.text())),['1','1','1']);
  assert.equal(await (await read(url,get)).text(),'2');
});
test('V8 isolates tokens, range, abort signals, writes, RPCs and queries',async()=>{
  const read=setup();
  const headers={authorization:'session-a'};
  const requests=[read(url,{...get,headers}),read(url,{...get,headers:{authorization:'session-b'}}),
    read(url,{...get,headers:{...headers,range:'0-20'}}),read(url,get),read(url+'2',get),
    read(url,{...get,signal:new AbortController().signal}),read(url,get),
    read(url,{method:'POST'}),read(url,get),read(url.replace('/beds','/rpc/op'),get),read(url.replace('/beds','/rpc/op'),get)];
  assert.deepEqual(await Promise.all(requests.map(async r=>(await r).text())),requests.map((_,i)=>String(i+1)));
});
test('V8 late reads and network retries get fresh responses',async()=>{
  let count=0;
  const read=lib.sameTurnReads(async()=>{if(++count===1)throw Error('offline');return new Response(String(count))});
  await assert.rejects(read(url,get),/offline/);
  assert.equal(await (await read(url,get)).text(),'2');
});