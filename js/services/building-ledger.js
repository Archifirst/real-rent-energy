/**
 * 주소지 기반 건물 정보 자동 조회 서비스
 */

import { extractSigunguCodeFromAddress, inferClimateZoneFromAddress } from '../data/regions.js';
import { lookupBuildingByAddressWithGemini } from './gemini-client.js';

const KAKAO_POSTCODE_CDN = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
let kakaoLoaderPromise = null;

export function parseJibunNumbers(jibunAddress = '') {
  const str = String(jibunAddress || '').trim();
  const match = str.match(/(?:산\s*)?(\d{1,4})(?:-(\d{1,4}))?\s*$/);
  if (!match) {
    const mid = str.match(/[동읍면가리]\s+(?:산\s*)?(\d{1,4})(?:-(\d{1,4}))?/);
    if (!mid) return { bun: '', ji: '' };
    return {
      bun: mid[1].padStart(4, '0'),
      ji: (mid[2] || '0').padStart(4, '0'),
    };
  }
  return {
    bun: match[1].padStart(4, '0'),
    ji: (match[2] || '0').padStart(4, '0'),
  };
}

export function mapMainPurposeToSpaceType(mainPurpsCdNm = '') {
  const p = String(mainPurpsCdNm || '');
  if (/오피스텔/.test(p)) return 'officetel';
  if (/아파트/.test(p)) return 'apartment';
  if (/근린생활|업무시설|판매시설|교육|공장/.test(p)) return 'commercial';
  if (/다세대|연립/.test(p)) return 'tworoom';
  if (/다가구|단독/.test(p)) return 'studio';
  return null;
}

function ensureKakaoPostcodeLoaded() {
  if (window.daum && window.daum.Postcode) {
    return Promise.resolve();
  }
  if (kakaoLoaderPromise) return kakaoLoaderPromise;

  kakaoLoaderPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = KAKAO_POSTCODE_CDN;
    script.async = true;
    script.onload = () => {
      if (window.daum && window.daum.Postcode) resolve();
      else reject(new Error('카카오 주소 검색 모듈 초기화 실패'));
    };
    script.onerror = () => {
      kakaoLoaderPromise = null;
      reject(new Error('카카오 주소 검색 스크립트를 불러오지 못했습니다. 네트워크를 확인하거나 주소를 직접 입력해 주세요.'));
    };
    document.head.appendChild(script);
  });
  return kakaoLoaderPromise;
}

export async function openKakaoAddressSearch() {
  await ensureKakaoPostcodeLoaded();
  return new Promise((resolve) => {
    new window.daum.Postcode({
      oncomplete(data) {
        const roadAddress = data.roadAddress || '';
        const jibunAddress = data.jibunAddress || data.autoJibunAddress || '';
        const displayAddress = roadAddress || jibunAddress;
        const bcode = String(data.bcode || '').replace(/\D/g, '');
        const sigunguCd = bcode.length === 10 ? bcode.slice(0, 5) : '';
        const bjdongCd = bcode.length === 10 ? bcode.slice(5, 10) : '';
        const { bun, ji } = parseJibunNumbers(jibunAddress);
        resolve({
          address: displayAddress,
          roadAddress,
          jibunAddress,
          buildingName: data.buildingName || '',
          isApartment: data.apartment === 'Y',
          sigunguCd,
          bjdongCd,
          bun,
          ji,
          climateZone: inferClimateZoneFromAddress(displayAddress || jibunAddress),
        });
      },
    }).open();
  });
}

export async function queryBuildingLedger({ address = '', sigunguCd = '', bjdongCd = '', bun = '', ji = '', serviceKey = '' }) {
  const autoGu = extractSigunguCodeFromAddress(address);
  const resolvedSigungu = (sigunguCd || autoGu?.sigunguCd || '').trim();
  const parsedJibun = parseJibunNumbers(address);
  const resolvedBun = (bun || parsedJibun.bun || '').trim();
  const resolvedJi = (ji || parsedJibun.ji || '0000').trim();
  const inferredZone = inferClimateZoneFromAddress(address);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);
  try {
    const resp = await fetch('/api/building-ledger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: String(address || '').trim(),
        sigunguCd: resolvedSigungu,
        bjdongCd: String(bjdongCd || '').trim(),
        bun: resolvedBun ? resolvedBun.padStart(4, '0') : '',
        ji: resolvedJi ? resolvedJi.padStart(4, '0') : '0000',
        serviceKey: serviceKey || undefined,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.ok) {
      const data = await resp.json();
      if (data.ok && data.record) {
        return {
          ok: true,
          mode: 'live_api',
          record: data.record,
          resolvedCodes: data.resolvedCodes || null,
          inferredZone,
          message: `국토부 건축물대장 공식 표제부 확인 완료 (${data.record.bldNm || data.record.platPlc || '확인됨'})`,
        };
      }
      return {
        ok: false,
        mode: 'api_notice',
        inferredZone,
        detectedSigungu: autoGu,
        message: data.message || '건축물대장 응답에서 일치하는 표제부를 찾지 못했습니다.',
      };
    }
  } catch {
    clearTimeout(timer);
  }

  return {
    ok: Boolean(inferredZone),
    mode: 'address_fallback',
    inferredZone,
    detectedSigungu: autoGu,
    message: inferredZone
      ? `주소에서 기후권역(${inferredZone})을 자동 설정했습니다.`
      : '주소를 시/구 단위까지 입력하시면 기후권역과 건물 정보를 조회할 수 있습니다.',
  };
}

