/**
 * Vercel Serverless Function: 국토교통부 건축HUB 건축물대장(BldRgstHubService) 프록시
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  const { sigunguCd = '', bjdongCd = '', bun = '0000', ji = '0000', serviceKey } = req.body || {};
  const key = String(serviceKey || process.env.DATA_GO_KR_SERVICE_KEY || '').trim();
  if (!key) {
    return res.status(200).json({
      ok: false,
      message: 'DATA_GO_KR_SERVICE_KEY 환경변수가 설정되지 않았습니다.',
    });
  }
  const sCd = String(sigunguCd).replace(/\D/g, '');
  const bCd = String(bjdongCd).replace(/\D/g, '');
  if (sCd.length !== 5 || bCd.length !== 5) {
    return res.status(400).json({ ok: false, message: '시군구코드(5자리)와 법정동코드(5자리)가 필요합니다.' });
  }

  const encodedKey = key.includes('%') ? key : encodeURIComponent(key);
  const url = `https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?serviceKey=${encodedKey}&sigunguCd=${sCd}&bjdongCd=${bCd}&platGbCd=0&bun=${String(bun).replace(/\D/g, '').padStart(4, '0')}&ji=${String(ji).replace(/\D/g, '').padStart(4, '0')}&numOfRows=5&pageNo=1&_type=json`;

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    const items = data?.response?.body?.items?.item;
    const record = Array.isArray(items) ? items[0] : items;
    if (!record) {
      return res.status(200).json({ ok: false, message: '일치하는 건축물대장 표제부를 찾지 못했습니다.' });
    }
    const useApr = String(record.useAprDay || '');
    return res.status(200).json({
      ok: true,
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
