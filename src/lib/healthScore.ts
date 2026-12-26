/** Keep deductions and the displayed score on the same calculation path. */
export function healthScore(m: {
  secPassed: number; secTotal: number; unknown: number; warnings: number;
  unprotected: number; idxReady: number; idxTotal: number;
  bedDrift: number; dupCount: number; formattingIssues: number;
}) {
  const deductions = [
    { label: 'Tiêu chí bảo mật chưa đạt', count: m.secTotal - m.secPassed - m.unknown,
      points: m.secTotal ? Math.round(((m.secTotal - m.secPassed) / m.secTotal) * 35) : 0 },
    { label: 'Cảnh báo chính sách mở', count: m.warnings, points: Math.min(20, m.warnings * 10) },
    { label: 'Bảng chưa bật RLS', count: m.unprotected, points: Math.min(15, m.unprotected * 5) },
    { label: 'Chỉ mục thiếu', count: m.idxTotal - m.idxReady,
      points: m.idxTotal ? Math.round(((m.idxTotal - m.idxReady) / m.idxTotal) * 10) : 0 },
    { label: 'Liên kết người và giường bị lệch', count: m.bedDrift,
      points: m.bedDrift ? Math.min(10, 4 + Math.ceil(m.bedDrift / 5)) : 0 },
    { label: 'Nhóm trùng CCCD hoặc mã nhân viên', count: m.dupCount, points: Math.min(10, m.dupCount * 3) },
    { label: 'Lỗi định dạng dữ liệu', count: m.formattingIssues, points: Math.min(5, Math.ceil(m.formattingIssues / 10)) },
  ].filter(item => item.count > 0);
  if (m.unknown || !m.idxTotal || !m.secTotal) return { score: null, deductions: [] };
  return { score: Math.max(0, 100 - deductions.reduce((sum, d) => sum + d.points, 0)), deductions };
}
