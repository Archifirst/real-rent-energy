/**
 * 국내 부동산 플랫폼(네이버 부동산, 직방, 다방, 당근 부동산, 피터팬 등) URL 감지,
 * 서버 메타데이터 조회, 그리고 한국어 매물 텍스트(네이버 부동산 전용 포맷 포함) 휴리스틱 파싱 모듈
 */

import { inferClimateZoneFromAddress, inferWeatherStationFromAddress } from '../data/regions.js';

export const PLATFORM_PATTERNS = [
  { id: 'naver', name: '네이버 부동산', match: /land\.naver\.com|new\.land\.naver\.com|fin\.land\.naver\.com/i },
  { id: 'zigbang', name: '직방', match: /zigbang\.com/i },
  { id: 'dabang', name: '다방', match: /dabangapp\.com/i },
  { id: 'daangn', name: '당근 부동산', match: /daangn\.com|karrotmarket\.com/i },
  { id: 'peterpan', name: '피터팬의 좋은방 구하기', match: /peterpanz\.com/i },
  { id: 'hogangnono', name: '호갱노노', match: /hogangnono\.com/i },
];

export function detectListingPlatform(url = '') {
  const trimmed = String(url || '').trim();
  if (!trimmed) return null;
  for (const p of PLATFORM_PATTERNS) {
    if (p.match.test(trimmed)) return p;
  }
  return { id: 'other', name: '기타 부동산 링크' };
}

/**
 * 한국어 매물 설명 텍스트(네이버 부동산 복사 텍스트 포함)에서
 * 보증금·월세·관리비·전용면적·층수·향·준공년도·설비 자동 추출
 */