export async function lookupBuildingInfoByAddress({
  address = '',
  sigunguCd = '',
  bjdongCd = '',
  bun = '',
  ji = '',
  ledgerServiceKey = '',
  geminiApiKey = '',
}) {
  const trimmedAddr = String(address || '').trim();
  const inferredZone = inferClimateZoneFromAddress(trimmedAddr);
  if (!trimmedAddr && (!sigunguCd || !bjdongCd)) {
    return {
      ok: false,
      mode: 'empty',
      message: '먼저 주소지를 입력하거나 [주소 검색] 버튼을 눌러 건물을 선택해 주세요.',
    };
  }

  const ledgerRes = await queryBuildingLedger({
    address: trimmedAddr,
    sigunguCd,
    bjdongCd,
    bun,
    ji,
    serviceKey: ledgerServiceKey,
  });

  if (ledgerRes.mode === 'live_api' && ledgerRes.record) {
    const rec = ledgerRes.record;
    const mappedSpace = mapMainPurposeToSpaceType(rec.mainPurpsCdNm);
    return {
      ok: true,
      mode: 'official_ledger',
      inferredZone,
      resolvedCodes: ledgerRes.resolvedCodes,
      extracted: {
        propertyName: rec.bldNm || undefined,
        address: rec.platPlc || trimmedAddr,
        climateZone: inferredZone || undefined,
        permitYear: rec.permitYear || undefined,
        spaceType: mappedSpace || undefined,
        tariffType: mappedSpace === 'commercial' ? 'commercial' : undefined,
      },
      record: rec,
      message: `[공식 건축물대장 확인] ${rec.bldNm || rec.platPlc} · 사용승인일 ${rec.useAprDay || '-'} · 용도 ${rec.mainPurpsCdNm || '-'} · 구조 ${rec.strctCdNm || '-'} · 지상 ${rec.grndFlrCnt || '-'}층 / 지하 ${rec.ugrndFlrCnt || 0}층`,
    };
  }

  if (trimmedAddr) {
    try {
      const { parsed, via } = await lookupBuildingByAddressWithGemini(trimmedAddr, geminiApiKey);
      if (parsed && (parsed.found || parsed.permitYear || parsed.propertyName)) {
        return {
          ok: true,
          mode: 'ai_search_fallback',
          via,
          inferredZone,
          extracted: {
            propertyName: parsed.propertyName || undefined,
            climateZone: inferredZone || undefined,
            permitYear: parsed.permitYear || undefined,
            spaceType: parsed.spaceType || undefined,
            tariffType: parsed.spaceType === 'commercial' ? 'commercial' : undefined,
            heatingSystem: parsed.heatingSystem || undefined,
          },
          aiRecord: parsed,
          message: `[AI 공개정보 참고 · 현장 확인 권장] ${parsed.propertyName || trimmedAddr}${parsed.permitYear ? ` · ${parsed.permitYear}년 준공` : ''}${parsed.totalFloors ? ` · 지상 ${parsed.totalFloors}층` : ''}${parsed.structure ? ` · ${parsed.structure}` : ''}. ${parsed.summary || ''}`,
        };
      }
    } catch {
      // ignore fallback error
    }
  }

  return {
    ok: Boolean(inferredZone),
    mode: 'climate_only',
    inferredZone,
    extracted: inferredZone ? { climateZone: inferredZone } : {},
    message: `${ledgerRes.message} (상세 건물정보 자동 조회는 [주소 검색]으로 지번을 선택한 뒤 공공데이터포털 건축물대장 키 또는 Gemini AI 키가 설정되어 있으면 자동 반영됩니다.)`,
  };
}
