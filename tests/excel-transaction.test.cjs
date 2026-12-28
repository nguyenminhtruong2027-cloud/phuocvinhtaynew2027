const {test}=require('node:test')
const assert=require('node:assert/strict')
const ts=require('typescript')
const api={}
new Function('exports',ts.transpile(require('fs').readFileSync('src/lib/excelTransaction.ts','utf8'),{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}))(api)
const rows=Array.from({length:1001},(_,id)=>({id}))
for(const [name,response,expected] of [
  ['all rows',{count:1001,status:201},'ok'],
  ['constraint',{status:409,error:{code:'23505'}},'reject'],
  ['large file',{status:413,error:{}},'reject'],
  ['lost reply',null,'unknown'],
  ['partial count',{status:201,count:500},'unknown'],
  ['timeout',{status:504,error:{}},'unknown']
]) test('Excel single POST '+name,async()=>{
  let calls=0
  const client={from:table=>({upsert:(input,options)=>({setHeader:(key,value)=>{
    calls++
    assert.equal(table,'workers')
    assert.equal(input,rows)
    assert.equal(options.count,'exact')
    assert.equal(key,'x-client-info')
    assert.equal(value,'pvt-excel/test')
    if(!response) throw Error('network')
    return response
  }})})}
  const promise=api.saveExcelFile(client,rows,'test')
  if(expected==='unknown')await assert.rejects(promise,api.ImportUnconfirmed)
  else assert.equal((await promise).rejected,expected==='reject')
  assert.equal(calls,1)
})
