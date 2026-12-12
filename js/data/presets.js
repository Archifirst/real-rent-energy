/**
 * 공간 유형별 평균 창면적비(WWR), 층고, 설비 표준 데이터, 가전기구 라이브러리, 한국 실매물 프리셋
 */

export const SPACE_TYPES = {
  studio: {
    id: 'studio',
    label: '원룸 / 다가구',
    isCommercial: false,
    defaultAreaM2: 23.1, // 약 7평
    ceilingHeightM: 2.35,
    defaultWwr: 0.24, // 외벽 대비 창면적비
    defaultExposedWalls: 2,
    defaultOccupants: 1,
    defaultWaterTonsPerMonth: 5.5,
    defaultManagementFee: 70000,
    defaultInternetFee: 22000,
    tariffType: 'residential',
    windowDistribution: { primary: 0.78, secondary: 0.22 },
  },
  tworoom: {
    id: 'tworoom',
    label: '투룸 / 빌라 / 다세대',
    isCommercial: false,
    defaultAreaM2: 43.0, // 약 13평
    ceilingHeightM: 2.4,
    defaultWwr: 0.27,
    defaultExposedWalls: 2,
    defaultOccupants: 2,
    defaultWaterTonsPerMonth: 10.5,
    defaultManagementFee: 90000,
    defaultInternetFee: 25000,
    tariffType: 'residential',
    windowDistribution: { primary: 0.65, secondary: 0.35 },
  },
  officetel: {
    id: 'officetel',
    label: '오피스텔',
    isCommercial: false,
    defaultAreaM2: 26.5, // 약 8평
    ceilingHeightM: 2.5,
    defaultWwr: 0.42, // 통창/커튼월 비중 높음
    defaultExposedWalls: 1,
    defaultOccupants: 1,
    defaultWaterTonsPerMonth: 6.0,
    defaultManagementFee: 110000,
    defaultInternetFee: 22000,
    tariffType: 'residential',
    windowDistribution: { primary: 1.0, secondary: 0.0 },
  },
  apartment: {
    id: 'apartment',
    label: '아파트 (판상형/타워형)',
    isCommercial: false,
    defaultAreaM2: 59.9, // 약 18평(전용 59㎡)
    ceilingHeightM: 2.4,
    defaultWwr: 0.34,
    defaultExposedWalls: 2,
    defaultOccupants: 2,
    defaultWaterTonsPerMonth: 13.0,
    defaultManagementFee: 160000,
    defaultInternetFee: 28000,
    tariffType: 'residential',
    windowDistribution: { primary: 0.68, secondary: 0.32 },
  },
  commercial: {
    id: 'commercial',
    label: '소형 상가 / 사무실',
    isCommercial: true,
    defaultAreaM2: 33.0, // 약 10평
    ceilingHeightM: 2.8,
    defaultWwr: 0.55, // 전면 쇼윈도/유리창
    defaultExposedWalls: 2,
    defaultOccupants: 2,
    defaultWaterTonsPerMonth: 7.0,
    defaultManagementFee: 130000,
    defaultInternetFee: 33000,
    tariffType: 'commercial',
    windowDistribution: { primary: 0.85, secondary: 0.15 },
  },
};

/**
 * 개별 실(Unit)의 수직 위치 및 외기 경계 조건
 * ISO 13789 온도저감계수 b_tr:
 * - 외기 직접 접면: 1.0
 * - 필로티 하부 외기 직접: 1.0 (열교 및 바람 노출 보정 1.05 반영)
 * - 지면/반지하 지중 접면: 0.55
 * - 비난방 지하주차장/공용부: 0.50
 * - 인접 난방세대: 0.0 (열손실 상쇄)
 */
