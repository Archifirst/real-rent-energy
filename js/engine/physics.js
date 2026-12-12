/**
 * ISO 52016-1 / ISO 13790 기반 월별 준정상상태(Quasi-Steady-State) 건물 에너지 열수지 엔진
 *
 * 참고 표준 및 오픈소스 모델:
 * - ISO 52016-1:2017 / ISO 13790 (Energy performance of buildings — Monthly heat balance method)
 * - ISO 13789 (Transmission and ventilation heat transfer coefficients, b_tr factors)
 * - Open Energy Studio (OpenAEC-Foundation) 및 한국 건축물 에너지효율등급(ECO2 / DIN V 18599) 물리 프레임워크
 * - 국토교통부 「건축물의 에너지절약설계기준」 별표1 열관류율 기준
 */

import {
  DAYS_IN_MONTH,
  GLAZING_TYPES,
  MONTH_LABELS,
  ORIENTATION_SOLAR_FACTORS,
  lookupCodeUValues,
  resolveWeatherProfile,
} from '../data/building-codes.js';
import {
  COOLING_SYSTEMS,
  FLOOR_POSITIONS,
  HEATING_SYSTEMS,
  SPACE_TYPES,
  STORAGE_BOILER_TEMP_PROFILES,
  calculateWaterAndHotWater,
  getDefaultStorageBoilerConfig,
} from '../data/presets.js';

export const EIGHT_DIRECTIONS = ['S', 'SE', 'SW', 'E', 'W', 'NE', 'NW', 'N'];

const AIR_HEAT_CAPACITY_WH_M3K = 0.34; // ρ·c_p ≈ 1.2 kg/m³ × 1005 J/kg·K / 3600 ≈ 0.335~0.34 Wh/(m³·K)
const WATER_HEAT_CAPACITY_KWH_TON_K = 1.163; // 물 비열 4.186 kJ/(kg·K) = 1.163 kWh/(톤·K)

function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/**
 * 주향(orientation)에 따른 8방위(남·남동·남서·동·서·북동·북서·북) 창면적 자동 분배 계산
 */
export function estimateWindowAreasByOrientation(areaM2, ceilingHeightM, exposedWallCount, orientation, spaceTypeId) {
  const space = SPACE_TYPES[spaceTypeId] || SPACE_TYPES.studio;
  const sideLen = Math.sqrt(Math.max(areaM2, 6));
  const perimeterExposed = sideLen * clamp(exposedWallCount, 1, 4);
  const grossWallArea = perimeterExposed * clamp(ceilingHeightM, 2.0, 5.0);
  const totalWindowArea = Number((grossWallArea * space.defaultWwr).toFixed(2));

  // 주향 및 보조향(인접 외벽이 2면 이상일 때) 8방위 직접 분배
  const map = { S: 0, SE: 0, SW: 0, E: 0, W: 0, NE: 0, NW: 0, N: 0 };
  const primaryRatio = exposedWallCount >= 2 ? space.windowDistribution.primary : 1.0;
  const secondaryRatio = 1 - primaryRatio;

  const primaryDir = EIGHT_DIRECTIONS.includes(orientation) ? orientation : 'S';
  const secondaryMap = { S: 'E', SE: 'SW', SW: 'SE', E: 'S', W: 'S', NE: 'SE', NW: 'SW', N: 'E' };
  const secondaryDir = secondaryMap[primaryDir] || 'E';

  map[primaryDir] += totalWindowArea * primaryRatio;
  if (secondaryRatio > 0) {
    map[secondaryDir] += totalWindowArea * secondaryRatio;
  }

  const out = {};
  let total = 0;
  for (const dir of EIGHT_DIRECTIONS) {
    out[dir] = Number(map[dir].toFixed(2));
    total += out[dir];
  }

  return {
    ...out,
    total: Number(total.toFixed(2)),
    grossWallArea: Number(grossWallArea.toFixed(2)),
  };
}

/**
 * ISO 13790 동적 이용계수(Utilization Factor) 계산
 * @param {number} gamma - 열취득/열손실 비 (heat balance ratio)
 * @param {number} a - 열용량 시정수 기반 수치 파라미터 (일반 철근콘크리트 공동주택 a ≈ 3.2~4.2)
 */
function calcUtilizationFactor(gamma, a = 3.6) {
  if (gamma <= 0) return 1.0;
  if (Math.abs(gamma - 1.0) < 1e-4) {
    return a / (a + 1);
  }
  return (1 - Math.pow(gamma, a)) / (1 - Math.pow(gamma, a + 1));
}

/**
 * 간헐 운전(Intermittent operation) 보정계수 (ISO 13790 간략 모델)
 * 예: 하루 8시간 난방 시 24시간 연속 운전 대비 33%가 아니라 축열·재가열 피크로 인해 약 60~75% 소비됨
 */
