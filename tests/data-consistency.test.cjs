const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function unit(name, deps = {}) {
  const src = fs.readFileSync('src/lib/' + name + '.ts', 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const out = {};
  new Function('exports', 'require', js)(out, (key) => {
    if (key in deps) return deps[key];
    throw new Error(`Unexpected require in unit(${name}): ${key}`);
  });
  return out;
}

const cap = unit('facilityCapacity', {
  './verifiedPages': unit('verifiedPages'),
  '@/lib/supabase/client': { createClient: () => ({}) },
  '@/lib/systemSettings': {},
});
const inv = unit('inventory', {
  './facilityCapacity': { normalizeRoomLabel: cap.normalizeRoomLabel },
});
const roomGender = unit('roomGender', {
  '@/lib/supabase/client': { createClient: () => ({}) },
  '@/lib/facilityCapacity': cap,
  '@/lib/systemSettings': {},
});
const metrics = unit('systemMetrics', {
  '@/data/workers': { DEFAULT_ROOM_CAPACITY: 20 },
  '@/lib/roomGender': roomGender,
  '@/lib/facilityCapacity': cap,
  '@/lib/inventory': inv,
  '@/lib/dayOrder': { compareKtxNames: (a, b) => a.localeCompare(b) },
});
const blockScope = unit('blockScope');
const bedSync = unit('bedSync', {
  '@/lib/facilityCapacity': cap,
  '@/lib/roomGender': roomGender,
});

test('inventory deduplicates normalized KTX/Dãy/Phòng variants and skips hidden/functional/summary rows', () => {
  const res = inv.inventory([
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 01', phong_khu_vuc: 'P.01', giuong: 10 },
    { ktx: 'ktx-phước-vĩnh-tây', day: '1', phong_khu_vuc: 'Phòng 1', giuong: 12 },
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 1', phong_khu_vuc: 'P.02', room_type: 'functional', giuong: 20 },
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 1', phong_khu_vuc: 'P.03', is_visible: false, giuong: 20 },
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 1', phong_khu_vuc: 'Tổng 3 phòng', giuong: 50 },
  ]);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].giuong, 12);
  assert.equal(res.duplicates.length, 1);
  assert.equal(res.excluded.length, 1);
});

test('facilityCapacity overrides duplicate accommodation rows to 0 if any normalized match is hidden or functional', () => {
  const map = cap.buildRoomCapacityMapFromFacilities([
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 1', phong_khu_vuc: 'P.01', giuong: 0, room_type: 'functional', is_visible: true },
    { ktx: 'ktx-phước-vĩnh-tây', day: '1', phong_khu_vuc: '1', giuong: 20, room_type: 'accommodation', is_visible: true },
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 2', phong_khu_vuc: 'P.05', giuong: 16, room_type: 'accommodation', is_visible: true },
    { ktx: 'KTX-Phước Vĩnh Tây', day: '02', phong_khu_vuc: '5', giuong: 16, room_type: 'accommodation', is_visible: false },
    { ktx: 'KTX Phước Vĩnh Tây', day: 'Dãy 2', phong_khu_vuc: 'P.06', giuong: 14, room_type: 'accommodation', is_visible: true },
  ]);
  assert.equal(cap.resolveRoomCapacity(map, 'KTX Phước Vĩnh Tây', 'Dãy 1', '1', 20), 0);
  assert.equal(cap.resolveRoomCapacity(map, 'KTX Không Tồn Tại', 'Dãy 2', 'P.5', 20), 20);
  assert.equal(cap.resolveRoomCapacity(map, 'KTX Phước Vĩnh Tây', '2', 'Phòng 5', 20), 0);
  assert.equal(cap.hasExplicitRoomCapacity(map, 'ktx-phước-vĩnh-tây', 'dãy 02', '6'), true);
  assert.equal(cap.getRoomCapacity(map, 'ktx-phước-vĩnh-tây', 'dãy 02', '6', 20), 14);
});