export function parseKoreanListingText(rawText = '', sourceUrl = '') {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  const extracted = {};
  const foundFields = [];

  const platform = detectListingPlatform(sourceUrl);
  if (platform) {
    extracted.sourcePlatform = platform.name;
  }
  if (!text) {
    return { extracted, foundFields, platform };
  }

  // 1. 월세 / 보증금 파싱
  // 패턴 A: "월세 1,000/60", "보증금 1,000만원 / 월세 55만원", "보증금 2000/월세 70", "1000 / 60"
  const rentSlash = text.match(
    /(?:월세|보증금)?\s*([0-9,]{2,6})\s*(?:만(?:원)?)?\s*\/\s*(?:월세\s*)?([0-9,]{2,4})\s*(?:만(?:원)?)?/
  );
  if (rentSlash) {
    const depMan = Number(rentSlash[1].replace(/,/g, ''));
    const rentMan = Number(rentSlash[2].replace(/,/g, ''));
    if (depMan >= 50 && depMan <= 500000) {
      extracted.deposit = depMan * 10000;
      foundFields.push('보증금');
    }
    if (rentMan >= 10 && rentMan <= 2000) {
      extracted.monthlyRent = rentMan * 10000;
      foundFields.push('월세');
    }
  } else {
    const rentOnly = text.match(/월세\s*([0-9,]+)\s*만/);
    if (rentOnly) {
      extracted.monthlyRent = Number(rentOnly[1].replace(/,/g, '')) * 10000;
      foundFields.push('월세');
    }
    const depOnly = text.match(/보증금\s*([0-9,]+)\s*만/);
    if (depOnly) {
      extracted.deposit = Number(depOnly[1].replace(/,/g, '')) * 10000;
      foundFields.push('보증금');
    }
  }

  // 2. 관리비 및 포함 항목
  const mgmtMatch = text.match(/관리비\s*(?:약\s*|월\s*)?([0-9]+(?:\.[0-9]+)?)\s*만/);
  if (mgmtMatch) {
    extracted.managementFee = Math.round(Number(mgmtMatch[1]) * 10000);
    foundFields.push('관리비');
  } else {
    const mgmtWon = text.match(/관리비\s*(?:약\s*|월\s*)?([0-9,]{5,7})\s*원/);
    if (mgmtWon) {
      extracted.managementFee = Number(mgmtWon[1].replace(/,/g, ''));
      foundFields.push('관리비');
    }
  }
  if (/수도\s*(?:요금|료)?\s*포함|관리비[^.)\n]{0,25}수도/.test(text)) extracted.includeWaterInMgmt = true;
  if (/가스\s*(?:비|료)?\s*포함|관리비[^.)\n]{0,25}가스/.test(text)) extracted.includeGasInMgmt = true;
  if (/전기\s*(?:세|요금|비|료)?\s*포함|관리비[^.)\n]{0,25}전기/.test(text)) extracted.includeElectricInMgmt = true;
  if (/인터넷\s*(?:포함|무료)|관리비[^.)\n]{0,25}인터넷/.test(text)) {
    extracted.includeInternetInMgmt = true;
    extracted.internetFee = 0;
  }

  // 3. 전용면적 (네이버 부동산 "공급/전용 33.1㎡/24.5㎡" 또는 "계약/전용 35/24.5m²" 패턴 최우선!)
  const naverSupplyExcl = text.match(
    /(?:공급|계약)\s*\/\s*전용(?:면적)?\s*[0-9]+(?:\.[0-9]+)?\s*(?:㎡|m2|m²)?\s*\/\s*([0-9]+(?:\.[0-9]+)?)\s*(?:㎡|m2|m²)?/i
  );
  const exclExplicit = text.match(/전용(?:면적)?\s*[:：]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:㎡|m2|m²|제곱미터)/i);
  const areaM2Match = text.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:㎡|m2|m²|제곱미터)/i);
  const pyeongMatch = text.match(/(?:전용\s*)?([0-9]+(?:\.[0-9]+)?)\s*평/);

  if (naverSupplyExcl) {
    const val = Number(naverSupplyExcl[1]);
    if (val >= 6 && val <= 400) {
      extracted.areaM2 = Number(val.toFixed(1));
      foundFields.push('전용면적');
    }
  } else if (exclExplicit) {
    const val = Number(exclExplicit[1]);
    if (val >= 6 && val <= 400) {
      extracted.areaM2 = Number(val.toFixed(1));
      foundFields.push('전용면적');
    }
  } else if (areaM2Match) {
    const val = Number(areaM2Match[1]);
    if (val >= 6 && val <= 400) {
      extracted.areaM2 = Number(val.toFixed(1));
      foundFields.push('전용면적');
    }
  } else if (pyeongMatch) {
    const val = Number(pyeongMatch[1]) * 3.3058;
    if (val >= 6 && val <= 400) {
      extracted.areaM2 = Number(val.toFixed(1));
      foundFields.push('전용면적');
    }
  }

  // 4. 사용승인일 / 준공년도 (네이버 부동산 "사용승인일 2014.05.12" 포함)
  const naverApproval = text.match(/사용승인일?\s*[:：]?\s*(19[7-9][0-9]|20[0-2][0-9])/);
  const yearMatch = text.match(/(19[7-9][0-9]|20[0-2][0-9])\s*(?:년|\.\d{1,2})\s*(?:준공|사용승인|건축|신축|완공)?/);
  if (naverApproval) {
    extracted.permitYear = Number(naverApproval[1]);
    foundFields.push('사용승인년도');
  } else if (yearMatch) {
    extracted.permitYear = Number(yearMatch[1]);
    foundFields.push('준공년도');
  }

  // 5. 층 위치 및 필로티/옥탑/최상층 판별 (네이버 부동산 "해당층/총층 2/5층" 포함)
  const naverFloor = text.match(/해당층\s*\/\s*총층\s*[:：]?\s*([B지하]*\s*\d+|저|중|고|옥탑|반지하)\s*층?\s*\/\s*(\d+)\s*층?/);
  const floorSlash = text.match(/([B지하]*\s*\d+|옥탑|반지하)\s*층?\s*\/\s*(\d+)\s*층?/);
  const matchedFloor = naverFloor || floorSlash;

  if (/옥탑/.test(text)) {
    extracted.floorPosition = 'rooftop';
    foundFields.push('층 위치(옥탑)');
  } else if (/반지하|지하\s*1?층|B1\b/i.test(text)) {
    extracted.floorPosition = 'semi_basement';
    foundFields.push('층 위치(반지하)');
  } else if (/필로티/.test(text)) {
    extracted.floorPosition = 'piloti_second';
    extracted.pilotiRatioPct = 60;
    extracted.pilotiRatioUserTouched = false;
    foundFields.push('층 위치(필로티)');
  } else if (matchedFloor) {
    const rawCur = String(matchedFloor[1]);
    const total = Number(matchedFloor[2]);
    if (/지하|B/i.test(rawCur)) {
      extracted.floorPosition = 'semi_basement';
      foundFields.push('층 위치(반지하)');
    } else if (rawCur === '중' || rawCur === '저' || rawCur === '고') {
      extracted.floorPosition = 'middle_floor';
      foundFields.push(`층 위치(${rawCur}층)`);
    } else {
      const cur = Number(rawCur.replace(/\D/g, ''));
      if (cur === 1) {
        extracted.floorPosition = 'first_floor';
        foundFields.push('층 위치(1층)');
      } else if (cur > 0 && total > 0 && cur === total) {
        extracted.floorPosition = 'top_floor';
        foundFields.push('층 위치(최상층)');
      } else if (cur > 1 && total > cur) {
        extracted.floorPosition = 'middle_floor';
        foundFields.push('층 위치(중간층)');
      }
    }
  } else if (/최상층|탑층/.test(text)) {
    extracted.floorPosition = 'top_floor';
    foundFields.push('층 위치(최상층)');
  } else if (/\b1층\b/.test(text)) {
    extracted.floorPosition = 'first_floor';
    foundFields.push('층 위치(1층)');
  }

  // 6. 향 (Orientation — "방향 남향(거실 기준)" 포함)
  const orientMap = [
    ['남동향', 'SE'], ['남서향', 'SW'], ['북동향', 'NE'], ['북서향', 'NW'],
    ['남향', 'S'], ['동향', 'E'], ['서향', 'W'], ['북향', 'N'],
  ];
  for (const [kw, code] of orientMap) {
    if (text.includes(kw)) {
      extracted.orientation = code;
      foundFields.push(`향(${kw})`);
      break;
    }
  }

  // 7. 주소 및 기후권역 추출 (지번 포함 지원)
  const addrMatch = text.match(
    /((?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)[가-힣]*(?:\s+[가-힣0-9]+(?:시|군|구))(?:\s+[가-힣0-9]+(?:동|읍|면|가|로|길))(?:\s+\d+(?:-\d+)?)?)/
  );
  if (addrMatch) {
    extracted.address = addrMatch[1].trim();
    foundFields.push('주소');
    const matchedStation = inferWeatherStationFromAddress(extracted.address);
    if (matchedStation) {
      extracted.weatherStation = matchedStation.station;
      extracted.climateZone = matchedStation.zone;
    } else {
      const zone = inferClimateZoneFromAddress(extracted.address);
      if (zone) extracted.climateZone = zone;
    }
  } else {
    const matchedStation = inferWeatherStationFromAddress(text);
    if (matchedStation) {
      extracted.weatherStation = matchedStation.station;
      extracted.climateZone = matchedStation.zone;
    } else {
      const zone = inferClimateZoneFromAddress(text);
      if (zone) extracted.climateZone = zone;
    }
  }

  // 8. 공간 유형
  if (/상가|사무실|오피스\b|근린생활/.test(text)) {
    extracted.spaceType = 'commercial';
    extracted.tariffType = 'commercial';
    foundFields.push('공간유형(상가/사무실)');
  } else if (/오피스텔/.test(text)) {
    extracted.spaceType = 'officetel';
    foundFields.push('공간유형(오피스텔)');
  } else if (/아파트/.test(text)) {
    extracted.spaceType = 'apartment';
    foundFields.push('공간유형(아파트)');
  } else if (/투룸|쓰리룸|빌라|다세대/.test(text)) {
    extracted.spaceType = 'tworoom';
    foundFields.push('공간유형(투룸/빌라)');
  } else if (/원룸|다가구/.test(text)) {
    extracted.spaceType = 'studio';
    foundFields.push('공간유형(원룸)');
  }

  // 9. 냉난방 설비
  if (/지역난방|열병합/.test(text)) {
    extracted.heatingSystem = 'district_heating';
    foundFields.push('난방(지역난방)');
  } else if (/전기판넬|전기필름|전기난방|심야전기/.test(text)) {
    extracted.heatingSystem = 'electric_panel';
    foundFields.push('난방(전기난방)');
  } else if (/콘덴싱/.test(text)) {
    extracted.heatingSystem = 'gas_condensing';
    foundFields.push('난방(콘덴싱보일러)');
  } else if (/도시가스|개별난방/.test(text)) {
    extracted.heatingSystem = (extracted.permitYear || 2015) >= 2016 ? 'gas_condensing' : 'gas_standard';
    foundFields.push('난방(도시가스)');
  }
  if (/시스템\s*에어컨|천장형\s*에어컨|EHP/i.test(text)) {
    extracted.coolingSystem = 'ehp_system';
    foundFields.push('냉방(시스템에어컨)');
  } else if (/인버터\s*에어컨/.test(text)) {
    extracted.coolingSystem = 'inverter_ac';
    foundFields.push('냉방(인버터에어컨)');
  }

  return { extracted, foundFields, platform };
}

