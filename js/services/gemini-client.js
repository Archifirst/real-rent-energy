/**
 * Google Gemini API 통합 클라이언트 (Gemini 2.5 Flash)
 *
 * 이중 동작 모드(보안 + 편의성):
 * 1. 서버 프록시 모드 (/api/gemini-analyze): Vercel 배포 또는 로컬 server.py에 GEMINI_API_KEY가 설정된 경우 안전하게 서버에서 호출
 * 2. 브라우저 직접 호출 모드 (BYOK): GitHub Pages 정적 배포에서 사용자가 설정창에 본인의 Gemini API 키를 입력한 경우
 *    Google 공식 REST API(generativelanguage.googleapis.com)로 직접 호출
 */

const GEMINI_MODEL = 'gemini-2.5-flash';

function extractJsonObject(rawText) {
  const str = String(rawText || '').trim();
  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : str;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI 응답에서 JSON 구조를 찾을 수 없습니다.');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

async function callGemini({ prompt, inlineData = null, clientApiKey = '' }) {
  const parts = [{ text: prompt }];
  if (inlineData && inlineData.data && inlineData.mimeType) {
    parts.push({
      inline_data: {
        mime_type: inlineData.mimeType,
        data: inlineData.data,
      },
    });
  }

  // 1) 클라이언트 API 키가 명시되어 있으면 직접 호출 (GitHub Pages 정적 환경 지원)
  if (clientApiKey && clientApiKey.trim()) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(clientApiKey.trim())}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`Gemini API 오류 (${resp.status}): ${errBody.slice(0, 160)}`);
      }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || '';
      if (!text) throw new Error('Gemini 응답이 비어 있습니다.');
      return { text, via: 'direct_byok' };
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  }

  // 2) 서버 프록시 시도 (/api/gemini-analyze)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const resp = await fetch('/api/gemini-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, inlineData }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.message || '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 상단 [API 설정]에서 Gemini 키를 입력해 주세요.');
    }
    const data = await resp.json();
    return { text: data.text, via: 'server_proxy' };
  } catch (e) {
    clearTimeout(timer);
    throw new Error(
      e.message.includes('GEMINI_API_KEY')
        ? e.message
        : 'AI 서버 프록시를 사용할 수 없습니다. 상단 [API 설정]에서 본인의 Gemini API 키를 입력하면 브라우저에서 바로 AI 분석이 동작합니다.'
    );
  }
}

/**
 * 매물 설명 텍스트 -> 구조화 JSON 추출
 */
export async function analyzeListingWithGemini(rawText, url, clientApiKey) {
  const prompt = `당신은 한국 부동산 매물 및 건물 에너지 전문가입니다.
아래 매물 정보에서 확인 가능한 필드만 JSON으로 추출하세요. 추측하지 말고 명시된 정보만 채우고 모르는 필드는 null로 두세요.

반드시 아래 JSON 스키마만 출력하세요:
{
  "propertyName": string | null,
  "address": string | null,
  "monthlyRent": number | null, // 원 단위 (예: 55만원 -> 550000)
  "deposit": number | null, // 원 단위
  "managementFee": number | null, // 원 단위
  "areaM2": number | null, // 전용면적 m2
  "permitYear": number | null, // 준공 또는 허가 연도 (4자리 숫자)
  "floorPosition": "semi_basement" | "first_floor" | "piloti_second" | "middle_floor" | "top_floor" | "rooftop" | null,
  "pilotiRatioPct": number | null,
  "orientation": "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null,
  "spaceType": "studio" | "tworoom" | "officetel" | "apartment" | "commercial" | null,
  "heatingSystem": "gas_condensing" | "gas_standard" | "district_heating" | "electric_storage" | "electric_panel" | "ehp_heatpump" | null,
  "coolingSystem": "inverter_ac" | "fixed_ac" | "ehp_system" | "pac_commercial" | "none" | null,
  "notes": string | null
}

매물 링크: ${url || '없음'}
매물 텍스트:
${rawText}`;

  const res = await callGemini({ prompt, clientApiKey });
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
  "summary": string, // 도면에서 확인된 구조/단열/평면 특징 2~3문장
  "areaM2": number | null,
  "floorPosition": "semi_basement" | "first_floor" | "piloti_second" | "middle_floor" | "top_floor" | "rooftop" | null,
  "pilotiRatioPct": number | null,
  "exposedWallCount": number | null, // 1~4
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
