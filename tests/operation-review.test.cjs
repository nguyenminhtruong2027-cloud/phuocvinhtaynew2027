const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const code = fs.readFileSync(require.resolve('../src/lib/operationReview.ts'),'utf8');
const lib = {};
new Function('exports', ts.transpile(code,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}))(lib);
test('Ngày vào: kiểm tra ngày thật, ngày tương lai và ngày nhuận',()=>{
  const today = '2026-12-27';
  for(const s of ['', '29/02/2025', '2026-12-28', '31/04/2026','1/13/2026']) assert.ok(lib.entryIssue(s,today));
  for(const s of ['29/02/2024','2026-12-27','1/2/2025']) assert.equal(lib.entryIssue(s,today),'');
});
test('Lịch chốt chỉ kiểm tra các ngày đã kết thúc',()=>{
  assert.deepEqual(lib.recentGaps('2027-01-02',['2027-01-01','2027-01-02'],2),['2026-12-31']);
});
test('Đối soát phòng không gộp khác khu hoặc phòng đã ẩn',()=>{
  const a = {ktx:'A',day:'Dãy 1',phong_khu_vuc:'P. 1'};
  assert.deepEqual(lib.repeatedRooms([a,{...a,is_visible:false},{...a,ktx:'B'}]),[]);
  assert.equal(lib.repeatedRooms([a,{...a,phong_khu_vuc:' p.  1'},a]).length,1);
});
test('Hạn tạm trú phân biệt thiếu hạn, hết hạn và 7 ngày tới',()=>{
  assert.equal(lib.expiryReview('2027-01-04','2026-12-27'),'');
  assert.match(lib.expiryReview('03/01/2027','2026-12-27'),/7 ngày/);
  assert.match(lib.expiryReview('26/12/2026','2026-12-27'),/đã hết/);
  assert.match(lib.expiryReview('','2026-12-27'),/Thiếu/);
});
