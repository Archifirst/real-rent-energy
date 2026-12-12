/**
 * 2026 대한민국 공과금 요금제 및 실질 월세 계산 엔진
 *
 * 반영 요금 기준 (공식 고시 기반):
 * 1. 한국전력공사 주택용 전력(저압) 3단계 누진제
 *    - 기타계절(1~6, 9~12월): ~200kWh (910원, 120.0원), 201~400kWh (1,600원, 214.6원), 400kWh 초과 (7,300원, 307.3원)
 *    - 하계(7~8월): ~300kWh (910원, 120.0원), 301~450kWh (1,600원, 214.6원), 450kWh 초과 (7,300원, 307.3원)
 *    - 슈퍼유저(하계 7~8월, 동계 12~2월 1,000kWh 초과): 736.2원/kWh
 *    - 기후환경요금: 9.0원/kWh, 연료비조정요금: +5.0원/kWh
 *    - 부가가치세: 10% + 전력산업기반기금: 2.7% (2025년 7월 인하 반영)
 * 2. 한국전력공사 일반용 전력(갑) I 저압 (소형 상가·사무실)
 * 3. 도시가스 주택용 요금 (서울 기준 기본요금 1,250원, 22.5268원/MJ, 부가세 10% — 1 kWh = 3.6 MJ)
 * 4. 2026 서울시 가정용 상하수도 요금 (상수도 580 + 하수도 480 + 물이용부담금 170 = 1,230원/톤 + 15mm 기본요금 1,080원)
 */

import { CLIMATE_ZONES } from '../data/building-codes.js';

const KWH_TO_MJ = 3.6;
const ELECTRIC_VAT_RATE = 0.1;
const ELECTRIC_FUND_RATE = 0.027; // 2025년 7월~ 전력산업기반기금 2.7%
const CLIMATE_ENV_CHARGE_PER_KWH = 9.0;
const FUEL_ADJ_CHARGE_PER_KWH = 5.0;

/**
 * 주택용 전력(저압) 월간 요금 계산
 */
export function calcResidentialElectricBill(kwhInput, monthNumber) {
  const kwh = Math.max(0, Number(kwhInput) || 0);
  const isSummer = monthNumber === 7 || monthNumber === 8;
  const isWinter = monthNumber === 12 || monthNumber === 1 || monthNumber === 2;

  const t1Limit = isSummer ? 300 : 200;
  const t2Limit = isSummer ? 450 : 400;

  let baseCharge = 910;
  let energyCharge = 0;
  let tier = 1;

  if (kwh <= t1Limit) {
    tier = 1;
    baseCharge = 910;
    energyCharge = kwh * 120.0;
  } else if (kwh <= t2Limit) {
    tier = 2;
    baseCharge = 1600;
    energyCharge = t1Limit * 120.0 + (kwh - t1Limit) * 214.6;
  } else {
    tier = 3;
    baseCharge = 7300;
    const tier3NormalLimit = (isSummer || isWinter) ? 1000 : Infinity;
    const tier3NormalKwh = Math.min(kwh, tier3NormalLimit) - t2Limit;
    const superUserKwh = Math.max(0, kwh - tier3NormalLimit);
    energyCharge =
      t1Limit * 120.0 +
      (t2Limit - t1Limit) * 214.6 +
      tier3NormalKwh * 307.3 +
      superUserKwh * 736.2;
    if (superUserKwh > 0) tier = 4; // 슈퍼유저
  }

  const climateCharge = kwh * CLIMATE_ENV_CHARGE_PER_KWH;
  const fuelAdjCharge = kwh * FUEL_ADJ_CHARGE_PER_KWH;
  const subtotal = baseCharge + energyCharge + climateCharge + fuelAdjCharge;
  const vat = Math.round(subtotal * ELECTRIC_VAT_RATE);
  const fund = Math.floor((subtotal * ELECTRIC_FUND_RATE) / 10) * 10;
  const total = Math.floor((subtotal + vat + fund) / 10) * 10;

  return {
    totalWon: total,
    tier,
    tierLabel:
      tier === 1 ? '1단계 (기본)' : tier === 2 ? '2단계 (주의)' : tier === 3 ? '3단계 (누진폭탄)' : '슈퍼유저 (초과)',
    isProgressiveAlert: tier >= 3,
    baseCharge,
    energyCharge: Math.round(energyCharge),
    subtotal: Math.round(subtotal),
  };
}

