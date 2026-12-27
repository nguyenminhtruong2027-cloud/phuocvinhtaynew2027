'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ShieldAlert,
  Ban,
  Ghost,
  Plus,
  Search,
  RefreshCw,
  Download,
  CheckCircle2,
  Trash2,
  X,
  AlertTriangle,
  Undo2,
  ExternalLink,
  Copy,
  Check,
  FileWarning,
  ShieldCheck,
  BookOpen,
  Printer,
  AlertCircle,
  Scale,
  Pencil,
  Camera,
  MessageSquare,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { Worker, isActiveResident } from '@/data/workers';
import { exportToExcel } from '@/lib/lazyExcel';
import { formatRoomDisplay, normalizeRoomLabel } from '@/lib/facilityCapacity';
import { getVNDateString } from '@/lib/vnDate';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';
import { StatusTag } from '@/components/ui/StatusTag';
import { CACHE_KEYS, getCachedData, setCachedData } from '@/lib/clientCache';
import { formatDraftAgeVN, useFormDraft } from '@/lib/useFormDraft';
import {
  ALL_REGULATION_SITUATIONS,
  FlattenedRegulationSituation,
  findArticleById,
  findSituationByCode,
  REGULATION_GROUP_META,
  REGULATION_STATS,
  RegulationGroup,
  searchRegulationSituations,
} from '@/data/internalRegulations';
import { printDisciplineReportA4 } from '@/lib/disciplinePrint';
import RegulationLookupTab from './RegulationLookupTab';
import {
  analyzeRepeatOffense,
  BlacklistRecord,
  countPriorViolationsForRecord,
  createDisciplineRecord,
  deleteDisciplineRecord,
  detectGhostWorkers,
  DISCIPLINE_CATEGORY_META,
  DISCIPLINE_SEVERITY_META,
  DisciplineCategory,
  DisciplineRecord,
  DisciplineSeverity,
  extractDisciplineMeta,
  fetchBlacklist,
  fetchDisciplines,
  formatDisciplineZaloMessage,
  getDefenseDeadlineInfo,
  GhostWorkerCandidate,
  isBlacklistRecordEffective,
  addToBlacklist,
  revokeBlacklistRecord,
  updateDisciplineRecord,
  updateDisciplineStatus,
  uploadDisciplineEvidencePhoto,
} from '@/lib/disciplineService';

type SecurityTab = 'disciplines' | 'regulations' | 'blacklist' | 'ghost';

const MIGRATION_PATH = 'supabase/migrations/20261130000000_discipline_and_blacklist.sql';

const EMPTY_DISC_FORM = () => ({
  worker_id: '',
  ho_va_ten: '',
  ma_nv: '',
  cccd: '',
  so_dien_thoai: '',
  don_vi: '',
  ktx: '',
  day: '',
  phong_so: '',
  category: 'other' as DisciplineCategory,
  severity: 'warning' as DisciplineSeverity,
  title: '',
  description: '',
  action_taken: '',
  incident_date: getVNDateString(),
  rule_code: '',
  rule_group: null as RegulationGroup | null,
  rule_article_id: '',
  rule_title: '',
  witness_name: '',
  refused_to_sign: false,
  evidence_photos: [] as string[],
  alsoBlacklist: false,
  blacklistSeverity: 'permanent' as 'permanent' | 'temporary',
  banned_until: '',
});