export const FLOOR_POSITIONS = {
  semi_basement: {
    id: 'semi_basement',
    label: '반지하 / 지하층',
    shortLabel: '반지하',
    roofExposure: 0.0, // 상부 난방세대
    floorExposure: 0.55, // 지중 바닥
    wallGroundRatio: 0.5, // 외벽 절반 지중
    pilotiSupported: false,
    defaultPilotiRatio: 0,
    infiltrationMultiplier: 1.15,
    solarAccessFactor: 0.45, // 채광 저하
    humidityPenaltyKwh: 22, // 제습/결로 관리 추가전력(월)
    description: '상부 세대가 있으나 지면 열손실·채광 부족·결로(제습) 부하가 큽니다.',
  },
  first_floor: {
    id: 'first_floor',
    label: '1층',
    shortLabel: '1층',
    roofExposure: 0.0,
    floorExposure: 0.60, // 지면/비난방 지하주차장
    wallGroundRatio: 0.0,
    pilotiSupported: false,
    defaultPilotiRatio: 0,
    infiltrationMultiplier: 1.08,
    solarAccessFactor: 0.78,
    humidityPenaltyKwh: 5,
    description: '하부 지면·지하주차장으로 바닥 냉기가 올라와 난방 손실이 중간층보다 높습니다.',
  },
  piloti_second: {
    id: 'piloti_second',
    label: '필로티 위 2층',
    shortLabel: '필로티 2층',
    roofExposure: 0.0,
    floorExposure: 1.05, // 필로티 외기 직접 노출 구간에 적용되는 계수 (비율로 가중)
    wallGroundRatio: 0.0,
    pilotiSupported: true,
    defaultPilotiRatio: 100, // % (0~100%, 반만 걸치면 50%)
    infiltrationMultiplier: 1.10,
    solarAccessFactor: 0.90,
    humidityPenaltyKwh: 0,
    description: '바닥이 주차장 외기에 직접 노출되어 겨울철 난방비 폭탄의 대표 원인입니다. 필로티 걸침 비율을 정확히 지정할 수 있습니다.',
  },
  middle_floor: {
    id: 'middle_floor',
    label: '중간층',
    shortLabel: '중간층',
    roofExposure: 0.0,
    floorExposure: 0.0,
    wallGroundRatio: 0.0,
    pilotiSupported: false,
    defaultPilotiRatio: 0,
    infiltrationMultiplier: 1.0,
    solarAccessFactor: 0.95,
    humidityPenaltyKwh: 0,
    description: '상·하부 난방 세대가 완충 역할을 하여 에너지 효율이 가장 유리합니다.',
  },
  top_floor: {
    id: 'top_floor',
    label: '최상층',
    shortLabel: '최상층',
    roofExposure: 1.0,
    floorExposure: 0.0,
    wallGroundRatio: 0.0,
    pilotiSupported: false,
    defaultPilotiRatio: 0,
    infiltrationMultiplier: 1.06,
    solarAccessFactor: 1.05, // 여름철 지붕 복사열 추가
    roofSolarGainFactor: 1.0,
    humidityPenaltyKwh: 0,
    description: '지붕을 통한 겨울 열손실과 여름 옥상 복사열(냉방 부하)이 크게 증가합니다.',
  },
  rooftop: {
    id: 'rooftop',
    label: '옥탑층',
    shortLabel: '옥탑층',
    roofExposure: 1.05,
    floorExposure: 0.25, // 일부 옥상 슬래브 걸침
    wallGroundRatio: 0.0,
    pilotiSupported: true,
    defaultPilotiRatio: 25,
    infiltrationMultiplier: 1.28,
    solarAccessFactor: 1.12,
    roofSolarGainFactor: 1.15,
    humidityPenaltyKwh: 0,
    description: '지붕과 사방 외벽이 외기에 노출되고 단열이 취약한 경우가 많아 냉난방비가 가장 높습니다.',
  },
};

/**
 * 난방 설비 라이브러리
 */
export const HEATING_SYSTEMS = {
  gas_condensing: {
    id: 'gas_condensing',
    label: '도시가스 콘덴싱 보일러',
    fuel: 'gas',
    efficiency: 0.92, // 열효율 92%
    defaultPowerW: 16000, // 정격 열출력 W (소형 13,000~20,000kcal/h)
    auxElectricW: 95, // 순환펌프·팬 소비전력
    capacityWPerM2: 110,
    notes: '가장 경제적인 주거 난방 방식. 응축수 배관이 있으면 콘덴싱일 확률이 높습니다.',
  },
  gas_standard: {
    id: 'gas_standard',
    label: '도시가스 일반 보일러 (구형)',
    fuel: 'gas',
    efficiency: 0.81,
    defaultPowerW: 16000,
    auxElectricW: 110,
    capacityWPerM2: 110,
    notes: '2015년 이전 설치된 일반 가스보일러. 콘덴싱 대비 가스 소비가 약 12~14% 많습니다.',
  },
  district_heating: {
    id: 'district_heating',
    label: '지역난방 / 중앙난방',
    fuel: 'district',
    efficiency: 0.94,
    defaultPowerW: 12000,
    auxElectricW: 35,
    capacityWPerM2: 100,
    ratePerKwhThermal: 112.3, // 한국지역난방공사 주택용 열요금(약 112.3원/Mcal -> ~96~112원/kWh)
    notes: '열병합 발전 열원 공급. 기본요금(면적당)과 열량요금이 관리비에 합산됩니다.',
  },
  electric_storage: {
    id: 'electric_storage',
    label: '축열식 전기 보일러',
    fuel: 'electric',
    efficiency: 0.96, // 전기 히터 열변환 효율 ≈ 0.96~0.99 (탱크 방열손실은 별도 물리 모델로 산출)
    defaultPowerW: 5000, // 심야 10시간 내 24시간 열량 축열을 위한 정격 히터 용량 (원룸~소형 5kW)
    minPowerW: 4000,
    auxElectricW: 30, // 주간 난방 순환펌프 소비전력
    capacityWPerM2: 210, // 심야 10시간 축열 기준 약 200~220 W/m²
    maxHeatingHours: 10, // 심야전력 공급시간 최대 10시간 (현장 23:00~09:00 / 한전표준 22:00~08:00)
    notes: '심야시간(최대 10h, 23~09시/한전표준 22~08시)에 축열 후 주간 방열합니다. 계절별 축열온도와 탱크 식음(방열손실)이 자동 반영됩니다.',
  },
  electric_panel: {
    id: 'electric_panel',
    label: '전기판넬 / 전기필름 / 컨벡터',
    fuel: 'electric',
    efficiency: 0.98,
    defaultPowerW: 2500,
    auxElectricW: 0,
    capacityWPerM2: 100,
    notes: '원룸·옥탑·소형 상가에 흔하며, 주택용 누진제 적용 시 400kWh 초과 구간에 즉시 진입할 수 있습니다.',
  },
  ehp_heatpump: {
    id: 'ehp_heatpump',
    label: 'EHP (시스템 냉난방기 / 히트펌프)',
    fuel: 'electric',
    efficiency: 3.1, // 난방 COP (한국 동절기 외기 보정 평균 2.8~3.3)
    defaultPowerW: 1800, // 전기 입력 기준 W
    auxElectricW: 0,
    capacityWPerM2: 45, // 전기 입력 W/m²
    notes: '전기 저항 난방 대비 효율이 약 3배 우수하나, 영하 10℃ 이하 혹한기에는 제상운전으로 효율이 하락합니다.',
  },
};