test('systemMetrics excludes checked-out workers and normalizes gender/hidden/KTX keys', () => {
  const facilities = [
    { ktx: 'KTX 1', day: 'Dãy 01', phong_khu_vuc: 'P.01', giuong: 10, room_type: 'accommodation', is_visible: true },
    { ktx: 'KTX 1', day: 'Dãy 1', phong_khu_vuc: 'P.02', giuong: 10, room_type: 'functional', is_visible: true },
  ];
  const capacityMap = cap.buildRoomCapacityMapFromFacilities(facilities);
  const workers = [
    { id: 'w1', ktx: 'ktx-1', day: '1', phongSo: '1', giuong: 'G1', gioiTinh: 'Nam', ngayRaKTX: '', ghiChu: '' },
    { id: 'w2', ktx: 'KTX 1', day: 'Dãy 1', phongSo: 'P.1', giuong: 'G2', gioiTinh: 'Nam', ngayRaKTX: '2026-12-01', ghiChu: '' },
    { id: 'w3', ktx: 'KTX 1', day: 'Dãy 1', phongSo: 'P.1', giuong: 'G3', gioiTinh: 'Nam', ngayRaKTX: '', ghiChu: '[Đã Check-out ngày 01/12]' },
    { id: 'w4', ktx: 'KTX 1', day: 'Dãy 1', phongSo: 'P.1', giuong: 'G4', gioiTinh: 'Nam', ngayRaKTX: '', ghiChu: '[CHECKOUT]' },
    // Worker sitting in functional room P.02 must not add capacity back
    { id: 'w5', ktx: 'KTX 1', day: '1', phongSo: '2', giuong: '1', gioiTinh: 'Nữ', ngayRaKTX: '', ghiChu: '' },
  ];
  const out = metrics.computeSystemMetrics(
    workers,
    { 'ktx-1||1||1': 'male' },
    'KTX 1',
    ['KTX 1'],
    (k, d, r) => cap.resolveRoomCapacity(capacityMap, k, d, r, 20),
    facilities,
  );
  assert.equal(out.totalWorkersAll, 2);
  assert.equal(out.selectedWorkersCount, 2);
  assert.equal(out.capacity, 10);
  assert.equal(out.roomCount, 1);
  assert.equal(out.activeKtxList.length, 1);
});

test('blockScope parses || delimiter before spaced separators and matches normalized wildcards', () => {
  assert.deepEqual(
    blockScope.splitAssignedBlockEntry('KTX A - Tây||Dãy 2'),
    { ktx: 'KTX A - Tây', day: 'Dãy 2' },
  );
  assert.deepEqual(
    blockScope.splitAssignedBlockEntry('KTX B - Dãy 3'),
    { ktx: 'KTX B', day: 'Dãy 3' },
  );
  assert.equal(blockScope.isCampusWildcardDay('toàn khu'), true);
  assert.equal(blockScope.isCampusWildcardDay('*'), true);
  assert.equal(blockScope.isCampusWildcardDay('Dãy 1'), false);
});

test('reconcileBedsWithWorkers releases checked-out stale beds, keeps maintenance, updates info, and assigns normalized empty beds', async () => {
  const beds = [
    { id: 'b1', ktx: 'KTX 1', day: 'Dãy 1', phong_so: '1', giuong: '1', status: 'occupied', worker_id: 'w-out', ma_nv: 'NV1', ho_va_ten: 'Old Out' },
    { id: 'b2', ktx: 'KTX 1', day: 'Dãy 1', phong_so: '1', giuong: '2', status: 'occupied', worker_id: 'w-act', ma_nv: 'OLD', ho_va_ten: 'Old Name' },
    { id: 'b3', ktx: 'KTX 1', day: 'Dãy 1', phong_so: '1', giuong: '3', status: 'empty', worker_id: null, ma_nv: null, ho_va_ten: null },
    { id: 'b4', ktx: 'KTX 1', day: 'Dãy 1', phong_so: '1', giuong: '4', status: 'maintenance', worker_id: null, ma_nv: null, ho_va_ten: null },
  ];
  const workers = [
    { id: 'w-out', ktx: 'KTX 1', day: 'Dãy 1', phong_so: '1', giuong: '1', ma_nv: 'NV1', ho_va_ten: 'Old Out', ngay_ra_ktx: '2026-12-10', ghi_chu: '' },
    { id: 'w-act', ktx: 'ktx-1', day: '01', phong_so: 'P.01', giuong: 'G2', ma_nv: 'NV2', ho_va_ten: 'New Name', ngay_ra_ktx: '', ghi_chu: '' },
    { id: 'w-new', ktx: 'ktx-1', day: '1', phong_so: 'Phòng 1', giuong: 'Giường 3', ma_nv: 'NV3', ho_va_ten: 'Assigned Worker', ngay_ra_ktx: '', ghi_chu: '' },
  ];

  const makeMockSupabase = () => ({
    from(table) {
      let updatePayload = null;
      const filters = {};
      const rows = table === 'beds' ? beds : workers;
      const applyFilters = (list) => list.filter((r) => {
        for (const [k, v] of Object.entries(filters)) {
          if (v.type === 'in' && !v.vals.includes(r[k])) return false;
          if (v.type === 'eq' && r[k] !== v.val) return false;
        }
        return true;
      });
      const q = {
        select() { return q; },
        order() { return q; },
        range(a, b) {
          return Promise.resolve({ data: applyFilters(rows).slice(a, b + 1), error: null });
        },
        update(payload) { updatePayload = payload; return q; },
        delete() { return q; },
        in(col, vals) {
          filters[col] = { type: 'in', vals };
          if (updatePayload) {
            for (const r of applyFilters(rows)) Object.assign(r, updatePayload);
            return Promise.resolve({ error: null });
          }
          return q;
        },
        eq(col, val) {
          filters[col] = { type: 'eq', val };
          if (updatePayload) {
            for (const r of applyFilters(rows)) Object.assign(r, updatePayload);
            return Promise.resolve({ error: null });
          }
          return q;
        },
      };
      return q;
    },
  });

  const res = await bedSync.reconcileBedsWithWorkers(makeMockSupabase());
  assert.equal(res.releasedCount, 1);
  assert.equal(res.updatedInfoCount, 1);
  assert.equal(res.assignedCount, 1);
  assert.equal(beds[0].status, 'empty');
  assert.equal(beds[0].worker_id, null);
  assert.equal(beds[1].ho_va_ten, 'New Name');
  assert.equal(beds[2].status, 'occupied');
  assert.equal(beds[2].worker_id, 'w-new');
  assert.equal(beds[3].status, 'maintenance');
});