function calcIntermittentFactor(activeHoursPerDay, thermalMassFactor = 0.72) {
  const f = clamp(activeHoursPerDay, 0, 24) / 24;
  if (f <= 0) return 0;
  if (f >= 0.98) return 1.0;
  // 비선형 재가열 손실 곡선: f^0.55와 선형 보간
  return clamp(thermalMassFactor * Math.pow(f, 0.52) + (1 - thermalMassFactor) * f, 0.08, 1.0);
}

/**
 * 가전기구 월별 소비전력(kWh) 계산
 */
export function calcMonthlyApplianceKwh(appliances = [], monthIndex = 0) {
  const days = DAYS_IN_MONTH[monthIndex] || 30;
  let totalKwh = 0;
  const breakdown = [];

  for (const item of appliances) {
    if (!item || !item.enabled) continue;
    const watts = clamp(item.watts, 0, 15000);
    const hours = clamp(item.hoursPerDay, 0, 24);
    let seasonalFactor = 1.0;

    // 계절성 가전 자동 보정 (전기장판은 동절기 집중, 제습기는 장마/하절기 집중)
    if (item.id === 'electric_mat') {
      seasonalFactor = [1.8, 1.6, 0.9, 0.2, 0, 0, 0, 0, 0, 0.4, 1.2, 1.8][monthIndex];
    } else if (item.id === 'dehumidifier') {
      seasonalFactor = [0.2, 0.2, 0.3, 0.5, 0.8, 1.8, 2.5, 2.2, 1.3, 0.5, 0.3, 0.2][monthIndex];
    } else if (item.id === 'fridge') {
      // 여름철 냉장고 소비전력 약 +15%
      seasonalFactor = [0.92, 0.92, 0.96, 1.0, 1.04, 1.1, 1.15, 1.18, 1.08, 1.0, 0.96, 0.92][monthIndex];
    }

    const kwh = (watts * hours * days * seasonalFactor) / 1000;
    totalKwh += kwh;
    breakdown.push({ id: item.id, name: item.name, kwh: Number(kwh.toFixed(1)) });
  }

  return {
    totalKwh: Number(totalKwh.toFixed(1)),
    breakdown,
  };
}

/**
 * 건물 열성능 및 12개월 에너지 수요/소비량 계산 메인 함수
 */