/**
 * 냉방 설비 라이브러리
 */
export const COOLING_SYSTEMS = {
  inverter_ac: {
    id: 'inverter_ac',
    label: '인버터 벽걸이/스탠드 에어컨',
    fuel: 'electric',
    efficiency: 3.8, // CSPF / EER
    defaultPowerW: 850,
    capacityWPerM2: 32,
    notes: '설정온도 도달 후 출력을 줄여 연속 운전 시 정속형 대비 30~40% 절전됩니다.',
  },
  fixed_ac: {
    id: 'fixed_ac',
    label: '정속형 구형 에어컨',
    fuel: 'electric',
    efficiency: 2.6,
    defaultPowerW: 1350,
    capacityWPerM2: 45,
    notes: '구축 원룸에 흔한 구형 모델. 실외기가 최대출력으로 On/Off를 반복해 소비전력이 높습니다.',
  },
  ehp_system: {
    id: 'ehp_system',
    label: 'EHP 천장형 시스템 에어컨',
    fuel: 'electric',
    efficiency: 4.1,
    defaultPowerW: 1100,
    capacityWPerM2: 34,
    notes: '신축 오피스텔·아파트·사무실 표준. 효율이 우수하나 중앙 실외기 공용전력 부과 여부를 확인하세요.',
  },
  pac_commercial: {
    id: 'pac_commercial',
    label: 'PAC (업소용 스탠드 냉난방기)',
    fuel: 'electric',
    efficiency: 3.2,
    defaultPowerW: 2400,
    capacityWPerM2: 48,
    notes: '소형 상가·사무실에 널리 쓰이는 패키지형 에어컨입니다.',
  },
  none: {
    id: 'none',
    label: '에어컨 없음 (선풍기/서큘레이터)',
    fuel: 'electric',
    efficiency: 10.0,
    defaultPowerW: 45,
    capacityWPerM2: 2,
    notes: '에어컨 미설치. 선풍기 전력만 반영합니다.',
  },
};

/**
 * 생활 패턴 프리셋 (재실시간, 냉난방 가동시간)
 */
export const LIFESTYLE_PRESETS = {
  commuter: {
    id: 'commuter',
    label: '직장인·학생 출퇴근형',
    occupancyHoursPerDay: 12,
    heatingHoursPerDay: 8,
    coolingHoursPerDay: 6,
    heatingTempC: 21,
    coolingTempC: 25,
  },
  wfh: {
    id: 'wfh',
    label: '재택근무·프리랜서형',
    occupancyHoursPerDay: 20,
    heatingHoursPerDay: 14,
    coolingHoursPerDay: 10,
    heatingTempC: 22,
    coolingTempC: 24,
  },
  fulltime: {
    id: 'fulltime',
    label: '24시간 상주·반려동물형',
    occupancyHoursPerDay: 23,
    heatingHoursPerDay: 18,
    coolingHoursPerDay: 14,
    heatingTempC: 22,
    coolingTempC: 24,
  },
  shop: {
    id: 'shop',
    label: '상가·사무실 영업형',
    occupancyHoursPerDay: 11,
    heatingHoursPerDay: 10,
    coolingHoursPerDay: 10,
    heatingTempC: 21,
    coolingTempC: 24,
  },
};

/**
 * 주요 가전기구 라이브러리 (한국 1~2인 가구 및 소형 상가 표준 소비전력)
 */
