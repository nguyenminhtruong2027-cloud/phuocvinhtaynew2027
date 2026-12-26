/**
 * Shared block-scope normalization & matching helpers.
 * Mirrors PostgreSQL `public.can_access_block(p_ktx, p_day)` in
 * `supabase/migrations/20261122000000_worker_registrations_hard_delete_integrity.sql`
 * so frontend RBAC checks never disagree with Supabase RLS policies due to
 * Unicode NFC/NFD accents, extra spaces, dash variants, "Dãy 02"/"2" prefixes,
 * or legacy block-only entries (e.g. "Dãy 2").
 */

function stripInvisibleAndCollapse(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalized KTX comparison key (matches PostgreSQL `_norm_ktx_text` + compact "KTX1" -> "ktx 1").
 */
export function normKtxText(raw?: string | null): string {
  const cleaned = stripInvisibleAndCollapse(raw).toLowerCase();
  if (!cleaned) return '';
  const compactKtx = cleaned.match(/^ktx\s*(\d+)$/i);
  if (compactKtx) return `ktx ${compactKtx[1]}`;
  return cleaned;
}

/**
 * Normalized Day/Block comparison key (matches PostgreSQL `_norm_day_text`).
 * Examples: "Dãy 2", "dãy  02", "Day 2", "2" -> "2".
 */
export function normDayText(raw?: string | null): string {
  const cleaned = stripInvisibleAndCollapse(raw)
    .replace(/^(?:dãy|day)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return '';
  return cleaned.replace(/^0+(\d+)$/, '$1');
}

export interface ParsedAssignedBlock {
  ktx: string;
  day: string;
}

/**
 * Splits an `assigned_blocks` entry into `{ ktx, day }`.
 * Supports:
 * - "KTX Phước Vĩnh Tây - Dãy 2" (standard separator, plus en/em-dash/dot/pipe)
 * - "KTX Phước Vĩnh Tây-Dãy 2" (compact separator before Dãy/Day)
 * - "Dãy 2" (legacy block-only entry -> `{ ktx: '', day: 'Dãy 2' }`)
 */
export function splitAssignedBlockEntry(entry: string): ParsedAssignedBlock {
  const cleaned = stripInvisibleAndCollapse(entry);
  if (!cleaned) return { ktx: '', day: '' };

  const doublePipeIdx = cleaned.indexOf('||');
  if (doublePipeIdx >= 0) {
    return {
      ktx: cleaned.slice(0, doublePipeIdx).trim(),
      day: cleaned.slice(doublePipeIdx + 2).trim(),
    };
  }

  const spacedSep = cleaned.match(/^(.*?)\s+[-–—·|]\s+(.+)$/);
  if (spacedSep) {
    return {
      ktx: spacedSep[1].trim(),
      day: spacedSep[2].trim(),
    };
  }

  const compactSep = cleaned.match(/^(.+?)[-–—]((?:dãy|day)\s*.+)$/i);
  if (compactSep) {
    return {
      ktx: compactSep[1].trim(),
      day: compactSep[2].trim(),
    };
  }

  return { ktx: '', day: cleaned };
}

export function isCampusWildcardDay(raw?: string | null): boolean {
  const cleaned = stripInvisibleAndCollapse(raw).toLowerCase();
  return (
    cleaned === '*' ||
    cleaned === 'all' ||
    cleaned === 'toàn khu' ||
    cleaned === 'toan khu'
  );
}

export function makeCampusWildcardEntry(ktxName: string): string {
  return `${canonicalKtxDisplay(ktxName)} - *`;
}

export function hasCampusWildcard(
  assignedBlocks: readonly string[] | null | undefined,
  ktxName: string
): boolean {
  if (!assignedBlocks || assignedBlocks.length === 0) return false;
  const targetKtx = normKtxText(ktxName);
  if (!targetKtx) return false;
  return assignedBlocks.some(rawEntry => {
    if (typeof rawEntry !== 'string') return false;
    const { ktx, day } = splitAssignedBlockEntry(rawEntry);
    return isCampusWildcardDay(day) && normKtxText(ktx) === targetKtx;
  });
}

/**
 * Returns the deduplicated list of KTX campus names an account is scoped to,
 * or `null` if the account has unrestricted / legacy-all-campus access.
 */
export function getAccessibleKtxNames(
  assignedBlocks: readonly string[] | null | undefined,
  isAdmin: boolean
): string[] | null {
  if (isAdmin) return null;
  if (!assignedBlocks || assignedBlocks.length === 0) return null;
  const names = new Map<string, string>();
  let hasLegacyDayOnly = false;
  for (const raw of assignedBlocks) {
    if (typeof raw !== 'string') continue;
    const { ktx } = splitAssignedBlockEntry(raw);
    const norm = normKtxText(ktx);
    if (!norm) {
      hasLegacyDayOnly = true;
      continue;
    }
    if (!names.has(norm)) {
      names.set(norm, canonicalKtxDisplay(ktx));
    }
  }
  if (hasLegacyDayOnly || names.size === 0) return null;
  return Array.from(names.values());
}

/**
 * Checks whether `(blockName, ktxName)` falls within `assignedBlocks`.
 * Strictly enforces block scoping:
 * - Empty `assignedBlocks` or empty `blockName` always returns `false`.
 * - Whole-campus wildcards ("KTX B - *") grant access to every block inside that KTX.
 * - Entries with a KTX prefix must match BOTH KTX and Day when `ktxName` is provided.
 * - Legacy block-only entries (no KTX prefix) match by normalized Day (exact parity with DB RLS).
 */
export function matchesAssignedBlock(
  assignedBlocks: readonly string[] | null | undefined,
  blockName: string,
  ktxName?: string
): boolean {
  if (!assignedBlocks || assignedBlocks.length === 0) return false;
  const targetDay = normDayText(blockName);
  const targetIsWildcard = isCampusWildcardDay(blockName);
  if (!targetDay && !targetIsWildcard) return false;
  const targetKtx = normKtxText(ktxName);

  return assignedBlocks.some(rawEntry => {
    if (typeof rawEntry !== 'string') return false;
    const { ktx: entryKtxRaw, day: entryDayRaw } = splitAssignedBlockEntry(rawEntry);
    const entryKtx = normKtxText(entryKtxRaw);

    // Whole-campus manager wildcard: "<KTX> - *"
    if (isCampusWildcardDay(entryDayRaw)) {
      if (!entryKtx) return true;
      if (!targetKtx) return true;
      return entryKtx === targetKtx;
    }

    const entryDay = normDayText(entryDayRaw);
    if (!entryDay || entryDay !== targetDay) return false;

    if (!entryKtx) {
      // Legacy block-only assignment (e.g. "Dãy 2")
      return true;
    }

    if (!targetKtx) {
      return true;
    }

    return entryKtx === targetKtx;
  });
}

function canonicalDayDisplay(raw: string): string {
  const cleaned = stripInvisibleAndCollapse(raw);
  if (!cleaned) return '';
  if (isCampusWildcardDay(cleaned)) return 'Toàn khu';
  if (/^(dãy|day)\s+/i.test(cleaned)) {
    const rest = cleaned.replace(/^(dãy|day)\s+/i, '').trim();
    return `Dãy ${rest}`;
  }
  if (/^\d+$/.test(cleaned)) return `Dãy ${cleaned}`;
  return cleaned;
}

function canonicalKtxDisplay(raw: string): string {
  const cleaned = stripInvisibleAndCollapse(raw);
  if (!cleaned) return '';
  const m = cleaned.match(/^ktx\s*(\d+)$/i);
  if (m) return `KTX ${m[1]}`;
  return cleaned;
}

/**
 * Extracts deduplicated `{ ktx, day }` pairs from a user's `assignedBlocks`.
 * If an entry is legacy block-only (no KTX prefix), expands it against `fallbackKtxNames`.
 */
export function extractAssignedBlockPairs(
  assignedBlocks: readonly string[] | null | undefined,
  fallbackKtxNames: readonly string[] = []
): ParsedAssignedBlock[] {
  if (!assignedBlocks || assignedBlocks.length === 0) return [];

  const seen = new Set<string>();
  const pairs: ParsedAssignedBlock[] = [];
  const normalizedFallbackKtx = fallbackKtxNames
    .map(k => canonicalKtxDisplay(k))
    .filter(Boolean);

  const pushPair = (ktx: string, day: string) => {
    const cKtx = canonicalKtxDisplay(ktx);
    const cDay = canonicalDayDisplay(day);
    if (!cDay) return;
    const key = `${normKtxText(cKtx)}||${normDayText(cDay)}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ ktx: cKtx, day: cDay });
  };

  for (const rawEntry of assignedBlocks) {
    if (typeof rawEntry !== 'string') continue;
    const { ktx, day } = splitAssignedBlockEntry(rawEntry);
    if (!day) continue;
    if (ktx) {
      pushPair(ktx, day);
    } else if (normalizedFallbackKtx.length > 0) {
      for (const fk of normalizedFallbackKtx) {
        pushPair(fk, day);
      }
    } else {
      pushPair('', day);
    }
  }

  return pairs;
}

/**
 * Formats `assignedBlocks` into a concise, readable Vietnamese label for UI hints and error messages.
 */
export function formatAssignedBlocksSummary(
  assignedBlocks: readonly string[] | null | undefined
): string {
  if (!assignedBlocks || assignedBlocks.length === 0) return 'Chưa được gán dãy phụ trách';
  const grouped = new Map<string, string[]>();
  for (const raw of assignedBlocks) {
    if (typeof raw === 'string') {
      const { ktx, day } = splitAssignedBlockEntry(raw);
      const kLabel = canonicalKtxDisplay(ktx) || 'Tất cả KTX';
      const dLabel = isCampusWildcardDay(day) ? 'Toàn khu' : canonicalDayDisplay(day);
      if (!dLabel) continue;
      const list = grouped.get(kLabel) ?? [];
      if (dLabel === 'Toàn khu') {
        grouped.set(kLabel, ['Toàn khu']);
      } else if (!list.includes('Toàn khu') && !list.some(x => normDayText(x) === normDayText(dLabel))) {
        list.push(dLabel);
        grouped.set(kLabel, list);
      }
    }
  }
  if (grouped.size === 0) return 'Chưa được gán dãy phụ trách';
  return Array.from(grouped.entries())
    .map(([ktx, days]) => (ktx === 'Tất cả KTX' ? days.join(', ') : `${ktx} (${days.join(', ')})`))
    .join('; ');
}
