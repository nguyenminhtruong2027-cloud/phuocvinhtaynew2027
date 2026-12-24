const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadTsUnit(relPath, deps = {}, globals = {}) {
  const src = fs.readFileSync(relPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function(
    'exports',
    'module',
    'require',
    ...Object.keys(globals),
    js
  );
  fn(
    mod.exports,
    mod,
    (key) => {
      if (key in deps) return deps[key];
      return {};
    },
    ...Object.values(globals)
  );
  return mod.exports;
}

function createRoomLocksUnit({ upsertImpl, deleteImpl, localStorageImpl, saveSettingImpl } = {}) {
  const calls = { upserts: [], deletes: [], localSets: [], settingSaves: [] };
  const supabase = {
    from: (table) => ({
      upsert: async (payload, opts) => {
        calls.upserts.push({ table, payload, opts });
        return upsertImpl ? upsertImpl(payload, calls.upserts.length) : { error: null };
      },
      delete: () => ({
        in: async (col, keys) => {
          calls.deletes.push({ table, col, keys });
          return deleteImpl ? deleteImpl(keys, calls.deletes.length) : { error: null };
        },
      }),
    }),
  };
  const ls = localStorageImpl || {
    getItem: () => null,
    setItem: (k, v) => calls.localSets.push([k, v]),
    removeItem: () => {},
  };
  const unit = loadTsUnit(
    'src/lib/roomLocks.ts',
    {
      '@/lib/supabase/client': { createClient: () => supabase },
      '@/lib/facilityCapacity': { normalizeRoomLabel: (r) => String(r || '').trim().replace(/^0+(\d)/, '$1') },
      '@/lib/systemSettings': {
        fetchSystemSetting: async () => ({}),
        saveSystemSetting: async (...args) => {
          calls.settingSaves.push(args);
          if (saveSettingImpl) return saveSettingImpl(...args);
        },
      },
    },
    {
      window: { localStorage: ls, dispatchEvent: () => {} },
      localStorage: ls,
      CustomEvent: class CustomEvent {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    }
  );
  return { unit, calls };
}

test('roomLocks: normalizeRoomLockMode & getRoomLockModeLabel hỗ trợ đúng 2 chế độ', () => {
  const { unit } = createRoomLocksUnit();
  assert.equal(unit.normalizeRoomLockMode('full_block'), 'full_block');
  assert.equal(unit.normalizeRoomLockMode('intake_only'), 'intake_only');
  assert.equal(unit.normalizeRoomLockMode('unknown'), 'intake_only');
  assert.equal(unit.normalizeRoomLockMode(null), 'intake_only');
  assert.equal(unit.getRoomLockModeLabel('intake_only'), 'Chỉ khóa nhận thêm');
  assert.equal(unit.getRoomLockModeLabel('full_block'), 'Khóa toàn bộ');
});

test('roomLocks: normalizeUnlockDate chuẩn hóa đúng YYYY-MM-DD và bỏ giá trị rác', () => {
  const { unit } = createRoomLocksUnit();
  assert.equal(unit.normalizeUnlockDate('2026-12-30'), '2026-12-30');
  assert.equal(unit.normalizeUnlockDate(' 2026-12-30T10:00:00Z '), '2026-12-30');
  assert.equal(unit.normalizeUnlockDate(''), null);
  assert.equal(unit.normalizeUnlockDate('30/12/2026'), null);
  assert.equal(unit.normalizeUnlockDate(null), null);
});

test('roomLocks: isRoomLockOverdue nhận diện đúng ngày quá hạn mở khóa', () => {
  const { unit } = createRoomLocksUnit();
  assert.equal(
    unit.isRoomLockOverdue({ locked: true, unlockAt: '2026-12-20', updatedAt: '' }, '2026-12-24'),
    true
  );
  assert.equal(
    unit.isRoomLockOverdue({ locked: true, unlockAt: '2026-12-24', updatedAt: '' }, '2026-12-24'),
    false
  );
  assert.equal(
    unit.isRoomLockOverdue({ locked: true, unlockAt: '2026-12-30', updatedAt: '' }, '2026-12-24'),
    false
  );
  assert.equal(
    unit.isRoomLockOverdue({ locked: false, unlockAt: '2026-12-01', updatedAt: '' }, '2026-12-24'),
    false
  );
  assert.equal(
    unit.isRoomLockOverdue({ locked: true, unlockAt: null, updatedAt: '' }, '2026-12-24'),
    false
  );
});

test('roomLocks: isMaintenanceLockReason phân biệt lý do bảo trì/sửa chữa và lý do khác', () => {
  const { unit } = createRoomLocksUnit();
  assert.equal(unit.isMaintenanceLockReason('Sửa chữa điện nước'), true);
  assert.equal(unit.isMaintenanceLockReason('Bảo trì điều hòa'), true);
  assert.equal(unit.isMaintenanceLockReason('Hỏng quạt trần'), true);
  assert.equal(unit.isMaintenanceLockReason('Chờ khắc phục thấm dột'), true);
  assert.equal(unit.isMaintenanceLockReason('Vệ sinh khử khuẩn'), false);
  assert.equal(unit.isMaintenanceLockReason('Dành riêng cho đoàn mới'), false);
  assert.equal(unit.isMaintenanceLockReason(''), false);
});

test('roomLocks: setRoomLockState ném lỗi khi Supabase thất bại và KHÔNG ghi localStorage (chống khóa ảo)', async () => {
  const { unit, calls } = createRoomLocksUnit({
    upsertImpl: () => ({ error: { code: '42501', message: 'permission denied for table room_locks' } }),
  });

  await assert.rejects(
    unit.setRoomLockState({}, 'PVT', 'Dãy 1', '101', true, {
      reason: 'Sửa điện',
      lockMode: 'full_block',
      unlockAt: '2026-12-30',
    }),
    /quyền|permission|khóa/i
  );
  assert.equal(calls.localSets.length, 0, 'Không được ghi localStorage khi lỗi ghi DB');
  assert.equal(calls.settingSaves.length, 0, 'Không được fallback sang system_settings khi lỗi quyền RLS');
});

test('roomLocks: setRoomLockState tự fallback về payload lõi khi DB báo thiếu cột (42703)', async () => {
  const { unit, calls } = createRoomLocksUnit({
    upsertImpl: (_payload, attempt) =>
      attempt === 1
        ? { error: { code: '42703', message: 'column "lock_mode" of relation "room_locks" does not exist' } }
        : { error: null },
  });

  const next = await unit.setRoomLockState({}, 'PVT', 'Dãy 1', '01', true, {
    reason: 'Bảo trì máy lạnh',
    lockMode: 'full_block',
    unlockAt: '2026-12-31',
    updatedBy: 'Admin',
  });

  assert.equal(calls.upserts.length, 2);
  assert.equal(calls.upserts[0].payload.lock_mode, 'full_block');
  assert.equal(calls.upserts[0].payload.unlock_at, '2026-12-31');
  assert.equal('lock_mode' in calls.upserts[1].payload, false);
  assert.equal('unlock_at' in calls.upserts[1].payload, false);
  assert.equal(next['PVT||Dãy 1||1'].locked, true);
  assert.equal(calls.localSets.length, 1);
});

test('roomLocks: setRoomLocksBulk trả về kết quả thành công/thất bại từng phần chính xác', async () => {
  const { unit } = createRoomLocksUnit({
    upsertImpl: (payload) =>
      payload.phong_so === '2'
        ? { error: { code: '42501', message: 'denied' } }
        : { error: null },
  });

  const result = await unit.setRoomLocksBulk(
    {},
    [
      { ktx: 'PVT', day: 'Dãy 1', room: '1' },
      { ktx: 'PVT', day: 'Dãy 1', room: '2' },
      { ktx: 'PVT', day: 'Dãy 1', room: '3' },
    ],
    true,
    { reason: 'Kiểm tra điện', lockMode: 'intake_only' }
  );

  assert.equal(result.succeeded.length, 2);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].room, '2');
  assert.equal(Boolean(result.map['PVT||Dãy 1||1']?.locked), true);
  assert.equal(Boolean(result.map['PVT||Dãy 1||2']?.locked), false);
  assert.equal(Boolean(result.map['PVT||Dãy 1||3']?.locked), true);
});

test('systemBackup: cấu hình đủ 31 bảng, key duy nhất, PK room_key và orderBy changed_at đúng chuẩn', () => {
  const src = fs.readFileSync('src/lib/systemBackup.ts', 'utf8');
  const match = src.match(/const BACKUP_TABLES:[\s\S]*?\] = (\[[\s\S]*?\n\]);/);
  assert.ok(match, 'Phải tìm thấy khai báo BACKUP_TABLES trong src/lib/systemBackup.ts');
  const tables = new Function(`return (${match[1]});`)();

  assert.equal(tables.length, 31);
  const keys = tables.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, 'Không được trùng key trong BACKUP_TABLES');

  const sheetNames = tables.map((t) => t.sheetName);
  assert.equal(new Set(sheetNames).size, sheetNames.length, 'Không được trùng sheetName trong BACKUP_TABLES');

  const byKey = new Map(tables.map((t) => [t.key, t]));
  assert.equal(byKey.get('room_locks')?.pk, 'room_key');
  assert.equal(byKey.get('room_leaders')?.pk, 'room_key');
  assert.equal(byKey.get('system_settings')?.pk, 'key');
  assert.equal(byKey.get('ktx_zone_events')?.orderBy, 'changed_at');
});
