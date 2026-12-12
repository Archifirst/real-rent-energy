/**
 * Google Gemini API 통합 클라이언트 (최신 Flash 우선 + 자동 모델 탐색/폴백)
 *
 * 이중 동작 모드(보안 + 편의성):
 * 1. 서버 프록시 모드 (/api/gemini-analyze): Vercel 배포 또는 로컬 server.py에 GEMINI_API_KEY가 설정된 경우 안전하게 서버에서 호출
 * 2. 브라우저 직접 호출 모드 (BYOK): 사용자가 설정창에 본인의 Gemini API 키를 입력한 경우
 *    Google 공식 REST API(generativelanguage.googleapis.com)로 직접 호출
 */

const DEFAULT_CANDIDATE_MODELS = [
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
];

const EXCLUDED_MODEL_RE = /(embedding|imagen|veo|tts|audio|live|robotics|computer-use|deep-research|aqa|bisection|learnlm|gemma|image-generation)/i;

let cachedDirectModel = '';

function normalizeModelId(name) {
  return String(name || '').replace(/^models\//, '').trim();
}

function scoreGeminiModel(id) {
  const lower = id.toLowerCase();
  if (!lower.includes('gemini') || EXCLUDED_MODEL_RE.test(lower)) return -1;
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

async function discoverActiveDirectModels(apiKey, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const onAbort = () => controller.abort();
  if (externalSignal) externalSignal.addEventListener('abort', onAbort, { once: true });
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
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
    clearTimeout(timer);
    return [];
  } finally {
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

function extractJsonObject(rawText) {
  const str = String(rawText || '').trim();
  if (!str) {
    throw new Error('AI 응답이 비어 있습니다.');
  }

  // 1) 순수 JSON 직접 파싱
  try {
    const direct = JSON.parse(str);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
  } catch {
    // fallback below
  }

  // 2) ```json ... ``` 코드블록 우선 파싱
  const fencedMatches = [...str.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const m of fencedMatches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // try next block
    }
  }

  // 3) 문자열 리터럴을 고려한 균형 중괄호({ ... }) 스캔
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        try {
          const parsed = JSON.parse(str.slice(start, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch {
          // continue scanning
        }
        start = -1;
      }
    }
  }

  throw new Error('AI 응답에서 유효한 JSON 구조를 찾을 수 없습니다.');
}

export function isPdfFile(fileOrBlob) {
  if (!fileOrBlob) return false;
  const mime = String(fileOrBlob.type || '').toLowerCase();
  const name = String(fileOrBlob.name || '');
  return mime === 'application/pdf' || /\.pdf$/i.test(name);
}

/**
 * 모바일/고해상도 캡처 이미지 및 PDF 파일을 Gemini inline_data 전송 규격에 맞게 인코딩
 * - 이미지는 Vercel 서버리스 4.5MB 한도 이내(<1.2MB)로 리사이즈·JPEG 압축
 * - PDF는 원본 Base64로 인코딩 (서버 프록시 기본 3.2MB, BYOK 직접 호출 시 최대 10MB)
 */
export function compressImageFileToBase64(fileOrBlob, maxDim = 1600, quality = 0.84, options = {}) {
  return new Promise((resolve, reject) => {
    const pdf = isPdfFile(fileOrBlob);
    const mime = pdf ? 'application/pdf' : (fileOrBlob.type || 'image/png');
    const maxPdfMB = Number(options.maxPdfMB) > 0 ? Number(options.maxPdfMB) : 3.2;

    if (pdf) {
      if (fileOrBlob.size > maxPdfMB * 1024 * 1024) {
        const guidance = maxPdfMB <= 3.5
          ? `PDF 파일은 서버 프록시 한도상 ${maxPdfMB}MB 이하만 첨부할 수 있습니다. 상단 [API 설정]에 본인 Gemini 키를 입력하면 최대 10MB까지 분석되며, 핵심 페이지만 캡처해 올려도 됩니다.`
          : `PDF 파일은 최대 ${maxPdfMB}MB 이하만 분석할 수 있습니다. 핵심 페이지만 캡처하거나 용량을 줄여 다시 첨부해 주세요.`;
        reject(new Error(guidance));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        resolve({ base64: str.includes(',') ? str.split(',')[1] : str, mimeType: 'application/pdf' });
      };
      reader.onerror = () => reject(new Error('PDF 파일을 읽는 중 오류가 발생했습니다.'));
      reader.readAsDataURL(fileOrBlob);
      return;
    }

    if (!mime.startsWith('image/')) {
      reject(new Error('이미지(PNG, JPG, WEBP) 또는 PDF 파일만 첨부할 수 있습니다.'));
      return;
    }

    const url = URL.createObjectURL(fileOrBlob);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(url);
        resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(new Error(`이미지 압축 실패: ${e.message}`));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('지원하지 않는 이미지 형식입니다. PNG 또는 JPG 캡처를 사용해 주세요.'));
    };
    img.src = url;
  });
}

