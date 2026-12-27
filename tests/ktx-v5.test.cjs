const test = require("node:test"),
  assert = require("node:assert/strict"),
  ts = require("typescript"),
  fs = require("node:fs");
function mod(file) {
  const m = {};
  new Function(
    "exports",
    ts.transpile(
      fs.readFileSync(require.resolve("../src/lib/" + file + ".ts"), "utf8"),
      { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    ),
  )(m);
  return m;
}
const { allowed, positions, stockAfter, moveWork, manages } = mod("ktxV5");
const { resolveEffectiveCapabilities: permissions } = mod("permissions");
const actor = (role) => ({ role, id: role, blocks: ["A"] });
test("V5: năm chức danh, không cấp mới kỹ thuật", () =>
  assert.deepEqual(positions, [
    "super_admin",
    "admin",
    "coordinator",
    "staff",
    "medical",
  ]));
test("V5: quyền kỹ thuật mặc định và giới hạn dãy", () => {
  for (const r of ["coordinator", "staff"]) {
    assert.ok(permissions(r).maintenance_operate);
    assert.ok(allowed(actor(r), "technical", "A"));
    assert.ok(!allowed(actor(r), "technical", "B"));
    assert.ok(
      !permissions(r, { maintenance_operate: false }).maintenance_operate,
    );
  }
});
test("V5: tài khoản y tế không kế thừa quyền sửa hồ sơ", () => {
  assert.ok(!permissions("medical", { workers_write: true }).workers_write);
  assert.ok(!allowed(actor("admin"), "health", "A"));
  assert.ok(allowed(actor("medical"), "health", "A"));
});
test("V5: nghiệm thu độc lập", () => {
  let w = { stage: 0, assignee: "", performer: "", scope: "A" };
  for (const step of [1, 2, 1, 3]) w = moveWork(w, actor("coordinator"), step);
  assert.throws(() => moveWork(w, actor("coordinator"), 4));
  assert.equal(moveWork(w, actor("admin"), 4).stage, 4);
});
test("V5: giới hạn thời gian và thu hồi", () => {
  const g = {
    by: "admin",
    to: "coordinator",
    scope: "A",
    from: 100,
    until: 200,
    duty: "cross",
  };
  const a = actor("coordinator");
  assert.ok(allowed(a, "cross", "A", g, "staff", 110));
  for (const t of [99, 200])
    assert.ok(!allowed(a, "cross", "A", g, "staff", t));
  assert.ok(!allowed(a, "cross", "A", { ...g, revoked: true }, "staff", 150));
  assert.ok(!allowed({ ...a, locked: true }, "cross", "A", g, "staff", 150));
  assert.ok(!manages("admin", "super_admin"));
});
test("V5: tồn kho và hạn lô", () => {
  assert.throws(() => stockAfter(1, -2, "2030", "2026"));
  assert.throws(() => stockAfter(1, -1, "2025", "2026"));
  assert.equal(stockAfter(1, -1, "2030", "2026"), 0);
});

test('Hai cấp quản trị không sửa ngang cấp hoặc cấp trên',()=>{
 const {scopeContains}=mod('ktxV5');
 for(const [i,a] of positions.entries())for(const [j,b] of positions.entries())assert.equal(manages(a,b),i<3&&j>i);
 for(const r of ['admin','coordinator']){
  assert.ok(permissions(r).accounts_manage&&permissions(r).blacklist_manage);
  assert.ok(allowed(actor(r),'account','A'));assert.ok(!allowed(actor(r),'system','A'));
 }
 assert.ok(scopeContains(['PVT||*'],['PVT - Dãy 2']));
 assert.ok(!scopeContains(['PVT||Dãy 1'],['PVT - Dãy 1','KTX 1||Dãy 2']));
 assert.ok(!scopeContains(['PVT||Dãy 1'],['PVT||*']));
 assert.ok(!scopeContains(['PVT||Dãy 1'],[]));
});