export const DEFAULT_APPLIANCES = [
  { id: 'fridge', name: '냉장고', watts: 48, hoursPerDay: 24, enabled: true, category: '상시', note: '인버터 평균 소비전력(월 ~35kWh)' },
  { id: 'washer', name: '세탁기', watts: 500, hoursPerDay: 0.4, enabled: true, category: '생활', note: '주 3회 기준' },
  { id: 'dryer', name: '의류건조기', watts: 1100, hoursPerDay: 0.4, enabled: false, category: '생활', note: '히트펌프 건조기 주 2~3회' },
  { id: 'induction', name: '인덕션 / 하이라이트', watts: 1800, hoursPerDay: 0.7, enabled: true, category: '주방', note: '전기레인지 사용 시' },
  { id: 'microwave', name: '전자레인지 / 에어프라이어', watts: 1200, hoursPerDay: 0.3, enabled: true, category: '주방', note: '간편식 조리' },
  { id: 'pc', name: '데스크톱 PC + 모니터', watts: 220, hoursPerDay: 4.0, enabled: true, category: 'IT', note: '게이밍/작업용 PC 기준' },
  { id: 'tv', name: 'TV / 셋톱박스', watts: 110, hoursPerDay: 3.0, enabled: false, category: 'IT', note: '대기전력 포함' },
  { id: 'air_purifier', name: '공기청정기', watts: 35, hoursPerDay: 14.0, enabled: true, category: '환경', note: '자동모드 평균' },
  { id: 'dehumidifier', name: '제습기', watts: 320, hoursPerDay: 2.0, enabled: false, category: '환경', note: '장마철·반지하 필수' },
  { id: 'bidet', name: '비데 (온수/온열)', watts: 55, hoursPerDay: 24, enabled: false, category: '생활', note: '절전모드 미사용 시 월 ~40kWh' },
  { id: 'electric_mat', name: '전기장판 / 온수매트', watts: 180, hoursPerDay: 3.0, enabled: false, category: '보조난방', note: '겨울철 야간 보조난방' },
  { id: 'lighting', name: 'LED 조명 및 대기전력', watts: 45, hoursPerDay: 6.0, enabled: true, category: '상시', note: '기본 조명+공유기+충전기' },
];

/**
 * 건물 용도 및 면적·준공년도에 따른 권장 냉방 설비(에어컨) 자동 추천
 */
export function getRecommendedCoolingSystem(spaceType = 'studio', areaM2 = 24, permitYear = 2015) {
  const area = Math.max(6, Number(areaM2) || 24);
  const year = Number(permitYear) || 2015;

  if (spaceType === 'commercial') {
    if (area >= 50) {
      return { coolingSystem: 'ehp_system', reason: '중형 상가·사무실 기준 (천장형 시스템)' };
    }
    return { coolingSystem: 'pac_commercial', reason: '소형 상가·사무실 기준 (업소용 PAC)' };
  }
  if (spaceType === 'officetel') {
    return { coolingSystem: 'ehp_system', reason: '오피스텔 기준 (천장형 시스템)' };
  }
  if (spaceType === 'apartment') {
    if (year >= 2016) {
      return { coolingSystem: 'ehp_system', reason: '신축 아파트 기준 (천장형 시스템)' };
    }
    return { coolingSystem: 'inverter_ac', reason: '아파트 기준 (인버터 에어컨)' };
  }
  if (spaceType === 'tworoom') {
    return { coolingSystem: 'inverter_ac', reason: '투룸·빌라 기준 (인버터 에어컨)' };
  }
  // studio (원룸/다가구)
  if (year < 2012) {
    return { coolingSystem: 'fixed_ac', reason: '구축 원룸 기준 (구형 정속형)' };
  }
  return { coolingSystem: 'inverter_ac', reason: '원룸·다가구 기준 (인버터 벽걸이)' };
}

/**
 * 평수(전용면적) 및 공간 유형별 가전기구 소비전력(W) · 하루 사용시간 자동 세팅
 */