export default function SecurityDisciplineClient() {
  const searchParams = useSearchParams();
  const { currentUser, isAdmin, isTechnician, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers } = useWorkers();
  const { selectedKtxScope } = useOperations();
  const { openWorker360, openRoom360 } = useWorkspace();

  type SecurityBundleCache = {
    disciplines: DisciplineRecord[];
    blacklist: BlacklistRecord[];
    tableMissing: boolean;
  };
  const cachedSecurity = getCachedData<SecurityBundleCache>(CACHE_KEYS.SECURITY_BUNDLE);
  const [activeTab, setActiveTab] = useState<SecurityTab>('disciplines');
  const [disciplines, setDisciplines] = useState<DisciplineRecord[]>(() => cachedSecurity?.disciplines ?? []);
  const [blacklist, setBlacklist] = useState<BlacklistRecord[]>(() => cachedSecurity?.blacklist ?? []);
  const [loading, setLoading] = useState<boolean>(() => !cachedSecurity);
  const [tableMissing, setTableMissing] = useState<boolean>(() => cachedSecurity?.tableMissing ?? false);
  const [copiedPath, setCopiedPath] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | DisciplineSeverity>('all');
  const [ruleGroupFilter, setRuleGroupFilter] = useState<'all' | RegulationGroup>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved' | 'overdue'>('all');
  const [blacklistView, setBlacklistView] = useState<'active' | 'all'>('active');

  // Ghost worker detector state
  const [ghostThreshold, setGhostThreshold] = useState<number>(2);
  const [ghostLoading, setGhostLoading] = useState(false);
  const [ghostLoaded, setGhostLoaded] = useState(false);
  const [ghostCandidates, setGhostCandidates] = useState<GhostWorkerCandidate[]>([]);
  const [ghostMeta, setGhostMeta] = useState<{ sessionsAnalyzed: number; latestSessionDate: string | null }>({
    sessionsAnalyzed: 0,
    latestSessionDate: null,
  });

  // Modals & Lightbox
  const [showDisciplineModal, setShowDisciplineModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<DisciplineRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DisciplineRecord | null>(null);
  const [photoLightbox, setPhotoLightbox] = useState<{ photos: string[]; index: number; title: string } | null>(null);
  const [showBlacklistModal, setShowBlacklistModal] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<BlacklistRecord | null>(null);
  const [revokeNote, setRevokeNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Discipline form state
  const [workerPickerQuery, setWorkerPickerQuery] = useState('');
  const [rulePickerQuery, setRulePickerQuery] = useState('');
  const [rulePickerKtxOnly, setRulePickerKtxOnly] = useState(true);
  const [classificationMode, setClassificationMode] = useState<'regulation' | 'quick_ktx'>('regulation');
  const [regInitialQuery, setRegInitialQuery] = useState('');
  const [discForm, setDiscForm] = useState(EMPTY_DISC_FORM);
  const handledDeepLinkRef = useRef<string>('');

  const {
    hasDraft: hasDiscDraft,
    draftSavedAt: discDraftSavedAt,
    saveDraft: saveDiscDraft,
    consumeDraft: consumeDiscDraft,
    clearDraft: clearDiscDraft,
  } = useFormDraft<typeof discForm>('security_discipline_create', {
    enabled: showDisciplineModal && !editingRecord,
  });

  useEffect(() => {
    if (!showDisciplineModal || editingRecord) return;
    const hasContent = Boolean(
      discForm.ho_va_ten.trim() ||
        discForm.cccd.trim() ||
        discForm.title.trim() ||
        discForm.description.trim() ||
        discForm.action_taken.trim() ||
        discForm.rule_code.trim()
    );
    if (!hasContent) return;
    saveDiscDraft(discForm);
  }, [showDisciplineModal, editingRecord, discForm, saveDiscDraft]);

  const syncSecurityCache = useCallback(
    (nextDisciplines: DisciplineRecord[], nextBlacklist: BlacklistRecord[], nextMissing = tableMissing) => {
      setCachedData(CACHE_KEYS.SECURITY_BUNDLE, {
        disciplines: nextDisciplines,
        blacklist: nextBlacklist,
        tableMissing: nextMissing,
      });
    },
    [tableMissing]
  );

  // Blacklist form state
  const [blForm, setBlForm] = useState({
    ho_va_ten: '',
    cccd: '',
    ma_nv: '',
    don_vi: '',
    reason: '',
    severity: 'permanent' as 'permanent' | 'temporary',
    banned_until: '',
  });

  const canManageDisciplineRecord = useCallback(
    (rec: { day?: string | null; ktx?: string | null }) => {
      if (isAdmin) return true;
      const d = (rec.day || '').trim();
      if (!d) return true;
      return canWriteBlock(d, (rec.ktx || '').trim() || undefined);
    },
    [isAdmin, canWriteBlock]
  );

  const activeWorkers = useMemo(() => workers.filter(isActiveResident), [workers]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [discRes, blRes] = await Promise.all([fetchDisciplines(), fetchBlacklist()]);
      const missing = discRes.tableMissing || blRes.tableMissing;
      setCachedData(CACHE_KEYS.SECURITY_BUNDLE, {
        disciplines: discRes.data,
        blacklist: blRes.data,
        tableMissing: missing,
      });
      setDisciplines(discRes.data);
      setBlacklist(blRes.data);
      setTableMissing(missing);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const hasWarm = Boolean(getCachedData(CACHE_KEYS.SECURITY_BUNDLE));
    void loadData(hasWarm);
  }, [loadData]);

  // Handle deep links from WorkerDetailModal, GlobalInspectorDrawer & Command Palette:
  // ?search=..., ?recordWorker={id} | ?workerId={id}, ?subtab=regulations|blacklist|disciplines|ghost, ?ruleCode=..., ?action=new
  useEffect(() => {
    const qSearch = (searchParams?.get('search') || '').trim();
    const recordWorkerId = (
      searchParams?.get('recordWorker') ||
      searchParams?.get('workerId') ||
      ''
    ).trim();
    const subtab = (searchParams?.get('subtab') || '').trim() as SecurityTab | '';
    const ruleCode = (searchParams?.get('ruleCode') || '').trim();
    const action = (searchParams?.get('action') || '').trim();
    const linkKey = `${qSearch}|${recordWorkerId}|${subtab}|${ruleCode}|${action}`;
    if (!qSearch && !recordWorkerId && !subtab && !ruleCode && !action) return;

    if (handledDeepLinkRef.current !== linkKey) {
      if (subtab === 'regulations' || ruleCode) {
        setActiveTab('regulations');
        if (ruleCode) {
          // Extract situation number (e.g. "N1-STT1-#12" -> "#12") or pass full code
          const numMatch = ruleCode.match(/#\d+/);
          setRegInitialQuery(numMatch ? numMatch[0] : ruleCode);
        }
        handledDeepLinkRef.current = linkKey;
        return;
      }

      if (subtab === 'blacklist') {
        setActiveTab('blacklist');
        if (qSearch) setSearchQuery(qSearch);
        handledDeepLinkRef.current = linkKey;
        return;
      }

      if (subtab === 'ghost') {
        setActiveTab('ghost');
        handledDeepLinkRef.current = linkKey;
        return;
      }

      if (action === 'new' && !recordWorkerId) {
        handledDeepLinkRef.current = linkKey;
        setActiveTab('disciplines');
        setEditingRecord(null);
        setWorkerPickerQuery('');
        setRulePickerQuery('');
        setClassificationMode('regulation');
        setDiscForm(EMPTY_DISC_FORM());
        setShowDisciplineModal(true);
        if (typeof window !== 'undefined') {
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('action');
            window.history.replaceState(null, '', url.toString());
          } catch {}
        }
        return;
      }

      if (qSearch) {
        setActiveTab('disciplines');
        setSearchQuery(qSearch);
        if (!recordWorkerId) {
          handledDeepLinkRef.current = linkKey;
        }
      }
    }

    if (recordWorkerId && workers.length > 0 && handledDeepLinkRef.current !== linkKey) {
      const targetWorker = workers.find(w => w.id === recordWorkerId);
      if (targetWorker) {
        handledDeepLinkRef.current = linkKey;
        if (!canManageDisciplineRecord({ day: targetWorker.day, ktx: targetWorker.ktx })) {
          toast.error(`Bạn chỉ có quyền lập biên bản cho công nhân thuộc dãy phụ trách (${targetWorker.day || 'ngoài phạm vi'}).`);
          return;
        }
        setActiveTab('disciplines');
        setEditingRecord(null);
        setWorkerPickerQuery('');
        setRulePickerQuery('');
        setClassificationMode('regulation');
        setDiscForm({
          ...EMPTY_DISC_FORM(),
          worker_id: targetWorker.id,
          ho_va_ten: targetWorker.hoVaTen,
          ma_nv: targetWorker.maNV || '',
          cccd: targetWorker.cccd || targetWorker.soCCCD || '',
          so_dien_thoai: targetWorker.soDienThoai || '',
          don_vi: targetWorker.donVi || '',
          ktx: targetWorker.ktx || '',
          day: targetWorker.day || '',
          phong_so: targetWorker.phongSo || '',
        });
        setShowDisciplineModal(true);
        if (typeof window !== 'undefined') {
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('recordWorker');
            url.searchParams.delete('workerId');
            url.searchParams.delete('action');
            window.history.replaceState(null, '', url.toString());
          } catch {}
        }
      }
    }
  }, [searchParams, workers, canManageDisciplineRecord]);

  const runGhostScan = useCallback(
    async (threshold = ghostThreshold) => {
      setGhostLoading(true);
      try {
        const res = await detectGhostWorkers(activeWorkers, threshold);
        setGhostCandidates(res.candidates);
        setGhostMeta({
          sessionsAnalyzed: res.sessionsAnalyzed,
          latestSessionDate: res.latestSessionDate,
        });
        setGhostLoaded(true);
        if (res.error) {
          toast.error(`Lỗi quét điểm danh: ${res.error}`);
        }
      } finally {
        setGhostLoading(false);
      }
    },
    [activeWorkers, ghostThreshold]
  );

  useEffect(() => {
    if (activeTab === 'ghost' && !ghostLoaded && !ghostLoading) {
      void runGhostScan(ghostThreshold);
    }
  }, [activeTab, ghostLoaded, ghostLoading, ghostThreshold, runGhostScan]);

  const workerPickerMatches = useMemo(() => {
    const q = workerPickerQuery.trim().toLowerCase();
    if (!q) return [];
    return activeWorkers
      .filter(
        w =>
          canManageDisciplineRecord({ day: w.day, ktx: w.ktx }) &&
          (w.hoVaTen.toLowerCase().includes(q) ||
            (w.maNV || '').toLowerCase().includes(q) ||
            (w.cccd || '').includes(q) ||
            (w.phongSo || '').toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [workerPickerQuery, activeWorkers, canManageDisciplineRecord]);

  const pickWorkerForDiscipline = (w: Worker) => {
    setDiscForm(prev => ({
      ...prev,
      worker_id: w.id,
      ho_va_ten: w.hoVaTen,
      ma_nv: w.maNV || '',
      cccd: w.cccd || '',
      so_dien_thoai: w.soDienThoai || '',
      don_vi: w.donVi || '',
      ktx: w.ktx || '',
      day: w.day || '',
      phong_so: w.phongSo || '',
    }));
    setWorkerPickerQuery('');
  };

  const rulePickerMatches = useMemo(() => {
    const q = rulePickerQuery.trim();
    if (!q) return [];
    return searchRegulationSituations(q, { ktxOnly: rulePickerKtxOnly, limit: 8 });
  }, [rulePickerQuery, rulePickerKtxOnly]);

  const selectedRegulationSit = useMemo(
    () => findSituationByCode(discForm.rule_code),
    [discForm.rule_code]
  );

  const selectedRegulationArticle = useMemo(
    () => selectedRegulationSit?.article || findArticleById(discForm.rule_article_id),
    [selectedRegulationSit, discForm.rule_article_id]
  );

  const openCreateDisciplineModal = () => {
    setEditingRecord(null);
    setWorkerPickerQuery('');
    setRulePickerQuery('');
    setClassificationMode('regulation');
    setDiscForm(EMPTY_DISC_FORM());
    setShowDisciplineModal(true);
  };

  const openEditDisciplineModal = (rec: DisciplineRecord) => {
    if (!canManageDisciplineRecord(rec)) {
      toast.error('Bạn chỉ có quyền chỉnh sửa biên bản thuộc dãy nhà được phân công phụ trách.');
      return;
    }
    const meta = extractDisciplineMeta(rec);
    setEditingRecord(rec);
    setWorkerPickerQuery('');
    setRulePickerQuery('');
    setClassificationMode(meta.ruleCode ? 'regulation' : 'quick_ktx');
    setDiscForm({
      worker_id: rec.worker_id || '',
      ho_va_ten: rec.ho_va_ten || '',
      ma_nv: rec.ma_nv || '',
      cccd: rec.cccd || '',
      so_dien_thoai: rec.so_dien_thoai || '',
      don_vi: rec.don_vi || '',
      ktx: rec.ktx || '',
      day: rec.day || '',
      phong_so: rec.phong_so || '',
      category: rec.category,
      severity: rec.severity,
      title: rec.title || '',
      description: meta.cleanDescription || '',
      action_taken: rec.action_taken || '',
      incident_date: rec.incident_date || getVNDateString(),
      rule_code: meta.ruleCode || '',
      rule_group: meta.ruleGroup,
      rule_article_id: meta.ruleArticleId || '',
      rule_title: meta.ruleTitle || '',
      witness_name: meta.witnessName || '',
      refused_to_sign: meta.refusedToSign,
      evidence_photos: meta.evidencePhotos || [],
      alsoBlacklist: false,
      blacklistSeverity: 'permanent',
      banned_until: '',
    });
    setShowDisciplineModal(true);
  };

  const closeDisciplineModal = () => {
    setShowDisciplineModal(false);
    setEditingRecord(null);
    setWorkerPickerQuery('');
    setRulePickerQuery('');
  };

  const handleUploadEvidencePhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const remainingSlots = Math.max(0, 3 - discForm.evidence_photos.length);
    if (remainingSlots === 0) {
      toast.warning('Mỗi biên bản đính kèm tối đa 3 ảnh hiện trường.');
      return;
    }
    const chosen = files.slice(0, remainingSlots);
    setUploadingPhoto(true);
    try {
      const uploaded: string[] = [];
      for (const file of chosen) {
        if (!file.type.startsWith('image/')) continue;
        const urlOrData = await uploadDisciplineEvidencePhoto(file);
        uploaded.push(urlOrData);
      }
      if (uploaded.length > 0) {
        setDiscForm(prev => ({
          ...prev,
          evidence_photos: [...prev.evidence_photos, ...uploaded].slice(0, 3),
        }));
        toast.success(`Đã đính kèm ${uploaded.length} ảnh hiện trường (đã nén nhẹ).`);
      }
    } catch {
      toast.error('Không thể xử lý ảnh đính kèm. Vui lòng thử ảnh khác.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleCopyZaloReport = async (rec: DisciplineRecord) => {
    const prior = countPriorViolationsForRecord(disciplines, rec);
    const text = formatDisciplineZaloMessage(rec, prior);
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Đã chép mẫu biên bản Zalo sẵn sàng gửi Ban chỉ huy / Tổ trưởng.');
    } catch {
      toast.error('Không thể sao chép tự động vào bộ nhớ tạm.');
    }
  };

  const applyRegulationSituation = useCallback(
    (sit: FlattenedRegulationSituation, openModal = false) => {
      const compactSummary =
        sit.situation.text.length > 96
          ? `${sit.situation.text.slice(0, 93).trim()}...`
          : sit.situation.text;

      if (openModal) {
        // Fresh form when starting from Regulation Lookup tab so previous unsaved worker info never leaks in
        setEditingRecord(null);
        setWorkerPickerQuery('');
        setRulePickerQuery('');
        setClassificationMode('regulation');
        setDiscForm({
          ...EMPTY_DISC_FORM(),
          rule_code: sit.code,
          rule_group: sit.article.group,
          rule_article_id: sit.article.id,
          rule_title: sit.article.title,
          category: sit.article.defaultCategory,
          severity: sit.article.defaultSeverity,
          title: `[#${sit.situation.num}] ${compactSummary}`,
          description: sit.situation.text,
          action_taken: sit.article.firstOffensePenalty,
          alsoBlacklist: isAdmin && Boolean(sit.article.suggestBlacklist),
        });
        setShowDisciplineModal(true);
        return;
      }

      setDiscForm(prev => {
        const prevSit = findSituationByCode(prev.rule_code);
        const shouldReplaceDesc =
          !prev.description.trim() ||
          Boolean(prevSit && prev.description.trim() === prevSit.situation.text.trim());
        return {
          ...prev,
          rule_code: sit.code,
          rule_group: sit.article.group,
          rule_article_id: sit.article.id,
          rule_title: sit.article.title,
          category: sit.article.defaultCategory,
          severity: sit.article.defaultSeverity,
          title: `[#${sit.situation.num}] ${compactSummary}`,
          description: shouldReplaceDesc ? sit.situation.text : prev.description,
          action_taken: sit.article.firstOffensePenalty,
          alsoBlacklist: isAdmin && sit.article.suggestBlacklist ? true : prev.alsoBlacklist,
        };
      });
      setRulePickerQuery('');
    },
    [isAdmin]
  );

  const liveRepeatAnalysis = useMemo(() => {
    const pool = editingRecord ? disciplines.filter(d => d.id !== editingRecord.id) : disciplines;
    return analyzeRepeatOffense(pool, discForm, {
      articleId: discForm.rule_article_id || discForm.rule_code,
      ruleGroup: discForm.rule_group,
      repeatOffensePenalty: selectedRegulationArticle?.repeatOffensePenalty,
    });
  }, [disciplines, editingRecord, discForm, selectedRegulationArticle]);

  const handleApplyEscalation = () => {
    if (!liveRepeatAnalysis.isRepeat) return;
    setDiscForm(prev => ({
      ...prev,
      severity: liveRepeatAnalysis.suggestedSeverity || prev.severity,
      action_taken: liveRepeatAnalysis.suggestedPenalty || prev.action_taken,
      alsoBlacklist: isAdmin && liveRepeatAnalysis.suggestBlacklist ? true : prev.alsoBlacklist,
    }));
    toast.success('Đã áp dụng khung xử lý tăng nặng theo quy định tái phạm.');
  };

  const activeBlacklistList = useMemo(
    () => blacklist.filter(isBlacklistRecordEffective),
    [blacklist]
  );

  // KPI metrics + Group 1/2/3 & 10-day defense deadline stats
  const kpis = useMemo(() => {
    let openCount = 0;
    let expulsionCount = 0;
    let overdueDefenseCount = 0;
    let g1 = 0;
    let g2 = 0;
    let g3 = 0;
    const contractorCounts = new Map<string, number>();

    disciplines.forEach(d => {
      if (d.status === 'open') {
        openCount++;
        const dl = getDefenseDeadlineInfo(d);
        if (dl?.isOverdue) overdueDefenseCount++;
      }
      if (d.severity === 'expulsion') expulsionCount++;
      const meta = extractDisciplineMeta(d);
      if (meta.ruleGroup === 1) g1++;
      else if (meta.ruleGroup === 2) g2++;
      else if (meta.ruleGroup === 3) g3++;

      const u = (d.don_vi || '').trim();
      if (u) contractorCounts.set(u, (contractorCounts.get(u) || 0) + 1);
    });

    const topContractors = Array.from(contractorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);

    return {
      totalDisciplines: disciplines.length,
      openCount,
      expulsionCount,
      overdueDefenseCount,
      g1,
      g2,
      g3,
      activeBlacklist: activeBlacklistList.length,
      topContractor: topContractors[0]?.[0] || 'Chưa có',
      topCount: topContractors[0]?.[1] || 0,
      topContractors,
    };
  }, [disciplines, activeBlacklistList]);

  const filteredDisciplines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return disciplines.filter(d => {
      if (
        selectedKtxScope !== 'all' &&
        d.ktx &&
        d.ktx.trim().toLowerCase() !== selectedKtxScope.trim().toLowerCase()
      ) {
        return false;
      }
      const meta = extractDisciplineMeta(d);
      if (severityFilter !== 'all' && d.severity !== severityFilter) return false;
      if (ruleGroupFilter !== 'all' && meta.ruleGroup !== ruleGroupFilter) return false;
      if (statusFilter === 'overdue') {
        if (d.status !== 'open' || !getDefenseDeadlineInfo(d)?.isOverdue) return false;
      } else if (statusFilter !== 'all' && d.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        d.ho_va_ten.toLowerCase().includes(q) ||
        d.cccd.toLowerCase().includes(q) ||
        d.ma_nv.toLowerCase().includes(q) ||
        d.don_vi.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        meta.ruleCode.toLowerCase().includes(q) ||
        meta.ruleTitle.toLowerCase().includes(q) ||
        meta.cleanDescription.toLowerCase().includes(q) ||
        meta.witnessName.toLowerCase().includes(q)
      );
    });
  }, [disciplines, selectedKtxScope, severityFilter, ruleGroupFilter, statusFilter, searchQuery]);

  const filteredBlacklist = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return blacklist.filter(b => {
      if (blacklistView === 'active' && !isBlacklistRecordEffective(b)) return false;
      if (!q) return true;
      return (
        b.ho_va_ten.toLowerCase().includes(q) ||
        b.cccd.toLowerCase().includes(q) ||
        b.ma_nv.toLowerCase().includes(q) ||
        b.don_vi.toLowerCase().includes(q) ||
        b.reason.toLowerCase().includes(q)
      );
    });
  }, [blacklist, blacklistView, searchQuery]);

  const handleSaveDiscipline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discForm.ho_va_ten.trim() || !discForm.title.trim()) {
      toast.error('Vui lòng nhập Họ tên công nhân và Tóm tắt vụ việc.');
      return;
    }
    if (editingRecord && !canManageDisciplineRecord(editingRecord)) {
      toast.error('Bạn không có quyền chỉnh sửa biên bản thuộc dãy ngoài phạm vi phụ trách.');
      return;
    }
    if (!canManageDisciplineRecord({ day: discForm.day, ktx: discForm.ktx })) {
      toast.error(`Bạn chỉ có quyền lập biên bản cho dãy nhà được phân công phụ trách (${discForm.day || 'ngoài phạm vi'}).`);
      return;
    }
    const wantBlacklist = isAdmin && !editingRecord && discForm.alsoBlacklist;
    if (wantBlacklist && !discForm.cccd.trim()) {
      toast.error('Cần có số CCCD để đưa công nhân vào Danh sách Đen.');
      return;
    }

    setSubmitting(true);
    try {
      const actorName = currentUser?.name || currentUser?.email || 'Ban Quản Lý';
      const actorEmail = currentUser?.email || '';

      if (editingRecord) {
        const res = await updateDisciplineRecord(editingRecord.id, {
          worker_id: discForm.worker_id || null,
          ho_va_ten: discForm.ho_va_ten,
          ma_nv: discForm.ma_nv,
          cccd: discForm.cccd,
          so_dien_thoai: discForm.so_dien_thoai,
          don_vi: discForm.don_vi,
          ktx: discForm.ktx,
          day: discForm.day,
          phong_so: discForm.phong_so,
          category: discForm.category,
          severity: discForm.severity,
          title: discForm.title,
          description: discForm.description,
          action_taken: discForm.action_taken,
          incident_date: discForm.incident_date,
          rule_code: discForm.rule_code || null,
          rule_group: discForm.rule_group,
          rule_article_id: discForm.rule_article_id || null,
          rule_title: discForm.rule_title || null,
          repeat_count: editingRecord.repeat_count ?? liveRepeatAnalysis.totalPriorCount,
          witness_name: discForm.witness_name || null,
          refused_to_sign: discForm.refused_to_sign,
          evidence_photos: discForm.evidence_photos,
        });

        if (!res.record) {
          toast.error(res.error || 'Không thể cập nhật biên bản vi phạm.');
          return;
        }

        const nextDisciplines = disciplines.map(d => (d.id === editingRecord.id ? res.record! : d));
        setDisciplines(nextDisciplines);
        syncSecurityCache(nextDisciplines, blacklist);
        addLog(
          actorEmail || actorName,
          'DISCIPLINE_UPDATE',
          `Cập nhật biên bản vi phạm (${DISCIPLINE_SEVERITY_META[discForm.severity].label}${
            discForm.rule_code ? ` · ${discForm.rule_code}` : ''
          }): ${discForm.ho_va_ten} — ${discForm.title}`
        );
        toast.success('Đã cập nhật biên bản vi phạm.');
        closeDisciplineModal();
        setDiscForm(EMPTY_DISC_FORM());
        return;
      }

      const res = await createDisciplineRecord({
        worker_id: discForm.worker_id || null,
        ho_va_ten: discForm.ho_va_ten,
        ma_nv: discForm.ma_nv,
        cccd: discForm.cccd,
        so_dien_thoai: discForm.so_dien_thoai,
        don_vi: discForm.don_vi,
        ktx: discForm.ktx,
        day: discForm.day,
        phong_so: discForm.phong_so,
        category: discForm.category,
        severity: discForm.severity,
        title: discForm.title,
        description: discForm.description,
        action_taken: discForm.action_taken,
        incident_date: discForm.incident_date,
        recorded_by: actorName,
        recorded_by_email: actorEmail,
        rule_code: discForm.rule_code || null,
        rule_group: discForm.rule_group,
        rule_article_id: discForm.rule_article_id || null,
        rule_title: discForm.rule_title || null,
        repeat_count: liveRepeatAnalysis.totalPriorCount,
        witness_name: discForm.witness_name || null,
        refused_to_sign: discForm.refused_to_sign,
        evidence_photos: discForm.evidence_photos,
      });

      if (!res.record) {
        toast.error(res.error || 'Không thể lưu biên bản vi phạm.');
        return;
      }

      const nextDisciplines = [res.record!, ...disciplines];
      let nextBlacklist = blacklist;
      setDisciplines(nextDisciplines);
      addLog(
        actorEmail || actorName,
        'DISCIPLINE_CREATE',
        `Lập hồ sơ vi phạm (${DISCIPLINE_SEVERITY_META[discForm.severity].label}${
          discForm.rule_code ? ` · ${discForm.rule_code}` : ''
        }): ${discForm.ho_va_ten} — ${discForm.title}`
      );

      if (wantBlacklist) {
        const blRes = await addToBlacklist({
          cccd: discForm.cccd,
          ma_nv: discForm.ma_nv,
          ho_va_ten: discForm.ho_va_ten,
          don_vi: discForm.don_vi,
          reason: discForm.rule_code
            ? `[${discForm.rule_code}] ${discForm.title}`
            : `${DISCIPLINE_CATEGORY_META[discForm.category].shortLabel}: ${discForm.title}`,
          severity: discForm.blacklistSeverity,
          banned_until: discForm.blacklistSeverity === 'temporary' ? discForm.banned_until : null,
          banned_by: actorName,
          banned_by_email: actorEmail,
        });
        if (blRes.record) {
          nextBlacklist = [blRes.record!, ...blacklist];
          setBlacklist(nextBlacklist);
          addLog(
            actorEmail || actorName,
            'BLACKLIST_ADD',
            `Đưa vào Danh sách Đen: ${discForm.ho_va_ten} (CCCD: ${discForm.cccd}) — ${discForm.title}`
          );
        }
      }

      syncSecurityCache(nextDisciplines, nextBlacklist);

      const savedWorkerId = discForm.worker_id;
      const savedWorkerName = discForm.ho_va_ten;
      const isExpulsion = discForm.severity === 'expulsion';

      if (isExpulsion && savedWorkerId) {
        toast.success(
          wantBlacklist
            ? 'Đã lưu biên bản Buộc rời KTX & bật chốt chặn Blacklist.'
            : 'Đã ghi nhận biên bản Buộc rời KTX.',
          {
            duration: 9000,
            description: `Mở nhanh Check-out 360° cho ${savedWorkerName} để giải phóng giường?`,
            action: {
              label: 'Check-out ngay →',
              onClick: () =>
                openWorker360(savedWorkerId, {
                  label: savedWorkerName,
                  initialAction: 'checkout',
                }),
            },
          }
        );
      } else {
        toast.success(
          wantBlacklist
            ? 'Đã lưu biên bản vi phạm và kích hoạt chốt chặn Danh sách Đen.'
            : 'Đã ghi nhận biên bản vi phạm nội quy.'
        );
      }
      clearDiscDraft();
      closeDisciplineModal();
      setDiscForm(EMPTY_DISC_FORM());
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveBlacklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      toast.error('Chỉ Quản trị viên mới có quyền thêm đối tượng vào Danh sách Đen.');
      return;
    }
    if (!blForm.ho_va_ten.trim() || !blForm.cccd.trim() || !blForm.reason.trim()) {
      toast.error('Vui lòng nhập đầy đủ Họ tên, Số CCCD và Lý do cấm tái nhập.');
      return;
    }
    setSubmitting(true);
    try {
      const actorName = currentUser?.name || currentUser?.email || 'Ban Quản Lý';
      const actorEmail = currentUser?.email || '';
      const res = await addToBlacklist({
        ho_va_ten: blForm.ho_va_ten,
        cccd: blForm.cccd,
        ma_nv: blForm.ma_nv,
        don_vi: blForm.don_vi,
        reason: blForm.reason,
        severity: blForm.severity,
        banned_until: blForm.severity === 'temporary' ? blForm.banned_until : null,
        banned_by: actorName,
        banned_by_email: actorEmail,
      });
      if (!res.record) {
        toast.error(res.error || 'Không thể thêm vào Danh sách Đen.');
        return;
      }
      const nextBlacklist = [res.record!, ...blacklist];
      setBlacklist(nextBlacklist);
      syncSecurityCache(disciplines, nextBlacklist);
      addLog(
        actorEmail || actorName,
        'BLACKLIST_ADD',
        `Thêm Danh sách Đen: ${blForm.ho_va_ten} (CCCD: ${blForm.cccd}) — ${blForm.reason}`
      );
      toast.success(`Đã đưa ${blForm.ho_va_ten} vào Danh sách Đen.`);
      setShowBlacklistModal(false);
      setBlForm({
        ho_va_ten: '',
        cccd: '',
        ma_nv: '',
        don_vi: '',
        reason: '',
        severity: 'permanent',
        banned_until: '',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!isAdmin || !revokeTarget) return;
    setSubmitting(true);
    try {
      const actorName = currentUser?.name || currentUser?.email || 'Admin';
      const res = await revokeBlacklistRecord(
        revokeTarget.id,
        actorName,
        revokeNote || 'Gỡ lệnh hạn chế theo quyết định Ban Quản Lý'
      );
      if (!res.ok) {
        toast.error(res.error || 'Không thể gỡ lệnh cấm.');
        return;
      }
      const nextBlacklist = blacklist.map(b =>
        b.id === revokeTarget.id
          ? {
              ...b,
              is_active: false,
              revoked_by: actorName,
              revoked_at: new Date().toISOString(),
              revoke_note: revokeNote || 'Gỡ lệnh hạn chế',
            }
          : b
      );
      setBlacklist(nextBlacklist);
      syncSecurityCache(disciplines, nextBlacklist);
      addLog(
        currentUser?.email || actorName,
        'BLACKLIST_REVOKE',
        `Gỡ Danh sách Đen cho ${revokeTarget.ho_va_ten} (CCCD: ${revokeTarget.cccd})`
      );
      toast.success(`Đã gỡ lệnh cấm cho ${revokeTarget.ho_va_ten}.`);
      setRevokeTarget(null);
      setRevokeNote('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleDisciplineStatus = async (rec: DisciplineRecord) => {
    if (!canManageDisciplineRecord(rec)) {
      toast.error('Bạn chỉ có quyền cập nhật trạng thái biên bản thuộc dãy nhà được phân công phụ trách.');
      return;
    }
    const nextStatus: DisciplineRecord['status'] = rec.status === 'open' ? 'resolved' : 'open';
    const res = await updateDisciplineStatus(rec.id, nextStatus);
    if (!res.ok) {
      toast.error(res.error || 'Không thể cập nhật trạng thái.');
      return;
    }
    const nextDisciplines = disciplines.map(d => (d.id === rec.id ? { ...d, status: nextStatus } : d));
    setDisciplines(nextDisciplines);
    syncSecurityCache(nextDisciplines, blacklist);
    toast.success(nextStatus === 'resolved' ? 'Đã đánh dấu xử lý xong.' : 'Đã mở lại theo dõi.');
  };

  const handleConfirmDeleteDiscipline = async () => {
    if (!isAdmin || !deleteTarget) return;
    setSubmitting(true);
    try {
      const res = await deleteDisciplineRecord(deleteTarget.id);
      if (!res.ok) {
        toast.error(res.error || 'Không thể xóa biên bản.');
        return;
      }
      const nextDisciplines = disciplines.filter(d => d.id !== deleteTarget.id);
      setDisciplines(nextDisciplines);
      syncSecurityCache(nextDisciplines, blacklist);
      addLog(
        currentUser?.email || currentUser?.name || 'Admin',
        'DISCIPLINE_DELETE',
        `Xóa biên bản vi phạm (${deleteTarget.incident_date}): ${deleteTarget.ho_va_ten} — ${deleteTarget.title}`
      );
      toast.success('Đã xóa bản ghi vi phạm.');
      setDeleteTarget(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCurrentTab = async () => {
    const today = getVNDateString().replace(/-/g, '');
    if (activeTab === 'disciplines') {
      const rows = filteredDisciplines.map((d, idx) => {
        const meta = extractDisciplineMeta(d);
        return {
          STT: idx + 1,
          'Ngày xảy ra': d.incident_date,
          'Họ và tên': d.ho_va_ten,
          'Mã NV': d.ma_nv,
          CCCD: d.cccd,
          'Đơn vị / Nhà thầu': d.don_vi,
          'Vị trí': [d.ktx, d.day, d.phong_so ? formatRoomDisplay(d.phong_so) : ''].filter(Boolean).join(' · '),
          'Nhóm Quy định': meta.ruleGroup ? `Nhóm ${meta.ruleGroup}` : '—',
          'Mã điều khoản': meta.ruleCode || '—',
          'Nhóm / Điều khoản vi phạm': meta.ruleTitle || DISCIPLINE_CATEGORY_META[d.category]?.label || d.category,
          'Mức độ': DISCIPLINE_SEVERITY_META[d.severity]?.label || d.severity,
          'Tái phạm': meta.repeatCount > 0 ? `Lần ${meta.repeatCount + 1}` : 'Lần đầu',
          'Nội dung vụ việc': d.title,
          'Diễn biến chi tiết': meta.cleanDescription,
          'Biện pháp xử lý': d.action_taken,
          'Người làm chứng': meta.witnessName || '',
          'Từ chối ký': meta.refusedToSign ? 'Có (mời làm chứng N2-STT17)' : 'Không',
          'Trạng thái': d.status === 'resolved' ? 'Đã xử lý' : 'Đang theo dõi',
          'Người lập': d.recorded_by,
        };
      });
      if (!(await exportToExcel(rows, `So_Vi_Pham_Ky_Luat_KTX_${today}.xlsx`, 'Vi_Pham_Ky_Luat'))) return;
      toast.success(`Đã xuất ${rows.length} biên bản vi phạm.`);
    } else if (activeTab === 'regulations') {
      const rows = ALL_REGULATION_SITUATIONS.map(item => ({
        'Mã chuẩn': item.code,
        'Nhóm lỗi': `Nhóm ${item.article.group}`,
        'STT mục': item.article.stt,
        'Điều khoản': item.article.title,
        'Tình huống #': `#${item.situation.num}`,
        'Mô tả hành vi vi phạm': item.situation.text,
        'Thường gặp tại KTX': item.isKtxRelevant ? 'Có' : '',
        'Xử lý lần đầu': item.article.firstOffensePenalty,
        'Xử lý tái phạm': item.article.repeatOffensePenalty,
      }));
      if (!(await exportToExcel(rows, `Quy_Dinh_Noi_Bo_Chung_Vincons_${today}.xlsx`, 'Quy_Dinh_NBC'))) return;
      toast.success(`Đã xuất ${rows.length} tình huống Quy định Nội bộ chung.`);
    } else if (activeTab === 'blacklist') {
      const rows = filteredBlacklist.map((b, idx) => ({
        STT: idx + 1,
        'Họ và tên': b.ho_va_ten,
        CCCD: b.cccd,
        'Mã NV': b.ma_nv,
        'Đơn vị / Nhà thầu': b.don_vi,
        'Lý do cấm': b.reason,
        'Thời hạn': b.severity === 'permanent' ? 'Vĩnh viễn' : `Đến ${b.banned_until || '—'}`,
        'Hiệu lực': isBlacklistRecordEffective(b) ? 'Đang chặn' : 'Đã gỡ / Hết hạn',
        'Người đưa vào': b.banned_by,
        'Người gỡ': b.revoked_by || '',
      }));
      if (!(await exportToExcel(rows, `Danh_Sach_Den_KTX_${today}.xlsx`, 'Blacklist_KTX'))) return;
      toast.success(`Đã xuất ${rows.length} bản ghi Danh sách Đen.`);
    } else {
      const rows = ghostCandidates.map((g, idx) => ({
        STT: idx + 1,
        'Họ và tên': g.worker.hoVaTen,
        'Mã NV': g.worker.maNV || '',
        CCCD: g.worker.cccd || '',
        SĐT: g.worker.soDienThoai || '',
        'Đơn vị / Nhà thầu': g.worker.donVi || '',
        KTX: g.worker.ktx || '',
        Dãy: g.worker.day || '',
        Phòng: g.worker.phongSo ? formatRoomDisplay(g.worker.phongSo) : '',
        Giường: g.worker.giuong || '',
        'Vắng liên tiếp': g.consecutiveMissed,
        'Tổng phiên vắng': `${g.missedCount}/${g.totalSessionsInScope}`,
        'Lần điểm danh gần nhất': g.lastPresentDate || 'Chưa ghi nhận',
      }));
      if (!(await exportToExcel(rows, `Ra_Soat_Cong_Nhan_Ao_${today}.xlsx`, 'Cong_Nhan_Ao'))) return;
      toast.success(`Đã xuất ${rows.length} hồ sơ cần rà soát.`);
    }
  };

  if (isTechnician) {
    return (
      <div className="p-6 max-w-xl mx-auto mt-16 text-center space-y-3">
        <CraftIconBadge icon={ShieldAlert} tone="amber" size="lg" interactive={false} className="mx-auto" />
        <h2 className="text-lg font-bold text-tx">Khu vực dành cho Ban Quản Lý KTX</h2>
        <p className="text-sm text-mu">Tài khoản Kỹ thuật viên không có quyền truy cập hồ sơ an ninh và kỷ luật công nhân.</p>
        <Link href="/maintenance" className="btn-primary inline-flex items-center gap-2 text-xs">
          Về Trung tâm Kỹ thuật & Bảo trì
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-5 sm:py-6 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-bdr">
        <div className="flex items-center gap-3">
          <CraftIconBadge icon={ShieldAlert} badgeIcon={Ban} tone="rose" size="md" />
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-tx tracking-tight">
              An Ninh, Kỷ Luật & Blacklist
            </h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Quản lý vi phạm nội quy · Chốt chặn CCCD cấm tái nhập (3 cửa ngõ) · Quét công nhân ảo chiếm giường
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCurrentTab}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surf border border-bdr2 text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download size={14} className="text-mu" />
            <span>Xuất Excel</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowBlacklistModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl tint-dgr border border-dgr/40 text-dgr text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
            >
              <Ban size={14} />
              <span>Thêm Blacklist</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreateDisciplineModal}
            className="btn-glow-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus size={14} />
            <span>Lập biên bản vi phạm</span>
          </button>
        </div>
      </div>

      {/* SQL migration notice if table not created yet */}
      {tableMissing && (
        <div className="rounded-xl tint-wn border border-wn/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-wn">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Chưa chạy bản vá SQL khởi tạo bảng Kỷ luật & Danh sách Đen trên Supabase</p>
              <p className="opacity-90 mt-0.5">
                Dữ liệu hiện đang lưu tạm trên trình duyệt. Hãy chạy file <code className="font-mono px-1 py-0.5 rounded bg-black/10">{MIGRATION_PATH}</code> trong Supabase SQL Editor để đồng bộ đa thiết bị và bật chốt chặn QR công khai.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(MIGRATION_PATH);
              setCopiedPath(true);
              setTimeout(() => setCopiedPath(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surf border border-wn/40 text-wn text-xs font-semibold shrink-0 cursor-pointer"
          >
            {copiedPath ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedPath ? 'Đã chép đường dẫn SQL' : 'Chép path SQL'}</span>
          </button>
        </div>
      )}

      {/* KPI Summary Strip + Group 1/2/3 & 10-Day Defense Tracking */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="surface-elevated rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-mu uppercase tracking-wider">Tổng hồ sơ vi phạm</p>
          <p className="text-2xl font-extrabold text-tx font-tabular mt-1">{kpis.totalDisciplines}</p>
          <p className="text-xs text-mu mt-1 font-tabular">
            <span className="font-semibold text-dgr">N1: {kpis.g1}</span> ·{' '}
            <span className="font-semibold text-wn">N2: {kpis.g2}</span> ·{' '}
            <span className="font-semibold text-lnk">N3: {kpis.g3}</span>
          </p>
        </div>
        <div className="surface-elevated rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-mu uppercase tracking-wider">Theo dõi & Hạn 10 ngày</p>
          <p className="text-2xl font-extrabold text-wn font-tabular mt-1">{kpis.openCount}</p>
          <div className="text-xs text-mu mt-1 font-tabular flex flex-wrap items-center gap-x-1.5">
            {kpis.overdueDefenseCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('disciplines');
                  setStatusFilter('overdue');
                }}
                className="font-bold text-dgr hover:underline cursor-pointer text-left"
              >
                Quá 10 ngày: {kpis.overdueDefenseCount} hồ sơ →
              </button>
            ) : (
              <span>Chưa quá hạn bào chữa · Buộc rời: {kpis.expulsionCount}</span>
            )}
          </div>
        </div>
        <div className="surface-elevated rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-mu uppercase tracking-wider">Danh sách Đen hiệu lực</p>
          <p className="text-2xl font-extrabold text-dgr font-tabular mt-1">{kpis.activeBlacklist}</p>
          <p className="text-xs text-mu mt-1">Tự động chặn tại QR · Duyệt hồ sơ · Excel</p>
        </div>
        <div className="surface-elevated rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-mu uppercase tracking-wider">Top nhà thầu vi phạm</p>
          {kpis.topContractors.length > 0 ? (
            <div className="mt-1.5 space-y-0.5 text-xs">
              {kpis.topContractors.map(([name, cnt], idx) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setActiveTab('disciplines');
                    setSearchQuery(name);
                  }}
                  className="w-full flex items-center justify-between gap-2 text-left hover:text-lnk transition-colors cursor-pointer"
                  title={`Lọc biên bản của ${name}`}
                >
                  <span className={`truncate ${idx === 0 ? 'font-bold text-tx' : 'text-mu'}`}>
                    {idx + 1}. {name}
                  </span>
                  <span className="font-mono font-bold font-tabular text-tx shrink-0">{cnt}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-mu mt-2">Chưa có thống kê nhà thầu</p>
          )}
        </div>
      </div>

      {/* Tabs + Filter Toolbar */}
      <div className="surface-elevated rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 pt-3.5 pb-3 border-b border-bdr flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <SlidingTabs<SecurityTab>
            layoutId="security-center-tabs"
            compact
            value={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'disciplines', label: 'Sổ Vi phạm & Kỷ luật', count: disciplines.length, icon: FileWarning },
              { id: 'regulations', label: 'Tra cứu Quy định', count: REGULATION_STATS.totalSituations, icon: BookOpen },
              { id: 'blacklist', label: 'Danh sách Đen', count: activeBlacklistList.length, icon: Ban },
              { id: 'ghost', label: 'Quét Công nhân ảo', count: ghostLoaded ? ghostCandidates.length : undefined, icon: Ghost },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            {activeTab !== 'ghost' && activeTab !== 'regulations' && (
              <div className="relative w-full sm:w-60">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên, CCCD, mã lỗi (#100)..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-bg border border-bdr2 rounded-lg text-tx focus:outline-none focus:ring-2 focus:ring-pri2/35"
                />
              </div>
            )}

            {activeTab === 'disciplines' && (
              <>
                <select
                  value={String(ruleGroupFilter)}
                  onChange={e => {
                    const v = e.target.value;
                    setRuleGroupFilter(v === 'all' ? 'all' : (Number(v) as RegulationGroup));
                  }}
                  className="px-2.5 py-1.5 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                >
                  <option value="all">Mọi nhóm QĐ</option>
                  <option value="1">Nhóm 1 (Nghiêm trọng)</option>
                  <option value="2">Nhóm 2 (Lỗi lớn)</option>
                  <option value="3">Nhóm 3 (Lỗi nhỏ)</option>
                </select>
                <select
                  value={severityFilter}
                  onChange={e => setSeverityFilter(e.target.value as 'all' | DisciplineSeverity)}
                  className="px-2.5 py-1.5 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                >
                  <option value="all">Tất cả mức độ</option>
                  <option value="reminder">Nhắc nhở</option>
                  <option value="warning">Cảnh cáo</option>
                  <option value="record">Lập biên bản</option>
                  <option value="expulsion">Buộc rời KTX</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value as 'all' | 'open' | 'resolved' | 'overdue')}
                  className="px-2.5 py-1.5 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                >
                  <option value="all">Mọi trạng thái</option>
                  <option value="open">Đang theo dõi</option>
                  <option value="overdue">Quá hạn bào chữa (&gt;10 ngày)</option>
                  <option value="resolved">Đã xử lý</option>
                </select>
              </>
            )}

            {activeTab === 'blacklist' && (
              <div className="flex items-center gap-1 bg-act p-1 rounded-lg border border-bdr">
                <button
                  type="button"
                  onClick={() => setBlacklistView('active')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                    blacklistView === 'active' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                  }`}
                >
                  Đang chặn ({activeBlacklistList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBlacklistView('all')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                    blacklistView === 'all' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                  }`}
                >
                  Tất cả ({blacklist.length})
                </button>
              </div>
            )}

            {activeTab === 'ghost' && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-mu">Ngưỡng vắng liên tiếp:</span>
                {[2, 3, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setGhostThreshold(n);
                      void runGhostScan(n);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      ghostThreshold === n
                        ? 'bg-pri text-white border-pri'
                        : 'bg-surf text-tx border-bdr2 hover:bg-act'
                    }`}
                  >
                    ≥ {n} phiên
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void runGhostScan(ghostThreshold)}
                  disabled={ghostLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-tx hover:bg-act cursor-pointer"
                >
                  <RefreshCw size={13} className={ghostLoading ? 'animate-spin text-pri2' : ''} />
                  <span>Quét lại</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Tab 1: Disciplines */}
        {activeTab === 'disciplines' && (
          <div className="overflow-x-auto">
            {loading ? (
              <div className="py-16 text-center text-xs text-mu flex flex-col items-center gap-2">
                <RefreshCw size={22} className="animate-spin text-pri2" />
                <span>Đang tải sổ kỷ luật...</span>
              </div>
            ) : filteredDisciplines.length === 0 ? (
              <div className="py-14 text-center space-y-2 px-4">
                <ShieldCheck size={32} className="mx-auto text-ok opacity-80" />
                <p className="text-sm font-bold text-tx">Chưa có biên bản vi phạm nào phù hợp bộ lọc</p>
                <p className="text-xs text-mu">Nhấn &quot;Lập biên bản vi phạm&quot; khi phát sinh sự việc cần ghi nhận kỷ luật.</p>
              </div>
            ) : (
              <>
                {/* Mobile Discipline Cards (< md) */}
                <div className="md:hidden divide-y divide-bdr">
                  {filteredDisciplines.map(rec => {
                    const sev = DISCIPLINE_SEVERITY_META[rec.severity];
                    const cat = DISCIPLINE_CATEGORY_META[rec.category];
                    const meta = extractDisciplineMeta(rec);
                    const effectiveRepeats = countPriorViolationsForRecord(disciplines, rec);
                    const deadline = getDefenseDeadlineInfo(rec);
                    const groupTone =
                      meta.ruleGroup === 1 ? 'text-dgr' : meta.ruleGroup === 2 ? 'text-wn' : 'text-lnk';
                    return (
                      <div key={rec.id} className="p-3.5 space-y-2 bg-surf">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {rec.worker_id ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openWorker360(rec.worker_id!, {
                                    label: rec.ho_va_ten,
                                    sublabel: [rec.day, rec.phong_so ? formatRoomDisplay(rec.phong_so) : ''].filter(Boolean).join(' · ') || rec.don_vi,
                                  })
                                }
                                className="text-sm font-bold text-tx hover:text-lnk hover:underline text-left cursor-pointer"
                                title="Mở hồ sơ 360° công nhân tại chỗ"
                              >
                                {rec.ho_va_ten}
                              </button>
                            ) : (
                              <div className="text-sm font-bold text-tx">{rec.ho_va_ten}</div>
                            )}
                            <div className="text-[11px] text-mu mt-0.5 font-tabular">
                              {rec.incident_date} · {rec.cccd ? `CCCD: ${rec.cccd}` : 'Chưa có CCCD'}
                              {rec.don_vi ? ` · ${rec.don_vi}` : ''}
                            </div>
                            {(rec.day || rec.phong_so) && (
                              rec.ktx && rec.day && rec.phong_so ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const normR = normalizeRoomLabel(rec.phong_so);
                                    openRoom360(rec.ktx, rec.day, normR, {
                                      label: `${rec.day} · ${formatRoomDisplay(rec.phong_so)}`,
                                      sublabel: rec.ktx,
                                    });
                                  }}
                                  className="text-[11px] text-lnk hover:underline mt-0.5 font-medium text-left cursor-pointer"
                                  title="Mở ngăn kéo 360° của phòng này"
                                >
                                  {[rec.ktx, rec.day, formatRoomDisplay(rec.phong_so)].filter(Boolean).join(' · ')}
                                </button>
                              ) : (
                                <div className="text-[11px] text-lnk mt-0.5 font-medium">
                                  {[rec.ktx, rec.day, rec.phong_so ? formatRoomDisplay(rec.phong_so) : ''].filter(Boolean).join(' · ')}
                                </div>
                              )
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <StatusTag tone={sev.tone} size="sm">{sev.label}</StatusTag>
                            {rec.status === 'resolved' ? (
                              <StatusTag tone="teal" size="sm">Đã xử lý</StatusTag>
                            ) : (
                              <StatusTag tone="amber" size="sm">Đang theo dõi</StatusTag>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl bg-act/50 p-2.5 space-y-1 text-xs">
                          {(meta.ruleCode || effectiveRepeats > 0) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-tabular">
                              {meta.ruleGroup && (
                                <span className={`font-bold ${groupTone}`}>Nhóm {meta.ruleGroup}</span>
                              )}
                              {meta.ruleCode && (
                                <span className="font-mono font-semibold text-mu">{meta.ruleCode}</span>
                              )}
                              {effectiveRepeats > 0 && (
                                <span className="font-bold text-dgr">
                                  · Tái phạm (lần {effectiveRepeats + 1})
                                </span>
                              )}
                            </div>
                          )}
                          <div className="font-semibold text-tx">
                            {rec.title}
                            {!meta.ruleCode && (
                              <span className="text-[11px] font-normal text-mu ml-1">
                                ({cat?.shortLabel || rec.category})
                              </span>
                            )}
                          </div>
                          {meta.cleanDescription && <p className="text-mu leading-relaxed">{meta.cleanDescription}</p>}
                          {rec.action_taken && <p className="text-[11px] text-lnk">Xử lý: {rec.action_taken}</p>}
                          {(meta.refusedToSign || meta.witnessName) && (
                            <p className="text-[11px] text-wn">
                              {meta.refusedToSign ? 'Từ chối ký biên bản (N2-STT17)' : 'Làm chứng'}
                              {meta.witnessName ? ` · Làm chứng: ${meta.witnessName}` : ''}
                            </p>
                          )}
                          {deadline && (deadline.isOverdue || deadline.isDueSoon) && (
                            <p className={`text-[11px] font-semibold flex items-center gap-1 ${deadline.isOverdue ? 'text-dgr' : 'text-wn'}`}>
                              <Clock size={11} className="shrink-0" />
                              <span>{deadline.label}</span>
                            </p>
                          )}
                          {meta.evidencePhotos.length > 0 && (
                            <div className="flex items-center gap-1.5 pt-1">
                              {meta.evidencePhotos.map((src, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setPhotoLightbox({ photos: meta.evidencePhotos, index: idx, title: `${rec.ho_va_ten} — ${rec.title}` })}
                                  className="w-11 h-11 rounded-lg overflow-hidden border border-bdr2 shrink-0 cursor-pointer"
                                  title={`Xem ảnh chứng cứ #${idx + 1}`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={src} alt={`Chứng cứ ${idx + 1}`} className="w-full h-full object-cover" />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-bdr">
                          <span className="text-[10px] text-mu truncate">Ghi nhận: {rec.recorded_by}</span>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleCopyZaloReport(rec)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-bdr bg-surf text-lnk text-xs font-semibold cursor-pointer"
                              title="Chép mẫu báo cáo Zalo"
                            >
                              <MessageSquare size={12} />
                              <span>Zalo</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => printDisciplineReportA4(rec, effectiveRepeats)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-bdr bg-surf text-tx text-xs font-semibold cursor-pointer"
                              title="In Biên bản A4"
                            >
                              <Printer size={12} />
                              <span>A4</span>
                            </button>
                            {canManageDisciplineRecord(rec) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditDisciplineModal(rec)}
                                  className="p-1.5 rounded-lg border border-bdr bg-surf text-mu hover:text-tx cursor-pointer"
                                  title="Chỉnh sửa biên bản"
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleDisciplineStatus(rec)}
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-bdr bg-surf text-ok text-xs font-semibold cursor-pointer"
                                >
                                  <CheckCircle2 size={12} />
                                  <span>{rec.status === 'open' ? 'Xong' : 'Mở lại'}</span>
                                </button>
                              </>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(rec)}
                                className="p-1.5 rounded-lg border border-bdr text-dgr hover:bg-dgrbg cursor-pointer"
                                title="Xóa bản ghi"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (md+) */}
                <table className="hidden md:table w-full text-left text-xs">
                <thead className="bg-act text-mu uppercase tracking-wider text-[11px] font-bold border-b border-bdr2">
                  <tr>
                    <th className="px-4 py-3">Ngày</th>
                    <th className="px-4 py-3">Công nhân & Vị trí</th>
                    <th className="px-4 py-3">Quy định & Mức độ</th>
                    <th className="px-4 py-3">Nội dung & Biện pháp</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr">
                  {filteredDisciplines.map(rec => {
                    const sev = DISCIPLINE_SEVERITY_META[rec.severity];
                    const cat = DISCIPLINE_CATEGORY_META[rec.category];
                    const meta = extractDisciplineMeta(rec);
                    const effectiveRepeats = countPriorViolationsForRecord(disciplines, rec);
                    const deadline = getDefenseDeadlineInfo(rec);
                    const groupTone =
                      meta.ruleGroup === 1 ? 'text-dgr' : meta.ruleGroup === 2 ? 'text-wn' : 'text-lnk';
                    return (
                      <tr key={rec.id} className="hover:bg-act/40 transition-colors">
                        <td className="px-4 py-3 font-tabular text-mu whitespace-nowrap">
                          {rec.incident_date}
                        </td>
                        <td className="px-4 py-3">
                          {rec.worker_id ? (
                            <button
                              type="button"
                              onClick={() =>
                                openWorker360(rec.worker_id!, {
                                  label: rec.ho_va_ten,
                                  sublabel: [rec.day, rec.phong_so ? formatRoomDisplay(rec.phong_so) : ''].filter(Boolean).join(' · ') || rec.don_vi,
                                })
                              }
                              className="font-bold text-tx hover:text-lnk hover:underline text-left cursor-pointer"
                              title="Mở hồ sơ 360° công nhân tại chỗ"
                            >
                              {rec.ho_va_ten}
                            </button>
                          ) : (
                            <div className="font-bold text-tx">{rec.ho_va_ten}</div>
                          )}
                          <div className="text-[11px] text-mu mt-0.5 font-tabular">
                            {rec.cccd ? `CCCD: ${rec.cccd}` : 'Chưa có CCCD'}
                            {rec.don_vi ? ` · ${rec.don_vi}` : ''}
                          </div>
                          {(rec.day || rec.phong_so) && (
                            rec.ktx && rec.day && rec.phong_so ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const normR = normalizeRoomLabel(rec.phong_so);
                                  openRoom360(rec.ktx, rec.day, normR, {
                                    label: `${rec.day} · ${formatRoomDisplay(rec.phong_so)}`,
                                    sublabel: rec.ktx,
                                  });
                                }}
                                className="text-[11px] text-lnk hover:underline mt-0.5 text-left cursor-pointer"
                                title="Mở ngăn kéo 360° của phòng này"
                              >
                                {[rec.ktx, rec.day, formatRoomDisplay(rec.phong_so)].filter(Boolean).join(' · ')}
                              </button>
                            ) : (
                              <div className="text-[11px] text-lnk mt-0.5">
                                {[rec.ktx, rec.day, rec.phong_so ? formatRoomDisplay(rec.phong_so) : ''].filter(Boolean).join(' · ')}
                              </div>
                            )
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="space-y-1">
                            <StatusTag tone={sev.tone} size="sm">
                              {sev.label}
                            </StatusTag>
                            {meta.ruleCode ? (
                              <div className="text-[11px] font-tabular">
                                {meta.ruleGroup && (
                                  <span className={`font-bold ${groupTone}`}>Nhóm {meta.ruleGroup} · </span>
                                )}
                                <span className="font-mono text-mu">{meta.ruleCode}</span>
                              </div>
                            ) : (
                              <div className="text-[11px] text-mu">{cat?.shortLabel || rec.category}</div>
                            )}
                            {effectiveRepeats > 0 && (
                              <div className="text-[11px] font-bold text-dgr font-tabular">
                                Tái phạm (lần {effectiveRepeats + 1})
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 max-w-md">
                          <div className="font-semibold text-tx">{rec.title}</div>
                          {meta.cleanDescription && <p className="text-mu mt-0.5 line-clamp-2">{meta.cleanDescription}</p>}
                          {rec.action_taken && (
                            <p className="text-[11px] text-lnk mt-1">Xử lý: {rec.action_taken}</p>
                          )}
                          {(meta.refusedToSign || meta.witnessName) && (
                            <p className="text-[11px] text-wn mt-0.5">
                              {meta.refusedToSign ? 'Từ chối ký biên bản (N2-STT17)' : 'Người làm chứng'}
                              {meta.witnessName ? `: ${meta.witnessName}` : ''}
                            </p>
                          )}
                          {meta.evidencePhotos.length > 0 && (
                            <div className="flex items-center gap-1.5 mt-1.5">
                              {meta.evidencePhotos.map((src, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setPhotoLightbox({ photos: meta.evidencePhotos, index: idx, title: `${rec.ho_va_ten} — ${rec.title}` })}
                                  className="w-9 h-9 rounded-md overflow-hidden border border-bdr2 hover:opacity-90 cursor-pointer shrink-0"
                                  title={`Xem ảnh hiện trường #${idx + 1}`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={src} alt={`Chứng cứ ${idx + 1}`} className="w-full h-full object-cover" />
                                </button>
                              ))}
                              <span className="text-[10.5px] text-mu font-tabular">
                                {meta.evidencePhotos.length} ảnh chứng cứ
                              </span>
                            </div>
                          )}
                          <p className="text-[10px] text-mu mt-1">Ghi nhận bởi: {rec.recorded_by}</p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="space-y-1">
                            {rec.status === 'resolved' ? (
                              <StatusTag tone="teal" size="sm">Đã xử lý</StatusTag>
                            ) : (
                              <StatusTag tone="amber" size="sm">Đang theo dõi</StatusTag>
                            )}
                            {deadline && (
                              <div
                                className={`text-[10.5px] font-tabular ${
                                  deadline.isOverdue
                                    ? 'text-dgr font-bold'
                                    : deadline.isDueSoon
                                    ? 'text-wn font-semibold'
                                    : 'text-mu'
                                }`}
                              >
                                {deadline.isOverdue
                                  ? `Quá hạn 10 ngày (+${deadline.daysElapsed - 10}d)`
                                  : `Hạn bào chữa: ${deadline.daysRemaining}d`}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleCopyZaloReport(rec)}
                              title="Chép mẫu báo cáo Zalo"
                              className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-lnk transition-colors cursor-pointer"
                            >
                              <MessageSquare size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => printDisciplineReportA4(rec, effectiveRepeats)}
                              title="In Biên bản vi phạm A4"
                              className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-tx transition-colors cursor-pointer"
                            >
                              <Printer size={15} />
                            </button>
                            {canManageDisciplineRecord(rec) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditDisciplineModal(rec)}
                                  title="Chỉnh sửa biên bản"
                                  className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-lnk transition-colors cursor-pointer"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleDisciplineStatus(rec)}
                                  title={rec.status === 'open' ? 'Đánh dấu đã xử lý' : 'Mở lại theo dõi'}
                                  className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-ok transition-colors cursor-pointer"
                                >
                                  <CheckCircle2 size={15} />
                                </button>
                              </>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(rec)}
                                title="Xóa bản ghi"
                                className="p-1.5 rounded-lg hover:bg-dgrbg text-mu hover:text-dgr transition-colors cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </>
            )}
          </div>
        )}

        {/* Tab 1B: Internal Regulations Lookup (274 situations) */}
        {activeTab === 'regulations' && (
          <RegulationLookupTab
            initialQuery={regInitialQuery}
            onSelectSituation={sit => applyRegulationSituation(sit, true)}
          />
        )}

        {/* Tab 2: Blacklist */}
        {activeTab === 'blacklist' && (
          <div className="overflow-x-auto">
            <div className="px-4 sm:px-5 py-2.5 bg-act/50 border-b border-bdr text-xs text-mu flex flex-wrap items-center justify-between gap-2">
              <span>
                Chốt chặn tự động đang bảo vệ 3 cửa ngõ: <strong className="text-tx">Form đăng ký QR công khai</strong> · <strong className="text-tx">Duyệt hồ sơ QR</strong> · <strong className="text-tx">Nhập Excel & Thêm công nhân</strong>
              </span>
            </div>
            {filteredBlacklist.length === 0 ? (
              <div className="py-14 text-center space-y-2 px-4">
                <ShieldCheck size={32} className="mx-auto text-ok opacity-80" />
                <p className="text-sm font-bold text-tx">Danh sách Đen đang trống</p>
                <p className="text-xs text-mu">Các số CCCD bị cấm tái nhập KTX sẽ hiển thị tại đây và được tự động khóa trên toàn hệ thống.</p>
              </div>
            ) : (
              <>
                {/* Mobile Blacklist Cards (< md) */}
                <div className="md:hidden divide-y divide-bdr">
                  {filteredBlacklist.map(item => {
                    const effective = isBlacklistRecordEffective(item);
                    return (
                      <div key={item.id} className={`p-3.5 space-y-2 bg-surf ${!effective ? 'opacity-65' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-tx">{item.ho_va_ten}</div>
                            <div className="text-[11px] text-mu mt-0.5">{item.don_vi || 'Chưa rõ nhà thầu'}</div>
                            <div className="text-xs font-mono font-bold text-dgr font-tabular mt-1">
                              CCCD: {item.cccd}
                              {item.ma_nv && <span className="text-mu font-normal ml-1.5">· MN: {item.ma_nv}</span>}
                            </div>
                          </div>
                          <div className="shrink-0">
                            {effective ? (
                              <StatusTag tone="rose" size="sm" icon={Ban}>
                                {item.severity === 'permanent' ? 'Vĩnh viễn' : `Đến ${item.banned_until}`}
                              </StatusTag>
                            ) : (
                              <StatusTag tone="slate" size="sm">Đã gỡ</StatusTag>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl bg-act/50 p-2.5 text-xs space-y-1">
                          <div className="font-medium text-tx">{item.reason}</div>
                          <div className="text-[11px] text-mu">
                            Đưa vào: {item.banned_by} · {new Date(item.created_at).toLocaleDateString('vi-VN')}
                          </div>
                          {item.revoked_by && (
                            <div className="text-[11px] text-ok">
                              Đã gỡ bởi {item.revoked_by}: {item.revoke_note || '—'}
                            </div>
                          )}
                        </div>

                        {effective && isAdmin && (
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeTarget(item);
                                setRevokeNote('');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surf border border-bdr2 text-tx hover:bg-act text-xs font-semibold cursor-pointer"
                            >
                              <Undo2 size={12} />
                              <span>Gỡ lệnh cấm</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (md+) */}
                <table className="hidden md:table w-full text-left text-xs">
                <thead className="bg-act text-mu uppercase tracking-wider text-[11px] font-bold border-b border-bdr2">
                  <tr>
                    <th className="px-4 py-3">Đối tượng bị hạn chế</th>
                    <th className="px-4 py-3">CCCD / Mã NV</th>
                    <th className="px-4 py-3">Lý do cấm tái nhập</th>
                    <th className="px-4 py-3">Hiệu lực</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr">
                  {filteredBlacklist.map(item => {
                    const effective = isBlacklistRecordEffective(item);
                    return (
                      <tr key={item.id} className={`hover:bg-act/40 transition-colors ${!effective ? 'opacity-60' : ''}`}>
                        <td className="px-4 py-3">
                          <div className="font-bold text-tx">{item.ho_va_ten}</div>
                          <div className="text-[11px] text-mu mt-0.5">{item.don_vi || 'Chưa rõ nhà thầu'}</div>
                        </td>
                        <td className="px-4 py-3 font-mono font-tabular whitespace-nowrap">
                          <div className="font-bold text-dgr">{item.cccd}</div>
                          {item.ma_nv && <div className="text-[11px] text-mu">MN: {item.ma_nv}</div>}
                        </td>
                        <td className="px-4 py-3 max-w-md">
                          <div className="text-tx font-medium">{item.reason}</div>
                          <div className="text-[11px] text-mu mt-0.5">
                            Đưa vào bởi: {item.banned_by} · {new Date(item.created_at).toLocaleDateString('vi-VN')}
                          </div>
                          {item.revoked_by && (
                            <div className="text-[11px] text-ok mt-0.5">
                              Đã gỡ bởi {item.revoked_by}: {item.revoke_note || '—'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {effective ? (
                            <StatusTag tone="rose" size="sm" icon={Ban}>
                              {item.severity === 'permanent' ? 'Cấm vĩnh viễn' : `Đến ${item.banned_until}`}
                            </StatusTag>
                          ) : (
                            <StatusTag tone="slate" size="sm">Đã gỡ / Hết hạn</StatusTag>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {effective && isAdmin ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeTarget(item);
                                setRevokeNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-tx hover:bg-act text-[11px] font-semibold cursor-pointer"
                            >
                              <Undo2 size={12} />
                              <span>Gỡ lệnh cấm</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-mu">{effective ? 'Chỉ Admin gỡ' : '—'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </>
            )}
          </div>
        )}

        {/* Tab 3: Ghost Worker Detector */}
        {activeTab === 'ghost' && (
          <div className="overflow-x-auto">
            <div className="px-4 sm:px-5 py-2.5 bg-act/50 border-b border-bdr text-xs text-mu flex flex-wrap items-center justify-between gap-2">
              <span>
                Đối chiếu danh sách đang lưu trú với <strong className="text-tx font-tabular">{ghostMeta.sessionsAnalyzed}</strong> phiên điểm danh gần nhất
                {ghostMeta.latestSessionDate ? ` (gần nhất: ${ghostMeta.latestSessionDate})` : ''}.
              </span>
              <Link href="/qr-portal" className="text-lnk font-semibold hover:underline inline-flex items-center gap-1">
                <span>Mở quản lý phiên điểm danh</span>
                <ExternalLink size={12} />
              </Link>
            </div>
            {ghostLoading ? (
              <div className="py-16 text-center text-xs text-mu flex flex-col items-center gap-2">
                <RefreshCw size={22} className="animate-spin text-pri2" />
                <span>Đang đối chiếu lịch sử điểm danh với sơ đồ giường...</span>
              </div>
            ) : ghostMeta.sessionsAnalyzed === 0 ? (
              <div className="py-14 text-center space-y-2 px-4">
                <Ghost size={32} className="mx-auto text-mu opacity-60" />
                <p className="text-sm font-bold text-tx">Chưa có dữ liệu phiên điểm danh để đối chiếu</p>
                <p className="text-xs text-mu max-w-md mx-auto">
                  Khi Ban Quản Lý mở các phiên điểm danh QR trong mục QR Portal, hệ thống sẽ tự động đối chiếu để phát hiện công nhân vắng mặt dài ngày chiếm giường trống.
                </p>
              </div>
            ) : ghostCandidates.length === 0 ? (
              <div className="py-14 text-center space-y-2 px-4">
                <ShieldCheck size={32} className="mx-auto text-ok opacity-80" />
                <p className="text-sm font-bold text-tx">Không phát hiện công nhân vắng liên tiếp ≥ {ghostThreshold} phiên</p>
                <p className="text-xs text-mu">Quân số hiện diện đang khớp tốt với các phiên điểm danh gần đây.</p>
              </div>
            ) : (
              <>
                {/* Mobile Ghost Worker Cards (< md) */}
                <div className="md:hidden divide-y divide-bdr">
                  {ghostCandidates.map(cand => (
                    <div key={cand.worker.id} className="p-3.5 space-y-2 bg-surf">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-tx">{cand.worker.hoVaTen}</div>
                          <div className="text-[11px] text-mu font-tabular mt-0.5">
                            {cand.worker.maNV || '—'} · {cand.worker.soDienThoai || 'Chưa có SĐT'}
                          </div>
                          {cand.worker.donVi && (
                            <div className="text-[11px] text-mu truncate mt-0.5">{cand.worker.donVi}</div>
                          )}
                        </div>
                        <StatusTag tone={cand.riskLevel === 'high' ? 'rose' : 'amber'} size="sm">
                          Vắng {cand.consecutiveMissed} phiên
                        </StatusTag>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] bg-act/50 rounded-xl p-2.5 font-tabular">
                        <div>
                          <div className="text-mu text-[10px]">Vị trí giữ giường</div>
                          <div className="font-bold text-tx mt-0.5">
                            {cand.worker.day} · {formatRoomDisplay(cand.worker.phongSo)}
                            {cand.worker.giuong ? ` · G${cand.worker.giuong}` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-mu text-[10px]">Tổng vắng / Lần cuối</div>
                          <div className="font-bold text-tx mt-0.5">{cand.missedCount}/{cand.totalSessionsInScope} phiên</div>
                          <div className="text-mu truncate">{cand.lastPresentDate || 'Chưa điểm danh'}</div>
                        </div>
                      </div>

                      <div className="flex justify-end pt-1">
                        <Link
                          href={`/worker-management?search=${encodeURIComponent(cand.worker.maNV || cand.worker.hoVaTen)}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surf border border-bdr2 text-lnk hover:bg-act text-xs font-semibold"
                        >
                          <span>Rà soát hồ sơ</span>
                          <ExternalLink size={12} />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (md+) */}
                <table className="hidden md:table w-full text-left text-xs">
                <thead className="bg-act text-mu uppercase tracking-wider text-[11px] font-bold border-b border-bdr2">
                  <tr>
                    <th className="px-4 py-3">Công nhân</th>
                    <th className="px-4 py-3">Đơn vị / Nhà thầu</th>
                    <th className="px-4 py-3">Vị trí đang giữ giường</th>
                    <th className="px-4 py-3 text-right">Vắng liên tiếp</th>
                    <th className="px-4 py-3 text-right">Tổng phiên vắng</th>
                    <th className="px-4 py-3">Lần thấy gần nhất</th>
                    <th className="px-4 py-3 text-right">Kiểm tra</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr">
                  {ghostCandidates.map(cand => (
                    <tr key={cand.worker.id} className="hover:bg-act/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold text-tx">{cand.worker.hoVaTen}</div>
                        <div className="text-[11px] text-mu font-tabular">
                          {cand.worker.maNV || '—'} · {cand.worker.soDienThoai || 'Chưa có SĐT'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-tx">{cand.worker.donVi || '—'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-semibold text-tx">
                          {cand.worker.day} · {formatRoomDisplay(cand.worker.phongSo)}
                        </span>
                        {cand.worker.giuong && <span className="text-mu ml-1">· G{cand.worker.giuong}</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-tabular">
                        <StatusTag tone={cand.riskLevel === 'high' ? 'rose' : 'amber'} size="sm">
                          {cand.consecutiveMissed} phiên
                        </StatusTag>
                      </td>
                      <td className="px-4 py-3 text-right font-tabular font-semibold text-tx">
                        {cand.missedCount}/{cand.totalSessionsInScope}
                      </td>
                      <td className="px-4 py-3 text-mu font-tabular whitespace-nowrap">
                        {cand.lastPresentDate || 'Chưa từng điểm danh'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Link
                          href={`/worker-management?search=${encodeURIComponent(cand.worker.maNV || cand.worker.hoVaTen)}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-lnk hover:bg-act text-[11px] font-semibold"
                        >
                          <span>Rà soát hồ sơ</span>
                          <ExternalLink size={11} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>
            )}
          </div>
        )}
      </div>

      {/* Modal: Create Discipline Record */}
      {showDisciplineModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm overflow-y-auto">
          <div className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden sm:my-auto sheet-enter-bottom">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-bdr2" />
            </div>
            <div className="px-5 py-3.5 sm:py-4 border-b border-bdr flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-tx">
                  {editingRecord ? 'Chỉnh sửa biên bản Vi phạm & Kỷ luật' : 'Lập biên bản Vi phạm & Kỷ luật KTX'}
                </h2>
                <p className="text-xs text-mu mt-0.5">
                  {editingRecord
                    ? 'Bổ sung diễn biến, người làm chứng, ảnh hiện trường hoặc quyết định xử lý cuối cùng'
                    : 'Chọn nhanh công nhân đang ở hoặc nhập trực tiếp thông tin'}
                </p>
              </div>
              <button type="button" onClick={closeDisciplineModal} className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveDiscipline} className="p-5 space-y-3.5 overflow-y-auto flex-1">
              {!editingRecord && hasDiscDraft && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
                  <div className="flex items-center gap-2 text-amber-500 font-semibold min-w-0">
                    <Undo2 size={14} className="shrink-0" />
                    <span className="truncate">
                      Phát hiện bản nháp biên bản chưa lưu ({formatDraftAgeVN(discDraftSavedAt)})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const draft = consumeDiscDraft();
                        if (!draft) return;
                        setDiscForm(prev => ({ ...prev, ...draft }));
                        setClassificationMode(
                          draft.rule_code ? 'regulation' : draft.category && draft.category !== 'other' ? 'quick_ktx' : 'regulation'
                        );
                        toast.success('Đã khôi phục bản nháp biên bản vi phạm.');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-bold hover:opacity-90 cursor-pointer"
                    >
                      Khôi phục
                    </button>
                    <button
                      type="button"
                      onClick={clearDiscDraft}
                      className="px-2 py-1 rounded-lg bg-act text-mu hover:text-tx font-semibold cursor-pointer"
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              )}
              {/* Quick Worker Picker */}
              <div className="relative">
                <label className="block text-xs font-semibold text-mu mb-1">Tìm nhanh công nhân đang ở KTX (tự điền thông tin)</label>
                <input
                  type="text"
                  value={workerPickerQuery}
                  onChange={e => setWorkerPickerQuery(e.target.value)}
                  placeholder="Gõ tên, Mã NV, CCCD hoặc số phòng..."
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx focus:outline-none focus:ring-2 focus:ring-pri2/40"
                />
                {workerPickerMatches.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl bg-surf border border-bdr2 shadow-xl overflow-hidden">
                    {workerPickerMatches.map(w => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => pickWorkerForDiscipline(w)}
                        className="w-full px-3 py-2 text-left text-xs hover:bg-act flex items-center justify-between gap-2 border-b border-bdr last:border-b-0 cursor-pointer"
                      >
                        <div>
                          <span className="font-bold text-tx">{w.hoVaTen}</span>
                          <span className="text-mu ml-2">{w.donVi || '—'}</span>
                        </div>
                        <span className="text-[11px] font-tabular text-lnk shrink-0">
                          {w.day} · {formatRoomDisplay(w.phongSo)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Họ và tên *</label>
                  <input
                    required
                    value={discForm.ho_va_ten}
                    onChange={e => setDiscForm(f => ({ ...f, ho_va_ten: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                    placeholder="Nguyễn Văn A"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Số CCCD</label>
                  <input
                    value={discForm.cccd}
                    onChange={e => setDiscForm(f => ({ ...f, cccd: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx font-mono"
                    placeholder="12 chữ số"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Đơn vị / Nhà thầu</label>
                  <input
                    value={discForm.don_vi}
                    onChange={e => setDiscForm(f => ({ ...f, don_vi: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Ngày xảy ra</label>
                  <input
                    type="date"
                    value={discForm.incident_date}
                    onChange={e => setDiscForm(f => ({ ...f, incident_date: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  />
                </div>
              </div>

              {/* Unified Classification Block: Either Official 274 NBC Rules OR Quick KTX Category (never duplicated) */}
              <div className="rounded-xl bg-bg/70 border border-bdr2 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-tx flex items-center gap-1.5">
                    <Scale size={13} className="text-lnk shrink-0" />
                    <span>Căn cứ &amp; Phân loại vi phạm</span>
                  </label>
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-surf border border-bdr2 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setClassificationMode('regulation')}
                      className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                        classificationMode === 'regulation'
                          ? 'bg-pri text-white'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      Quy định NBC (274)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClassificationMode('quick_ktx');
                        setRulePickerQuery('');
                        setDiscForm(f => ({
                          ...f,
                          rule_code: '',
                          rule_group: null,
                          rule_article_id: '',
                          rule_title: '',
                        }));
                      }}
                      className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                        classificationMode === 'quick_ktx'
                          ? 'bg-pri text-white'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      Lỗi KTX nhanh
                    </button>
                  </div>
                </div>

                {classificationMode === 'regulation' ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-mu">
                        Tra theo hành vi để tự áp đúng khung xử lý &amp; nhóm thống kê
                      </span>
                      <label className="flex items-center gap-1.5 text-[11px] text-mu cursor-pointer select-none shrink-0">
                        <input
                          type="checkbox"
                          checked={rulePickerKtxOnly}
                          onChange={e => setRulePickerKtxOnly(e.target.checked)}
                          className="rounded"
                        />
                        <span>Ưu tiên lỗi KTX</span>
                      </label>
                    </div>

                    <div className="relative">
                      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
                      <input
                        type="text"
                        value={rulePickerQuery}
                        onChange={e => setRulePickerQuery(e.target.value)}
                        placeholder="Gõ hành vi hoặc số tình huống (VD: nấu ăn, rượu bia, đánh nhau, #50, người nhà)..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-surf border border-bdr2 rounded-lg text-tx focus:outline-none focus:ring-2 focus:ring-pri2/40"
                      />
                      {rulePickerMatches.length > 0 && (
                        <div className="absolute z-30 left-0 right-0 mt-1 rounded-xl bg-surf border border-bdr2 shadow-xl max-h-60 overflow-y-auto divide-y divide-bdr">
                          {rulePickerMatches.map(sit => {
                            const grpColor =
                              sit.article.group === 1
                                ? 'text-dgr'
                                : sit.article.group === 2
                                ? 'text-wn'
                                : 'text-lnk';
                            return (
                              <button
                                key={sit.code}
                                type="button"
                                onClick={() => applyRegulationSituation(sit, false)}
                                className="w-full px-3 py-2 text-left text-xs hover:bg-act transition-colors cursor-pointer space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`text-[11px] font-bold font-tabular ${grpColor}`}>
                                    Nhóm {sit.article.group} · STT {sit.article.stt} · #{sit.situation.num}
                                  </span>
                                  <span className="text-[10.5px] text-mu truncate">{sit.article.title}</span>
                                </div>
                                <p className="text-tx leading-snug line-clamp-2">{sit.situation.text}</p>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {selectedRegulationArticle && (
                      <div className="rounded-lg bg-surf border border-bdr p-2.5 space-y-1.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-tabular">
                              <span
                                className={`font-extrabold ${
                                  selectedRegulationArticle.group === 1
                                    ? 'text-dgr'
                                    : selectedRegulationArticle.group === 2
                                    ? 'text-wn'
                                    : 'text-lnk'
                                }`}
                              >
                                {REGULATION_GROUP_META[selectedRegulationArticle.group].shortName}
                              </span>
                              <span className="text-mu">·</span>
                              <span className="font-mono font-semibold text-tx">{discForm.rule_code}</span>
                              <span className="text-mu">·</span>
                              <span className="font-semibold text-tx">{selectedRegulationArticle.title}</span>
                            </div>
                            {selectedRegulationSit && (
                              <p className="text-[11.5px] text-mu mt-1 leading-relaxed">
                                {selectedRegulationSit.situation.text}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setDiscForm(f => ({
                                ...f,
                                rule_code: '',
                                rule_group: null,
                                rule_article_id: '',
                                rule_title: '',
                                category: 'other',
                              }))
                            }
                            className="p-1 rounded-md text-mu hover:text-tx hover:bg-act cursor-pointer shrink-0"
                            title="Bỏ chọn điều khoản"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        {selectedRegulationArticle.notes.length > 0 && (
                          <div className="pt-1.5 border-t border-bdr text-[11px] text-wn space-y-0.5">
                            <p className="font-bold flex items-center gap-1">
                              <AlertCircle size={11} />
                              <span>Lưu ý phân ranh:</span>
                            </p>
                            {selectedRegulationArticle.notes.map((n, i) => (
                              <p key={i} className="text-tx/85 leading-snug">
                                • {n}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-mu">
                      Dùng khi ghi nhận nhanh lỗi sinh hoạt tại KTX chưa cần gắn mã tình huống Quy định Nội bộ chung.
                    </p>
                    <select
                      value={discForm.category}
                      onChange={e => setDiscForm(f => ({ ...f, category: e.target.value as DisciplineCategory }))}
                      className="w-full px-3 py-2 text-xs bg-surf border border-bdr2 rounded-lg text-tx"
                    >
                      {Object.entries(DISCIPLINE_CATEGORY_META).map(([k, v]) => (
                        <option key={k} value={k}>{v.label}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Automatic Repeat-Offender Detection & Escalation Alert */}
              {liveRepeatAnalysis.isRepeat && (
                <div
                  className={`rounded-xl p-3 space-y-2 border text-xs ${
                    liveRepeatAnalysis.escalationLevel === 'critical'
                      ? 'tint-dgr border-dgr/40'
                      : 'tint-wn border-wn/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`flex items-start gap-2 font-bold ${
                        liveRepeatAnalysis.escalationLevel === 'critical' ? 'text-dgr' : 'text-wn'
                      }`}
                    >
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <span>{liveRepeatAnalysis.escalationHeadline}</span>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px] text-tx/90">
                    {liveRepeatAnalysis.priorRecords.slice(0, 3).map(pr => {
                      const pm = extractDisciplineMeta(pr);
                      return (
                        <div key={pr.id} className="flex items-center justify-between gap-2 font-tabular">
                          <span className="truncate">
                            • {pr.incident_date}: <strong>{pr.title}</strong>
                            {pm.ruleCode ? ` (${pm.ruleCode})` : ''}
                          </span>
                          <span className="text-mu shrink-0">
                            {DISCIPLINE_SEVERITY_META[pr.severity]?.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-1.5 border-t border-current/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <p className="text-[11px] text-tx">
                      <strong>Khung tăng nặng gợi ý:</strong> {liveRepeatAnalysis.suggestedPenalty}
                    </p>
                    <button
                      type="button"
                      onClick={handleApplyEscalation}
                      className="px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-tx text-[11px] font-bold hover:bg-act cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      Áp dụng khung tăng nặng
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-mu mb-1">
                  Mức độ kỷ luật
                  {selectedRegulationArticle && (
                    <span className="font-normal text-[11px] text-lnk ml-1.5">
                      (tự đề xuất theo {REGULATION_GROUP_META[selectedRegulationArticle.group].shortName})
                    </span>
                  )}
                </label>
                <select
                  value={discForm.severity}
                  onChange={e => {
                    const nextSev = e.target.value as DisciplineSeverity;
                    setDiscForm(f => ({
                      ...f,
                      severity: nextSev,
                      alsoBlacklist: nextSev === 'expulsion' ? true : f.alsoBlacklist,
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                >
                  <option value="reminder">Nhắc nhở</option>
                  <option value="warning">Cảnh cáo</option>
                  <option value="record">Lập biên bản</option>
                  <option value="expulsion">Buộc rời KTX (Nghiêm trọng)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Tóm tắt sự việc *</label>
                <input
                  required
                  value={discForm.title}
                  onChange={e => setDiscForm(f => ({ ...f, title: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  placeholder="VD: Nấu ăn bằng bếp gas mini trong phòng 104..."
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Diễn biến chi tiết</label>
                <textarea
                  rows={2}
                  value={discForm.description}
                  onChange={e => setDiscForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Biện pháp xử lý / Đề xuất chế tài</label>
                <input
                  value={discForm.action_taken}
                  onChange={e => setDiscForm(f => ({ ...f, action_taken: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  placeholder="VD: Thu giữ thiết bị, thông báo Tổ trưởng ký cam kết..."
                />
              </div>

              {/* Witness & Refusal-to-sign procedural tracking (Nhóm 2 - STT 17) */}
              <div className="rounded-xl bg-bg/70 border border-bdr p-3 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div>
                    <label className="block text-xs font-semibold text-mu mb-1">Người làm chứng / Tổ trưởng</label>
                    <input
                      value={discForm.witness_name}
                      onChange={e => setDiscForm(f => ({ ...f, witness_name: e.target.value }))}
                      className="w-full px-3 py-1.5 text-xs bg-surf border border-bdr2 rounded-lg text-tx"
                      placeholder="Họ tên người chứng kiến (nếu có)"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-xs font-semibold text-tx cursor-pointer pt-1 sm:pt-4">
                    <input
                      type="checkbox"
                      checked={discForm.refused_to_sign}
                      onChange={e => setDiscForm(f => ({ ...f, refused_to_sign: e.target.checked }))}
                      className="rounded mt-0.5"
                    />
                    <span className="leading-snug">
                      Công nhân từ chối ký biên bản{' '}
                      <span className="text-mu font-normal">(mời làm chứng theo N2-STT17)</span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Evidence Photos Upload (max 3 compressed photos, printed on A4) */}
              <div className="rounded-xl bg-bg/70 border border-bdr p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-tx flex items-center gap-1.5">
                    <Camera size={13} className="text-lnk" />
                    <span>Ảnh hiện trường / Bằng chứng ({discForm.evidence_photos.length}/3)</span>
                  </label>
                  {discForm.evidence_photos.length < 3 && (
                    <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-[11px] font-semibold text-tx hover:bg-act cursor-pointer">
                      <Plus size={12} />
                      <span>{uploadingPhoto ? 'Đang nén ảnh...' : 'Thêm ảnh'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        disabled={uploadingPhoto}
                        onChange={handleUploadEvidencePhotos}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
                {discForm.evidence_photos.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {discForm.evidence_photos.map((src, idx) => (
                      <div key={idx} className="relative rounded-lg overflow-hidden border border-bdr2 bg-surf aspect-[4/3]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`Ảnh chứng cứ ${idx + 1}`} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setDiscForm(prev => ({
                              ...prev,
                              evidence_photos: prev.evidence_photos.filter((_, i) => i !== idx),
                            }))
                          }
                          className="absolute top-1 right-1 p-1 rounded-md bg-black/70 text-white hover:bg-dgr cursor-pointer"
                          title="Gỡ ảnh"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-mu">
                    Đính kèm ảnh chụp hiện trường (bếp nấu ăn, rượu bia, tài sản hư hỏng…) để lưu hồ sơ và in kèm trên biên bản A4.
                  </p>
                )}
              </div>

              {/* Direct Blacklist escalation option (Admin only when creating new record) */}
              {!editingRecord && (
                isAdmin ? (
                  <div className="p-3 rounded-xl tint-dgr border border-dgr/35 space-y-2">
                    <label className="flex items-center gap-2 text-xs font-bold text-dgr cursor-pointer">
                      <input
                        type="checkbox"
                        checked={discForm.alsoBlacklist}
                        onChange={e => setDiscForm(f => ({ ...f, alsoBlacklist: e.target.checked }))}
                        className="rounded"
                      />
                      <span>Đồng thời đưa CCCD này vào Danh sách Đen (cấm tái nhập KTX)</span>
                    </label>
                    {discForm.alsoBlacklist && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <select
                          value={discForm.blacklistSeverity}
                          onChange={e => setDiscForm(f => ({ ...f, blacklistSeverity: e.target.value as 'permanent' | 'temporary' }))}
                          className="px-2.5 py-1.5 text-xs bg-surf border border-dgr/40 rounded-lg text-tx"
                        >
                          <option value="permanent">Cấm vĩnh viễn</option>
                          <option value="temporary">Cấm có thời hạn</option>
                        </select>
                        {discForm.blacklistSeverity === 'temporary' && (
                          <input
                            type="date"
                            value={discForm.banned_until}
                            onChange={e => setDiscForm(f => ({ ...f, banned_until: e.target.value }))}
                            className="px-2.5 py-1.5 text-xs bg-surf border border-dgr/40 rounded-lg text-tx"
                          />
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="px-3 py-2 rounded-xl bg-act/60 border border-bdr text-[11px] text-mu flex items-center gap-2">
                    <Ban size={13} className="text-dgr shrink-0" />
                    <span>
                      Nếu vụ việc nghiêm trọng cần cấm tái nhập KTX, hãy báo Quản trị viên để kích hoạt chốt chặn Danh sách Đen.
                    </span>
                  </div>
                )
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-bdr">
                <button type="button" onClick={closeDisciplineModal} className="btn-secondary text-xs">
                  Hủy
                </button>
                <button type="submit" disabled={submitting || uploadingPhoto} className="btn-primary text-xs">
                  {submitting ? 'Đang lưu...' : editingRecord ? 'Lưu thay đổi' : 'Lưu biên bản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Direct Blacklist (Admin only) */}
      {isAdmin && showBlacklistModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
          <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-bdr flex items-center justify-between">
              <h2 className="text-base font-bold text-dgr flex items-center gap-2">
                <Ban size={17} /> Thêm vào Danh sách Đen
              </h2>
              <button type="button" onClick={() => setShowBlacklistModal(false)} className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveBlacklist} className="p-5 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Họ và tên *</label>
                <input
                  required
                  value={blForm.ho_va_ten}
                  onChange={e => setBlForm(f => ({ ...f, ho_va_ten: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Số CCCD *</label>
                  <input
                    required
                    value={blForm.cccd}
                    onChange={e => setBlForm(f => ({ ...f, cccd: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx font-mono"
                    placeholder="12 chữ số"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Mã NV (nếu có)</label>
                  <input
                    value={blForm.ma_nv}
                    onChange={e => setBlForm(f => ({ ...f, ma_nv: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Đơn vị / Nhà thầu</label>
                <input
                  value={blForm.don_vi}
                  onChange={e => setBlForm(f => ({ ...f, don_vi: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-mu mb-1">Mức độ cấm</label>
                  <select
                    value={blForm.severity}
                    onChange={e => setBlForm(f => ({ ...f, severity: e.target.value as 'permanent' | 'temporary' }))}
                    className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  >
                    <option value="permanent">Vĩnh viễn</option>
                    <option value="temporary">Có thời hạn</option>
                  </select>
                </div>
                {blForm.severity === 'temporary' && (
                  <div>
                    <label className="block text-xs font-semibold text-mu mb-1">Cấm đến ngày</label>
                    <input
                      type="date"
                      required
                      value={blForm.banned_until}
                      onChange={e => setBlForm(f => ({ ...f, banned_until: e.target.value }))}
                      className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-mu mb-1">Lý do cấm tái nhập KTX *</label>
                <textarea
                  required
                  rows={2}
                  value={blForm.reason}
                  onChange={e => setBlForm(f => ({ ...f, reason: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
                  placeholder="Ghi rõ lý do để hiển thị cảnh báo cho cán bộ trực..."
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-bdr">
                <button type="button" onClick={() => setShowBlacklistModal(false)} className="btn-secondary text-xs">Hủy</button>
                <button type="submit" disabled={submitting} className="px-4 py-2 rounded-xl bg-dgr text-white text-xs font-bold hover:opacity-90 cursor-pointer">
                  {submitting ? 'Đang khóa...' : 'Kích hoạt chốt chặn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Revoke Blacklist */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
          <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-md p-5 space-y-4">
            <h3 className="text-base font-bold text-tx">Gỡ lệnh cấm Danh sách Đen</h3>
            <p className="text-xs text-mu leading-relaxed">
              Xác nhận cho phép <strong className="text-tx">{revokeTarget.ho_va_ten}</strong> (CCCD: <code className="font-mono">{revokeTarget.cccd}</code>) được đăng ký lưu trú trở lại?
            </p>
            <div>
              <label className="block text-xs font-semibold text-mu mb-1">Lý do gỡ bỏ</label>
              <input
                value={revokeNote}
                onChange={e => setRevokeNote(e.target.value)}
                placeholder="VD: Đã hết thời hạn kỷ luật, nhà thầu bảo lãnh..."
                className="w-full px-3 py-2 text-xs bg-bg border border-bdr2 rounded-lg text-tx"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevokeTarget(null)} className="btn-secondary text-xs">Hủy</button>
              <button type="button" onClick={handleConfirmRevoke} disabled={submitting} className="btn-primary text-xs">
                {submitting ? 'Đang xử lý...' : 'Xác nhận gỡ lệnh'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Discipline Record */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
          <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center gap-2 text-dgr">
              <AlertTriangle size={18} />
              <h3 className="text-base font-bold">Xác nhận xóa biên bản vi phạm</h3>
            </div>
            <p className="text-xs text-mu leading-relaxed">
              Bạn chắc chắn muốn xóa vĩnh viễn biên bản ngày <strong className="text-tx font-tabular">{deleteTarget.incident_date}</strong> của{' '}
              <strong className="text-tx">{deleteTarget.ho_va_ten}</strong>?
            </p>
            <div className="rounded-xl bg-bg border border-bdr p-3 text-xs text-tx">
              <p className="font-semibold">{deleteTarget.title}</p>
              {deleteTarget.don_vi && <p className="text-[11px] text-mu mt-0.5">Đơn vị: {deleteTarget.don_vi}</p>}
            </div>
            <p className="text-[11px] text-wn">
              Thao tác này sẽ được ghi nhận vào Nhật ký hệ thống (Audit Log) và không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="btn-secondary text-xs">
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteDiscipline}
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-dgr text-white text-xs font-bold hover:opacity-90 cursor-pointer"
              >
                {submitting ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Evidence Photo Lightbox */}
      {photoLightbox && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <div className="max-w-2xl w-full space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 text-white">
              <p className="text-xs font-semibold truncate">{photoLightbox.title}</p>
              <button
                type="button"
                onClick={() => setPhotoLightbox(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rounded-2xl overflow-hidden bg-black border border-white/15">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoLightbox.photos[photoLightbox.index]}
                alt="Ảnh hiện trường"
                className="w-full max-h-[72vh] object-contain mx-auto"
              />
            </div>
            {photoLightbox.photos.length > 1 && (
              <div className="flex items-center justify-center gap-2">
                {photoLightbox.photos.map((src, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setPhotoLightbox(prev => (prev ? { ...prev, index: idx } : null))}
                    className={`w-14 h-14 rounded-lg overflow-hidden border-2 cursor-pointer ${
                      idx === photoLightbox.index ? 'border-white' : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Thumb ${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
