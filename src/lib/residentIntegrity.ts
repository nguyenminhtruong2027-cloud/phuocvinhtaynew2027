import { employeeKey } from './verifiedPages'
import type { Worker } from '@/data/workers'
import { buildCanonicalBedKey } from './bedSync'
import { isActiveResident } from './operationalTruth'
import { residenceDaysVN } from './vnDate'

function keys(w: Worker) {
  const digits = (w.cccd || w.soCCCD || '').replace(/\D/g, '')
  return [
    employeeKey(w.maNV),
    digits.length >= 9 ? digits : '',
    w.giuong?.trim() && w.ktx?.trim() && w.day?.trim() && w.phongSo?.trim()
      ? buildCanonicalBedKey(w.ktx, w.day, w.phongSo, w.giuong) : '',
  ]
}

export function checkResidents(current: Worker[], incoming: Worker[], insert = false) {
  const byId = new Map(current.map(w => [w.id, w]))
  const seen = new Set<string>()
  const index = ['Mã nhân viên', 'Giấy tờ', 'Giường'].map(label => ({label, used:new Set<string>()}))
  for (const w of current) {
    if (isActiveResident(w)) keys(w).forEach((key,i) => { if (key) index[i].used.add(key) })
  }
  for (const [i,w] of incoming.entries()) {
    const fail = (reason:string) => { throw new Error((incoming.length > 1 ? 'Hồ sơ ' + (i+1) + ' · ' : '') + reason) }
    const old = byId.get(w.id)
    if (w.id && (seen.has(w.id) || (insert && old))) fail('Trùng mã hồ sơ. Vui lòng tải lại.')
    if (w.id) seen.add(w.id)
    if (!w.hoVaTen?.trim()) fail('Thiếu họ tên công nhân.')
    if (!isActiveResident(w)) continue
    if ((!old || !isActiveResident(old) || old.ngayVaoKTX !== w.ngayVaoKTX) && residenceDaysVN(w.ngayVaoKTX) === null)
      fail('Cần ngày vào KTX hợp lệ, không sau hôm nay.')
    const previous = old && isActiveResident(old) ? keys(old) : []
    const next = keys(w)
    if (w.giuong?.trim() && !next[2] && (!old || previous[2] || old.giuong !== w.giuong))
      fail('Chọn đủ khu, dãy và phòng trước khi xếp giường.')
    next.forEach((key,j) => {
      if (!key || key === previous[j]) return
      if (index[j].used.has(key)) fail(index[j].label + ' đã được sử dụng. Hãy đối chiếu trước khi lưu.')
      index[j].used.add(key)
    })
  }
}

export function checkExitDates(rows: Worker[], date: string) {
  const exit = residenceDaysVN(date)
  if (exit === null) throw new Error('Ngày rời KTX không hợp lệ hoặc sau hôm nay.')
  for (const w of rows) {
    const entry = residenceDaysVN(w.ngayVaoKTX)
    if (entry !== null && exit > entry) throw new Error('Ngày rời KTX không thể trước ngày vào.')
  }
}
