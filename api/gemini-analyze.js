/**
 * Vercel Serverless Function: Google Gemini API 보안 프록시
 * - 텍스트·멀티모달(매물 캡처 이미지·PDF 문서) 및 선택적 Google Search Grounding 지원
 * - 공식 롤링 별칭(gemini-flash-latest) 및 최신 Flash 모델 우선 사용
 * - 구버전 종료/404 시 공식 ListModels(/v1beta/models)에서 활성 Flash 모델을 자동 탐색·캐시
 */

import { enforceAccessCode } from './_access.js';

const DEFAULT_CANDIDATE_MODELS = [
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-flash-latest',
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

function buildPayloadForModel(modelId, parts, { useGoogleSearch = false, expectJson = false, fastMode = true, stripThinkingConfig = false, forceThinkingBudgetZero = false } = {}) {
  const payload = { contents: [{ parts }] };
  if (useGoogleSearch) {
    payload.tools = [{ google_search: {} }];
  }

  const genConfig = {};
  if (expectJson) {
    genConfig.temperature = 0.1;
    if (!useGoogleSearch) {
      genConfig.responseMimeType = 'application/json';
    }
  }
  if (fastMode && !stripThinkingConfig) {
    const lower = String(modelId || '').toLowerCase();
    if (forceThinkingBudgetZero || lower.startsWith('gemini-2.5-')) {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (lower.startsWith('gemini-3') || lower === 'gemini-flash-latest') {
      genConfig.thinkingConfig = { thinkingLevel: 'LOW' };
    }
  }
  if (Object.keys(genConfig).length > 0) {
    payload.generationConfig = genConfig;
  }
  return payload;
}

function extractResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const answerParts = parts.filter((p) => p && !p.thought && typeof p.text === 'string' && p.text.trim());
  const source = answerParts.length > 0 ? answerParts : parts.filter((p) => p && typeof p.text === 'string');
  return source.map((p) => p.text).join('\n').trim();
}

async function callSingleGeminiRequest(apiKey, modelId, payload, timeoutMs = 28000) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, status: resp.status, errText };
    }
    const data = await resp.json();
    const text = extractResponseText(data);
    if (!text) {
      const blockReason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason || 'EMPTY_RESPONSE';
      return { ok: false, status: 502, errText: `Gemini 응답이 비어 있습니다 (${blockReason}).` };
    }
    return { ok: true, text, model: modelId };
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: isTimeout ? 408 : 502,
      errText: isTimeout ? `모델(${modelId}) 응답 시간 초과` : String(err?.message || err),
    };
  }
}

async function invokeGeminiModel(apiKey, modelId, parts, opts = {}) {
  let payload = buildPayloadForModel(modelId, parts, opts);
  let res = await callSingleGeminiRequest(apiKey, modelId, payload, 28000);

  // 모델 세대별 thinkingConfig 스키마 차이(예: thinkingLevel vs thinkingBudget)로 400 발생 시 자동 보정 재시도
  if (!res.ok && res.status === 400 && payload.generationConfig?.thinkingConfig) {
    if (payload.generationConfig.thinkingConfig.thinkingLevel) {
      payload = buildPayloadForModel(modelId, parts, { ...opts, forceThinkingBudgetZero: true });
      res = await callSingleGeminiRequest(apiKey, modelId, payload, 28000);
    }
    if (!res.ok && res.status === 400) {
      payload = buildPayloadForModel(modelId, parts, { ...opts, stripThinkingConfig: true });
      res = await callSingleGeminiRequest(apiKey, modelId, payload, 28000);
    }
  }
  return res;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  if (!enforceAccessCode(req, res)) {
    return;
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(400).json({
      ok: false,
      message: '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 상단 [API 설정]에서 키를 입력해 주세요.',
    });
  }

  const { prompt, inlineData, useGoogleSearch = false, expectJson = false, fastMode = true } = req.body || {};
  if (!prompt) {
    return res.status(400).json({ ok: false, message: 'prompt가 필요합니다.' });
  }

  const parts = [{ text: String(prompt) }];
  if (inlineData?.data && inlineData?.mimeType) {
    parts.push({ inline_data: { mime_type: inlineData.mimeType, data: inlineData.data } });
  }

  const invokeOpts = { useGoogleSearch: Boolean(useGoogleSearch), expectJson: Boolean(expectJson), fastMode: Boolean(fastMode) };
  const retriableStatuses = new Set([404, 408, 429, 500, 502, 503, 504]);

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
        const result = await invokeGeminiModel(apiKey, m, parts, invokeOpts);
        if (result.ok) {
          cachedResolvedModel = m;
          return result;
        }
        lastErr = result;
        // 인증 실패(401/403)나 잘못된 파일/페이로드(400)는 즉시 중단, 모델 미지원·한도·시간초과는 다음 모델로 폴백
        if (!retriableStatuses.has(result.status)) {
          break;
        }
      }
      return null;
    };

    let success = await tryQueue(initialQueue);

    // 기본 후보가 404/한도/시간초과인 경우 현재 API 키에서 사용 가능한 최신 모델을 동적으로 탐색해 재시도
    if (!success && (!lastErr || retriableStatuses.has(lastErr.status))) {
      cachedResolvedModel = '';
      const discovered = (await discoverActiveModels(apiKey)).filter((m) => !tried.has(m));
      if (discovered.length > 0) {
        success = await tryQueue(discovered.slice(0, 3));
      }
    }

    if (success) {
      return res.status(200).json({ ok: true, text: success.text, model: success.model });
    }

    const status = lastErr?.status || 502;
    const snippet = String(lastErr?.errText || '알 수 없는 오류').slice(0, 260);
    return res.status(status === 400 ? 400 : 502).json({ ok: false, message: `Gemini API 오류 (${status}): ${snippet}` });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const message = isTimeout
      ? 'Gemini 분석 시간이 초과되었습니다. PDF 페이지가 많다면 핵심 페이지만 캡처해 다시 시도해 주세요.'
      : `Gemini 호출 실패: ${err?.message || String(err)}`;
    return res.status(502).json({ ok: false, message });
  }
}
