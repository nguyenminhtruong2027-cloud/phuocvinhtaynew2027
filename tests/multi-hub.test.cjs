const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadHubPolicy() {
  const source = fs.readFileSync('src/lib/hubPolicy.ts', 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exports = {};
  new Function('exports', js)(exports);
  return exports;
}

const hub = loadHubPolicy();

test('validateKtxZoneInput blocks empty names and unsafe delimiters', () => {
  assert.ok(hub.validateKtxZoneInput({ name: '   ' }, []).length > 0);
  const dashErrs = hub.validateKtxZoneInput({ name: 'KTX A - Mới' }, []);
  assert.ok(dashErrs.some(e => e.includes('" - "')));
  const pipeErrs = hub.validateKtxZoneInput({ name: 'KTX A||B' }, []);
  assert.ok(pipeErrs.some(e => e.includes('"||"')));
});

test('validateKtxZoneInput blocks duplicate code and alias collisions', () => {
  const existing = [
    { id: 'z1', name: 'KTX Phước Vĩnh Tây', code: 'PVT', aliases: ['PVT Cũ'] },
    { id: 'z2', name: 'KTX Khu 1', code: 'K1', aliases: ['Khu Nam'] },
  ];

  // Duplicate code with another zone
  assert.ok(
    hub.validateKtxZoneInput({ id: 'z2', name: 'KTX Khu 1', code: 'PVT' }, existing).some(e => e.includes('Mã viết tắt'))
  );

  // Editing self keeps its own code/name valid
  assert.deepEqual(
    hub.validateKtxZoneInput({ id: 'z1', name: 'KTX Phước Vĩnh Tây', code: 'PVT', aliases: ['PVT Cũ'] }, existing),
    []
  );

  // New zone name collides with another zone's alias
  assert.ok(
    hub.validateKtxZoneInput({ name: 'PVT Cũ', code: 'PVTC' }, existing).some(e => e.includes('alias'))
  );

  // Alias collides with another zone's canonical name or alias
  assert.ok(
    hub.validateKtxZoneInput({ id: 'z2', name: 'KTX Khu 1', code: 'K1', aliases: ['KTX Phước Vĩnh Tây'] }, existing).some(e => e.includes('trùng với tên chính thức'))
  );
  assert.ok(
    hub.validateKtxZoneInput({ id: 'z2', name: 'KTX Khu 1', code: 'K1', aliases: ['PVT Cũ'] }, existing).some(e => e.includes('đang được dùng bởi khu'))
  );
});

test('rewriteRoomKeyForKtx rewrites matching KTX prefixes safely', () => {
  assert.equal(
    hub.rewriteRoomKeyForKtx('KTX Cũ||Dãy 1||101', 'KTX Cũ', 'KTX Mới'),
    'KTX Mới||Dãy 1||101'
  );
  // Case & whitespace tolerant
  assert.equal(
    hub.rewriteRoomKeyForKtx('ktx  cũ||Dãy 2||202', 'KTX Cũ', 'KTX Mới'),
    'KTX Mới||Dãy 2||202'
  );
  // Non-matching prefix stays intact
  assert.equal(
    hub.rewriteRoomKeyForKtx('KTX Khác||Dãy 1||101', 'KTX Cũ', 'KTX Mới'),
    'KTX Khác||Dãy 1||101'
  );
  // Legacy key without delimiter stays intact
  assert.equal(
    hub.rewriteRoomKeyForKtx('legacy-room-key', 'KTX Cũ', 'KTX Mới'),
    'legacy-room-key'
  );
});

test('hubVisibility prevents flashing uncataloged zones while loading', () => {
  const zones = [
    { name: 'PVT', status: 'active' },
    { name: 'KTX Ẩn', status: 'hidden' },
  ];

  // Before catalog finishes loading, unknown zones are held back
  const loadingVis = hub.hubVisibility(zones, [], { loading: true, catalogLoaded: false });
  assert.equal(loadingVis.visible('PVT'), true);
  assert.equal(loadingVis.visible('KTX Ẩn'), false);
  assert.equal(loadingVis.visible('KTX Chưa Biết'), false);

  // After catalog finishes loading, uncataloged legacy zone falls back to visible while hidden stays hidden
  const readyVis = hub.hubVisibility(zones, [], { loading: false, catalogLoaded: true });
  assert.equal(readyVis.visible('PVT'), true);
  assert.equal(readyVis.visible('KTX Ẩn'), false);
  assert.equal(readyVis.visible('KTX Chưa Biết'), true);

  // Preview block hides an active zone
  const previewVis = hub.hubVisibility(zones, ['PVT'], { loading: false, catalogLoaded: true });
  assert.equal(previewVis.visible('PVT'), false);
});

test('buildZoneBalanceSuggestions detects overloaded zones and recommends underloaded targets', () => {
  const suggestions = hub.buildZoneBalanceSuggestions([
    { name: 'KTX Đông', code: 'KD', status: 'active', capacity: 100, activeWorkers: 92, vacant: 8, fillPct: 92 },
    { name: 'KTX Rộng', code: 'KR', status: 'active', capacity: 200, activeWorkers: 80, vacant: 120, fillPct: 40 },
    { name: 'KTX Gần Đầy', code: 'KGD', status: 'active', capacity: 100, activeWorkers: 80, vacant: 20, fillPct: 80 },
    { name: 'KTX Đã Ẩn', code: 'KH', status: 'hidden', capacity: 500, activeWorkers: 0, vacant: 500, fillPct: 0 },
  ], 85);

  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].source.name, 'KTX Đông');
  assert.equal(suggestions[0].recommendedTransfer, 7);
  // Hidden zone and 80% zone (>= 85-10=75%) must not be recommended
  assert.deepEqual(suggestions[0].targets.map(t => t.name), ['KTX Rộng']);
});

test('hideBlocks reports every active safeguard violation', () => {
  const allClean = hub.hideBlocks({
    residents: 0,
    pending: 0,
    checkouts: 0,
    holds: 0,
    occupied: 0,
    active: 2,
    primary: false,
    verified: true,
  });
  assert.deepEqual(allClean, []);

  const blocked = hub.hideBlocks({
    residents: 3,
    pending: 2,
    checkouts: 1,
    holds: 4,
    occupied: 5,
    active: 1,
    primary: true,
    verified: false,
  });
  assert.equal(blocked.length, 8);
});
