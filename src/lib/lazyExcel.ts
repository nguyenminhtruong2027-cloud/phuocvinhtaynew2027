import { toast } from 'sonner';
import type * as Excel from './exportExcel';

export type { ExcelFormalDocumentOptions, ExcelSignatureSlot } from './exportExcel';

// Keep SheetJS off the initial route. A failed chunk must never count as an export.
async function run(write: (lib: typeof Excel) => boolean): Promise<boolean> {
  try {
    if (write(await import('./exportExcel'))) return true;
  } catch {
    // A deployment or a lost connection can invalidate the chunk.
  }
  toast.error('Không thể xuất Excel. Kiểm tra kết nối và thử lại.');
  return false;
}

export const exportToExcel = (...args: Parameters<typeof Excel.exportToExcel>) =>
  run(lib => lib.exportToExcel(...args));
export const exportFormattedSheetToExcel = (...args: Parameters<typeof Excel.exportFormattedSheetToExcel>) =>
  run(lib => lib.exportFormattedSheetToExcel(...args));
export const exportMultiSheetExcel = (...args: Parameters<typeof Excel.exportMultiSheetExcel>) =>
  run(lib => lib.exportMultiSheetExcel(...args));
