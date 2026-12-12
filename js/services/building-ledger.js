/**
 * 국토교통부 건축HUB 건축물대장정보 서비스(BldRgstHubService) 연동 클라이언트
 * - 서버 프록시(/api/building-ledger)를 통해 공공데이터포털 인증키로 실조회
 * - API 키가 없거나 정적 호스팅 환경일 때도 주소 기반 기후대·법규 추정으로 안전하게 폴백
 */

import { extractSigunguCodeFromAddress, inferClimateZoneFromAddress } from '../data/regions.js';

export async function queryBuildingLedger({ address, sigunguCd, bjdongCd, bun, ji, serviceKey }) {
  const autoGu = extractSigunguCodeFromAddress(address);
  const resolvedSigungu = (sigunguCd || autoGu?.sigunguCd || '').trim();
  const inferredZone = inferClimateZoneFromAddress(address);

  // 시군구·법정동·지번이 있으면 서버 프록시로 공공데이터포털 실조회 시도
  if (resolvedSigungu && bjdongCd) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch('/api/building-ledger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sigunguCd: resolvedSigungu,
          bjdongCd: String(bjdongCd).trim(),
          bun: String(bun || '0000').padStart(4, '0'),
          ji: String(ji || '0000').padStart(4, '0'),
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
            inferredZone,
            message: `건축물대장 표제부 조회 완료 (${data.record.bldNm || data.record.platPlc || '확인됨'})`,
          };
        }
        return {
          ok: false,
          mode: 'api_notice',
          inferredZone,
          message: data.message || '건축물대장 응답에서 일치하는 표제부를 찾지 못했습니다.',
        };
      }
    } catch {
      clearTimeout(timer);
    }
  }

  // 폴백: 주소 기반 기후권역 및 시군구 코드 안내
  return {
    ok: Boolean(inferredZone),
    mode: 'address_fallback',
    inferredZone,
    detectedSigungu: autoGu,
    message: inferredZone
      ? `주소에서 기후권역(${inferredZone})과 행정구역${autoGu ? `(${autoGu.gu}, 코드 ${autoGu.sigunguCd})` : ''}을 확인했습니다. 공공데이터포털 건축물대장 키와 법정동코드(5자리)·지번을 입력하시면 공식 사용승인일·주용도·층수·구조를 실시간 조회합니다.`
      : '주소를 시/구 단위까지 입력하시면 기후권역이 자동 설정됩니다.',
  };
}
