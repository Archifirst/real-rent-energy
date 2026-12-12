/**
 * 에너지 손실 원인 분석 및 정량적 월세·공과금 절감 지침 생성 엔진
 * (실제 물리·요금 엔진으로 개선 시나리오를 재계산해 현실적인 월/연 절감액을 산출합니다)
 */

import { runBuildingEnergySimulation } from './physics.js';
import { calculateRealRentCosts } from './tariffs.js';

function simulateDeltaAnnualSavings(baseInput, baseAnnualWon, patch) {
  const modified = { ...baseInput, ...patch };
  const sim = runBuildingEnergySimulation(modified);
  const cost = calculateRealRentCosts(modified, sim);
  return Math.max(0, baseAnnualWon - cost.summary.annualTotalWon);
}

export function generateRecommendations(input, simResult, costResult) {
  const actions = [];
  const baseAnnualWon = costResult.summary.annualTotalWon;
  const shares = [...simResult.envelope.heatLossShares].sort((a, b) => b.sharePct - a.sharePct);
  const topLoss = shares[0];

  // 1. 전기 저항 난방(전기판넬 또는 심야계량기 미설치 축열식 보일러) + 주택용 누진제 치명 경고
  const isStorageWithOffPeak =
    input.heatingSystem === 'electric_storage' && simResult?.storageBoiler?.useOffPeakMeter;

  if (
    (input.heatingSystem === 'electric_panel' ||
      (input.heatingSystem === 'electric_storage' && !isStorageWithOffPeak)) &&
    input.tariffType === 'residential'
  ) {
    const gasSwitchSavings = simulateDeltaAnnualSavings(baseInputCopy(input), baseAnnualWon, {
      heatingSystem: 'gas_condensing',
    });
    actions.push({
      priority: 'critical',
      badge: '핵심 경고',
      title: '전기 저항 난방 + 주택용 누진제 조합 (겨울 요금 폭탄 위험)',
      reason: `현재 전기난방이 주택용 누진제(400kWh 초과 시 307.3원/kWh)와 맞물려 겨울 피크월 공과금이 급등합니다. 도시가스 보일러 매물과 비교 시 연 약 ${Math.round(gasSwitchSavings / 10000).toLocaleString()}만 원 차이가 납니다.`,
      monthlySavingWon: Math.round(gasSwitchSavings / 12),
      checklist: '계약 전 심야전력(갑) 계량기 별도 여부 또는 전기요금 상한(정액 포함) 특약 여부를 반드시 확인하세요.',
    });
  } else if (isStorageWithOffPeak) {
    const sb = simResult.storageBoiler;
    const ecoSavings =
      sb.tempProfile !== 'eco'
        ? simulateDeltaAnnualSavings(baseInputCopy(input), baseAnnualWon, {
            storageBoiler: { ...(input.storageBoiler || {}), useOffPeakMeter: true, tempProfile: 'eco' },
          })
        : Math.round(sb.annualStandbyLossKwh * 0.2 * 110);
    actions.push({
      priority: sb.shortageMonths.length > 0 ? 'high' : 'medium',
      badge: sb.shortageMonths.length > 0 ? '심야 축열 용량 주의' : '심야전기 축열 관리',
      title:
        sb.shortageMonths.length > 0
          ? `겨울 심야 축열 용량 부족 가능 (${sb.shortageMonths.join(', ')})`
          : `축열조 방열손실(연 ${sb.annualStandbyLossKwh.toLocaleString()}kWh) · 계절별 축열온도 최적화`,
      reason:
        sb.shortageMonths.length > 0
          ? `심야 10시간 충전 상한을 초과해 주간 보조 가열이 발생할 수 있습니다. 축열조(${sb.tankVolumeL}L)는 겨울철 하루 약 ${sb.winterCoolingRateCPerDay}°C씩 식으므로 보일러실 단열과 환절기 축열온도 하향이 필수입니다.`
          : `축열조(${sb.tankVolumeL}L)가 겨울철 하루 약 ${sb.winterCoolingRateCPerDay}°C, 여름철 약 ${sb.summerCoolingRateCPerDay}°C씩 자연 냉각되며 월평균 ${sb.avgMonthlyStandbyKwh}kWh의 대기 방열손실이 발생합니다. 계절별 축열온도를 절약 세팅(75/58~65/50°C)으로 조절하면 요금을 줄일 수 있습니다.`,
      monthlySavingWon: Math.round(ecoSavings / 12),
      checklist: '실제 세대에 한전 심야전력(갑) 전용 계량기가 분리되어 있는지, 보일러실 방풍·단열 상태가 양호한지 반드시 확인하세요.',
    });
  }

  // 2. 누진 3단계 진입 경고
  if (costResult.summary.progressiveMonths.length > 0) {
    actions.push({
      priority: 'high',
      badge: '누진 3단계 경보',
      title: `전기요금 누진 3단계 진입 예상 (${costResult.summary.progressiveMonths.join(', ')})`,
      reason: '월 400kWh(하계 450kWh)를 초과하는 순간 기본요금이 1,600원 → 7,300원으로 뛰고 단가도 1.43배 올라갑니다.',
      monthlySavingWon: Math.round(costResult.summary.avgElectricWon * 0.16),
      checklist: '비데 절전모드·PC 절전·여름철 인버터 에어컨 연속 제습/26°C 운전으로 400kWh(하계 450kWh) 이하를 유지하세요.',
    });
  }

  // 3. 창호 열손실 비중이 높거나 구형 창호일 때 (단열필름 / 뽁뽁이 / 틈새 문풍지)
  // 이미 로이 삼중창(U <= 1.2)급 고단열 창호라면 단열필름 대신 기밀/차양 위주로 안내
  const winPart = simResult.envelope.heatLossShares.find((s) => s.key === 'window');
  if (winPart && simResult.envelope.uWindow >= 1.4 && (winPart.sharePct >= 24 || simResult.envelope.uWindow >= 2.2)) {
    const improvedU = Math.max(1.05, Number((simResult.envelope.uWindow * 0.78).toFixed(2)));
    const savings = simulateDeltaAnnualSavings(baseInputCopy(input), baseAnnualWon, {
      blueprintOverrideEnabled: true,
      blueprintUValues: {
        wall: simResult.envelope.uWall,
        roof: simResult.envelope.uRoof,
        floor: simResult.envelope.uFloor,
        window: improvedU,
        shgc: simResult.envelope.shgc,
      },
    });
    actions.push({
      priority: 'high',
      badge: `창호 열손실 ${winPart.sharePct}%`,
      title: '창호 단열 보강 (에어캡·단열필름 + 창틀 모헤어·문풍지)',
      reason: `전체 열손실의 ${winPart.sharePct}%가 창호(열관류율 ${simResult.envelope.uWindow} W/m²·K)에서 발생합니다. 세입자도 손상 없이 시공 가능한 틈새 문풍지와 투명 단열필름·암막커튼만으로 창호 열손실을 약 20~25% 줄일 수 있습니다.`,
      monthlySavingWon: Math.round(savings / 12),
      checklist: '입주 전 창틀 고무 패킹 경화, 샷시 틈새 바람 유입, 이중창 잠금장치 밀착도를 점검하세요.',
    });
  } else if (winPart && simResult.envelope.uWindow < 1.4) {
    actions.push({
      priority: 'medium',
      badge: '고단열 창호 우수',
      title: '우수한 창호 성능 — 여름철 차양·대기전력 관리에 집중',
      reason: `창호 열관류율(${simResult.envelope.uWindow} W/m²·K)이 최신 고단열 수준입니다. 추가 단열필름보다 여름철 암막 블라인드(일사 차단)와 상시 대기전력(PC·비데·셋톱박스) 절감이 훨씬 효과적입니다.`,
      monthlySavingWon: Math.round(costResult.summary.avgElectricWon * 0.1),
      checklist: '오피스텔/신축 통창은 겨울 단열은 좋지만 여름철 온실효과가 크므로 외부 반사 롤스크린 여부를 확인하세요.',
    });
  }

  // 4. 필로티 2층 / 1층 바닥 냉기 대책
  const floorPart = simResult.envelope.heatLossShares.find((s) => s.key === 'floor');
  if (floorPart && floorPart.sharePct >= 14) {
    const improvedFloorU = Math.max(0.14, Number((simResult.envelope.uFloor * 0.72).toFixed(2)));
    const savings = simulateDeltaAnnualSavings(baseInputCopy(input), baseAnnualWon, {
      blueprintOverrideEnabled: true,
      blueprintUValues: {
        wall: simResult.envelope.uWall,
        roof: simResult.envelope.uRoof,
        floor: improvedFloorU,
        window: simResult.envelope.uWindow,
        shgc: simResult.envelope.shgc,
      },
    });
    actions.push({
      priority: 'high',
      badge: `바닥·필로티 손실 ${floorPart.sharePct}%`,
      title: '바닥 하부 냉기 차단 (두꺼운 단열 러그·PE 단열매트)',
      reason: `${floorPart.label} 구간으로 열손실의 ${floorPart.sharePct}%가 빠져나갑니다. 침대·책상 하부에 10mm 이상 단열매트와 러그를 깔면 체감온도가 1.5~2°C 상승합니다.`,
      monthlySavingWon: Math.round(savings / 12),
      checklist: '필로티 천장(주차장 측) 단열재 시공 상태와 배관 동파 방지 열선 설치 여부를 확인하세요.',
    });
  }

  // 5. 실내 설정온도 1~2°C 조정 효과 (정량 시뮬레이션)
  if ((input.heatingTempC ?? 21) >= 21 || (input.coolingTempC ?? 25) <= 25) {
    const targetHeat = Math.max(19, (input.heatingTempC ?? 21) - 1.5);
    const targetCool = Math.min(27, (input.coolingTempC ?? 25) + 1.5);
    const tempSavings = simulateDeltaAnnualSavings(baseInputCopy(input), baseAnnualWon, {
      heatingTempC: targetHeat,
      coolingTempC: targetCool,
    });
    if (tempSavings >= 24000) {
      actions.push({
        priority: 'medium',
        badge: '즉시 실천 (비용 0원)',
        title: `냉난방 설정온도 1.5°C 완화 (난방 ${targetHeat}°C / 냉방 ${targetCool}°C)`,
        reason: '실내 설정온도를 1~1.5°C만 조정해도 외기와의 온도차(ΔT)가 줄어 냉난방 에너지가 약 8~14% 절감됩니다.',
        monthlySavingWon: Math.round(tempSavings / 12),
        checklist: '겨울철 가습기(습도 45~50%)·여름철 서큘레이터를 병행하면 설정온도를 낮춰도 쾌적도가 유지됩니다.',
      });
    }
  }

  // 6. 최상층 / 옥탑층 여름철 복사열 대책
  if (input.floorPosition === 'top_floor' || input.floorPosition === 'rooftop') {
    actions.push({
      priority: 'medium',
      badge: '지붕·옥상 대응',
      title: '여름철 옥상 복사열·천장 축열 저감 전략',
      reason: '최상층·옥탑은 한낮 옥상 슬래브가 달궈져 저녁 6~10시까지 천장에서 복사열이 내려옵니다.',
      monthlySavingWon: Math.round((costResult.summary.summerPeak.electricWon * 0.14) / 3),
      checklist: '옥상 방수(쿨루프/차열페인트) 시공 여부와 천장 누수·결로 흔적을 계약 전 반드시 확인하세요.',
    });
  }

  // 7. 반지하 결로·제습 대책
  if (input.floorPosition === 'semi_basement') {
    actions.push({
      priority: 'medium',
      badge: '반지하 특화',
      title: '반지하 습기·결로 관리 및 채광 보완',
      reason: '지중 외벽과 낮은 채광으로 인해 장마철·동절기 제습기 가동 및 곰팡이 리스크가 높습니다.',
      monthlySavingWon: 8000,
      checklist: '배수펌프·역류방지 밸브 유무, 장롱 뒤 벽면 곰팡이/도배 덧바름 흔적, 제습기 에너지 1등급 여부를 확인하세요.',
    });
  }

  // 기본 계약 전 체크리스트
  const preContractChecklist = [
    '임대인/중개인에게 작년 1월(겨울 피크)과 8월(여름 피크) 실제 관리비·가스·전기 고지서 사본 요청',
    '정액 관리비에 포함된 항목(수도·인터넷·TV·공용전기·청소비)과 별도 부과 항목을 계약서 특약에 명시',
    '보일러 제조연도(10년 초과 여부) 및 콘덴싱(응축수 배관) 여부, 에어컨 인버터/정속형 확인',
    `주요 열손실 부위인 "${topLoss ? topLoss.label : '창호·외벽'}"의 결로·곰팡이·틈새바람 여부 현장 점검`,
    input.spaceType === 'officetel'
      ? '오피스텔은 전용률이 낮고 공용부 관리비·중앙냉난방 기본료가 높으므로 관리비 세부 내역서 필수 확인'
      : '계량기(전기·가스·수도)가 세대별 독립 계량인지, 합산 분배(N분의 1) 방식인지 확인',
  ];

  return {
    topLossPart: topLoss,
    actions: actions.slice(0, 5),
    preContractChecklist,
  };
}

function baseInputCopy(input) {
  return {
    ...input,
    windowAreas: input.windowAreas ? { ...input.windowAreas } : undefined,
    blueprintUValues: input.blueprintUValues ? { ...input.blueprintUValues } : undefined,
    waterUsage: input.waterUsage ? { ...input.waterUsage } : undefined,
    storageBoiler: input.storageBoiler ? { ...input.storageBoiler } : undefined,
    appliances: Array.isArray(input.appliances) ? input.appliances.map((a) => ({ ...a })) : [],
  };
}
