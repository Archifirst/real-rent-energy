/**
 * Vercel Serverless Function: 국토교통부 건축HUB 건축물대장(BldRgstHubService) + 법정동코드(StanReginCd) 프록시
 */

import { enforceAccessCode } from './_access.js';

async function resolveRegionCodeFromAddress(address, encodedKey) {
  // 주소에서 "시/구 동/읍/면/가" 부분 추출 (지번 숫자 앞까지)
  const regionMatch = String(address || '')
    .trim()
    .match(/([가-힣]+(?:시|도)?\s*[가-힣]+(?:구|군|시)\s+[가-힣0-9]+(?:동|읍|면|가|리))/);
  const queryName = regionMatch ? regionMatch[1].trim() : String(address || '').replace(/\d+(?:-\d+)?/g, '').trim();
  if (!queryName) return null;

  const url = `https://apis.data.go.kr/1741000/StanReginCd/getStanReginCdList?serviceKey=${encodedKey}&pageNo=1&numOfRows=5&type=json&flag=Y&locatadd_nm=${encodeURIComponent(queryName)}`;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return null;
    const data = await resp.json();
    const rows = data?.StanReginCd?.[1]?.row;
    if (Array.isArray(rows) && rows.length > 0) {
      const code = String(rows[0].region_cd || '').replace(/\D/g, '');
      if (code.length === 10) {
        return { sigunguCd: code.slice(0, 5), bjdongCd: code.slice(5, 10) };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  if (!enforceAccessCode(req, res)) {
    return;
  }
  const { address = '', sigunguCd = '', bjdongCd = '', bun = '0000', ji = '0000', serviceKey } = req.body || {};
  const key = String(serviceKey || process.env.DATA_GO_KR_SERVICE_KEY || '').trim();
  if (!key) {
    return res.status(200).json({
      ok: false,
      message: 'DATA_GO_KR_SERVICE_KEY 환경변수가 설정되지 않았습니다.',
    });
  }

  const encodedKey = key.includes('%') ? key : encodeURIComponent(key);
  let sCd = String(sigunguCd).replace(/\D/g, '');
  let bCd = String(bjdongCd).replace(/\D/g, '');

  // 법정동코드가 없으면 주소에서 자동 조회 시도
  if ((sCd.length !== 5 || bCd.length !== 5) && address) {
    const resolved = await resolveRegionCodeFromAddress(address, encodedKey);
    if (resolved) {
      sCd = resolved.sigunguCd;
      bCd = resolved.bjdongCd;
    }
  }

  if (sCd.length !== 5 || bCd.length !== 5) {
    return res.status(200).json({
      ok: false,
      message: '법정동코드를 찾지 못했습니다. [주소 검색] 버튼을 이용해 주소를 선택해 주세요.',
    });
  }

  const cleanBun = String(bun || '0').replace(/\D/g, '').padStart(4, '0');
  const cleanJi = String(ji || '0').replace(/\D/g, '').padStart(4, '0');
  const url = `https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?serviceKey=${encodedKey}&sigunguCd=${sCd}&bjdongCd=${bCd}&platGbCd=0&bun=${cleanBun}&ji=${cleanJi}&numOfRows=5&pageNo=1&_type=json`;

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    const items = data?.response?.body?.items?.item;
    const record = Array.isArray(items) ? items[0] : items;
    if (!record) {
      return res.status(200).json({
        ok: false,
        resolvedCodes: { sigunguCd: sCd, bjdongCd: bCd, bun: cleanBun, ji: cleanJi },
        message: '해당 지번의 건축물대장 표제부를 찾지 못했습니다.',
      });
    }
    const useApr = String(record.useAprDay || '');
    return res.status(200).json({
      ok: true,
      resolvedCodes: { sigunguCd: sCd, bjdongCd: bCd, bun: cleanBun, ji: cleanJi },
      record: {
        bldNm: record.bldNm || '',
        platPlc: record.platPlc || '',
        mainPurpsCdNm: record.mainPurpsCdNm || '',
        strctCdNm: record.strctCdNm || '',
        useAprDay: useApr,
        permitYear: /^\d{4}/.test(useApr) ? Number(useApr.slice(0, 4)) : null,
        grndFlrCnt: record.grndFlrCnt,
        ugrndFlrCnt: record.ugrndFlrCnt,
        totArea: record.totArea,
      },
    });
  } catch (err) {
    return res.status(200).json({ ok: false, message: `건축물대장 조회 실패: ${err.message}` });
  }
}
