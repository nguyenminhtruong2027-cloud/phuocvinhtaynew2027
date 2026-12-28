const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
const api={}
new Function('exports',ts.transpile(fs.readFileSync(require.resolve('../src/lib/vnDate.ts'),'utf8'),{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}))(api)
test('Missing, impossible and future arrival dates remain unknown',()=>{
  for(const v of [undefined,null,'','  ','31/02/2026','2026-02-29','9999-12-31','2026-01-02T04:05:00Z']) assert.equal(api.residenceDaysVN(v),null)
})
test('Vietnamese and ISO calendar dates agree including leap days',()=>{
  assert.equal(api.residenceDaysVN('29/02/2024'),api.residenceDaysVN('2024-02-29'))
  assert.ok(api.residenceDaysVN('29/02/2024')>0)
  assert.equal(api.residenceDaysVN(api.getVNDateString()),0)
})