/**
 * 일반용 전력(갑) I 저압 (소형 상가·사무실 기준, 계약전력 5kW 가정)
 */
export function calcCommercialElectricBill(kwhInput, monthNumber, contractKw = 5) {
  const kwh = Math.max(0, Number(kwhInput) || 0);
  const isSummer = monthNumber >= 6 && monthNumber <= 8;
  const isWinter = monthNumber === 11 || monthNumber === 12 || monthNumber === 1 || monthNumber === 2;

  const baseCharge = contractKw * 6160;
  const unitPrice = isSummer ? 143.7 : isWinter ? 130.3 : 103.2;
  const energyCharge = kwh * unitPrice;
  const climateCharge = kwh * CLIMATE_ENV_CHARGE_PER_KWH;
  const fuelAdjCharge = kwh * FUEL_ADJ_CHARGE_PER_KWH;
  const subtotal = baseCharge + energyCharge + climateCharge + fuelAdjCharge;
  const vat = Math.round(subtotal * ELECTRIC_VAT_RATE);
  const fund = Math.floor((subtotal * ELECTRIC_FUND_RATE) / 10) * 10;
  const total = Math.floor((subtotal + vat + fund) / 10) * 10;

  return {
    totalWon: total,
    tier: 1,
    tierLabel: isSummer ? '일반용 하계' : isWinter ? '일반용 동계' : '일반용 봄·가을',
    isProgressiveAlert: false,
    baseCharge,
    energyCharge: Math.round(energyCharge),
    subtotal: Math.round(subtotal),
  };
}

/**
 * 한국전력공사 심야전력(갑) 월간 요금 계산 (2025~2026 공식 단가 기준)
 * - 적용시간: 심야 10시간 (한전 표준 22:00~08:00 / 구형 타임스위치 23:00~09:00)
 * - 동계(11~2월): 103.5원/kWh, 기타계절(3~10월): 82.1원/kWh
 * - 심야 축열용량 초과분(주간 보조가열 발생 시): 기타시간 단가 115.1원/kWh 적용
 * - 월 최저요금: 20kWh 상당액
 */
export function calcOffPeakElectricBill(offPeakKwhInput, monthNumber, daytimeTopupKwhInput = 0) {
  const rawOffPeak = Math.max(0, Number(offPeakKwhInput) || 0);
  const daytimeTopup = Math.max(0, Number(daytimeTopupKwhInput) || 0);
  const isWinter = monthNumber === 11 || monthNumber === 12 || monthNumber === 1 || monthNumber === 2;
  const offPeakUnit = isWinter ? 103.5 : 82.1;
  const daytimeUnit = 115.1;

  // 월 최저요금 20kWh 적용
  const billedOffPeakKwh = Math.max(20, rawOffPeak);
  const totalBilledKwh = billedOffPeakKwh + daytimeTopup;
  const energyCharge = billedOffPeakKwh * offPeakUnit + daytimeTopup * daytimeUnit;
  const climateCharge = totalBilledKwh * CLIMATE_ENV_CHARGE_PER_KWH;
  const fuelAdjCharge = totalBilledKwh * FUEL_ADJ_CHARGE_PER_KWH;
  const subtotal = energyCharge + climateCharge + fuelAdjCharge;
  const vat = Math.round(subtotal * ELECTRIC_VAT_RATE);
  const fund = Math.floor((subtotal * ELECTRIC_FUND_RATE) / 10) * 10;
  const total = Math.floor((subtotal + vat + fund) / 10) * 10;

  return {
    totalWon: total,
    unitPrice: offPeakUnit,
    isWinter,
    billedKwh: Number(totalBilledKwh.toFixed(1)),
    subtotal: Math.round(subtotal),
  };
}

/**
 * 도시가스 월간 요금 계산 (열량 kWh -> MJ 변환)
 */