export function getAppliancePresetsForArea(areaM2 = 24, spaceType = 'studio', floorPosition = 'middle_floor') {
  const area = Math.max(6, Number(areaM2) || 24);
  const pyeong = area / 3.3058;
  const isSemi = floorPosition === 'semi_basement';

  let tierLabel = '';
  let overrides = {};

  if (spaceType === 'commercial') {
    const scale = Math.max(0.7, Math.min(2.5, area / 33));
    tierLabel = `약 ${pyeong.toFixed(1)}평 · 상가/사무실 기준`;
    overrides = {
      fridge: { watts: Math.round(90 * Math.min(1.5, scale)), hoursPerDay: 24, enabled: true },
      washer: { watts: 500, hoursPerDay: 0.2, enabled: false },
      dryer: { watts: 1100, hoursPerDay: 0.3, enabled: false },
      induction: { watts: 1800, hoursPerDay: 0.4, enabled: false },
      microwave: { watts: 1300, hoursPerDay: 0.5, enabled: true },
      pc: { watts: Math.round(280 * scale), hoursPerDay: 9.0, enabled: true },
      tv: { watts: 120, hoursPerDay: 6.0, enabled: false },
      air_purifier: { watts: Math.round(45 * Math.min(1.8, scale)), hoursPerDay: 10.0, enabled: true },
      dehumidifier: { watts: 340, hoursPerDay: 3.0, enabled: isSemi },
      bidet: { watts: 55, hoursPerDay: 24, enabled: false },
      electric_mat: { watts: 180, hoursPerDay: 2.0, enabled: false },
      lighting: { watts: Math.round(160 * scale), hoursPerDay: 10.0, enabled: true },
    };
  } else if (pyeong < 6.5) {
    tierLabel = `약 ${pyeong.toFixed(1)}평 · 초소형 원룸(6평 이하)`;
    overrides = {
      fridge: { watts: 38, hoursPerDay: 24, enabled: true },
      washer: { watts: 450, hoursPerDay: 0.3, enabled: true },
      dryer: { watts: 1000, hoursPerDay: 0.3, enabled: false },
      induction: { watts: 1600, hoursPerDay: 0.5, enabled: true },
      microwave: { watts: 1100, hoursPerDay: 0.25, enabled: true },
      pc: { watts: 160, hoursPerDay: 3.5, enabled: true },
      tv: { watts: 90, hoursPerDay: 2.5, enabled: false },
      air_purifier: { watts: 28, hoursPerDay: 10.0, enabled: true },
      dehumidifier: { watts: 280, hoursPerDay: 2.5, enabled: isSemi },
      bidet: { watts: 50, hoursPerDay: 24, enabled: false },
      electric_mat: { watts: 150, hoursPerDay: 3.0, enabled: false },
      lighting: { watts: 32, hoursPerDay: 5.5, enabled: true },
    };
  } else if (pyeong < 11) {
    tierLabel = `약 ${pyeong.toFixed(1)}평 · 소형 원룸·오피스텔(7~10평)`;
    overrides = {
      fridge: { watts: 48, hoursPerDay: 24, enabled: true },
      washer: { watts: 500, hoursPerDay: 0.4, enabled: true },
      dryer: { watts: 1100, hoursPerDay: 0.4, enabled: false },
      induction: { watts: 1800, hoursPerDay: 0.7, enabled: true },
      microwave: { watts: 1200, hoursPerDay: 0.3, enabled: true },
      pc: { watts: 210, hoursPerDay: 4.0, enabled: true },
      tv: { watts: 105, hoursPerDay: 3.0, enabled: false },
      air_purifier: { watts: 35, hoursPerDay: 12.0, enabled: true },
      dehumidifier: { watts: 320, hoursPerDay: 2.5, enabled: isSemi },
      bidet: { watts: 55, hoursPerDay: 24, enabled: false },
      electric_mat: { watts: 180, hoursPerDay: 3.0, enabled: false },
      lighting: { watts: 45, hoursPerDay: 6.0, enabled: true },
    };
  } else if (pyeong < 17) {
    tierLabel = `약 ${pyeong.toFixed(1)}평 · 중소형 투룸·빌라(11~16평)`;
    overrides = {
      fridge: { watts: 62, hoursPerDay: 24, enabled: true },
      washer: { watts: 550, hoursPerDay: 0.5, enabled: true },
      dryer: { watts: 1100, hoursPerDay: 0.4, enabled: false },
      induction: { watts: 2000, hoursPerDay: 0.9, enabled: true },
      microwave: { watts: 1200, hoursPerDay: 0.35, enabled: true },
      pc: { watts: 220, hoursPerDay: 4.5, enabled: true },
      tv: { watts: 110, hoursPerDay: 3.5, enabled: true },
      air_purifier: { watts: 42, hoursPerDay: 14.0, enabled: true },
      dehumidifier: { watts: 340, hoursPerDay: 3.0, enabled: isSemi },
      bidet: { watts: 55, hoursPerDay: 24, enabled: false },
      electric_mat: { watts: 200, hoursPerDay: 3.5, enabled: false },
      lighting: { watts: 68, hoursPerDay: 6.5, enabled: true },
    };
  } else {
    tierLabel = `약 ${pyeong.toFixed(1)}평 · 중대형 아파트(17평 이상)`;
    overrides = {
      fridge: { watts: 82, hoursPerDay: 24, enabled: true },
      washer: { watts: 600, hoursPerDay: 0.7, enabled: true },
      dryer: { watts: 1150, hoursPerDay: 0.5, enabled: true },
      induction: { watts: 2200, hoursPerDay: 1.2, enabled: true },
      microwave: { watts: 1300, hoursPerDay: 0.4, enabled: true },
      pc: { watts: 240, hoursPerDay: 4.5, enabled: true },
      tv: { watts: 130, hoursPerDay: 4.0, enabled: true },
      air_purifier: { watts: 52, hoursPerDay: 16.0, enabled: true },
      dehumidifier: { watts: 360, hoursPerDay: 3.0, enabled: isSemi },
      bidet: { watts: 55, hoursPerDay: 24, enabled: true },
      electric_mat: { watts: 220, hoursPerDay: 3.5, enabled: false },
      lighting: { watts: 95, hoursPerDay: 7.0, enabled: true },
    };
  }

  const appliances = DEFAULT_APPLIANCES.map((base) => {
    const ov = overrides[base.id] || {};
    return {
      ...base,
      watts: ov.watts ?? base.watts,
      hoursPerDay: ov.hoursPerDay ?? base.hoursPerDay,
      enabled: ov.enabled ?? base.enabled,
    };
  });

  return { tierLabel, appliances };
}

