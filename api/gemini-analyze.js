/**
 * Vercel Serverless Function: Google Gemini API 보안 프록시
 * - 텍스트·멀티모달(매물 캡처 이미지·PDF 문서) 및 선택적 Google Search Grounding 지원
 * - 공식 롤링 별칭(gemini-flash-latest) 및 최신 Flash 모델 우선 사용
 * - 구버전 종료/404 시 공식 ListModels(/v1beta/models)에서 활성 Flash 모델을 자동 탐색·캐시
 */

const DEFAULT_CANDIDATE_MODELS = [
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
];

const EXCLUDED_MODEL_RE = /(embedding|imagen|veo|tts|audio|live|robotics|computer-use|deep-research|aqa|bisection|learnlm|gemma|image-generation)/i;

let cachedResolvedModel = '';

function normalizeModelId(name) {
  return String(name || '').replace(/^models\//, '').trim();
}

function scoreGeminiModel(id) {
  const lower = id.toLowerCase();
  if (!lower.includes('gemini') || EXCLUDED_MODEL_RE.test(lower)) return -1;

  // 최신 버전 번호 추출 (예: gemini-3.8-flash -> 3.8, gemini-3-flash-preview -> 3.0)
  const verMatch = lower.match(/gemini-(\d+(?:\.\d+)?)/);
  const ver = verMatch ? parseFloat(verMatch[1]) : 1.0;

  let score = ver * 100;
  if (lower === 'gemini-flash-latest') score += 450;
  if (lower.includes('flash') && !lower.includes('lite')) score += 60;
  else if (lower.includes('flash-lite')) score += 40;
  else if (lower.includes('pro')) score += 20;

  if (lower.includes('preview') || lower.includes('exp')) score -= 8;
  return score;
}

async function discoverActiveModels(apiKey) {
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!resp.ok) return [];
    const data = await resp.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    return models
      .filter(
        (m) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => normalizeModelId(m.name))
      .map((id) => ({ id, score: scoreGeminiModel(id) }))
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((m) => m.id);
  } catch {
    return [];
  }
}

async function invokeGeminiModel(apiKey, modelId, payload) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    return { ok: false, status: resp.status, errText };
  }
  const data = await resp.json();
  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('\n') || '';
  return { ok: true, text, model: modelId };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(400).json({
      ok: false,
      message: '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 상단 [API 설정]에서 키를 입력해 주세요.',
    });
  }

  const { prompt, inlineData, useGoogleSearch = false } = req.body || {};
  if (!prompt) {
    return res.status(400).json({ ok: false, message: 'prompt가 필요합니다.' });
  }

  const parts = [{ text: String(prompt) }];
  if (inlineData?.data && inlineData?.mimeType) {
    parts.push({ inline_data: { mime_type: inlineData.mimeType, data: inlineData.data } });
  }

  const payload = { contents: [{ parts }] };
  if (useGoogleSearch) {
    payload.tools = [{ google_search: {} }];
  }

  try {
    const envModel = normalizeModelId(process.env.GEMINI_MODEL || '');
    const initialQueue = [
      ...(envModel ? [envModel] : []),
      ...(cachedResolvedModel ? [cachedResolvedModel] : []),
      ...DEFAULT_CANDIDATE_MODELS,
    ];
    const tried = new Set();
    let lastErr = null;

    const tryQueue = async (models) => {
      for (const m of models) {
        if (!m || tried.has(m)) continue;
        tried.add(m);
        const result = await invokeGeminiModel(apiKey, m, payload);
        if (result.ok) {
          cachedResolvedModel = m;
          return result;
        }
        lastErr = result;
        // 404(모델 미지원/종료) 또는 429(모델별 한도) 외 치명 오류(예: 401/403 인증 실패)는 즉시 중단
        if (result.status !== 404 && result.status !== 429 && result.status !== 503) {
          break;
        }
      }
      return null;
    };

    let success = await tryQueue(initialQueue);

    // 기본 후보가 404/미지원인 경우 현재 API 키에서 사용 가능한 최신 모델을 동적으로 탐색해 재시도
    if (!success && (!lastErr || lastErr.status === 404 || lastErr.status === 429 || lastErr.status === 503)) {
      cachedResolvedModel = '';
      const discovered = (await discoverActiveModels(apiKey)).filter((m) => !tried.has(m));
      if (discovered.length > 0) {
        success = await tryQueue(discovered.slice(0, 4));
      }
    }

    if (success) {
      return res.status(200).json({ ok: true, text: success.text, model: success.model });
    }

    const status = lastErr?.status || 502;
    const snippet = String(lastErr?.errText || '알 수 없는 오류').slice(0, 220);
    return res.status(502).json({ ok: false, message: `Gemini API 오류 (${status}): ${snippet}` });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const message = isTimeout
      ? 'Gemini 분석 시간이 초과되었습니다. PDF 페이지가 많다면 핵심 페이지만 캡처해 다시 시도해 주세요.'
      : `Gemini 호출 실패: ${err.message}`;
    return res.status(502).json({ ok: false, message });
  }
}