export function calcCityGasBill(gasThermalKwh, climateZoneId = 'central2') {
  const kwh = Math.max(0, Number(gasThermalKwh) || 0);
  if (kwh <= 0) {
    return { totalWon: 0, mj: 0, m3: 0 };
  }
  const zone = CLIMATE_ZONES[climateZoneId] || CLIMATE_ZONES.central2;
  const mj = kwh * KWH_TO_MJ;
  const m3 = mj / 42.6; // 평균 열량 42.6 MJ/Nm³ 기준 참고치
  const baseCharge = 1250;
  const energyCharge = mj * zone.gasRatePerMJ;
  const total = Math.floor(((baseCharge + energyCharge) * 1.1) / 10) * 10;

  return {
    totalWon: total,
    mj: Number(mj.toFixed(1)),
    m3: Number(m3.toFixed(1)),
  };
}

/**
 * 지역난방 월간 요금 계산
 */
export function calcDistrictHeatingBill(thermalKwh, areaM2 = 30) {
  const kwh = Math.max(0, Number(thermalKwh) || 0);
  if (kwh <= 0) return { totalWon: 0 };
  const baseCharge = Math.round(areaM2 * 52.4); // ㎡당 월 기본요금
  const energyCharge = kwh * 101.5; // 한국지역난방공사 주택용 열량단가 근사 (원/kWh)
  const total = Math.floor(((baseCharge + energyCharge) * 1.1) / 10) * 10;
  return { totalWon: total };
}

/**
 * 2026 서울시 가정용 상하수도 요금 계산
 */
export function calcWaterBill(waterTonsPerMonth = 6.0) {
  const tons = Math.max(0, Number(waterTonsPerMonth) || 0);
  if (tons <= 0) return { totalWon: 0, tons: 0 };
  // 상수도 580 + 2026 하수도 480 + 물이용부담금 170 = 1,230원/톤 + 15mm 기본요금 1,080원
  const total = Math.floor((tons * 1230 + 1080) / 10) * 10;
  return { totalWon: total, tons };
}

/**
 * 시뮬레이션 결과(12개월 에너지량)를 원화 비용 및 실질 월세로 환산
 */
