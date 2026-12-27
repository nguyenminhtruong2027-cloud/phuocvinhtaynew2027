const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const XLSX = require('xlsx');

// Run the actual report code without a browser, database or download.
function compile(source, vars) {
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
  }}).outputText;
  const exports = {};
  new Function('exports', ...Object.keys(vars), js)(exports, ...Object.values(vars));
  return exports;
}
function unit(name, deps = {}, vars = {}) {
  return compile(fs.readFileSync('src/lib/'+name+'.ts','utf8'), {
    require: key => deps[key] || {}, ...vars
  });
}
const hub = unit('hubPolicy');
const cap = unit('facilityCapacity');
const inventory = unit('inventory', {'./facilityCapacity':cap});
const naturalSortCompare = (a,b) => a.localeCompare(b,'vi',{numeric:true});
const normalizeGender = () => 'nam';
const zones = [{name:'PVT',code:'PVT',status:'active'}, {name:'KTX 1',code:'K1',status:'active'}];
const workers = Array.from({length:20}, (_,i)=>({
  id:String(i), ktx:'PVT', day:'A', phongSo:'1', giuong:String(i+1), gioiTinh:'Nam'
}));
function rooms(ktx,count,full,last) {
  return Array.from({length:count}, (_,i)=>({
    ktx, day:'A', phong_khu_vuc:String(i+1), room_type:'accommodation',
    is_visible:true, giuong:i<full?20:i===full?last:0
  }));
}
const facilities = [...rooms('PVT',43,31,18), ...rooms('KTX 1',63,60,16)];
const page=fs.readFileSync('src/app/page.tsx','utf8');
function dashboardMemo(name, vars) {
  const source = page.split('const '+name+' = useMemo<')[1].split('\n  );')[0];
  return compile('exports.result = useMemo<'+source+'\n  );', {useMemo:fn=>fn(),...vars}).result;
}
const body=page.split('const handlePrintExecutiveA4 = useCallback(() => {')[1].split('}, [')[0];
for(const [label,preview,count,capacity] of [
  ['trước khi ẩn',[],106,1854], ['ẩn thử',['KTX 1'],43,638], ['mở lại',[],106,1854]
]) test('Excel, A4, Zalo · '+label, async () => {
  const {visible}=hub.hubVisibility(zones,preview);
  let blob, html;
  const excel=unit('exportExcel',{xlsx:XLSX},{
    window:{URL:{createObjectURL:b=>{blob=b;return 'local'},revokeObjectURL(){}}},
    document:{createElement:()=>({style:{},click(){}}),body:{appendChild(){},removeChild(){}}},
    setTimeout:fn=>fn()
  });
  const analytics=unit('zoneAnalytics',{
    '@/lib/exportExcel':excel, '@/lib/inventory':inventory, '@/lib/facilityCapacity':cap,
    '@/lib/roomLocks':{isRoomLockedInMap:()=>false}, '@/lib/blockScope':{normKtxText:hub.hubKey},
    '@/lib/ktxZones':{resolveKtxZoneMeta:n=>zones.find(z=>z.name===n)},
    '@/lib/operationalTruth':{isActiveResident:()=>true}, '@/lib/roomGender':{normalizeGender}
  });
  const {totals,zoneRows,detailsByKey}=analytics.buildMultiZoneAnalytics({
    visible,workers,facilities,zones,tickets:[],pendingHandovers:[],disciplines:[],roomLocks:{}
  });
  const vacant=capacity-20;
  assert.deepEqual([totals.accommodationRooms,totals.totalCapacity,totals.activeWorkers,totals.vacantBeds],[count,capacity,20,vacant]);
  const zalo=analytics.formatDailyPulseForZalo(totals,zoneRows,zoneRows.length===1?zoneRows[0]:null);
  assert.ok(zalo.includes(count+' phòng ở') && zalo.includes('20/'+capacity+' giường') && zalo.includes('Trống '+vacant),zalo);
  assert.equal(analytics.exportMultiZoneAnalyticsExcel(totals,zoneRows,detailsByKey),true);
  const wb=XLSX.read(await blob.arrayBuffer(),{type:'array'});
  const sheets=wb.SheetNames.map(n=>XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1}));
  for(const [key,value] of [['Tổng số phòng ở',count],['Tổng sức chứa (giường)',capacity],['Công nhân đang lưu trú',20],['Số giường trống',vacant]]) {
    assert.equal(Number(sheets[0].find(r=>r.includes(key))?.at(-1)),value,key);
  }
  const detail = wb.SheetNames.filter(n=>n.startsWith('Khu_'));
  assert.equal(detail.length,preview.length?1:2);
  const rows=detail.flatMap(n=>XLSX.utils.sheet_to_json(wb.Sheets[n]));
  assert.equal(rows.length,count);
  const comparison=XLSX.utils.sheet_to_json(wb.Sheets.So_sanh_tung_khu);
  for (const [name,roomCount,places,occupied] of [['PVT',43,638,20],['KTX 1',63,1216,0]]) {
    const group=rows.filter(r=>r['Khu KTX']===name);
    const line=comparison.find(r=>r['Tên khu KTX']===name);
    if (!visible(name)) {
      assert.equal(group.length,0);
      assert.equal(line,undefined);
      continue;
    }
    assert.equal(group.length,roomCount);
    for(const [field,key,expected] of [['Sức chứa','Sức chứa',places],['Đang ở','Đang ở',occupied],['Trống','Giường trống',places-occupied]]) {
      assert.equal(group.reduce((sum,r)=>sum+Number(r[field]),0),expected);
      assert.equal(Number(line[key]),expected);
    }
  }
  const print=unit('executiveReportPrint',{
    '@/data/workers':{naturalSortCompare},
    '@/lib/printHtml':{escapeHtml:String,printHtmlViaIframe:s=>{html=s;return true}},
    '@/lib/vnDate':{getVNDateString:()=>'2026-12-22',getVNDateTimeDisplay:()=>''},
    '@/lib/operationalConfig':{loadOperationalPolicy:()=>({tamTruOverdueDays:30,tamTruWarnDays:20})}
  });
  const facilitiesList=dashboardMemo('facilitiesList',{opsFacilitiesList:facilities,cachedDashboardFacilities:null,visible});
  const allMaintenanceTickets=dashboardMemo('allMaintenanceTickets',{
    historicalTickets:zones.map(z=>({ktx:z.name,status:'open'})),opsAllActiveTickets:[],visible
  });
  compile(body,{
    facilitiesList,workers,selectedKTX:'all',capacityMode:'actual',currentUser:null,
    capacities:cap.buildRoomCapacityMapFromFacilities(facilitiesList),
    resolveRoomCapacity:cap.resolveRoomCapacity,normalizeRoomLabel:cap.normalizeRoomLabel,
    resolveDesignRoomCapacity:n=>Math.max(n,20),DEFAULT_ROOM_CAPACITY:20,
    naturalSortCompare,normalizeGender,getAssignedStaffNamesForBlock:()=>[],blockAssignments:[],
    statsVerified:true,todayStats:{entered:0,left:0},allMaintenanceTickets,
    riskReport:{risks:[],counts:{critical:0,high:0},repeatFailureRooms:[]},
    printExecutiveReportA4:input=>{
      assert.equal(input.buildingRows.reduce((s,b)=>s+b.rooms,0),count);
      return print.printExecutiveReportA4(input);
    }
  });
  assert.ok(html.includes('Phiếu đang mở/xử lý: <b>'+detail.length+'</b>'));
  assert.ok(html.includes('20 / '+capacity.toLocaleString('vi-VN')));
  assert.ok(html.includes(vacant.toLocaleString('vi-VN')+' chỗ'));
  for(const value of [html,zalo,JSON.stringify(sheets)]) assert.equal(value.includes('KTX 1'),!preview.length);
});

test('A4 không in trước khi có số liệu đúng phạm vi', () => {
  let warned = false;
  compile(body, { statsVerified:false, toast:{warning:()=>{warned=true;}},
    printExecutiveReportA4:()=>assert.fail('Không được in số liệu chưa tải xong') });
  assert.equal(warned,true);
});

test('Excel chỉ tải khi xuất và không xác nhận thành công nếu tải lỗi', async () => {
  const source=fs.readFileSync('src/lib/lazyExcel.ts','utf8');
  let writes=0, errors=0, loads=0;
  const api=compile(source, {require: key => {
    if(key==='sonner') return {toast:{error:()=>errors++}};
    if(key==='./exportExcel') {
      loads++;
      if(loads===2) throw new Error('offline');
      return {exportToExcel:()=>{writes++;return true}};
    }
    throw new Error(key);
  }});
  assert.equal(loads,0);
  assert.equal(await api.exportToExcel([], 'demo'),true);
  assert.equal(await api.exportToExcel([], 'demo'),false);
  assert.equal(writes,1);
  assert.equal(errors,1);
});
