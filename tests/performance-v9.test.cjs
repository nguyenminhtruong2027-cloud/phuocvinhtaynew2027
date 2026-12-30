const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const read = name => fs.readFileSync('src/app/' + name + '.tsx', 'utf8');
const verified = {};
new Function('exports', ts.transpileModule(fs.readFileSync('src/lib/verifiedPages.ts','utf8'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText)(verified);

test('V9 checkout reads beyond the server limit and rejects mixed snapshots', async () => {
  const rows = Array.from({length:1103}, (_,i) => ({id:String(i)}));
  const page = (from,to) => ({data:rows.slice(from, Math.min(from+175,to+1)), count:rows.length, error:null});
  assert.deepEqual(await verified.readPages(page,100000,r=>r.id), rows);
  await assert.rejects(verified.readPages((from,to) => ({...page(from,to),count:from?1102:1103}),100000,r=>r.id));
  await assert.rejects(verified.readPages((from,to) => page(0,to),100000,r=>r.id));
});
test('V9 QR uses the same checkout marker in panels and pending badges', () => {
  const qr = 'qr-portal/components/';
  for(const name of ['CheckoutApprovalPanel','QRPortalClient','QRPortalTabsWrapper']){
    const code = read(qr+name);
    assert.ok(code.includes('[CHECKOUT]%') && code.includes('readPages<') && code.includes('isRegistrationTombstoned'));
  }
  assert.ok(read(qr+'QRPortalTabsWrapper').includes('hasCheckout ? null : pending(true)'));
});
test('V9 defers optional tools and prevents stale bed responses', () => {
  const beds=read('bed-management/components/BedManagementClient');
  assert.ok(beds.includes('showQrPrint && (<BedQrPrintModal') && beds.includes('showTransferModal && (<BedTransferModal'));
  assert.ok(beds.includes('revision !== bedRevision.current'));
  assert.ok(read('worker-management/components/WorkerManagementClient').includes("import('./ExcelImportModal')"));
  assert.ok(read('qr-portal/components/QRPortalClient').includes("import('./RegistrationDetailModal')"));
});
