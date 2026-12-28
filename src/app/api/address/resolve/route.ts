import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { analyzeVietnameseAddress, VN_PROVINCES_34 } from '@/lib/vnAddress2025';
import { createClient as createServerSupabase } from '@/lib/supabase/server';

export const runtime = 'nodejs';

interface ResolveRequestItem {
  id: string;
  address: string;
}

export interface ResolvedAddressItem {
  id: string;
  originalAddress: string;
  oldProvince: string;
  newProvince: string;
  newWard: string;
  newAddress: string;
  confidence: 'high' | 'medium' | 'low';
  note: string;
  sourceType: 'ai_grounded' | 'ai_batch';
  sources?: Array<{ title: string; uri: string }>;
}

const MAX_BATCH_SIZE = 15;
const MAX_ADDRESS_LENGTH = 320;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQ = 20;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 300;

const _rateBuckets = new Map<string, number[]>();
const _addressCache = new Map<string, { at: number; result: ResolvedAddressItem }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const prev = _rateBuckets.get(key) || [];
  const active = prev.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
  if (active.length >= RATE_LIMIT_MAX_REQ) {
    _rateBuckets.set(key, active);
    return false;
  }
  active.push(now);
  _rateBuckets.set(key, active);
  return true;
}

function getCachedAddress(addr: string): ResolvedAddressItem | null {
  const key = addr.trim().toLowerCase();
  const hit = _addressCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    _addressCache.delete(key);
    return null;
  }
  return hit.result;
}

