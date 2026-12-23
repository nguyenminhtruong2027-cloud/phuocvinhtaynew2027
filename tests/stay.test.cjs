const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
// Strictly offline. A module gets only the substitutes specified by the test.
function unit(name, deps = {}) {
  const src = fs.readFileSync("src/lib/" + name + ".ts", "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const out = {};
  new Function("exports", "require", js)(out, (key) => deps[key] ?? {});
  return out;
}

const checks = unit("stayChecks");
const worker = {
  id: "A",
  hoVaTen: "Mẫu A",
  cccd: "000000000001",
  ktx: "Test",
  day: "A",
  phongSo: "101",
  giuong: "1",
};
const target = {
  id: "slot",
  status: "occupied",
  worker_id: "A",
  ktx: "Test",
  day: "A",
  phong_so: "101",
  giuong: "1",
};
test("Import retains values, does not mutate input", () => {
  const row = { ...worker, cccd: "", giuong: "" };
  const r = checks.reviewImport([row], [worker]);
  assert.deepEqual(r.checked, [worker]);
  assert.equal(row.cccd, "");
  assert.equal(r.errors.length, 0);
});
for (const [name, patch] of Object.entries({
  move: { giuong: "2" },
  duplicate: { id: "B", giuong: "2" },
  slot: { id: "B", cccd: "000000000002" },
  checkout: { ngayRaKTX: "2026-01-01" },
}))
  test("Import blocks " + name, () =>
    assert.ok(
      checks.reviewImport([{ ...worker, ...patch }], [worker]).errors.length,
    ),
  );
test("Import flags repeated ids", () =>
  assert.ok(checks.reviewImport([worker, worker], []).errors.length));
test("Same name does not merge unrelated workers", () =>
  assert.equal(
    checks.reviewImport(
      [{ ...worker, id: "B", cccd: "000000000002", giuong: "2" }],
      [worker],
    ).errors.length,
    0,
  ));
for (const [status, hold, lock, id, expected] of [
  ["empty", false, false, null, "ready"],
  ["empty", true, false, null, "reserved"],
  ["empty", true, true, null, "locked"],
  ["maintenance", false, false, null, "maintenance"],
  ["empty", false, false, "A", "conflict"],
  ["occupied", false, false, "A", "occupied"],
])
  test("Bed " + expected, () =>
    assert.equal(
      checks.bedState({ status, worker_id: id }, hold, lock),
      expected,
    ),
  );
test("Forecast separates unconfirmed handovers", () =>
  assert.deepEqual(checks.forecastBeds(80, 100, 15), {
    shortage: 20,
    remaining: 0,
    conditional: 5,
  }));
for (const scenario of [
  "different id",
  "missing",
  "two beds",
  "moved",
  "renamed",
  "valid",
]) {
  test("QR checkout " + scenario, async () => {
    const calls = [];
    const { confirmedCheckout } = unit("confirmedCheckout", {
      "./stayChecks": checks,
      "./bedSync": { buildCanonicalBedKey: (...v) => v.join("|") },
    });
    const db = {
      rpc: async (name, { a, j }) => {
        assert.equal(name, "pvt_stay_action");
        assert.equal(a, "checkout");
        calls.push([j.worker]);
        return {
          data: {
            status: "approved",
            deleted_worker_ids: [j.worker],
            released_bed_ids: [j.bed],
          },
        };
      },
      from: () => ({
        select() {
          return this;
        },
        eq() {
          return this;
        },
        limit() {
          return {
            data: scenario === "two beds" ? [target, target] : [target],
          };
        },
        single() {
          return {
            data:
              scenario === "missing"
                ? null
                : {
                    ...target,
                    updated_at: "2026-01-01",
                    id: scenario === "different id" ? "B" : "A",
                    ho_va_ten: scenario === "renamed" ? "B" : worker.hoVaTen,
                    giuong: scenario === "moved" ? "2" : "1",
                  },
          };
        },
      }),
    };
    const action = confirmedCheckout(db, target, worker, false);
    if (scenario === "valid") {
      await action;
      assert.deepEqual(calls, [["A"]]);
    } else {
      await assert.rejects(action);
      assert.equal(calls.length, 0);
    }
  });
}