function buildDirectPayload(modelId, parts, { useGoogleSearch = false, expectJson = false, fastMode = true, stripThinkingConfig = false, forceThinkingBudgetZero = false } = {}) {
  const body = { contents: [{ parts }] };
  if (useGoogleSearch) {
    body.tools = [{ google_search: {} }];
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
    body.generationConfig = genConfig;
  }
  return body;
}

function extractPartsText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const answerParts = parts.filter((p) => p && !p.thought && typeof p.text === 'string' && p.text.trim());
  const source = answerParts.length > 0 ? answerParts : parts.filter((p) => p && typeof p.text === 'string');
  return source.map((p) => p.text).join('\n').trim();
}

async function callGemini({ prompt, inlineData = null, clientApiKey = '', useGoogleSearch = false, expectJson = false, fastMode = true, signal = null }) {
  const parts = [{ text: prompt }];
  if (inlineData && inlineData.data && inlineData.mimeType) {
    parts.push({
      inline_data: {
        mime_type: inlineData.mimeType,
        data: inlineData.data,
      },
    });
  }

  const retriableStatuses = new Set([404, 408, 429, 500, 502, 503, 504]);

  // 1) 클라이언트 API 키가 명시되어 있으면 직접 호출 (최신 모델 자동 폴백 + ListModels 탐색 포함)
  if (clientApiKey && clientApiKey.trim()) {
    const cleanKey = clientApiKey.trim();
    const invokeOpts = { useGoogleSearch, expectJson, fastMode };

    const invokeSingleDirect = async (modelId, body) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 35000);
      const onExternalAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          const err = new Error('요청이 취소되었습니다.');
          err.name = 'UserCancelledError';
          throw err;
        }
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!resp.ok) {
          const errBody = await resp.text();
          return { ok: false, status: resp.status, errBody };
        }
        const data = await resp.json();
        const text = extractPartsText(data);
        if (!text) return { ok: false, status: 502, errBody: 'Gemini 응답이 비어 있습니다.' };
        return { ok: true, text, model: modelId };
      } catch (e) {
        clearTimeout(timer);
        if (signal?.aborted) {
          const err = new Error('요청이 취소되었습니다.');
          err.name = 'UserCancelledError';
          throw err;
        }
        if (timedOut || e?.name === 'AbortError' || e?.name === 'TimeoutError') {
          return { ok: false, status: 408, errBody: `모델(${modelId}) 응답 시간 초과` };
        }
        return { ok: false, status: 502, errBody: e?.message || String(e || '네트워크 오류') };
      } finally {
        if (signal) signal.removeEventListener('abort', onExternalAbort);
      }
    };

    const invokeDirect = async (modelId) => {
      let body = buildDirectPayload(modelId, parts, invokeOpts);
      let res = await invokeSingleDirect(modelId, body);
      if (!res.ok && res.status === 400 && body.generationConfig?.thinkingConfig) {
        if (body.generationConfig.thinkingConfig.thinkingLevel) {
          body = buildDirectPayload(modelId, parts, { ...invokeOpts, forceThinkingBudgetZero: true });
          res = await invokeSingleDirect(modelId, body);
        }
        if (!res.ok && res.status === 400) {
          body = buildDirectPayload(modelId, parts, { ...invokeOpts, stripThinkingConfig: true });
          res = await invokeSingleDirect(modelId, body);
        }
      }
      return res;
    };

    const initialQueue = [
      ...(cachedDirectModel ? [cachedDirectModel] : []),
      ...DEFAULT_CANDIDATE_MODELS,
    ];
    const tried = new Set();
    let lastErr = null;

    const tryQueue = async (models) => {
      for (const m of models) {
        if (!m || tried.has(m)) continue;
        tried.add(m);
        const res = await invokeDirect(m);
        if (res.ok) {
          cachedDirectModel = m;
          return res;
        }
        lastErr = res;
        if (!retriableStatuses.has(res.status)) {
          break;
        }
      }
      return null;
    };

    let success = await tryQueue(initialQueue);
    if (!success && (!lastErr || retriableStatuses.has(lastErr.status))) {
      cachedDirectModel = '';
      const discovered = (await discoverActiveDirectModels(cleanKey, signal)).filter((m) => !tried.has(m));
      if (discovered.length > 0) {
        success = await tryQueue(discovered.slice(0, 3));
      }
    }

    if (success) {
      return { text: success.text, via: 'direct_byok', model: success.model };
    }
    if (lastErr?.status === 408) {
      throw new Error('AI 분석 시간이 초과되었습니다. PDF 페이지가 많다면 핵심 페이지만 캡처해 다시 시도해 주세요.');
    }
    throw new Error(`Gemini API 오류 (${lastErr?.status || 502}): ${String(lastErr?.errBody || '알 수 없는 오류').slice(0, 240)}`);
  }

  // 2) 서버 프록시 시도 (/api/gemini-analyze)
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 70000);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      const err = new Error('요청이 취소되었습니다.');
      err.name = 'UserCancelledError';
      throw err;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const resp = await fetch('/api/gemini-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, inlineData, useGoogleSearch, expectJson, fastMode }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      if (resp.status === 504) {
        throw new Error('서버 AI 분석 시간이 초과되었습니다. PDF 페이지가 많다면 핵심 페이지만 캡처해 다시 시도해 주세요.');
      }
      throw new Error(errData.message || `AI 서버 응답 오류 (HTTP ${resp.status}). 상단 [API 설정]에서 Gemini 키를 입력하거나 잠시 후 다시 시도해 주세요.`);
    }
    const data = await resp.json();
    return { text: data.text, via: 'server_proxy', model: data.model || '' };
  } catch (e) {
    clearTimeout(timer);
    if (signal?.aborted) {
      const err = new Error('요청이 취소되었습니다.');
      err.name = 'UserCancelledError';
      throw err;
    }
    if (timedOut || e?.name === 'AbortError' || e?.name === 'TimeoutError') {
      throw new Error('AI 분석 시간이 초과되었습니다. PDF 용량이 크다면 핵심 페이지만 캡처해 다시 시도해 주세요.');
    }
    const msg = String(e?.message || e || '');
    throw new Error(
      msg.includes('GEMINI_API_KEY') || msg.includes('Gemini') || msg.includes('시간이 초과') || msg.includes('HTTP')
        ? msg
        : 'AI 서버 프록시를 사용할 수 없습니다. 상단 [API 설정]에서 본인의 Gemini API 키를 입력하면 브라우저에서 바로 AI 분석이 동작합니다.'
    );
  } finally {
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

const LISTING_SCHEMA_GUIDE = `{
  "propertyName": string | null,
  "address": string | null,
  "monthlyRent": number | null,
  "deposit": number | null,
  "managementFee": number | null,
  "includeWaterInMgmt": boolean | null,
  "includeInternetInMgmt": boolean | null,
  "includeGasInMgmt": boolean | null,
  "includeElectricInMgmt": boolean | null,
  "internetFee": number | null,
  "areaM2": number | null,
  "permitYear": number | null,
  "floorPosition": "semi_basement" | "first_floor" | "piloti_second" | "middle_floor" | "top_floor" | "rooftop" | null,
  "pilotiRatioPct": number | null,
  "orientation": "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null,
  "spaceType": "studio" | "tworoom" | "officetel" | "apartment" | "commercial" | null,
  "heatingSystem": "gas_condensing" | "gas_standard" | "district_heating" | "electric_storage" | "electric_panel" | "ehp_heatpump" | null,
  "coolingSystem": "inverter_ac" | "fixed_ac" | "ehp_system" | "pac_commercial" | "none" | null,
  "notes": string | null
}`;

/**
 * 매물 설명 텍스트 -> 구조화 JSON 추출
 */
export async function analyzeListingWithGemini(rawText, url, clientApiKey) {
  const prompt = `당신은 한국 부동산 매물(네이버 부동산·직방·다방·당근·피터팬) 및 건물 에너지 전문가입니다.
아래 매물 정보에서 확인 가능한 필드만 JSON으로 추출하세요.
주의:
- 금액은 모두 '원' 단위 숫자 (예: 보증금 1,000만원 -> 10000000, 월세 60만원 -> 600000, 관리비 8만원 -> 80000).
- 공급/전용 면적이 함께 있으면 반드시 '전용면적(㎡)'을 areaM2에 넣으세요.
- 해당층/총층이 같으면 top_floor, 1층이면 first_floor, 반지하/지하면 semi_basement, 필로티 언급 시 piloti_second, 그 외 중간층은 middle_floor.
- 인터넷이 관리비 포함이면 internetFee를 0으로 설정하세요.
- 명시되지 않은 항목은 추측하지 말고 null로 두세요.

반드시 아래 JSON 스키마만 출력하세요:
${LISTING_SCHEMA_GUIDE}

매물 링크: ${url || '없음'}
매물 텍스트:
${rawText}`;

  const res = await callGemini({ prompt, clientApiKey, expectJson: true, fastMode: true });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

/**
 * 부동산 매물 캡처 이미지 또는 PDF 문서(임대차계약서·건축물대장·확인설명서·안내서) -> 구조화 JSON 자동 추출
 */
export async function analyzeListingScreenshotWithGemini(base64Data, mimeType, clientApiKey, options = {}) {
  const isPdf = mimeType === 'application/pdf';
  const docLabel = isPdf
    ? '첨부된 부동산 PDF 문서(임대차계약서, 중개대상물 확인·설명서, 건축물대장, 매물 안내서 등)'
    : '첨부된 부동산 매물 화면 캡처 이미지';

  const prompt = `당신은 한국 부동산 매물(네이버 부동산·직방·다방·당근 부동산·피터팬·중개인 안내서·임대차계약서·건축물대장·중개대상물 확인설명서) 판독 전문가입니다.
${docLabel}를 꼼꼼히 읽어 확인 가능한 항목만 JSON으로 추출하세요.

판독 규칙:
- 금액은 모두 '원' 단위 숫자 (예: 보증금 1,000만원/차임 60만원 -> deposit: 10000000, monthlyRent: 600000; 관리비 7만 -> managementFee: 70000).
- "공급/전용 33.1㎡/24.5㎡" 또는 계약서·건축물대장의 "전유부분 면적"이 표기되어 있으면 반드시 '전용면적(㎡)'을 areaM2에 넣으세요.
- "사용승인일 2014.05.12" 또는 "준공 2014년" -> permitYear: 2014.
- "해당층/총층 5/5층"처럼 최상층이면 floorPosition: "top_floor", 1층이면 "first_floor", 반지하/B1이면 "semi_basement", 필로티 언급 시 "piloti_second", 옥탑은 "rooftop", 그 외 중간층은 "middle_floor".
- 관리비 포함 항목에 수도/인터넷/가스/전기가 체크되거나 적혀 있으면 해당 boolean을 true로, 인터넷 포함 시 includeInternetInMgmt: true 및 internetFee: 0으로 설정하세요.
- 난방방식(개별가스보일러/지역난방/전기보일러 등)이나 냉방설비(벽걸이/시스템에어컨 등)가 명시돼 있으면 해당하는 코드로 매핑하세요.
- 문서나 화면에서 확인되지 않는 값은 절대 추측하지 말고 null로 두세요.

반드시 아래 JSON 스키마만 출력하세요:
${LISTING_SCHEMA_GUIDE}`;

  const res = await callGemini({
    prompt,
    inlineData: { data: base64Data, mimeType },
    clientApiKey,
    expectJson: true,
    fastMode: true,
    signal: options.signal || null,
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via, model: res.model };
}

/**
 * 주소지 기반 공개 건물 정보 조회 (공공데이터포털 키 미설정 시 Gemini Google Search Grounding 보조)
 */
export async function lookupBuildingByAddressWithGemini(address, clientApiKey) {
  const prompt = `당신은 대한민국 건축물·부동산 정보 조사 전문가입니다.
Google 검색을 통해 아래 주소에 위치한 실제 건물(아파트, 오피스텔, 빌라, 상가 등)의 확인 가능한 공개 건축 정보만 JSON으로 정리하세요.
확실히 검색되지 않는 항목은 절대 추측하거나 지어내지 말고 반드시 null로 두세요.

대상 주소: ${address}

반드시 아래 JSON 스키마만 출력하세요:
{
  "found": boolean,
  "propertyName": string | null,
  "permitYear": number | null, // 사용승인일/준공년도 4자리 숫자
  "totalFloors": number | null, // 지상 총 층수
  "undergroundFloors": number | null, // 지하 층수
  "spaceType": "studio" | "tworoom" | "officetel" | "apartment" | "commercial" | null,
  "heatingSystem": "gas_condensing" | "gas_standard" | "district_heating" | "electric_storage" | "electric_panel" | "ehp_heatpump" | null,
  "structure": string | null, // 예: 철근콘크리트구조
  "summary": string // 확인된 사실 또는 미확인 안내 1~2문장
}`;

  const res = await callGemini({
    prompt,
    clientApiKey,
    useGoogleSearch: true,
    expectJson: true,
    fastMode: true,
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

/**
 * 건축 도면/평면도 이미지 또는 PDF 멀티모달 분석 -> 도면 우선 열관류율/창호면적/필로티 판독
 */
export async function analyzeBlueprintWithGemini(base64Data, mimeType, clientApiKey) {
  const prompt = `당신은 대한민국 건축사 및 건물에너지평가사입니다.
첨부된 건축 도면(평면도, 단면도, 에너지절약계획서, 창호일람표 등)을 분석하여 아래 JSON 형식으로만 답하세요.
도면에 단열재 두께(예: 비드법 2종 1호 120mm 등)나 열관류율(U-value, W/m²·K)이 표기되어 있으면 실질 열관류율을 계산/추출하고, 창호 치수나 방위(북쪽 화살표)가 있으면 각 향별 창호 면적(㎡)을 추정하세요. 도면에서 알 수 없는 항목은 null로 두세요.

{
  "summary": string,
  "areaM2": number | null,
  "floorPosition": "semi_basement" | "first_floor" | "piloti_second" | "middle_floor" | "top_floor" | "rooftop" | null,
  "pilotiRatioPct": number | null,
  "exposedWallCount": number | null,
  "uValues": {
    "wall": number | null,
    "roof": number | null,
    "floor": number | null,
    "window": number | null,
    "shgc": number | null
  },
  "windowAreas": {
    "N": number | null,
    "E": number | null,
    "S": number | null,
    "W": number | null
  },
  "glazingNote": string | null
}`;

  const res = await callGemini({
    prompt,
    inlineData: { data: base64Data, mimeType },
    clientApiKey,
    expectJson: true,
    fastMode: true,
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

/**
 * 시뮬레이션 결과 기반 맞춤형 한국어 실질 월세·에너지 컨설팅 리포트 생성
 */
export async function generateAiAdvisorReport(input, simResult, costResult, uncertainty, clientApiKey) {
  const context = {
    propertyName: input.propertyName,
    address: input.address,
    spaceType: input.spaceType,
    areaM2: simResult.envelope.areaM2,
    permitYear: input.permitYear,
    floorPosition: input.floorPosition,
    pilotiRatioPct: simResult.envelope.pilotiRatioPct,
    uValues: {
      wall: simResult.envelope.uWall,
      roof: simResult.envelope.uRoof,
      floor: simResult.envelope.uFloor,
      window: simResult.envelope.uWindow,
    },
    heatLossShares: simResult.envelope.heatLossShares,
    equipment: simResult.equipment,
    monthlyRent: costResult.summary.monthlyRent,
    avgRealMonthlyWon: costResult.summary.avgRealMonthlyWon,
    winterPeakWon: costResult.summary.winterPeak.realMonthlyTotalWon,
    summerPeakWon: costResult.summary.summerPeak.realMonthlyTotalWon,
    progressiveMonths: costResult.summary.progressiveMonths,
    uncertaintyPct: uncertainty.utilityUncertaintyPct,
  };

  const prompt = `당신은 한국 부동산 임차인 보호 및 건물 에너지 컨설턴트입니다.
아래 물리 시뮬레이션 결과를 바탕으로 임차인이 계약 전 반드시 알아야 할 핵심 리스크와 실질 월세 절감 전략을 간결하고 명확한 한국어로 작성하세요.

구성 (마크다운 없이 깔끔한 3단락):
1) [한줄 총평] 명목 월세 대비 실질 월 부담액이 적정한지 핵심 판단
2) [가장 큰 숨은 비용 원인] 열손실·설비·누진제 데이터에 근거한 구체적 원인 2가지
3) [계약 전 협상 & 입주 후 절약 액션] 바로 실행할 수 있는 실전 팁 3가지

시뮬레이션 데이터:
${JSON.stringify(context)}`;

  const res = await callGemini({ prompt, clientApiKey });
  return { report: res.text.trim(), via: res.via };
}
