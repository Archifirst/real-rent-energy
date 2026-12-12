/**
 * 추정치 기반 불확실성 전파(RSS — Root Sum of Squares) 및 데이터 신뢰도 평가 엔진
 *
 * 엔지니어링 근거:
 * - ASHRAE Guideline 14 (Measurement of Energy, Demand, and Water Savings) 및
 *   ISO/IEC Guide 98-3 (GUM: Guide to the Expression of Uncertainty in Measurement) 오차 전파 원리
 * - 입력 데이터가 '도면 실측 > 건축물대장 > 사용자 직접 입력 > 한국 평균 추정치' 중
 *   어디에서 왔는지에 따라 공과금 추정 오차(±%)와 개선 가능 항목을 투명하게 제시합니다.
 */

export function evaluateUncertainty(input, simResult, costResult) {
  const factors = [];

  // 1. 단열성능(U-value) 출처 오차
  if (input.blueprintOverrideEnabled) {
    factors.push({
      id: 'envelope',
      label: '외피 단열성능 (도면 실측값 적용)',
      status: 'verified',
      sigmaPct: 5.0,
      tip: '도면 기준 단열성능이 반영되어 오차가 가장 낮습니다.',
    });
  } else if (input.ledgerVerified) {
    factors.push({
      id: 'envelope',
      label: '외피 단열성능 (건축물대장 준공년도 법규 추정)',
      status: 'partial',
      sigmaPct: 11.5,
      tip: '건축 도면(단열재 두께·창호 사양)을 업로드하면 단열 오차를 ±5% 이내로 줄일 수 있습니다.',
    });
  } else {
    factors.push({
      id: 'envelope',
      label: '외피 단열성능 (입력 연도 법규 추정)',
      status: 'estimated',
      sigmaPct: 15.0,
      tip: '실제 시공 노후화·결로·단열 누락 가능성 존재. 건축물대장 조회 또는 도면 업로드를 권장합니다.',
    });
  }

  // 2. 창호 면적 출처 오차
  if (input.customWindowsEnabled) {
    factors.push({
      id: 'windows',
      label: '향별 창호 면적 (직접 입력)',
      status: 'verified',
      sigmaPct: 4.0,
      tip: '각 방위별 창호 면적이 반영되었습니다.',
    });
  } else {
    factors.push({
      id: 'windows',
      label: '창호 면적 (공간유형 평균 창면적비 추정)',
      status: 'estimated',
      sigmaPct: 9.0,
      tip: '실제 통창 여부나 방위별 창 크기를 입력하면 일사·열손실 오차가 크게 줄어듭니다.',
    });
  }

  // 3. 냉난방 설비 스펙 출처 오차
  const hEst = simResult.equipment.heatingPowerEstimated;
  const cEst = simResult.equipment.coolingPowerEstimated;
  if (!hEst && !cEst) {
    factors.push({
      id: 'hvac',
      label: '냉난방 설비 효율·용량 (직접 입력)',
      status: 'verified',
      sigmaPct: 4.5,
      tip: '설비 명판(W/효율)이 반영되었습니다.',
    });
  } else {
    factors.push({
      id: 'hvac',
      label: '냉난방 설비 용량·효율 (평수별 평균 추정)',
      status: 'estimated',
      sigmaPct: 8.5,
      tip: '보일러 콘덴싱 여부·에어컨 에너지소비효율등급(정속/인버터)을 확인하면 정확도가 높아집니다.',
    });
  }

  // 4. 필로티·층 경계조건 오차
  if (input.floorPosition === 'piloti_second' && !input.pilotiRatioUserTouched) {
    factors.push({
      id: 'boundary',
      label: '필로티 걸침 비율 (기본값 추정)',
      status: 'estimated',
      sigmaPct: 10.0,
      tip: '실제 주차장 천장 위에 내 방이 몇 % 걸쳐 있는지 확인해 슬라이더를 맞추세요.',
    });
  } else {
    factors.push({
      id: 'boundary',
      label: '수직 층 위치 및 외기 접면 조건',
      status: 'verified',
      sigmaPct: 3.5,
      tip: '층 경계 조건이 반영되었습니다.',
    });
  }

  // 5. 기상 및 사용자 생활패턴 변동성 (고유 불확실성)
  factors.push({
    id: 'weather_behavior',
    label: '기상 편차(한파·폭염) 및 생활습관 변동',
    status: 'inherent',
    sigmaPct: 9.5,
    tip: '평년 기상 대비 이상한파/폭염 또는 환기 습관에 따라 변동할 수 있는 자연 오차입니다.',
  });

  // RSS 합성 오차 (공과금 변동비 기준 ±%)
  const utilityUncertaintyPct = Number(
    Math.sqrt(factors.reduce((sum, f) => sum + f.sigmaPct * f.sigmaPct, 0)).toFixed(1)
  );

  // 공과금에 적용되는 ±원 및 실질 월세 전체 대비 ±%
  const avgUtil = costResult.summary.avgUtilityWon;
  const deltaUtilityWon = Math.round(avgUtil * (utilityUncertaintyPct / 100));
  const avgReal = costResult.summary.avgRealMonthlyWon;
  const totalRentUncertaintyPct = avgReal > 0 ? Number(((deltaUtilityWon / avgReal) * 100).toFixed(1)) : 0;

  // 겨울 피크월 오차 범위
  const winterPeak = costResult.summary.winterPeak;
  const winterDeltaWon = Math.round(winterPeak.utilityWon * (utilityUncertaintyPct / 100));

  // 신뢰도 점수 (0~100): 최대 RSS(~25%) -> 62점, 최소 RSS(~11%) -> 94점
  const confidenceScore = Math.round(Math.max(55, Math.min(96, 112 - utilityUncertaintyPct * 1.9)));
  const confidenceGrade =
    confidenceScore >= 85 ? '높음 (정밀)' : confidenceScore >= 73 ? '보통 (표준 추정)' : '참고용 (평균 추정 다수)';

  // 오차를 가장 많이 줄일 수 있는 상위 개선 포인트
  const topImprovements = factors
    .filter((f) => f.status === 'estimated' || f.status === 'partial')
    .sort((a, b) => b.sigmaPct - a.sigmaPct)
    .slice(0, 3);

  return {
    confidenceScore,
    confidenceGrade,
    utilityUncertaintyPct,
    totalRentUncertaintyPct,
    deltaUtilityWon,
    expectedMinMonthlyWon: Math.max(costResult.summary.monthlyRent, avgReal - deltaUtilityWon),
    expectedMaxMonthlyWon: avgReal + deltaUtilityWon,
    winterMinWon: Math.max(costResult.summary.monthlyRent, winterPeak.realMonthlyTotalWon - winterDeltaWon),
    winterMaxWon: winterPeak.realMonthlyTotalWon + winterDeltaWon,
    factors,
    topImprovements,
  };
}