export function runBuildingEnergySimulation(input) {
  const space = SPACE_TYPES[input.spaceType] || SPACE_TYPES.studio;
  const weather = resolveWeatherProfile(input.weatherStation, input.climateZone);
  const floorPos = FLOOR_POSITIONS[input.floorPosition] || FLOOR_POSITIONS.middle_floor;
  const heatSys = HEATING_SYSTEMS[input.heatingSystem] || HEATING_SYSTEMS.gas_condensing;
  const coolSys = COOLING_SYSTEMS[input.coolingSystem] || COOLING_SYSTEMS.inverter_ac;

  const areaM2 = clamp(input.areaM2 || space.defaultAreaM2, 6, 500);
  const ceilingHeightM = clamp(input.ceilingHeightM || space.ceilingHeightM, 2.0, 5.5);
  const volumeM3 = areaM2 * ceilingHeightM;
  const permitYear = clamp(input.permitYear || 2012, 1950, 2030);
  const exposedWallCount = clamp(
    input.floorPosition === 'rooftop' ? Math.max(input.exposedWallCount || 4, 3) : (input.exposedWallCount || space.defaultExposedWalls),
    1,
    4
  );

  // 1. 단열 성능(U-value) 결정: 도면 실측값 최우선 > 창호 사양 선택 > 건축 허가년도 법규 기준
  const codeU = lookupCodeUValues(permitYear, weather.climateZone, space.isCommercial);
  const glazing = GLAZING_TYPES[input.glazingType] || GLAZING_TYPES.auto;

  const bp = input.blueprintOverrideEnabled ? (input.blueprintUValues || {}) : {};
  const uWall = clamp(bp.wall ?? codeU.wall, 0.08, 3.0);
  const uRoof = clamp(bp.roof ?? codeU.roof, 0.08, 2.5);
  const uFloor = clamp(bp.floor ?? codeU.floor, 0.08, 2.5);
  const uWindow = clamp(
    bp.window ?? (glazing.uValue !== null ? glazing.uValue : codeU.window),
    0.5,
    6.0
  );
  const shgc = clamp(
    bp.shgc ?? (glazing.shgc !== null ? glazing.shgc : codeU.shgc),
    0.2,
    0.85
  );
  const ach50 = clamp(codeU.ach50 * floorPos.infiltrationMultiplier, 1.0, 15.0);
  // 자연 침기율(ACH_nat ≈ ACH50 / 20) + 생활 환기율(약 0.30 ACH)
  const achEffective = Math.max(0.32, ach50 / 20 + 0.25);

  const envelopeSource = input.blueprintOverrideEnabled
    ? '도면 실측/설계값 우선 적용'
    : `허가년도(${permitYear}년) 법규 기준 추정`;

  // 2. 외피 면적 및 8방위 창호 면적 산출
  const autoWin = estimateWindowAreasByOrientation(
    areaM2,
    ceilingHeightM,
    exposedWallCount,
    input.orientation || 'S',
    space.id
  );
  const windowAreas = {};
  let totalWindowAreaSum = 0;
  for (const dir of EIGHT_DIRECTIONS) {
    const val = input.customWindowsEnabled
      ? clamp(input.windowAreas?.[dir] ?? 0, 0, 80)
      : autoWin[dir];
    windowAreas[dir] = Number(val.toFixed(2));
    totalWindowAreaSum += windowAreas[dir];
  }

  const totalWindowArea = Number(totalWindowAreaSum.toFixed(2));
  const netWallArea = Math.max(2.0, Number((autoWin.grossWallArea - totalWindowArea).toFixed(2)));

  // 3. 수직 위치 및 필로티 걸침 비율에 따른 경계 계수(b_tr)
  const pilotiRatio = floorPos.pilotiSupported
    ? clamp((input.pilotiRatioPct ?? floorPos.defaultPilotiRatio) / 100, 0, 1)
    : 0;
  const pilotiExposedAreaM2 = Number((areaM2 * pilotiRatio).toFixed(1));

  const effectiveFloorBtr = floorPos.pilotiSupported
    ? floorPos.floorExposure * pilotiRatio // 필로티 걸친 비율만큼 외기 노출, 나머지는 하부 난방세대(0)
    : floorPos.floorExposure;

  const effectiveWallBtr = 1.0 * (1 - floorPos.wallGroundRatio) + 0.55 * floorPos.wallGroundRatio;
  const effectiveRoofBtr = floorPos.roofExposure;

  // 4. 부위별 열전달계수 H (W/K)
  // 열교(Thermal Bridge) 보정: 구축일수록 열교 손실 증가 (ΔU_TB ≈ 0.04~0.10 W/m²K)
  const thermalBridgeAllowance = permitYear < 2010 ? 0.08 : permitYear < 2018 ? 0.05 : 0.03;

  const hWall = netWallArea * (uWall + thermalBridgeAllowance) * effectiveWallBtr;
  const hWindow = totalWindowArea * uWindow;
  const hRoof = areaM2 * (uRoof + (effectiveRoofBtr > 0 ? thermalBridgeAllowance : 0)) * effectiveRoofBtr;
  const hFloor = areaM2 * (uFloor + (effectiveFloorBtr > 0 ? thermalBridgeAllowance * 1.2 : 0)) * effectiveFloorBtr;
  const hTransmission = hWall + hWindow + hRoof + hFloor;
  const hVentilation = AIR_HEAT_CAPACITY_WH_M3K * volumeM3 * achEffective;
  const hTotal = hTransmission + hVentilation;

  // 5. 설비 정격 용량(W) 및 효율 산출 (미입력 시 전용면적 기반 표준치 추정)
  const minHeatW = heatSys.minPowerW || 0;
  const heatingCapacityW = input.heatingPowerW > 0
    ? Number(input.heatingPowerW)
    : Math.max(minHeatW, Math.round(areaM2 * heatSys.capacityWPerM2));
  const heatingEfficiency = input.heatingEfficiency > 0
    ? Number(input.heatingEfficiency)
    : heatSys.efficiency;

  const coolingCapacityW = input.coolingPowerW > 0
    ? Number(input.coolingPowerW)
    : Math.round(areaM2 * coolSys.capacityWPerM2);
  const coolingEfficiency = input.coolingEfficiency > 0
    ? Number(input.coolingEfficiency)
    : coolSys.efficiency;

  // 6. 생활·운전 조건 및 물·급탕(온수) 사용량 산출
  const isStorageBoiler = heatSys.id === 'electric_storage';
  const maxHeatHours = heatSys.maxHeatingHours || 24;
  const occupants = clamp(input.occupants ?? space.defaultOccupants, 1, 10);
  const occupancyHours = clamp(input.occupancyHoursPerDay ?? 12, 1, 24);
  const heatingHours = clamp(input.heatingHoursPerDay ?? (isStorageBoiler ? 10 : 8), 0, maxHeatHours);
  const coolingHours = clamp(input.coolingHoursPerDay ?? 6, 0, 24);
  const tHeatSet = clamp(input.heatingTempC ?? 21, 12, 30);
  const tCoolSet = clamp(input.coolingTempC ?? 25, 16, 32);

  const waterCalc = calculateWaterAndHotWater(input.waterUsage, occupants, space.id);
  const hotWaterTonsPerMonth = waterCalc.hotWaterTons;

  // 축열식 전기보일러 전용 물리 파라미터 (KS C 9805 탱크 용량·방열계수·계절별 축열온도)
  const storageDefaults = getDefaultStorageBoilerConfig();
  const storageCfg = {
    useOffPeakMeter: input.storageBoiler?.useOffPeakMeter ?? storageDefaults.useOffPeakMeter,
    tempProfile: STORAGE_BOILER_TEMP_PROFILES[input.storageBoiler?.tempProfile]
      ? input.storageBoiler.tempProfile
      : storageDefaults.tempProfile,
  };
  const storageProfile = STORAGE_BOILER_TEMP_PROFILES[storageCfg.tempProfile];
  // 전용면적 기반 축열조 용량(L): 200~1200L (원룸 24㎡ ≈ 250L, 투룸 42㎡ ≈ 400L, 84㎡ ≈ 800L)
  const tankVolumeL = isStorageBoiler
    ? clamp(Math.round((areaM2 * 9.5) / 50) * 50, 200, 1200)
    : 0;
  // 원통형 축열조 표면적 A ≈ 5.54 * V^(2/3) (높이/지름 ≈ 1.8)
  const tankSurfaceAreaM2 = isStorageBoiler
    ? Number((5.54 * Math.pow(tankVolumeL / 1000, 2 / 3)).toFixed(2))
    : 0;
  // 우레탄 단열 탱크 + 노즐/배관 열교 기준 U ≈ 0.72 W/(m²·K) × 연식 보정계수
  const tankAgeFactor = permitYear < 2010 ? 1.18 : permitYear < 2018 ? 1.06 : 0.95;
  const tankUaWPerK = isStorageBoiler
    ? Number((tankSurfaceAreaM2 * 0.72 * tankAgeFactor).toFixed(2))
    : 0;

  // 축열식 전기보일러는 심야(최대 10h)에 열을 저장해 주간(24h) 방열하므로
  // 심야 충전시간 10h 선택 시 주간 실내 난방 커버리지(≈18~20h 연속 난방 수준)로 환산
  const effectiveHeatingHoursForNeed = isStorageBoiler
    ? Math.min(22, heatingHours * 2.0)
    : heatingHours;
  const heatIntermittent = calcIntermittentFactor(effectiveHeatingHoursForNeed, isStorageBoiler ? 0.78 : 0.72);
  const coolIntermittent = calcIntermittentFactor(coolingHours, 0.65);

  // 한국 철근콘크리트 구조 기준 열용량 파라미터 a (옥탑 경량구조는 열용량 낮음)
  const thermalMassA = input.floorPosition === 'rooftop' ? 2.2 : 3.6;

  // 7. 월별(1~12월) 열수지 및 에너지 소비량 산출
  const monthly = [];
  let annualHeatingThermalKwh = 0;
  let annualCoolingThermalKwh = 0;
  let annualHeatingFuelKwh = 0;
  let annualCoolingElectricKwh = 0;
  let annualApplianceKwh = 0;
  let annualDhwKwh = 0;
  let annualStandbyLossKwh = 0;
  let annualOffPeakElectricKwh = 0;
  let annualDaytimeTopupKwh = 0;
  const storageShortageMonths = [];

  for (let m = 0; m < 12; m++) {
    const days = DAYS_IN_MONTH[m];
    const hoursInMonth = days * 24;
    const tOut = weather.monthlyTempC[m];
    const isWinterMonth = m <= 2 || m >= 10; // 11~3월
    const isSummerMonth = m >= 5 && m <= 8; // 6~9월
    const seasonKey = isWinterMonth ? 'winter' : isSummerMonth ? 'summer' : 'shoulder';

    // 7-1. 8방위별 창호 일사 취득 Q_sol (kWh)
    // 프레임 비율(0.75) × 블라인드/커튼 차폐계수(겨울 0.86, 여름 0.58) × 채광계수
    const shadingFactor = isSummerMonth ? 0.58 : 0.86;
    const southSolar = weather.monthlySolarSouthKwhM2[m];
    let qSolarWindowKwh = 0;
    for (const dir of EIGHT_DIRECTIONS) {
      const aWin = windowAreas[dir] || 0;
      if (aWin <= 0) continue;
      const dirFactor = ORIENTATION_SOLAR_FACTORS[dir][seasonKey];
      qSolarWindowKwh += aWin * southSolar * dirFactor * shgc * 0.75 * shadingFactor * floorPos.solarAccessFactor;
    }

    // 최상층/옥탑 여름철 지붕 일사 복사열 추가 유입
    const qRoofSolarKwh =
      effectiveRoofBtr > 0 && isSummerMonth
        ? areaM2 * uRoof * 0.04 * southSolar * (floorPos.roofSolarGainFactor || 1.0) * 1.4
        : 0;
    const qSolarTotalKwh = qSolarWindowKwh + qRoofSolarKwh;

    // 7-2. 가전 및 인체 내부발열 Q_int (kWh)
    const appData = calcMonthlyApplianceKwh(input.appliances, m);
    const occupantHeatKwh = (occupants * 75 * occupancyHours * days) / 1000; // 인체 현열 75W
    const applianceHeatKwh = appData.totalKwh * 0.78; // 가전 소비전력의 ~78%가 실내 발열로 전환
    const qInternalKwh = occupantHeatKwh + applianceHeatKwh;
    const qTotalGainKwh = qSolarTotalKwh + qInternalKwh;

    // 7-3. 난방 부하 계산 (ISO 52016/13790 월별 열수지)
    // 외기온도가 설정온도보다 낮고 비하절기(외기온 19.5°C 미만)일 때 난방 가동 (여름철 고온 설정 시 오가동 방지)
    let qHeatNeedKwh = 0;
    const deltaTHeat = tHeatSet - tOut;
    if (!isSummerMonth && tOut < 19.5 && deltaTHeat > 1.5 && heatingHours > 0) {
      // 일교차(야간 저온)로 인해 월평균 13~17°C 구간에서도 간헐 난방 발생 보정
      const effectiveDeltaT = deltaTHeat + (tOut < 16 && tOut > 5 ? 1.2 : 0);
      const qHeatLossKwh = (hTotal * effectiveDeltaT * hoursInMonth) / 1000;
      const gammaH = qHeatLossKwh > 0 ? qTotalGainKwh / qHeatLossKwh : 0;
      const etaH = calcUtilizationFactor(gammaH, thermalMassA);
      const continuousNeed = Math.max(0, qHeatLossKwh - etaH * qTotalGainKwh);
      qHeatNeedKwh = continuousNeed * heatIntermittent;
    }

    // 7-4. 냉방 부하 계산 (ISO 52016/13790)
    // 한국 여름철(습구/잠열 부하 + 주간 최고기온 피크) 및 낮은 냉방 설정온도(16~19°C) 간절기 운전 반영
    let qCoolNeedKwh = 0;
    if ((tOut + 2.5 >= tCoolSet || tOut >= 19.5 || isSummerMonth) && !isWinterMonth && coolingHours > 0 && coolSys.id !== 'none') {
      // 주간 냉방 시간대는 월평균 기온보다 약 +3.2°C 높음 (일최고기온 반영)
      const tOutDayPeak = tOut + (isSummerMonth ? 3.2 : 2.0);
      const qCoolLossKwh = Math.max(0, (hTotal * Math.max(0, tCoolSet - tOutDayPeak) * hoursInMonth) / 1000);
      const qCoolTransGainKwh = Math.max(0, (hTotal * Math.max(0, tOutDayPeak - tCoolSet) * hoursInMonth) / 1000);
      const qCoolGainTotal = qTotalGainKwh + qCoolTransGainKwh;
      const gammaC = qCoolGainTotal > 0 ? qCoolLossKwh / qCoolGainTotal : 0;
      const etaC = calcUtilizationFactor(gammaC, thermalMassA);
      // 여름철 습도(잠열 제습) 부하 1.22x 반영
      const latentMultiplier = m === 6 || m === 7 ? 1.24 : 1.12;
      const continuousCool = Math.max(0, qCoolGainTotal - etaC * qCoolLossKwh) * latentMultiplier;
      qCoolNeedKwh = continuousCool * coolIntermittent;
    }

    // 7-5. 설비 효율 적용 (1차 소비 에너지)
    // 히트펌프(EHP)는 영하 기온에서 COP 하락 보정
    let effectiveHeatEff = heatingEfficiency;
    if (heatSys.id === 'ehp_heatpump' && tOut < 2) {
      effectiveHeatEff = Math.max(1.8, heatingEfficiency * (1 - (2 - tOut) * 0.03));
    }
    const heatingFuelKwh = qHeatNeedKwh > 0 ? qHeatNeedKwh / effectiveHeatEff : 0;
    const heatingAuxElecKwh =
      qHeatNeedKwh > 0 && heatSys.auxElectricW > 0
        ? (heatSys.auxElectricW * heatingHours * days * Math.min(1, qHeatNeedKwh / Math.max(100, areaM2 * 6))) / 1000
        : 0;

    let coolingElectricKwh = 0;
    if (coolSys.id === 'none') {
      coolingElectricKwh = isSummerMonth ? (45 * coolingHours * days) / 1000 : 0;
    } else if (qCoolNeedKwh > 0) {
      coolingElectricKwh = qCoolNeedKwh / coolingEfficiency;
    }

    // 7-6. 급탕(온수) 및 축열조 방열(대기열)손실 에너지 (열역학 Q = m·c_p·ΔT 기반)
    // - 급수온도 T_cold(m): 기상청 지중온도(서울 1월 5.0°C ~ 8월 22.5°C) 연동
    // - 축열식 전기보일러는 탱크 방열손실을 별도 물리식으로 계산하므로 배관손실 4%만 반영(이중계산 방지)
    const tSupplyWaterC = weather.groundTempC[m] ?? 12.0;
    const deltaTDhw = Math.max(10, 40 - tSupplyWaterC);
    const dhwPipingFactor = isStorageBoiler ? 1.04 : 1.12;
    const dhwThermalKwh = hotWaterTonsPerMonth * WATER_HEAT_CAPACITY_KWH_TON_K * deltaTDhw * dhwPipingFactor;
    // 급탕 연료: 가스보일러/지역난방/축열식보일러는 해당 열원 효율, 기타 전기난방은 전기온수기(효율 0.92)
    const dhwFuelKwh = dhwThermalKwh / (
      heatSys.fuel === 'gas' || heatSys.fuel === 'district' || isStorageBoiler
        ? heatingEfficiency
        : 0.92
    );

    // 축열식 전기보일러 계절별 설정온도 & 물 식는 속도(탱크 대기·방열 열손실) 계산
    let tankSetTempC = null;
    let tankAmbientTempC = null;
    let standbyLossKwh = 0;
    let coolingRateCPerDay = 0;
    let offPeakElectricKwh = 0;
    let daytimeTopupElectricKwh = 0;

    if (isStorageBoiler) {
      tankSetTempC = storageProfile.monthlySetTempC[m];
      // 보일러실/다용도실 주변온도: 외기 55% + 실내(18°C) 45% 혼합 (반지하 지중 보온, 옥탑 외기 노출 보정)
      const baseAmb = 0.55 * tOut + 0.45 * 18;
      tankAmbientTempC =
        input.floorPosition === 'semi_basement'
          ? Math.max(baseAmb, 6.5)
          : input.floorPosition === 'rooftop'
            ? baseAmb - 2.0
            : baseAmb;
      const boilerActiveThisMonth = qHeatNeedKwh > 0 || hotWaterTonsPerMonth > 0;
      if (boilerActiveThisMonth) {
        // 주간 난방/급탕 방출에 따른 하루 평균 탱크 수온 (난방기 -9°C, 급탕전용기 -4°C)
        const avgTankTempC = Math.max(35, tankSetTempC - (qHeatNeedKwh > 0 ? 9 : 4));
        const deltaTStandby = Math.max(0, avgTankTempC - tankAmbientTempC);
        const dailyStandbyKwh = (tankUaWPerK * deltaTStandby * 24) / 1000;
        standbyLossKwh = (dailyStandbyKwh * days) / heatingEfficiency;
        // 하루 물 식는 속도 (°C/일) = 일 방열손실(kWh) / (탱크용량(톤) × 1.163)
        coolingRateCPerDay = tankVolumeL > 0
          ? Number((dailyStandbyKwh / ((tankVolumeL / 1000) * WATER_HEAT_CAPACITY_KWH_TON_K)).toFixed(1))
          : 0;
      }

      const totalBoilerElecKwh = heatingFuelKwh + dhwFuelKwh + standbyLossKwh;
      // 심야 통전 시간(최대 10시간, 여름 급탕전용 시 최소 급탕 가열시간 허용) 내 충전 상한
      const effectiveOffPeakHours = qHeatNeedKwh > 0 ? Math.min(10, heatingHours) : 10;
      const maxOffPeakElecKwh = (heatingCapacityW / 1000) * effectiveOffPeakHours * days;

      if (storageCfg.useOffPeakMeter) {
        if (totalBoilerElecKwh <= maxOffPeakElecKwh) {
          offPeakElectricKwh = totalBoilerElecKwh;
        } else {
          offPeakElectricKwh = maxOffPeakElecKwh;
          daytimeTopupElectricKwh = totalBoilerElecKwh - maxOffPeakElecKwh;
          storageShortageMonths.push(MONTH_LABELS[m]);
        }
      }
    }

    // 반지하/1층 결로 제습 추가전력 (장마·겨울 결로)
    const extraHumidityElecKwh =
      floorPos.humidityPenaltyKwh > 0 && (m === 5 || m === 6 || m === 7 || m === 0 || m === 11)
        ? floorPos.humidityPenaltyKwh
        : 0;

    // 7-7. 에너지원별(일반전기 kWh, 심야전기 kWh, 도시가스 kWh열량, 지역난방 kWh열량) 합산
    let generalElectricKwh = appData.totalKwh + coolingElectricKwh + heatingAuxElecKwh + extraHumidityElecKwh;
    let totalGasThermalKwh = 0;
    let totalDistrictThermalKwh = 0;

    if (heatSys.fuel === 'gas') {
      totalGasThermalKwh += heatingFuelKwh + dhwFuelKwh;
      // 가스레인지(인덕션 미사용 시) 취사 가스 소량 추가
      const usesInduction = (input.appliances || []).some((a) => a.id === 'induction' && a.enabled);
      if (!usesInduction && !space.isCommercial) {
        totalGasThermalKwh += 32 * Math.pow(occupants, 0.6);
      }
    } else if (heatSys.fuel === 'district') {
      totalDistrictThermalKwh += heatingFuelKwh + dhwFuelKwh;
    } else if (isStorageBoiler) {
      if (!storageCfg.useOffPeakMeter) {
        // 심야계량기 미설치 시 일반 주택용/일반용 전기에 합산
        generalElectricKwh += heatingFuelKwh + dhwFuelKwh + standbyLossKwh;
      }
    } else {
      // 전기판넬, EHP 등 일반 전기 난방 + 전기온수기
      generalElectricKwh += heatingFuelKwh + dhwFuelKwh;
    }

    const totalElectricKwh = generalElectricKwh + offPeakElectricKwh + daytimeTopupElectricKwh;

    annualHeatingThermalKwh += qHeatNeedKwh;
    annualCoolingThermalKwh += qCoolNeedKwh;
    annualHeatingFuelKwh += heatingFuelKwh;
    annualCoolingElectricKwh += coolingElectricKwh;
    annualApplianceKwh += appData.totalKwh;
    annualDhwKwh += dhwFuelKwh;
    annualStandbyLossKwh += standbyLossKwh;
    annualOffPeakElectricKwh += offPeakElectricKwh;
    annualDaytimeTopupKwh += daytimeTopupElectricKwh;

    monthly.push({
      month: m + 1,
      label: MONTH_LABELS[m],
      outdoorTempC: tOut,
      heatingNeedKwh: Number(qHeatNeedKwh.toFixed(1)),
      coolingNeedKwh: Number(qCoolNeedKwh.toFixed(1)),
      heatingFuelKwh: Number(heatingFuelKwh.toFixed(1)),
      coolingElectricKwh: Number(coolingElectricKwh.toFixed(1)),
      dhwFuelKwh: Number(dhwFuelKwh.toFixed(1)),
      standbyLossKwh: Number(standbyLossKwh.toFixed(1)),
      tankSetTempC,
      tankAmbientTempC: tankAmbientTempC !== null ? Number(tankAmbientTempC.toFixed(1)) : null,
      coolingRateCPerDay,
      applianceKwh: Number(appData.totalKwh.toFixed(1)),
      generalElectricKwh: Number(generalElectricKwh.toFixed(1)),
      offPeakElectricKwh: Number(offPeakElectricKwh.toFixed(1)),
      daytimeTopupElectricKwh: Number(daytimeTopupElectricKwh.toFixed(1)),
      totalElectricKwh: Number(totalElectricKwh.toFixed(1)),
      totalGasThermalKwh: Number(totalGasThermalKwh.toFixed(1)),
      totalDistrictThermalKwh: Number(totalDistrictThermalKwh.toFixed(1)),
      solarGainKwh: Number(qSolarTotalKwh.toFixed(1)),
      internalGainKwh: Number(qInternalKwh.toFixed(1)),
    });
  }

  // 8. 부위별 열손실 비중 (%) 산출
  const heatLossShares = [
    { key: 'window', label: '창호 (유리·프레임)', wPerK: hWindow, uValue: uWindow, areaM2: totalWindowArea },
    { key: 'wall', label: '외벽 (단열·열교)', wPerK: hWall, uValue: uWall, areaM2: netWallArea },
    {
      key: 'floor',
      label: floorPos.pilotiSupported && pilotiRatio > 0 ? `바닥 / 필로티 (${Math.round(pilotiRatio * 100)}% 노출)` : '바닥 (지면·하부)',
      wPerK: hFloor,
      uValue: uFloor,
      areaM2: floorPos.pilotiSupported ? pilotiExposedAreaM2 : (effectiveFloorBtr > 0 ? areaM2 : 0),
    },
    { key: 'roof', label: '지붕 / 옥상 슬래브', wPerK: hRoof, uValue: uRoof, areaM2: effectiveRoofBtr > 0 ? areaM2 : 0 },
    { key: 'ventilation', label: '침기·환기 (틈새바람)', wPerK: hVentilation, uValue: null, areaM2: volumeM3 },
  ].map((part) => ({
    ...part,
    areaM2: Number((Number(part.areaM2) || 0).toFixed(2)),
    uValue: part.uValue !== null ? Number((Number(part.uValue) || 0).toFixed(2)) : null,
    wPerK: Number(part.wPerK.toFixed(2)),
    sharePct: hTotal > 0 ? Number(((part.wPerK / hTotal) * 100).toFixed(1)) : 0,
  }));

  // 에너지 효율 지표 (연간 단위면적당 냉난방 소요량 kWh/m²·yr)
  const heatingIntensity = annualHeatingThermalKwh / areaM2;
  const coolingIntensity = annualCoolingThermalKwh / areaM2;
  const energyPerformanceGrade =
    heatingIntensity + coolingIntensity < 55
      ? { grade: 'A (고효율·패시브급)', color: 'emerald' }
      : heatingIntensity + coolingIntensity < 95
        ? { grade: 'B (양호·신축 표준)', color: 'blue' }
        : heatingIntensity + coolingIntensity < 145
          ? { grade: 'C (보통·준구축)', color: 'amber' }
          : { grade: 'D (주의·단열취약/고부하)', color: 'rose' };

  return {
    envelope: {
      source: envelopeSource,
      eraLabel: codeU.eraLabel,
      climateZoneId: weather.climateZone,
      climateZoneName: weather.climateZoneName,
      weatherStationId: weather.stationId,
      weatherStationCode: weather.stationCode,
      weatherStationName: weather.shortName,
      annualMeanTempC: weather.annualMeanC,
      uWall,
      uRoof,
      uFloor,
      uWindow,
      shgc,
      ach50: Number(ach50.toFixed(2)),
      achEffective: Number(achEffective.toFixed(2)),
      codeComparison: codeU,
      areaM2,
      ceilingHeightM,
      volumeM3: Number(volumeM3.toFixed(1)),
      netWallArea,
      windowAreas,
      totalWindowArea,
      exposedWallCount,
      pilotiRatioPct: Math.round(pilotiRatio * 100),
      pilotiExposedAreaM2,
      hTotalWPerK: Number(hTotal.toFixed(2)),
      heatLossShares,
    },
    equipment: {
      heatingLabel: heatSys.label,
      heatingFuel: heatSys.fuel,
      heatingCapacityW,
      heatingEfficiency,
      heatingPowerEstimated: !(input.heatingPowerW > 0),
      coolingLabel: coolSys.label,
      coolingCapacityW,
      coolingEfficiency,
      coolingPowerEstimated: !(input.coolingPowerW > 0),
    },
    annual: {
      heatingThermalKwh: Math.round(annualHeatingThermalKwh),
      coolingThermalKwh: Math.round(annualCoolingThermalKwh),
      heatingFuelKwh: Math.round(annualHeatingFuelKwh),
      coolingElectricKwh: Math.round(annualCoolingElectricKwh),
      applianceKwh: Math.round(annualApplianceKwh),
      dhwKwh: Math.round(annualDhwKwh),
      standbyLossKwh: Math.round(annualStandbyLossKwh),
      offPeakElectricKwh: Math.round(annualOffPeakElectricKwh),
      daytimeTopupKwh: Math.round(annualDaytimeTopupKwh),
      heatingIntensityKwhM2: Number(heatingIntensity.toFixed(1)),
      coolingIntensityKwhM2: Number(coolingIntensity.toFixed(1)),
      energyPerformanceGrade,
    },
    storageBoiler: isStorageBoiler
      ? {
          enabled: true,
          useOffPeakMeter: storageCfg.useOffPeakMeter,
          tempProfile: storageCfg.tempProfile,
          tempProfileLabel: storageProfile.shortLabel,
          maxOffPeakHours: maxHeatHours,
          appliedHeatingHours: heatingHours,
          tankVolumeL,
          tankSurfaceAreaM2,
          tankUaWPerK,
          winterSetTempC: storageProfile.monthlySetTempC[0],
          shoulderSetTempC: storageProfile.monthlySetTempC[3],
          summerSetTempC: storageProfile.monthlySetTempC[7],
          winterCoolingRateCPerDay: monthly[0]?.coolingRateCPerDay ?? 0,
          summerCoolingRateCPerDay: monthly[7]?.coolingRateCPerDay ?? 0,
          avgMonthlyStandbyKwh: Math.round(annualStandbyLossKwh / 12),
          annualStandbyLossKwh: Math.round(annualStandbyLossKwh),
          shortageMonths: storageShortageMonths,
        }
      : { enabled: false },
    water: waterCalc,
    monthly,
  };
}