function setCachedAddress(addr: string, result: ResolvedAddressItem): void {
  const key = addr.trim().toLowerCase();
  if (_addressCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = _addressCache.keys().next().value;
    if (oldestKey) _addressCache.delete(oldestKey);
  }
  _addressCache.set(key, { at: Date.now(), result });
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = (rawText || '').trim();
  if (!cleaned) return null;
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeConfidence(val: unknown): 'high' | 'medium' | 'low' {
  const s = String(val || '').toLowerCase().trim();
  if (s === 'high' || s === 'cao') return 'high';
  if (s === 'medium' || s === 'trung_binh' || s === 'trung bình') return 'medium';
  return 'low';
}

export async function POST(req: NextRequest) {
  try {
    // ── Auth & staff gate: require valid internal staff Supabase session ──
    const supabase = await createServerSupabase();
    const { data: authData, error: authErr } = await supabase.auth.getUser();
    const userId = authData?.user?.id;
    if (authErr || !userId) {
      return NextResponse.json(
        { ok: false, code: 'UNAUTHORIZED', error: 'Vui lòng đăng nhập để sử dụng tra cứu địa chỉ AI.' },
        { status: 401 }
      );
    }

    let isStaff = false;
    const { data: staffRpc, error: staffRpcErr } = await supabase.rpc('is_internal_staff_user');
    if (!staffRpcErr && typeof staffRpc === 'boolean') {
      isStaff = staffRpc;
    } else {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', userId)
        .maybeSingle();
      const role = String(profile?.role || '').toLowerCase();
      isStaff = ['super_admin', 'admin', 'coordinator', 'staff', 'technician'].includes(role);
    }
    if (!isStaff) {
      return NextResponse.json(
        { ok: false, code: 'FORBIDDEN', error: 'Chỉ nhân sự nội bộ mới được sử dụng tra cứu địa chỉ AI.' },
        { status: 403 }
      );
    }

    if (!checkRateLimit(userId)) {
      return NextResponse.json(
        { ok: false, code: 'RATE_LIMITED', error: 'Bạn thao tác quá nhanh (tối đa 20 lượt/phút). Vui lòng chờ ít giây.' },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      address?: unknown;
      items?: unknown;
      useSearch?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'Dữ liệu yêu cầu không hợp lệ.' }, { status: 400 });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return NextResponse.json(
        {
          ok: false,
          code: 'GEMINI_NOT_CONFIGURED',
          error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Hệ thống vẫn hỗ trợ quy đổi tức thì 63→34 tỉnh ngoại tuyến.',
        },
        { status: 503 }
      );
    }

    // ── Mode 1: Single address resolution (with Google Search grounding for exact 2025 commune/ward mergers) ──
    if (typeof body.address === 'string') {
      const address = body.address.trim().slice(0, MAX_ADDRESS_LENGTH);
      if (address.length < 3) {
        return NextResponse.json({ ok: false, error: 'Vui lòng nhập địa chỉ cần tra cứu.' }, { status: 400 });
      }

      const cached = getCachedAddress(address);
      if (cached) {
        return NextResponse.json({ ok: true, result: cached, cached: true });
      }

      const analysis = analyzeVietnameseAddress(address);
      const lockedProvinceHint = analysis.newProvince
        ? `Tỉnh/thành mới BẮT BUỘC sau sáp nhập theo Nghị quyết 202/2025/QH15: "${analysis.newProvince}" (từ tỉnh cũ "${analysis.oldProvince}").`
        : `Danh sách 34 tỉnh/thành mới hợp lệ từ 01/07/2025: ${VN_PROVINCES_34.join(', ')}.`;

      const prompt = [
        'Bạn là chuyên gia tra cứu địa giới hành chính Việt Nam sau đợt sắp xếp năm 2025 (Nghị quyết 202/2025/QH15 của Quốc hội và các Nghị quyết sắp xếp đơn vị hành chính cấp xã của UBTVQH, hiệu lực từ 01/07/2025, vận hành chính quyền địa phương 2 cấp: Tỉnh/Thành phố và Xã/Phường/Đặc khu — KHÔNG còn cấp Quận/Huyện/Thị xã).',
        '',
        `Địa chỉ gốc trên CCCD: "${address}"`,
        lockedProvinceHint,
        '',
        'Nhiệm vụ:',
        '1. Dùng tìm kiếm Google để kiểm chứng xã/phường/thị trấn cũ trong địa chỉ trên đã được sáp nhập hay đổi tên thành Xã/Phường/Đặc khu mới nào từ 01/07/2025.',
        '2. Giữ nguyên phần chi tiết nhỏ nhất nếu có (số nhà, đường, tổ, thôn, ấp, khu phố, bản, làng).',
        '3. BỎ hoàn toàn cấp Quận/Huyện/Thị xã/Thành phố thuộc tỉnh khỏi địa chỉ mới.',
        '4. Trả về DUY NHẤT một khối JSON hợp lệ (không thêm văn bản ngoài JSON) với đúng 5 trường:',
        '{"newAddress": "Địa chỉ đầy đủ 2 cấp mới", "newWard": "Tên Xã/Phường/Đặc khu mới", "newProvince": "Tên Tỉnh/Thành phố mới", "confidence": "high|medium|low", "note": "Giải thích ngắn gọn bằng tiếng Việt (tối đa 1 câu) về thay đổi xã/phường và tỉnh"}',
        'Nếu không tìm thấy chắc chắn tên xã/phường mới từ nguồn chính thống, giữ tên xã/phường gần nhất kèm tỉnh mới và đặt confidence = "low" đồng thời ghi rõ trong note để cán bộ tự xác nhận.',
      ].join('\n');

      const useSearch = body.useSearch !== false;

      let responseText = '';
      let sources: Array<{ title: string; uri: string }> = [];

      if (useSearch) {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        responseText = response.text || '';
        const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
          sources = chunks
            .map(c => {
              const web = (c as { web?: { title?: string; uri?: string } })?.web;
              if (!web?.uri) return null;
              return { title: web.title || web.uri, uri: web.uri };
            })
            .filter((x): x is { title: string; uri: string } => Boolean(x))
            .slice(0, 4);
        }
      } else {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                newAddress: { type: Type.STRING },
                newWard: { type: Type.STRING },
                newProvince: { type: Type.STRING },
                confidence: { type: Type.STRING },
                note: { type: Type.STRING },
              },
              required: ['newAddress', 'newWard', 'newProvince', 'confidence', 'note'],
            },
          },
        });
        responseText = response.text || '';
      }

      const parsed = extractJsonObject(responseText);
      if (!parsed || typeof parsed.newAddress !== 'string' || !parsed.newAddress.trim()) {
        return NextResponse.json(
          { ok: false, error: 'AI không trả về định dạng địa chỉ hợp lệ. Vui lòng thử lại.' },
          { status: 502 }
        );
      }

      const finalProvince = analysis.newProvince || String(parsed.newProvince || '').trim();
      const result: ResolvedAddressItem = {
        id: 'single',
        originalAddress: address,
        oldProvince: analysis.oldProvince,
        newProvince: finalProvince,
        newWard: String(parsed.newWard || '').trim(),
        newAddress: String(parsed.newAddress).trim(),
        confidence: normalizeConfidence(parsed.confidence),
        note: String(parsed.note || '').trim() || analysis.summary,
        sourceType: useSearch ? 'ai_grounded' : 'ai_batch',
        ...(sources.length > 0 ? { sources } : {}),
      };

      setCachedAddress(address, result);
      return NextResponse.json({ ok: true, result });
    }

    // ── Mode 2: Batch address resolution (up to 15 addresses per call, structured JSON schema) ──
    if (Array.isArray(body.items)) {
      const items: ResolveRequestItem[] = body.items
        .slice(0, MAX_BATCH_SIZE)
        .map((raw, idx) => {
          const obj = raw as { id?: unknown; address?: unknown };
          return {
            id: String(obj?.id ?? idx),
            address: String(obj?.address ?? '').trim().slice(0, MAX_ADDRESS_LENGTH),
          };
        })
        .filter(item => item.address.length >= 3);

      if (items.length === 0) {
        return NextResponse.json({ ok: false, error: 'Không có địa chỉ hợp lệ trong danh sách.' }, { status: 400 });
      }

      const enrichedInput = items.map(item => {
        const analysis = analyzeVietnameseAddress(item.address);
        return {
          id: item.id,
          originalAddress: item.address,
          oldProvince: analysis.oldProvince || '',
          lockedNewProvince: analysis.newProvince || '',
        };
      });

      const batchPrompt = [
        'Bạn là chuyên gia chuẩn hóa địa chỉ hành chính Việt Nam theo đợt sáp nhập 2025 (Nghị quyết 202/2025/QH15: 63→34 tỉnh/thành & mô hình chính quyền 2 cấp Xã/Phường/Đặc khu — Tỉnh/Thành phố, BỎ cấp Quận/Huyện/Thị xã từ 01/07/2025).',
        'Hãy chuyển đổi từng địa chỉ CCCD cũ sau đây sang địa chỉ sau sáp nhập 2 cấp mới:',
        '- Nếu `lockedNewProvince` không rỗng, BẮT BUỘC dùng đúng tỉnh/thành đó.',
        '- Giữ nguyên thôn/ấp/tổ/số nhà/đường (nếu có).',
        '- Bỏ cấp quận/huyện/thị xã cũ; cập nhật tên xã/phường mới sau sáp nhập 2025 nếu biết chắc chắn (đặt confidence="high"), nếu xã/phường không chắc chắn hoặc không đổi thì giữ tên xã/phường gốc ghép với tỉnh mới và đặt confidence="medium" hoặc "low" kèm ghi chú rõ ràng.',
        '- Giữ đúng `id` tương ứng cho từng phần tử.',
        '',
        'Danh sách đầu vào (JSON):',
        JSON.stringify(enrichedInput),
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: batchPrompt,
        config: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              results: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    newAddress: { type: Type.STRING },
                    newWard: { type: Type.STRING },
                    newProvince: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                    note: { type: Type.STRING },
                  },
                  required: ['id', 'newAddress', 'newWard', 'newProvince', 'confidence', 'note'],
                },
              },
            },
            required: ['results'],
          },
        },
      });

      const parsed = extractJsonObject(response.text || '');
      const rawResults = Array.isArray(parsed?.results) ? (parsed!.results as Record<string, unknown>[]) : [];
      const resultMap = new Map<string, Record<string, unknown>>();
      rawResults.forEach(r => {
        if (r && r.id !== undefined) resultMap.set(String(r.id), r);
      });

      const results: ResolvedAddressItem[] = enrichedInput.map(inp => {
        const hit = resultMap.get(inp.id);
        const analysis = analyzeVietnameseAddress(inp.originalAddress);
        const newAddr = hit && typeof hit.newAddress === 'string' && hit.newAddress.trim()
          ? hit.newAddress.trim()
          : analysis.deterministicNewAddress;
        return {
          id: inp.id,
          originalAddress: inp.originalAddress,
          oldProvince: inp.oldProvince,
          newProvince: inp.lockedNewProvince || String(hit?.newProvince || '').trim(),
          newWard: String(hit?.newWard || '').trim(),
          newAddress: newAddr,
          confidence: hit ? normalizeConfidence(hit.confidence) : 'low',
          note: String(hit?.note || '').trim() || analysis.summary,
          sourceType: 'ai_batch',
        };
      });

      return NextResponse.json({ ok: true, results });
    }

    return NextResponse.json(
      { ok: false, error: 'Thiếu tham số `address` hoặc `items`.' },
      { status: 400 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi máy chủ khi tra cứu địa chỉ AI.';
    console.error('[api/address/resolve] error:', msg);
    return NextResponse.json(
      {
        ok: false,
        error: `Không thể tra cứu AI lúc này (${msg.slice(0, 140)}). Bạn vẫn có thể áp dụng quy đổi 63→34 tỉnh hoặc nhập tay.`,
      },
      { status: 502 }
    );
  }
}
