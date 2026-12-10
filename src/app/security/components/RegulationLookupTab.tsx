'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  FileText,
  Download,
  ChevronDown,
  ChevronRight,
  Plus,
  AlertCircle,
  Scale,
  X,
} from 'lucide-react';
import {
  ALL_REGULATION_SITUATIONS,
  FlattenedRegulationSituation,
  filterRegulationArticles,
  INTERNAL_REGULATION_PDF_URL,
  REGULATION_GROUP_META,
  REGULATION_STATS,
  RegulationGroup,
} from '@/data/internalRegulations';

interface RegulationLookupTabProps {
  onSelectSituation: (sit: FlattenedRegulationSituation) => void;
  initialQuery?: string;
}

const GROUP_TEXT_CLASS: Record<RegulationGroup, string> = {
  1: 'text-dgr',
  2: 'text-wn',
  3: 'text-lnk',
};

const GROUP_DOT_CLASS: Record<RegulationGroup, string> = {
  1: 'bg-dgr',
  2: 'bg-wn',
  3: 'bg-lnk',
};

const QUICK_KEYWORDS = [
  'nấu ăn',
  'rượu bia',
  'đánh nhau',
  'đánh bạc',
  'người nhà',
  'camera',
  'trộm cắp',
  'hút thuốc',
  'từ chối ký',
  'vệ sinh',
];

