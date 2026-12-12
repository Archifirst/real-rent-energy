/**
 * Google Gemini API 통합 클라이언트 (Gemini 2.5 Flash)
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

export function compressImageFileToBase64(fileOrBlob, maxDim = 1600, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const mime = fileOrBlob.type || 'image/png';
    if (!mime.startsWith('image/')) {
      if (fileOrBlob.size > 3.2 * 1024 * 1024) {
        reject(new Error('PDF 파일은 3.2MB 이하만 업로드할 수 있습니다. 스크린샷 이미지로 올려주세요.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        resolve({ base64: str.includes(',') ? str.split(',')[1] : str, mimeType: mime });
      };
      reader.onerror = () => reject(new Error('파일을 읽는 중 오류가 발생했습니다.'));
      reader.readAsDataURL(fileOrBlob);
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

async function callGemini({ prompt, inlineData = null, clientApiKey = '', useGoogleSearch = false }) {
  const parts = [{ text: prompt }];
  if (inlineData && inlineData.data && inlineData.mimeType) {
    parts.push({
      inline_data: {
        mime_type: inlineData.mimeType,
        data: inlineData.data,
      },
    });
  }

  if (clientApiKey && clientApiKey.trim()) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(clientApiKey.trim())}`;
    const body = {
      contents: [{ parts }],
      generationConfig: { temperature: 0.2 },
    };
    if (useGoogleSearch) {
      body.tools = [{ google_search: {} }];
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28000);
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
        throw new Error(`Gemini API 오류 (${resp.status}): ${errBody.slice(0, 160)}`);
      }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('\n') || '';
      if (!text) throw new Error('Gemini 응답이 비어 있습니다.');
      return { text, via: 'direct_byok' };
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28000);
  try {
    const resp = await fetch('/api/gemini-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, inlineData, useGoogleSearch }),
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
      e.message.includes('GEMINI_API_KEY') || e.message.includes('Gemini')
        ? e.message
        : 'AI 서버 프록시를 사용할 수 없습니다. 상단 [API 설정]에서 본인의 Gemini API 키를 입력하면 브라우저에서 바로 AI 분석이 동작합니다.'
    );
  }
}

const LISTING_SCHEMA_GUIDE = `{
  "propertyName": string | null,
  "address": string | null,
  "monthlyRent": number | null,
  "deposit": number | null,
  "managementFee": number | null,
  "includeWaterInMgmt": boolean | null,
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

  const res = await callGemini({ prompt, clientApiKey });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

export async function analyzeListingScreenshotWithGemini(base64Data, mimeType, clientApiKey) {
  const prompt = `당신은 한국 부동산 매물(네이버 부동산·직방·다방·당근 부동산·피터팬·중개인 문자/카톡 캡처) 판독 전문가입니다.
첨부된 매물 화면 스크린샷을 꼼꼼히 읽어 확인 가능한 항목만 JSON으로 추출하세요.

판독 규칙:
- 금액은 모두 '원' 단위 숫자 (예: 1,000/60 -> deposit: 10000000, monthlyRent: 600000; 관리비 7만 -> managementFee: 70000).
- "공급/전용 33.1㎡/24.5㎡"처럼 둘 다 표기되어 있으면 반드시 뒤쪽 '전용면적(24.5)'을 areaM2에 넣으세요.
- "사용승인일 2014.05.12" -> permitYear: 2014.
- "해당층/총층 5/5층"처럼 최상층이면 floorPosition: "top_floor", 1층이면 "first_floor", 반지하/B1이면 "semi_basement", 필로티 언급 시 "piloti_second", 중간층은 "middle_floor".
- 관리비 포함 항목에 수도/가스/전기/인터넷이 체크되거나 적혀 있으면 해당 boolean을 true로, 인터넷 포함 시 internetFee: 0으로 설정하세요.
- 화면에서 보이지 않는 값은 절대 추측하지 말고 null로 두세요.

반드시 아래 JSON 스키마만 출력하세요:
${LISTING_SCHEMA_GUIDE}`;

  const res = await callGemini({
    prompt,
    inlineData: { data: base64Data, mimeType },
    clientApiKey,
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

export async function lookupBuildingByAddressWithGemini(address, clientApiKey) {
  const prompt = `당신은 대한민국 건축물·부동산 정보 조사 전문가입니다.
Google 검색을 통해 아래 주소에 위치한 실제 건물(아파트, 오피스텔, 빌라, 상가 등)의 확인 가능한 공개 건축 정보만 JSON으로 정리하세요.
확실히 검색되지 않는 항목은 절대 추측하거나 지어내지 말고 반드시 null로 두세요.

대상 주소: ${address}

반드시 아래 JSON 스키마만 출력하세요:
{
  "found": boolean,
  "propertyName": string | null,
  "permitYear": number | null,
  "totalFloors": number | null,
  "undergroundFloors": number | null,
  "spaceType": "studio" | "tworoom" | "officetel" | "apartment" | "commercial" | null,
  "heatingSystem": "gas_condensing" | "gas_standard" | "district_heating" | "electric_storage" | "electric_panel" | "ehp_heatpump" | null,
  "structure": string | null,
  "summary": string
}`;

  const res = await callGemini({
    prompt,
    clientApiKey,
    useGoogleSearch: true,
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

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
  });
  const parsed = extractJsonObject(res.text);
  return { parsed, via: res.via };
}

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