/**
 * 축열식 전기 보일러 계절별 축열 설정온도 프리셋 (KS C 9805 및 현장 권장 기준)
 * - 1~12월 배열 (°C): 한겨울 고온 축열 / 환절기 중온 / 여름 급탕전용 저온
 */
export const STORAGE_BOILER_TEMP_PROFILES = {
  standard: {
    id: 'standard',
    label: '계절별 표준 평균 (겨울 85°C · 환절기 65~75°C · 여름 55°C)',
    shortLabel: '표준 평균',
    monthlySetTempC: [85, 85, 75, 65, 55, 55, 55, 55, 55, 65, 75, 85],
  },
  eco: {
    id: 'eco',
    label: '절약 세팅 (겨울 75°C · 환절기 58~65°C · 여름 50°C)',
    shortLabel: '절약 세팅',
    monthlySetTempC: [75, 75, 65, 58, 50, 50, 50, 50, 50, 58, 65, 75],
  },
  high: {
    id: 'high',
    label: '고온·여유 세팅 (겨울 90°C · 환절기 70~80°C · 여름 60°C)',
    shortLabel: '고온 세팅',
    monthlySetTempC: [90, 90, 80, 70, 60, 60, 60, 60, 60, 70, 80, 90],
  },
};

export function getDefaultStorageBoilerConfig() {
  return {
    useOffPeakMeter: true, // 한전 심야전력(갑) 별도 계량기 기본 적용
    tempProfile: 'standard', // 계절별 평균 세팅
  };
}

/**
 * 거주 인원·공간 유형별 생활 물·급탕(온수) 사용 기본 프리셋
 * - 한국 상수도 표준 유량 기준: 샤워기 약 9.5 L/분, 주방수전 약 6.0 L/분, 세탁기 약 55 L/회
 */
export function getDefaultWaterUsage(occupants = 1, spaceType = 'studio') {
  const n = Math.max(1, Math.min(10, Number(occupants) || 1));
  if (spaceType === 'commercial') {
    return {
      showerPerDay: 0,
      showerMinutes: 0,
      dishwashPerDay: Number((1.0 * Math.pow(n, 0.7)).toFixed(1)),
      dishwashMinutes: 6,
      laundryPerWeek: 0,
      extraHotWaterTons: 0,
      hotWaterRatioPct: null, // null = 사용 항목별 표준 비율 자동 계산
    };
  }
  return {
    showerPerDay: n,
    showerMinutes: 10,
    dishwashPerDay: Number((1.0 * Math.pow(n, 0.7)).toFixed(1)),
    dishwashMinutes: 8,
    laundryPerWeek: Math.min(14, Math.round(2 + n)),
    extraHotWaterTons: 0,
    hotWaterRatioPct: null, // null = 사용 항목별 표준 비율 자동 계산
  };
}

/**
 * 생활 습관(샤워·설거지·세탁·추가 급탕) 및 냉온수 비율로부터 월 총 수도량(톤)과 급탕(온수) 사용량(톤) 산출
 */
export function calculateWaterAndHotWater(waterUsage = null, occupants = 1, spaceType = 'studio') {
  const n = Math.max(1, Math.min(10, Number(occupants) || 1));
  const defaults = getDefaultWaterUsage(n, spaceType);
  const rawHotRatio = waterUsage?.hotWaterRatioPct;
  const hasCustomHotRatio =
    rawHotRatio !== null &&
    rawHotRatio !== undefined &&
    rawHotRatio !== '' &&
    Number.isFinite(Number(rawHotRatio));
  const customHotRatioPct = hasCustomHotRatio
    ? Math.max(0, Math.min(100, Math.round(Number(rawHotRatio))))
    : null;

  const u = {
    showerPerDay: Math.max(0, Math.min(12, Number(waterUsage?.showerPerDay ?? defaults.showerPerDay) || 0)),
    showerMinutes: Math.max(0, Math.min(60, Number(waterUsage?.showerMinutes ?? defaults.showerMinutes) || 0)),
    dishwashPerDay: Math.max(0, Math.min(12, Number(waterUsage?.dishwashPerDay ?? defaults.dishwashPerDay) || 0)),
    dishwashMinutes: Math.max(0, Math.min(45, Number(waterUsage?.dishwashMinutes ?? defaults.dishwashMinutes) || 0)),
    laundryPerWeek: Math.max(0, Math.min(21, Number(waterUsage?.laundryPerWeek ?? defaults.laundryPerWeek) || 0)),
    extraHotWaterTons: Math.max(0, Math.min(30, Number(waterUsage?.extraHotWaterTons ?? defaults.extraHotWaterTons) || 0)),
    hotWaterRatioPct: customHotRatioPct,
  };

  // 월간 사용량 (톤 = 1,000 L, 월 30일 기준)
  const showerTons = (u.showerPerDay * u.showerMinutes * 9.5 * 30) / 1000;
  const dishwashTons = (u.dishwashPerDay * u.dishwashMinutes * 6.0 * 30) / 1000;
  const laundryTons = ((u.laundryPerWeek / 7) * 30 * 55) / 1000;
  // 화장실 양변기·세면·손씻기·음용 등 기본 생활용수
  const baseDomesticTons = spaceType === 'commercial' ? 2.0 * n : 1.5 * n;
  const extraHotWaterTons = u.extraHotWaterTons;

  const totalWaterTons = showerTons + dishwashTons + laundryTons + baseDomesticTons + extraHotWaterTons;
  // 기본(자동) 40°C 혼합 급탕(온수) 환산량: 샤워 100%, 설거지 65%, 세탁 20%, 기본세면 15%, 추가급탕 100%
  const autoHotWaterTons =
    showerTons * 1.0 +
    dishwashTons * 0.65 +
    laundryTons * 0.2 +
    baseDomesticTons * 0.15 +
    extraHotWaterTons * 1.0;
  const autoHotWaterRatioPct =
    totalWaterTons > 0 ? Math.max(0, Math.min(100, Math.round((autoHotWaterTons / totalWaterTons) * 100))) : 0;

  const hotWaterTons = hasCustomHotRatio
    ? totalWaterTons * (customHotRatioPct / 100)
    : autoHotWaterTons;
  const effectiveHotRatioPct = hasCustomHotRatio ? customHotRatioPct : autoHotWaterRatioPct;
  const coldWaterRatioPct = Math.max(0, 100 - effectiveHotRatioPct);

  const roundedTotal = Number(totalWaterTons.toFixed(1));
  const roundedHot = Number(Math.min(roundedTotal, hotWaterTons).toFixed(1));
  const roundedCold = Number(Math.max(0, roundedTotal - roundedHot).toFixed(1));

  return {
    usage: u,
    showerTons: Number(showerTons.toFixed(2)),
    dishwashTons: Number(dishwashTons.toFixed(2)),
    laundryTons: Number(laundryTons.toFixed(2)),
    baseDomesticTons: Number(baseDomesticTons.toFixed(2)),
    extraHotWaterTons: Number(extraHotWaterTons.toFixed(2)),
    totalWaterTons: roundedTotal,
    hotWaterTons: roundedHot,
    coldWaterTons: roundedCold,
    hotWaterRatioPct: effectiveHotRatioPct,
    coldWaterRatioPct,
    autoHotWaterRatioPct,
    isCustomHotRatio: hasCustomHotRatio,
  };
}

