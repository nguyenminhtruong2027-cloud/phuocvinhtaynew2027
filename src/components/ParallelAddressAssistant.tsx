'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, ArrowRight, CheckCircle2, AlertTriangle, Loader2, ExternalLink, RefreshCw } from 'lucide-react';
import {
  analyzeVietnameseAddress,
  type AddressStandardizationStatus,
} from '@/lib/vnAddress2025';

export interface ParallelAddressAssistantProps {
  /** Original permanent address printed on CCCD (never overwritten) */
  oldAddress: string;
  /** Post-merger 2025 2-tier address */
  newAddress: string;
  onNewAddressChange: (nextVal: string, status?: AddressStandardizationStatus) => void;
  /** Increment this counter right after CCCD QR/OCR scan to trigger automatic lookup */
  autoResolveTrigger?: number;
  label?: string;
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
}

interface AiResolveResult {
  newAddress: string;
  newWard: string;
  newProvince: string;
  confidence: 'high' | 'medium' | 'low';
  note: string;
  sources?: Array<{ title: string; uri: string }>;
}

export default function ParallelAddressAssistant({
  oldAddress,
  newAddress,
  onNewAddressChange,
  autoResolveTrigger = 0,
  label = 'Địa chỉ sau sáp nhập 2025 (Xã/Phường mới — Tỉnh/TP mới)',
  placeholder = 'Tự nhận diện từ CCCD hoặc nhập: Thôn/Ấp, Xã/Phường mới, Tỉnh/TP mới',
  compact = false,
  disabled = false,
}: ParallelAddressAssistantProps) {
  const analysis = useMemo(() => analyzeVietnameseAddress(oldAddress), [oldAddress]);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiMeta, setAiMeta] = useState<AiResolveResult | null>(null);
  const lastAutoTriggerRef = useRef<number>(autoResolveTrigger);
  const abortRef = useRef<AbortController | null>(null);

  const runAiLookup = async (targetAddress: string) => {
    const trimmed = (targetAddress || '').trim();
    if (trimmed.length < 3 || disabled) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoadingAi(true);
    setAiError(null);

    try {
      const res = await fetch('/api/address/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: trimmed, useSearch: true }),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        result?: AiResolveResult;
        error?: string;
      } | null;

      if (!res.ok || !json?.ok || !json.result) {
        setAiError(json?.error || 'Không thể tra cứu địa chỉ AI lúc này.');
        // Fallback deterministically ONLY if newAddress is still empty and province changed
        const localCheck = analyzeVietnameseAddress(trimmed);
        if (!newAddress.trim() && localCheck.provinceNameChanged) {
          onNewAddressChange(localCheck.deterministicNewAddress, 'da_chuan_hoa_tinh');
        }
        return;
      }

      setAiMeta(json.result);
      onNewAddressChange(
        json.result.newAddress,
        json.result.confidence === 'high' ? 'da_chuan_hoa_day_du' : 'da_chuan_hoa_tinh'
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setAiError('Mất kết nối máy chủ tra cứu AI. Bạn vẫn có thể áp dụng quy đổi 63→34 tỉnh.');
    } finally {
      setLoadingAi(false);
    }
  };

  // Auto-resolve right after CCCD QR/OCR scan when address needs review
  useEffect(() => {
    if (autoResolveTrigger <= 0 || autoResolveTrigger === lastAutoTriggerRef.current) return;
    lastAutoTriggerRef.current = autoResolveTrigger;
    const trimmed = (oldAddress || '').trim();
    if (trimmed.length < 4) return;

    const local = analyzeVietnameseAddress(trimmed);
    if (local.provinceNameChanged) {
      onNewAddressChange(local.deterministicNewAddress, 'da_chuan_hoa_tinh');
    }
    if (local.needsReview) {
      void runAiLookup(trimmed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoResolveTrigger, oldAddress]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleApplyRuleOnly = () => {
    if (!analysis.deterministicNewAddress) return;
    setAiError(null);
    onNewAddressChange(
      analysis.deterministicNewAddress,
      analysis.provinceNameChanged ? 'da_chuan_hoa_tinh' : 'khong_thay_doi'
    );
  };

  const hasOldAddress = (oldAddress || '').trim().length >= 3;

  return (
    <div className={`rounded-xl border ${
      analysis.provinceNameChanged
        ? 'border-wn/45 bg-wn/5'
        : 'border-bdr bg-muted/25'
    } ${compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'}`}>
      {/* Top header & deterministic status line */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-semibold text-tx flex items-center gap-1.5">
          <span>{label}</span>
          {analysis.matchedRule && (
            <span
              className={`text-[11px] font-semibold ${
                analysis.provinceNameChanged
                  ? 'text-wn'
                  : analysis.hasDistrictLevel
                  ? 'text-pri2'
                  : 'text-ok'
              }`}
            >
              · {analysis.badgeLabel}
            </span>
          )}
        </label>

        {hasOldAddress && !disabled && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {analysis.provinceNameChanged && (
              <button
                type="button"
                onClick={handleApplyRuleOnly}
                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-bdr bg-surf hover:bg-act text-[11px] font-semibold text-tx inline-flex items-center gap-1 transition-colors cursor-pointer"
                title="Đổi nhanh tên tỉnh cũ sang tỉnh mới theo Nghị quyết 202/2025/QH15"
              >
                <ArrowRight size={12} className="text-wn shrink-0" />
                <span>Đổi tỉnh 63→34</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void runAiLookup(oldAddress)}
              disabled={loadingAi}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-pri text-white hover:bg-pri2 disabled:opacity-60 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Tra cứu xã/phường mới sau sáp nhập 2025 bằng AI"
            >
              {loadingAi ? (
                <>
                  <Loader2 size={12} className="animate-spin shrink-0" />
                  <span>Đang tra cứu...</span>
                </>
              ) : (
                <>
                  {aiMeta ? <RefreshCw size={12} className="shrink-0" /> : <Sparkles size={12} className="shrink-0" />}
                  <span>{aiMeta ? 'Tra lại AI' : 'Tra cứu AI xã/phường'}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Editable parallel post-merger address input */}
      <input
        type="text"
        value={newAddress}
        disabled={disabled}
        onChange={e => onNewAddressChange(e.target.value, e.target.value.trim() ? 'da_chuan_hoa_day_du' : 'chua_ra_soat')}
        placeholder={placeholder}
        className="w-full min-h-[42px] px-3 py-2 text-sm border border-bdr rounded-lg bg-surf text-tx focus:outline-none focus:ring-2 focus:ring-pri/30"
      />

      {/* Deterministic alert or AI resolution feedback */}
      {aiError && (
        <div className="flex items-start gap-1.5 text-[11px] text-dgr leading-relaxed">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>{aiError}</span>
        </div>
      )}

      {!aiError && aiMeta && (
        <div className="space-y-1 text-[11px] leading-relaxed">
          <div className="flex items-start gap-1.5 text-tx">
            <CheckCircle2
              size={13}
              className={`shrink-0 mt-0.5 ${
                aiMeta.confidence === 'high'
                  ? 'text-ok'
                  : aiMeta.confidence === 'medium'
                  ? 'text-wn'
                  : 'text-dgr'
              }`}
            />
            <span className="text-mu">
              <strong className="text-tx">
                {aiMeta.confidence === 'high'
                  ? 'Tin cậy cao'
                  : aiMeta.confidence === 'medium'
                  ? 'Tin cậy trung bình — nên kiểm tra lại'
                  : 'Cần xác nhận thủ công'}
                :
              </strong>{' '}
              {aiMeta.note}
            </span>
          </div>
          {aiMeta.sources && aiMeta.sources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pl-4 text-[10px] text-mu">
              <span>Nguồn đối chiếu:</span>
              {aiMeta.sources.slice(0, 2).map((src, idx) => (
                <a
                  key={`${src.uri}-${idx}`}
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-pri2 hover:underline truncate max-w-[200px]"
                >
                  <span className="truncate">{src.title}</span>
                  <ExternalLink size={10} className="shrink-0" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {!aiError && !aiMeta && hasOldAddress && analysis.needsReview && (
        <p className="text-[11px] text-mu leading-relaxed">
          {analysis.summary}
        </p>
      )}
    </div>
  );
}