export function calculateRealRentCosts(input, simResult) {
  const monthlyRent = Math.max(0, Number(input.monthlyRent) || 0);
  const deposit = Math.max(0, Number(input.deposit) || 0);
  const managementFee = Math.max(0, Number(input.managementFee) || 0);
  const rawInternetFee = Math.max(0, Number(input.internetFee) || 0);
  const internetFee = input.includeInternetInMgmt ? 0 : rawInternetFee;
  const otherFixedFee = Math.max(0, Number(input.otherFixedFee) || 0);

  // 보증금 기회비용 (선택 토글 시: 보증금 × 연 전환율 / 12)
  const depositOpportunityMonthly = input.includeDepositOpportunityCost
    ? Math.round((deposit * ((Number(input.depositConversionRate) || 4.5) / 100)) / 12)
    : 0;

  const fixedNonRentMonthly = managementFee + internetFee + otherFixedFee;
  const waterTons = simResult?.water?.totalWaterTons ?? (Number(input.waterTonsPerMonth) || 6.0);
  const waterBillRaw = calcWaterBill(waterTons).totalWon;

  const useOffPeakMeter = Boolean(simResult?.storageBoiler?.enabled && simResult?.storageBoiler?.useOffPeakMeter);
  const effectiveClimateZone = simResult?.envelope?.climateZoneId || input.climateZone;

  const monthlyBills = simResult.monthly.map((m) => {
    const generalElecKwh = m.generalElectricKwh ?? m.totalElectricKwh;
    const elec =
      input.tariffType === 'commercial'
        ? calcCommercialElectricBill(generalElecKwh, m.month)
        : calcResidentialElectricBill(generalElecKwh, m.month);

    const offPeakBill = useOffPeakMeter
      ? calcOffPeakElectricBill(m.offPeakElectricKwh || 0, m.month, m.daytimeTopupElectricKwh || 0)
      : { totalWon: 0, billedKwh: 0 };

    const gasRaw = calcCityGasBill(m.totalGasThermalKwh, effectiveClimateZone);
    const districtRaw = calcDistrictHeatingBill(m.totalDistrictThermalKwh, simResult.envelope.areaM2);

    const generalElectricWon = input.includeElectricInMgmt ? 0 : elec.totalWon;
    const offPeakElectricWon = input.includeElectricInMgmt ? 0 : offPeakBill.totalWon;
    const electricWon = generalElectricWon + offPeakElectricWon;
    const gasWon = input.includeGasInMgmt ? 0 : gasRaw.totalWon + districtRaw.totalWon;
    const waterWon = input.includeWaterInMgmt ? 0 : waterBillRaw;

    const utilityWon = electricWon + gasWon + waterWon;
    const realMonthlyTotalWon = monthlyRent + fixedNonRentMonthly + utilityWon + depositOpportunityMonthly;

    return {
      month: m.month,
      label: m.label,
      outdoorTempC: m.outdoorTempC,
      electricKwh: m.totalElectricKwh,
      generalElectricKwh: generalElecKwh,
      offPeakElectricKwh: m.offPeakElectricKwh || 0,
      daytimeTopupElectricKwh: m.daytimeTopupElectricKwh || 0,
      standbyLossKwh: m.standbyLossKwh || 0,
      tankSetTempC: m.tankSetTempC ?? null,
      coolingRateCPerDay: m.coolingRateCPerDay || 0,
      electricTier: elec.tier,
      generalElectricTierLabel: elec.tierLabel,
      electricTierLabel: useOffPeakMeter ? `${elec.tierLabel} · 심야(갑)` : elec.tierLabel,
      isProgressiveAlert: elec.isProgressiveAlert && !input.includeElectricInMgmt,
      gasMj: gasRaw.mj,
      gasM3: gasRaw.m3,
      rentWon: monthlyRent,
      fixedMgmtWon: fixedNonRentMonthly,
      depositOpportunityWon: depositOpportunityMonthly,
      generalElectricWon,
      offPeakElectricWon,
      electricWon,
      gasWon,
      waterWon,
      utilityWon,
      realMonthlyTotalWon,
    };
  });

  const sum = (fn) => monthlyBills.reduce((acc, item) => acc + fn(item), 0);
  const avg = (fn) => Math.round(sum(fn) / 12);

  const avgRealMonthlyWon = avg((b) => b.realMonthlyTotalWon);
  const avgUtilityWon = avg((b) => b.utilityWon);
  const avgElectricWon = avg((b) => b.electricWon);
  const avgOffPeakElectricWon = avg((b) => b.offPeakElectricWon);
  const avgGasWon = avg((b) => b.gasWon);
  const avgWaterWon = avg((b) => b.waterWon);
  const extraOverRentWon = avgRealMonthlyWon - monthlyRent;
  const extraOverRentPct = monthlyRent > 0 ? Number(((extraOverRentWon / monthlyRent) * 100).toFixed(1)) : 0;

  // 피크월 추출 (겨울 1월/12월 중 최고, 여름 7월/8월 중 최고, 전체 최고/최저)
  const winterPeak = [monthlyBills[0], monthlyBills[1], monthlyBills[11]].reduce((a, b) =>
    b.realMonthlyTotalWon > a.realMonthlyTotalWon ? b : a
  );
  const summerPeak = [monthlyBills[6], monthlyBills[7]].reduce((a, b) =>
    b.realMonthlyTotalWon > a.realMonthlyTotalWon ? b : a
  );
  const mildMonth = monthlyBills[3]; // 4월
  const maxMonth = monthlyBills.reduce((a, b) => (b.realMonthlyTotalWon > a.realMonthlyTotalWon ? b : a));
  const minMonth = monthlyBills.reduce((a, b) => (b.realMonthlyTotalWon < a.realMonthlyTotalWon ? b : a));
  const progressiveMonths = monthlyBills.filter((b) => b.isProgressiveAlert).map((b) => b.label);

  return {
    monthlyBills,
    summary: {
      monthlyRent,
      fixedNonRentMonthly,
      depositOpportunityMonthly,
      avgElectricWon,
      avgOffPeakElectricWon,
      avgGasWon,
      avgWaterWon,
      avgUtilityWon,
      avgRealMonthlyWon,
      extraOverRentWon,
      extraOverRentPct,
      annualTotalWon: sum((b) => b.realMonthlyTotalWon),
      annualUtilityWon: sum((b) => b.utilityWon),
      annualElectricWon: sum((b) => b.electricWon),
      annualGasWon: sum((b) => b.gasWon),
      annualWaterWon: sum((b) => b.waterWon),
      winterPeak,
      summerPeak,
      mildMonth,
      maxMonth,
      minMonth,
      progressiveMonths,
    },
  };
}