/**
 * 한국 실매물 기반 빠른 체험 프리셋 4종
 */
export const SAMPLE_LISTINGS = [
  {
    id: 'sillim_piloti',
    badge: '필로티 2층 주의',
    title: '관악구 신림동 필로티 2층 원룸',
    subtitle: '월세 55만 / 관리비 8만 · 2009년 준공 · 필로티 60% 걸침',
    data: {
      propertyName: '관악구 신림동 필로티 2층 원룸',
      address: '서울특별시 관악구 신림동',
      sourcePlatform: '직방',
      monthlyRent: 550000,
      deposit: 10000000,
      managementFee: 80000,
      internetFee: 22000,
      otherFixedFee: 0,
      includeWaterInMgmt: false,
      includeInternetInMgmt: false,
      includeGasInMgmt: false,
      includeElectricInMgmt: false,
      includeDepositOpportunityCost: false,
      depositConversionRate: 4.5,
      climateZone: 'central2',
      weatherStation: 'seoul',
      spaceType: 'studio',
      areaM2: 24.0,
      ceilingHeightM: 2.35,
      permitYear: 2009,
      floorPosition: 'piloti_second',
      pilotiRatioPct: 60,
      exposedWallCount: 2,
      orientation: 'NW',
      glazingType: 'double_old',
      customWindowsEnabled: false,
      windowAreas: { S: 0, SE: 0, SW: 0, E: 0, W: 0.8, NE: 0, NW: 2.8, N: 0 },
      heatingSystem: 'gas_standard',
      coolingSystem: 'fixed_ac',
      heatingPowerW: null,
      heatingEfficiency: null,
      coolingPowerW: null,
      coolingEfficiency: null,
      lifestylePreset: 'commuter',
      occupancyHoursPerDay: 13,
      heatingHoursPerDay: 9,
      coolingHoursPerDay: 6,
      heatingTempC: 22,
      coolingTempC: 25,
      occupants: 1,
      waterTonsPerMonth: 5.5,
      tariffType: 'residential',
      blueprintOverrideEnabled: false,
    },
  },
  {
    id: 'mapo_semibasement',
    badge: '저렴한 월세 함정',
    title: '마포구 망원동 반지하 투룸',
    subtitle: '월세 62만 / 관리비 5만 · 1996년 구축 · 전기판넬',
    data: {
      propertyName: '마포구 망원동 반지하 투룸',
      address: '서울특별시 마포구 망원동',
      sourcePlatform: '당근 부동산',
      monthlyRent: 620000,
      deposit: 10000000,
      managementFee: 50000,
      internetFee: 25000,
      otherFixedFee: 0,
      includeWaterInMgmt: false,
      includeInternetInMgmt: false,
      includeGasInMgmt: false,
      includeElectricInMgmt: false,
      includeDepositOpportunityCost: false,
      depositConversionRate: 4.5,
      climateZone: 'central2',
      weatherStation: 'seoul',
      spaceType: 'tworoom',
      areaM2: 36.0,
      ceilingHeightM: 2.25,
      permitYear: 1996,
      floorPosition: 'semi_basement',
      pilotiRatioPct: 0,
      exposedWallCount: 2,
      orientation: 'N',
      glazingType: 'double_old',
      customWindowsEnabled: false,
      windowAreas: { S: 0, SE: 0, SW: 0, E: 0.8, W: 0, NE: 0, NW: 0, N: 2.2 },
      heatingSystem: 'electric_panel',
      coolingSystem: 'fixed_ac',
      heatingPowerW: null,
      heatingEfficiency: null,
      coolingPowerW: null,
      coolingEfficiency: null,
      lifestylePreset: 'wfh',
      occupancyHoursPerDay: 19,
      heatingHoursPerDay: 13,
      coolingHoursPerDay: 8,
      heatingTempC: 21,
      coolingTempC: 25,
      occupants: 1,
      waterTonsPerMonth: 6.0,
      tariffType: 'residential',
      blueprintOverrideEnabled: false,
    },
  },
  {
    id: 'pangyo_new_officetel',
    badge: '신축 고단열 비교군',
    title: '성남 분당 신축 중간층 오피스텔',
    subtitle: '월세 75만 / 관리비 11만 · 2021년 준공 · 남향 중간층',
    data: {
      propertyName: '성남 분당 신축 중간층 오피스텔',
      address: '경기도 성남시 분당구 삼평동',
      sourcePlatform: '네이버 부동산',
      monthlyRent: 750000,
      deposit: 10000000,
      managementFee: 110000,
      internetFee: 22000,
      otherFixedFee: 0,
      includeWaterInMgmt: false,
      includeInternetInMgmt: false,
      includeGasInMgmt: false,
      includeElectricInMgmt: false,
      includeDepositOpportunityCost: false,
      depositConversionRate: 4.5,
      climateZone: 'central2',
      weatherStation: 'suwon',
      spaceType: 'officetel',
      areaM2: 26.5,
      ceilingHeightM: 2.5,
      permitYear: 2021,
      floorPosition: 'middle_floor',
      pilotiRatioPct: 0,
      exposedWallCount: 1,
      orientation: 'S',
      glazingType: 'lowe_triple',
      customWindowsEnabled: false,
      windowAreas: { S: 5.2, SE: 0, SW: 0, E: 0, W: 0, NE: 0, NW: 0, N: 0 },
      heatingSystem: 'district_heating',
      coolingSystem: 'ehp_system',
      heatingPowerW: null,
      heatingEfficiency: null,
      coolingPowerW: null,
      coolingEfficiency: null,
      lifestylePreset: 'commuter',
      occupancyHoursPerDay: 12,
      heatingHoursPerDay: 8,
      coolingHoursPerDay: 6,
      heatingTempC: 21,
      coolingTempC: 25,
      occupants: 1,
      waterTonsPerMonth: 5.5,
      tariffType: 'residential',
      blueprintOverrideEnabled: false,
    },
  },
  {
    id: 'seongsu_shop',
    badge: '소형 상가·사무실',
    title: '성수동 1층 코너 소형 상가/스튜디오',
    subtitle: '월세 150만 / 관리비 15만 · 2013년 · PAC + 전면 통유리',
    data: {
      propertyName: '성수동 1층 코너 소형 상가/스튜디오',
      address: '서울특별시 성동구 성수동2가',
      sourcePlatform: '피터팬의 좋은방 구하기',
      monthlyRent: 1500000,
      deposit: 20000000,
      managementFee: 150000,
      internetFee: 33000,
      otherFixedFee: 0,
      includeWaterInMgmt: false,
      includeInternetInMgmt: false,
      includeGasInMgmt: false,
      includeElectricInMgmt: false,
      includeDepositOpportunityCost: false,
      depositConversionRate: 4.5,
      climateZone: 'central2',
      weatherStation: 'seoul',
      spaceType: 'commercial',
      areaM2: 36.4,
      ceilingHeightM: 2.9,
      permitYear: 2013,
      floorPosition: 'first_floor',
      pilotiRatioPct: 0,
      exposedWallCount: 2,
      orientation: 'SW',
      glazingType: 'double_pvc',
      customWindowsEnabled: true,
      windowAreas: { S: 5.5, SE: 0, SW: 5.0, E: 0, W: 2.5, NE: 0, NW: 0, N: 0 },
      heatingSystem: 'ehp_heatpump',
      coolingSystem: 'pac_commercial',
      heatingPowerW: 3200,
      heatingEfficiency: 2.9,
      coolingPowerW: 2800,
      coolingEfficiency: 3.1,
      lifestylePreset: 'shop',
      occupancyHoursPerDay: 11,
      heatingHoursPerDay: 10,
      coolingHoursPerDay: 10,
      heatingTempC: 21,
      coolingTempC: 24,
      occupants: 2,
      waterTonsPerMonth: 7.0,
      tariffType: 'commercial',
      blueprintOverrideEnabled: false,
    },
  },
];