test('room and bed lookups share normalized hub and block keys', () => {
  assert.equal(bedSync.normalizeKtxCompact, cap.normalizeKtxCompact);
  assert.equal(bedSync.normalizeDayKey, cap.normalizeDayKey);
  assert.equal(bedSync.buildCanonicalBedKey('KTX-1','Dãy 03','14','G.01'),
    bedSync.buildCanonicalBedKey('KTX 1','3','14','1'));
  assert.notEqual(bedSync.buildCanonicalBedKey('KTX 1','3','14','1'),
    bedSync.buildCanonicalBedKey('KTX 2','3','14','1'));
});

const integrity = unit('residentIntegrity', {
  './verifiedPages': unit('verifiedPages'),
  './bedSync': bedSync,
  './vnDate': unit('vnDate'),
  './operationalTruth': {isActiveResident: w => !w.ngayRaKTX},
})
const resident = {id:'a',hoVaTen:'Test',maNV:'NV1',ngayVaoKTX:'2024-01-02',ktx:'KTX 1',day:'3',phongSo:'14',giuong:'1'}
const second = {...resident,id:'b',maNV:'NV2',giuong:'G.01'}
test('Canonical bed conflicts in batch and single insert, independent campuses',()=>{
  assert.throws(()=>integrity.checkResidents([], [resident,second]),/Giường/)
  assert.throws(()=>integrity.checkResidents([resident],[second],true),/Giường/)
  integrity.checkResidents([resident],[{...second,ktx:'KTX 2'}])
  integrity.checkResidents([{...resident,ngayRaKTX:'2024-01-03'}],[second])
})
test('Reject duplicate IDs, employee codes and identity numbers',()=>{
  assert.throws(()=>integrity.checkResidents([resident],[resident],true),/mã hồ sơ/)
  assert.throws(()=>integrity.checkResidents([resident],[{...second,maNV:' nv1 '}]),/Mã nhân viên/)
  assert.throws(()=>integrity.checkResidents([{...resident,cccd:'000000001'}],[{...second,cccd:'000 000 001'}]),/Giấy tờ/)
})
test('Legacy unknown entry can be corrected without blocking unrelated edits',()=>{
  const old = {...resident,ngayVaoKTX:''}
  integrity.checkResidents([old],[{...old,hoVaTen:'Test B'}])
  integrity.checkResidents([old],[resident])
  assert.throws(()=>integrity.checkResidents([], [old]),/ngày vào/)
  assert.throws(()=>integrity.checkResidents([], [{...resident,day:''}]),/Chọn đủ/)
})
test('Batch exit must not predate any known arrival',()=>{
  assert.throws(()=>integrity.checkExitDates([resident, {...second,ngayVaoKTX:'03/01/2024'}],'2024-01-02'),/trước/)
  integrity.checkExitDates([resident],'02/01/2024')
})

test('Bed audit follows smaller server pages and rejects repeated ids',async()=>{
  const {readPages} = unit('verifiedPages')
  const load = async start => ({data:[{id:String(start)}],count:3,error:null})
  assert.equal((await readPages(load,100000,r=>r.id,1000)).length,3)
  await assert.rejects(readPages(()=>load(0),100000,r=>r.id,1000),/trùng/)
})