/**
 * 서버 프록시(/api/parse-listing)를 통한 매물 URL 메타데이터 페치 시도
 */
export async function fetchListingUrlMetadata(url) {
  const platform = detectListingPlatform(url);
  if (!url || !/^https?:\/\//i.test(url.trim())) {
    return {
      ok: false,
      platform,
      reason: '유효한 http:// 또는 https:// 매물 링크를 입력해 주세요.',
      extracted: {},
      foundFields: [],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const resp = await fetch('/api/parse-listing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: url.trim() }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = await resp.json();
    const combinedText = [payload.title, payload.description, payload.snippet].filter(Boolean).join(' ');
    const parsed = parseKoreanListingText(combinedText, url);

    if (payload.title && !parsed.extracted.propertyName) {
      parsed.extracted.propertyName = payload.title.slice(0, 60);
    }

    return {
      ok: Boolean(payload.ok && combinedText.length > 0),
      platform,
      rawMeta: payload,
      extracted: parsed.extracted,
      foundFields: parsed.foundFields,
      reason:
        payload.ok && parsed.foundFields.length > 0
          ? `${platform?.name || '매물 링크'}에서 ${parsed.foundFields.length}개 항목을 자동 추출했습니다.`
          : `${platform?.name || '해당 사이트'}는 보안·봇 차단 정책으로 링크 직접 조회가 제한됩니다. 아래 '매물 스크린샷 붙여넣기(Ctrl+V)' 또는 '텍스트 붙여넣기'를 사용하시면 2초 만에 자동 입력됩니다.`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      platform,
      extracted: { sourcePlatform: platform?.name || '직접 입력' },
      foundFields: [],
      reason: `링크 조회가 제한되었습니다(${err.name === 'AbortError' ? '시간 초과' : '보안 차단/프록시 미연결'}). 매물 화면을 캡처해 아래 칸에 붙여넣기(Ctrl+V)하거나 텍스트를 복사해 넣어보세요.`,
    };
  }
}