export default function RegulationLookupTab({ onSelectSituation, initialQuery }: RegulationLookupTabProps) {
  const [query, setQuery] = useState(initialQuery || '');
  const [groupFilter, setGroupFilter] = useState<'all' | RegulationGroup>('all');
  const [ktxOnly, setKtxOnly] = useState(!initialQuery);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      setQuery(initialQuery.trim());
      setKtxOnly(false);
    }
  }, [initialQuery]);

  const situationByKey = useMemo(() => {
    const map = new Map<string, FlattenedRegulationSituation>();
    for (const item of ALL_REGULATION_SITUATIONS) {
      map.set(`${item.article.id}-#${item.situation.num}`, item);
    }
    return map;
  }, []);

  const filteredArticles = useMemo(
    () => filterRegulationArticles(query, { group: groupFilter, ktxOnly }),
    [query, groupFilter, ktxOnly]
  );

  const matchedSituationCount = useMemo(
    () => filteredArticles.reduce((acc, item) => acc + item.matchedSituations.length, 0),
    [filteredArticles]
  );

  const hasSearch = query.trim().length > 0;

  const isExpanded = (articleId: string) => {
    if (articleId in expandedIds) return expandedIds[articleId];
    // Auto-expand when user is searching or viewing focused KTX list of <= 8 articles
    return hasSearch || filteredArticles.length <= 6;
  };

  const toggleArticle = (articleId: string) => {
    setExpandedIds(prev => ({
      ...prev,
      [articleId]: !isExpanded(articleId),
    }));
  };

  const setAllExpanded = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const item of filteredArticles) {
      next[item.article.id] = open;
    }
    setExpandedIds(next);
  };

  return (
    <div className="divide-y divide-bdr">
      {/* Top Info & Search Controls */}
      <div className="px-4 sm:px-5 py-4 bg-surf space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-bold text-tx">
              <Scale size={15} className="text-lnk shrink-0" />
              <span>Quy định Nội bộ chung — Chế tài xử lý vi phạm (VINCONS)</span>
            </div>
            <p className="text-xs text-mu mt-0.5 font-tabular">
              Tra cứu nhanh <strong className="text-tx">{REGULATION_STATS.totalArticles}</strong> điều khoản ·{' '}
              <strong className="text-tx">{REGULATION_STATS.totalSituations}</strong> tình huống chuẩn hóa · Chọn trực tiếp tình huống để lập biên bản.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={INTERNAL_REGULATION_PDF_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs font-semibold text-tx hover:bg-act transition-colors whitespace-nowrap"
            >
              <FileText size={13} className="text-lnk" />
              <span>Xem văn bản PDF gốc</span>
            </a>
            <a
              href={INTERNAL_REGULATION_PDF_URL}
              download="Quy_Dinh_Noi_Bo_Chung_Vincons.pdf"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs font-semibold text-mu hover:text-tx hover:bg-act transition-colors whitespace-nowrap"
            >
              <Download size={13} />
              <span>Tải PDF</span>
            </a>
          </div>
        </div>

        {/* Search Input + Scope / Group Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Gõ từ khóa hành vi hoặc số tình huống (VD: nấu ăn, rượu bia, đánh bạc, #100, từ chối ký)..."
              className="w-full pl-9 pr-8 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx focus:outline-none focus:ring-2 focus:ring-pri2/35"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mu hover:text-tx cursor-pointer"
                aria-label="Xóa từ khóa"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setKtxOnly(true)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap font-tabular ${
                ktxOnly
                  ? 'bg-pri text-white border-pri'
                  : 'bg-bg text-mu border-bdr2 hover:text-tx hover:bg-act'
              }`}
            >
              Hay gặp tại KTX ({REGULATION_STATS.ktxSituations})
            </button>
            <button
              type="button"
              onClick={() => setKtxOnly(false)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap font-tabular ${
                !ktxOnly
                  ? 'bg-pri text-white border-pri'
                  : 'bg-bg text-mu border-bdr2 hover:text-tx hover:bg-act'
              }`}
            >
              Tất cả ({REGULATION_STATS.totalSituations})
            </button>

            <span className="hidden sm:inline text-bdr2 mx-0.5">|</span>

            {(['all', 1, 2, 3] as const).map(g => {
              const active = groupFilter === g;
              return (
                <button
                  key={String(g)}
                  type="button"
                  onClick={() => setGroupFilter(g)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-act text-tx border-tx/30'
                      : 'bg-surf text-mu border-bdr hover:text-tx hover:bg-act/60'
                  }`}
                >
                  {g === 'all' ? 'Cả 3 nhóm' : `Nhóm ${g}`}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Keyword Suggestions + Summary Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-mu font-medium">Tra nhanh:</span>
            {QUICK_KEYWORDS.map(kw => (
              <button
                key={kw}
                type="button"
                onClick={() => {
                  setQuery(kw);
                  setKtxOnly(false);
                }}
                className="px-2 py-0.5 rounded-md bg-bg border border-bdr text-mu hover:text-tx hover:border-bdr2 transition-colors cursor-pointer"
              >
                {kw}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5 text-mu font-tabular">
            <span>
              Hiển thị <strong className="text-tx">{filteredArticles.length}</strong> mục ·{' '}
              <strong className="text-tx">{matchedSituationCount}</strong> tình huống
            </span>
            {filteredArticles.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setAllExpanded(true)}
                  className="text-lnk hover:underline font-semibold cursor-pointer"
                >
                  Mở hết
                </button>
                <button
                  type="button"
                  onClick={() => setAllExpanded(false)}
                  className="text-mu hover:text-tx font-semibold cursor-pointer"
                >
                  Thu gọn
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Group Severity Guide Strip (Compact Inline Legend — No Static Pills) */}
      <div className="px-4 sm:px-5 py-2.5 bg-act/40 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11.5px]">
        {([1, 2, 3] as RegulationGroup[]).map(g => {
          const meta = REGULATION_GROUP_META[g];
          return (
            <div key={g} className="flex items-start gap-2 min-w-0">
              <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${GROUP_DOT_CLASS[g]}`} />
              <div className="min-w-0">
                <span className={`font-bold ${GROUP_TEXT_CLASS[g]}`}>{meta.name}</span>
                <p className="text-mu text-[11px] leading-snug mt-0.5">{meta.subtitle}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Article Accordion List */}
      {filteredArticles.length === 0 ? (
        <div className="py-14 px-4 text-center space-y-2">
          <Search size={28} className="mx-auto text-mu opacity-60" />
          <p className="text-sm font-bold text-tx">Không tìm thấy điều khoản nào khớp bộ lọc</p>
          <p className="text-xs text-mu">
            Thử chuyển từ &quot;Hay gặp tại KTX&quot; sang &quot;Tất cả (274)&quot; hoặc gõ từ khóa ngắn hơn.
          </p>
          {ktxOnly && (
            <button
              type="button"
              onClick={() => setKtxOnly(false)}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri text-white text-xs font-semibold cursor-pointer"
            >
              Mở toàn bộ 274 tình huống
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-bdr">
          {filteredArticles.map(({ article, matchedSituations }) => {
            const open = isExpanded(article.id);
            const groupTextClass = GROUP_TEXT_CLASS[article.group];

            return (
              <div key={article.id} className="bg-surf">
                {/* Article Header Row */}
                <button
                  type="button"
                  onClick={() => toggleArticle(article.id)}
                  className="w-full px-4 sm:px-5 py-3 text-left flex items-start justify-between gap-3 hover:bg-act/40 transition-colors cursor-pointer"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="mt-0.5 text-mu shrink-0">
                      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className={`text-xs font-extrabold uppercase tracking-wide ${groupTextClass}`}>
                          Nhóm {article.group}
                        </span>
                        <span className="text-xs font-mono font-semibold text-mu font-tabular">
                          STT {article.stt}
                        </span>
                        <span className="text-sm font-bold text-tx">{article.title}</span>
                        {article.crossGroupLabel && (
                          <span className="text-[11px] font-semibold text-wn">
                            · {article.crossGroupLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-mu mt-0.5 line-clamp-1">
                        {article.firstOffensePenalty}
                      </p>
                    </div>
                  </div>

                  <span className="text-[11px] font-mono font-semibold text-mu font-tabular shrink-0 pt-0.5">
                    {matchedSituations.length} tình huống
                  </span>
                </button>

                {/* Expanded Details + Situations */}
                {open && (
                  <div className="px-4 sm:px-5 pb-4 pt-1 space-y-3">
                    {/* Penalties & Boundary Notes */}
                    <div className="ml-6 rounded-xl bg-bg/70 border border-bdr p-3 space-y-2 text-xs">
                      <div>
                        <p className="text-[11px] font-bold text-tx uppercase tracking-wide">
                          Mức xử lý theo quy định
                        </p>
                        <ul className="mt-1 space-y-1 text-mu list-disc pl-4">
                          {article.penalties.map((p, idx) => (
                            <li key={idx} className="leading-relaxed">
                              {p}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {article.notes.length > 0 && (
                        <div className="pt-2 border-t border-bdr">
                          <p className="text-[11px] font-bold text-wn flex items-center gap-1">
                            <AlertCircle size={12} />
                            <span>Lưu ý phân ranh áp dụng</span>
                          </p>
                          <ul className="mt-1 space-y-1 text-tx/90 list-disc pl-4">
                            {article.notes.map((n, idx) => (
                              <li key={idx} className="leading-relaxed">
                                {n}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {/* Numbered Situations Table-like Rows */}
                    <div className="ml-6 border border-bdr rounded-xl overflow-hidden divide-y divide-bdr">
                      {matchedSituations.map(sit => {
                        const flattened = situationByKey.get(`${article.id}-#${sit.num}`);
                        const isKtx = Boolean(sit.isKtx || article.scope === 'ktx');
                        return (
                          <div
                            key={sit.num}
                            className="px-3 py-2.5 bg-surf hover:bg-act/35 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="flex items-start gap-2.5 min-w-0 text-xs">
                              <span className="font-mono font-bold text-mu font-tabular shrink-0 w-9 pt-0.5">
                                #{sit.num}
                              </span>
                              <div className="min-w-0">
                                <p className="text-tx leading-relaxed">{sit.text}</p>
                                {isKtx && (
                                  <span className="text-[10.5px] font-semibold text-lnk mt-0.5 inline-block">
                                    Áp dụng thường xuyên tại KTX
                                  </span>
                                )}
                              </div>
                            </div>

                            {flattened && (
                              <button
                                type="button"
                                onClick={() => onSelectSituation(flattened)}
                                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-bg border border-bdr2 hover:border-pri hover:text-pri text-tx text-[11px] font-semibold transition-colors cursor-pointer shrink-0 self-end sm:self-center whitespace-nowrap"
                              >
                                <Plus size={12} />
                                <span>Ghi nhận lỗi này</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
