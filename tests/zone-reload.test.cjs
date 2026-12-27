const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');

test('Multi-Hub: reads do not trigger another fetch, changes coalesce and resume once', async () => {
  const source = name => fs.readFileSync(require.resolve('../src/lib/' + name + '.ts'), 'utf8');
  const zones = source('ktxZones');
  const structure = source('ktxStructure');
  const fragment = zones.slice(zones.indexOf('function notifyZoneListeners'), zones.indexOf('export function invalidateKtxZonesCache')) +
    structure.slice(structure.indexOf('let pendingStructureChange'), structure.indexOf('function handleWorkerInsertRealtime'));
  const tasks = new Set();
  let reads = 0, notifications = 0;
  const ctx = vm.createContext({
    document: { hidden: false },
    window: { dispatchEvent: () => ctx.scheduleSharedStructureReload() },
    CustomEvent: class {},
    _zoneListeners: new Set([() => notifications++]),
    _inflightPromise: null, _reloadDebounceTimer: null,
    setTimeout(fn) { tasks.add(fn); return fn; },
    clearTimeout(fn) { tasks.delete(fn); },
    fetchDynamicKtxStructure: async () => { reads++; ctx.notifyZoneListeners([]); return []; },
    notifyStructureListeners() {},
  });
  vm.runInContext(ts.transpile(fragment, { target: ts.ScriptTarget.ES2022 }), ctx);
  async function flush() {
    assert.equal(tasks.size, 1);
    const [fn] = tasks;
    tasks.clear();
    await fn();
    assert.equal(tasks.size, 0);
  }
  ctx.notifyZoneListeners([]);
  assert.equal(notifications, 1);
  assert.equal(tasks.size, 0);
  for (let i = 0; i < 20; i++) ctx.notifyZoneListeners([], true);
  await flush();
  assert.equal(reads, 1);
  ctx.document.hidden = true;
  ctx.notifyZoneListeners([], true);
  assert.equal(tasks.size, 0);
  ctx.document.hidden = false;
  ctx.resumeStructureReload();
  await flush();
  assert.equal(reads, 2);
});
