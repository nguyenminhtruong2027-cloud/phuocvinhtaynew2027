import type { createClient } from '@/lib/supabase/client'

export class ImportUnconfirmed extends Error {}

// One POST is one PostgREST transaction. Never retry writes or split a rejected payload.
export async function saveExcelFile(client: ReturnType<typeof createClient>, rows: Record<string, unknown>[], tag: string) {
  if (!rows.length) throw new Error('Không có dữ liệu để nhập.')
  const unknown = new ImportUnconfirmed('Chưa xác nhận được kết quả. Không nhập lại trước khi đối chiếu danh sách và nhật ký. Mã tệp ' + tag)
  try {
    const { error, count, status } = await client.from('workers')
      .upsert(rows, { onConflict: 'id', count: 'exact' })
      .setHeader('x-client-info', 'pvt-excel/' + tag)
    if (error) {
      if (!status || status >= 500) throw unknown
      const reason = status === 413 ? 'Tệp quá lớn cho một giao dịch.'
        : error.code === '23505' ? 'Trùng mã nhân viên, giấy tờ hoặc giường.'
        : error.code === '23514' ? 'Kiểm tra ngày lưu trú và vị trí giường.'
        : status === 403 ? 'Hãy kiểm tra quyền theo khu và dãy.'
        : 'Kiểm tra dữ liệu và quyền nhập. Mã lỗi ' + (error.code || status)
      return { rejected: true, reason }
    }
    if (count !== rows.length) throw unknown
    return { rejected: false, reason: '' }
  } catch {
    throw unknown
  }
}
