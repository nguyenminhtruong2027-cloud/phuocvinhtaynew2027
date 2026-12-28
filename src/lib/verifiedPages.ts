/** A smaller server page is not necessarily the last page. */
export async function readPages<T>(
  load: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }>,
  max = 100000,
  key?: (row: T) => string,
  pageSize = 500,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | null = null;
  do {
    const { data, error, count } = await load(rows.length, Math.min(rows.length + pageSize - 1, max - 1));
    if (error) throw Object.assign(new Error(error.message), error);
    if (!data || count == null) throw new Error('Không xác minh được số bản ghi.');
    if (expected === null) expected = count;
    if (
      count > max ||
      count !== expected ||
      rows.length + data.length > count ||
      (!data.length && rows.length < count)
    )
      throw new Error('Dữ liệu thay đổi, thiếu hoặc vượt giới hạn. Vui lòng tải lại.');
    if (key)
      for (const row of data) {
        const id = key(row);
        if (!id || seen.has(id)) throw new Error('Bản ghi trùng hoặc thiếu định danh.');
        seen.add(id);
      }
    rows.push(...data);
  } while (rows.length < expected);
  return rows;
}

export function employeeKey(value?: string | null) {
  const code = value?.trim().toLowerCase() || '';
  return ['-', 'chờ mã', 'n/a', 'chưa có'].includes(code) ? '' : code;
}

export function uniqueCodes(rows: { maNV?: string | null }[]) {
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const row of rows) {
    const key = employeeKey(row.maNV);
    if (!key) continue;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  duplicates.forEach((key) => seen.delete(key));
  return seen;
}

// Avoid sending a burst of requests for every backup table at once.
export async function mapLimited<T, R>(
  items: readonly T[], task: (item: T) => Promise<R>, limit = 4,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Invalid concurrency');
  const results = new Array<R>(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
