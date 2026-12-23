const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
// Strictly offline. A module gets only the substitutes specified by the test.
function unit(name, deps = {}) {
  const src = fs.readFileSync('src/lib/' + name + '.ts', 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const out = {};
  new Function('exports', 'require', js)(out, (key) => deps[key] ?? {});
  return out;
}
const pages = unit('verifiedPages');
const { assessRoom, simulate, consumption } = unit('intakeReview');
const { readPages, employeeKey, uniqueCodes } = pages;
const { validateTargets } = unit('smartRoomAssign', {
  '@/lib/bedSync': { normalizeBedLabel: (s) => s.replace(/^G/, '') },
  '@/lib/facilityCapacity': { normalizeRoomLabel: (s) => s.replace(/^P/, '') },
});
test('Mã trùng không nhận tự động', () => {
  const values = uniqueCodes([{ maNV: ' A ' }, { maNV: 'a' }, { maNV: 'b' }]);
  assert.deepEqual([...values], ['b']);
  assert.equal(employeeKey('Chờ mã'), '');
});
test('10.000 hồ sơ và máy chủ giới hạn 137 dòng mỗi trang', async () => {
  const data = Array.from({ length: 10000 }, (_, id) => ({ id: id + 1 }));
  const result = await readPages(
    async (a) => ({ data: data.slice(a, a + 137), count: 10000, error: null }),
    10000,
    (r) => String(r.id),
  );
  assert.equal(result.length, 10000);
  assert.equal(result.at(-1).id, 10000);
});
for (const mode of ['mất mạng', 'trùng trang', 'đổi tổng', 'thiếu trang', 'thiếu tổng', 'quá giới hạn']) {
  test('Chặn bản sao khi ' + mode, async () => {
    await assert.rejects(
      readPages(
        async (a) =>
          a === 0
            ? { count: 2, data: ['a'] }
            : {
                count: mode === 'đổi tổng' ? 3 : mode === 'thiếu tổng' ? null : 2,
                data: mode === 'thiếu trang' ? [] : [mode === 'trùng trang' ? 'a' : 'b'],
                error: mode === 'mất mạng' ? { message: 'offline' } : null,
              },
        mode === 'quá giới hạn' ? 1 : 10,
        (v) => v,
      ),
    );
  });
}
const base = {
  key: 'A',
  capacity: 4,
  gender: 'open',
  occupants: [],
  locked: false,
  blocked: [],
  empty: ['1', '2', '3', '4'],
};
test('Không trừ trùng giường bảo trì và giữ chỗ', () =>
  assert.equal(assessRoom({ ...base, blocked: ['1', '1'] }).free, 3));
test('Phòng khóa không xếp', () => assert.equal(assessRoom({ ...base, locked: true }).free, 0));
test('Hai người cùng giường hoặc giường không khớp', () => {
  for (const occupants of [['1', '1'], [''], ['1']]) assert.equal(assessRoom({ ...base, occupants }).free, 0);
});
test('Không xếp chung nam nữ vào phòng chưa phân giới', () => {
  const result = simulate([assessRoom(base)], 2, 2);
  assert.equal(result.plan.length, 1);
  assert.equal(result.need.female + result.need.male, 2);
});
test('Phòng nữ và phòng tự do', () => {
  const result = simulate([assessRoom(base), assessRoom({ ...base, key: 'B', gender: 'female' })], 4, 4);
  assert.deepEqual(result.need, { male: 0, female: 0 });
});
test('Chỉ số tiêu thụ sai và tính chi phí', () => {
  assert.equal(consumption(10, 9, 1, 2), null);
  assert.equal(consumption(0, 20, 1, 0), null);
  assert.deepEqual(consumption(3, 13, 1500, 5), { used: 10, cost: 15000, daily: 2 });
});
const target = { ktx: 'A', day: '1', room: 'P1', bed: 'G1', workerId: 'a' };
const rules = { lockedRoomKeys: new Set(), blockedBedsByRoom: new Map() };
test('Trùng giường và trùng người trong đợt', () => {
  assert.throws(() => validateTargets([target, { ...target, workerId: 'b', bed: '1' }], rules));
  assert.throws(() => validateTargets([target, { ...target, bed: '2' }], rules));
});
test('Khóa phòng và giữ chỗ', () => {
  assert.throws(() => validateTargets([target], { ...rules, lockedRoomKeys: new Set(['A||1||1']) }));
  assert.throws(() =>
    validateTargets([target], { ...rules, blockedBedsByRoom: new Map([['A||1||1', new Set(['1'])]]) }),
  );
});
function fakeDB(result) {
  return {
    '@/lib/supabase/client': {
      createClient: () => ({
        from: (table) => {
          const filters = {};
          const q = {
            eq(k, v) {
              filters[k] = v;
              return q;
            },
            in() {
              return q;
            },
            order() {
              return q;
            },
            update() {
              return q;
            },
            delete() {
              return q;
            },
            select() {
              return q;
            },
            single() {
              return result(table, filters);
            },
            range() {
              return result(table, filters);
            },
          };
          return q;
        },
      }),
    },
    './verifiedPages': pages,
  };
}
test('QR chỉ lấy present, không ghép tên giống nhau', async () => {
  const api = unit(
    'roomAttendance',
    fakeDB((t, f) => {
      if (t === 'attendance_sessions') return { data: [{ id: 's' }], count: 1 };
      assert.equal(f.status, 'present');
      return {
        data: [
          { id: 'r1', ma_nv: 'NV1', ho_va_ten: 'A' },
          { id: 'r2', ma_nv: '', ho_va_ten: 'A' },
        ],
        count: 2,
      };
    }),
  );
  const r = await api.fetchQrCheckedInWorkerKeysForDate('2026-01-01');
  assert.equal(r.maNvSet.has('nv2'), false);
  assert.equal(r.unresolved, 1);
  assert.equal(r.totalRecords, 1);
});
test('QR lỗi không được trả về số 0', async () => {
  const api = unit(
    'roomAttendance',
    fakeDB(() => ({ error: { message: 'offline' } })),
  );
  await assert.rejects(api.fetchQrCheckedInWorkerKeysForDate('2026-01-01'));
});
test('Không báo ký hoặc xóa thành công khi máy chủ lỗi', async () => {
  const api = unit(
    'shiftHandover',
    fakeDB(() => ({ error: { message: 'offline' } })),
  );
  assert.deepEqual(await api.acknowledgeShiftHandover('1', { name: 'A' }), {
    record: null,
    savedRemote: false,
  });
  assert.equal((await api.deleteShiftHandover('1')).deletedRemote, false);
});
test('Không ký đè khi biên bản đã được nhận', async () => {
  let status;
  const api = unit(
    'shiftHandover',
    fakeDB((t, f) => {
      status = f.status;
      return { data: null };
    }),
  );
  await api.acknowledgeShiftHandover('1', { name: 'A' });
  assert.equal(status, 'pending_ack');
});
test('Tệp khôi phục thiếu hoặc sai tổng phải bị chặn', () => {
  const api = unit('systemBackup');
  const tables = Object.fromEntries(api.RESTORABLE_TABLES.map((t) => [t.key, []]));
  tables.workers = [{ id: '1' }];
  const summaries = Object.entries(tables).map(([key, rows]) => ({ key, count: rows.length, ok: true }));
  const check = () =>
    api.parseAndValidateBackupJson(JSON.stringify({ tables, summaries, totalRecords: 1 })).snapshot;
  assert.ok(check());
  tables.workers.push({ id: '2' });
  assert.equal(check(), null);
  tables.workers.pop();
  summaries[0].ok = false;
  assert.equal(check(), null);
});

test('Loại dòng tổng, phòng ẩn, chức năng và vị trí trùng',()=>{
 const {inventory}=unit('inventory',{'./facilityCapacity':{normalizeRoomLabel:r=>r.replace(/^0+/,'')}});
 const row={ktx:'A',day:'1',phong_khu_vuc:'1',giuong:8};
 const result=inventory([row,{...row,phong_khu_vuc:'01'},{...row,day:'2'},{...row,is_visible:false},{...row,room_type:'functional'},{...row,phong_khu_vuc:'Tổng'}]);
 assert.equal(result.rows.length,2);assert.equal(result.duplicates.length,1);assert.equal(result.excluded.length,1);
});
test('Dự báo không tính chỗ khóa, từ chối số ra không hợp lệ',()=>{
 const {forecast}=unit('shiftPlan');
 assert.deepEqual(forecast(40,18,10,3,2),{expected:25,balance:13});
 assert.equal(forecast(40,18,10,19,0),null);assert.equal(forecast(40,38,5,0,0).balance,-3);
});
test('Điện nước kiểm tra trùng kỳ, đảo số, đứt kỳ và tăng trên 20%',()=>{
 const {compareReading}=unit('shiftPlan');
 const r={month:'2026-01',area:1,room:1,kind:'electric',start:0,end:10,price:2};
 assert.equal(typeof compareReading([r],r),'string');
 assert.equal(compareReading([],{...r,end:-1}),null);
 assert.equal(typeof compareReading([r],{...r,month:'2026-02'}),'string');
 assert.deepEqual(compareReading([r],{...r,month:'2026-02',start:10,end:24}),{used:14,cost:28,high:true});
});

const bedsOffline=unit('bedSync',{'@/lib/facilityCapacity':{normalizeRoomLabel:String}});
const sampleRoom={ktx:'TEST',day:'A',phong_khu_vuc:'1',giuong:0};
test('Không báo đồng bộ thành công khi không đọc được giường', async()=>{
 const db={from(){return this},select(){return this},eq(){return this},error:{message:'offline'}};
 assert.equal((await bedsOffline.syncBedsForFacilityRoom(db,sampleRoom)).failed,true);
});
test('Chỉ bỏ giường trống, không xóa giường đang ở hoặc bảo trì',async()=>{
 const rows=['empty','occupied','maintenance'].map((status,i)=>({status,id:String(i),phong_so:'1',day:'A',ktx:'TEST',giuong:String(i+1),worker_id:i===1?'mock':null}));
 const calls=[];
 const db={from(){return this},select(){return this},eq(k,v){calls.push([k,v]);return this},data:rows,delete(){this.data=[{id:'0'}];return this},in(k,v){calls.push([k,v]);return this},is(k,v){calls.push([k,v]);return this}};
 const out=await bedsOffline.syncBedsForFacilityRoom(db,sampleRoom);
 assert.equal(out.removed,1);assert.deepEqual(calls.slice(-3),[['id',['0']],['status','empty'],['worker_id',null]]);
});

test('Tách sửa nhầm và tiếp nhận lại, chặn trùng người và sai ngày',()=>{
 const {returnIssue}=unit('returnPlan');
 const record={maNV:'test01',cccd:'000000',ngayVaoKTX:'2025-12-01',departedDate:'2026-01-15'};
 const check=(mode,date,active=[])=>returnIssue([record],active,mode,date,'2026-01-25');
 assert.equal(check('correction',''),'');
 assert.equal(check('new','2026-01-20'),'');
 assert.ok(check('new','2026-01-10'));
 assert.ok(check('new','2026-01-26'));
 assert.ok(check('new','2026-01-20',[{maNV:'TEST01'}]));
 assert.ok(check('new','2026-01-20',[{soCCCD:'000000'}]));
 assert.ok(returnIssue([record,record],[],'correction','','2026-01-25'));
});
test('Kế hoạch cộng dồn, cảnh báo thiếu chỗ và dừng sau tháng sai',()=>{
 const {monthlyPlan}=unit('shiftPlan');
 const plan=monthlyPlan(50,20,5,[{incoming:12,outgoing:2},{incoming:20,outgoing:0},{incoming:0,outgoing:55},{incoming:2,outgoing:1}]);
 assert.deepEqual(plan,[{expected:30,balance:15},{expected:50,balance:-5},null,null]);
});
test('Tổng điện nước theo tháng và chia nguyên đồng không thất thoát',()=>{
 const {costs,splitCost}=unit('shiftPlan');
 const r={month:'2026-04',kind:'Điện (kWh)',start:3,end:8,price:2000};
 assert.deepEqual(costs([r,{...r,kind:'Nước (m³)',price:2500}]),[['2026-04',{electric:10000,water:12500}]]);
 assert.deepEqual(splitCost(10000,3),{each:3333,extra:1});
 assert.equal(splitCost(10000,0),null);
});

const hub=unit('hubPolicy');
test('Multi-Hub chặn tên cũ của khu tạm ẩn và không ghép lại từ CSVC',()=>{
 const zones=[{name:'A',status:'active'},{name:'B',aliases:['B cũ'],status:'hidden'},{name:'C',status:'archived'},{name:'D',status:'onboarding'}];
 assert.deepEqual(hub.hubOptions(['A','B',' b CŨ ','C','D'],zones,hub.initialHub,[]).all,['A']);
});
test('Ẩn cá nhân chỉ đổi bộ chọn, ghim, giữ khu cuối và không mở rộng quyền',()=>{
 const prefs={...hub.initialHub,pinned:['B'],hidden:['C']};
 const v=hub.hubOptions(['A','B','C'],[],prefs,[]);
 assert.deepEqual(v.all,['B','A','C']);assert.deepEqual(v.shown,['B','A']);
 assert.deepEqual(hub.hubOptions(['C'],[],prefs,[]).shown,['C']);
 assert.deepEqual(hub.hubOptions(['A','B'],[],prefs,['B']).all,['A']);
 assert.deepEqual(hub.hubOptions([],[],prefs,[]).shown,[]);
});
test('Kiểm tra đủ điều kiện tạm ẩn, từ chối khi thiếu một nguồn',()=>{
 const clear={active:2,residents:0,occupied:0,pending:0,checkouts:0,holds:0,primary:false,verified:true};
 assert.equal(hub.hideBlocks(clear).length,0);
 for(const patch of [{active:1},{residents:1},{occupied:1},{pending:1},{checkouts:1},{holds:1},{primary:true},{verified:false}])assert.equal(hub.hideBlocks({...clear,...patch}).length,1);
});

test('Multi-Hub: ẩn thử, mở lại, thêm khu và không làm biến đổi dữ liệu gốc', () => {
  const zones = [{name:'A',status:'active'}, {name:'B',aliases:['B cũ'],status:'active'}];
  const rooms = [...Array.from({length:43},(_,i)=>({ktx:'A',n:i<31?20:i===31?18:0})),
    ...Array.from({length:63},(_,i)=>({ktx:'B',n:i<60?20:i===60?16:0}))];
  const totals = (preview) => {
    const {visible} = hub.hubVisibility(zones, preview);
    const active = rooms.filter(r => visible(r.ktx));
    return [active.length, active.reduce((n,r)=>n+r.n,0)];
  };
  assert.deepEqual(totals([]), [106,1854]);
  assert.deepEqual(totals([' b CŨ ']), [43,638]);
  assert.deepEqual(totals([]), [106,1854]);
  zones.push({name:'C',status:'active'});
  rooms.push({ktx:'C',n:10});
  assert.deepEqual(totals(['B']), [44,648]);
  assert.deepEqual(hub.hubOptions(['A','B','C'],zones,hub.initialHub,['B']).all,['A','C']);
});
test('Multi-Hub: đường dẫn cũ, tên thay thế và lịch sử', () => {
  const {visible} = hub.hubVisibility([{name:'B',aliases:['B cũ'],status:'hidden'}], []);
  assert.equal(hub.liveHubOrAll('B cũ',visible), 'all');
  assert.equal(hub.liveHubOrAll('A',visible), 'A');
  assert.equal(visible(null), true);
  assert.deepEqual(hub.movementScope('all'), {ktx:'', day:''});
  assert.deepEqual(hub.movementScope('B'), {ktx:'B', day:''});
});
