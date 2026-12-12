/**
 * 실월세 Lab — 5단계 순차 위저드 & 분석 보고서 · 다중 매물 비교 컨트롤러
 */

import {
  DEFAULT_STATION_BY_ZONE,
  KMA_WEATHER_STATIONS,
  ORIENTATION_SOLAR_FACTORS,
  lookupCodeUValues,
  resolveWeatherProfile,
} from '../data/building-codes.js';
import {
  COOLING_SYSTEMS,
  DEFAULT_APPLIANCES,
  FLOOR_POSITIONS,
  HEATING_SYSTEMS,
  LIFESTYLE_PRESETS,
  SAMPLE_LISTINGS,
  SPACE_TYPES,
  STORAGE_BOILER_TEMP_PROFILES,
  calculateWaterAndHotWater,
  getAppliancePresetsForArea,
  getDefaultStorageBoilerConfig,
  getDefaultWaterUsage,
  getRecommendedCoolingSystem,
} from '../data/presets.js';
import {
  extractSigunguCodeFromAddress,
  inferClimateZoneFromAddress,
  inferWeatherStationFromAddress,
} from '../data/regions.js';
import { generateEnergyPlusIdfSnippet, generateOpenStudioModelJson } from '../engine/openstudio-export.js';
import {
  EIGHT_DIRECTIONS,
  estimateWindowAreasByOrientation,
  runBuildingEnergySimulation,
} from '../engine/physics.js';
import { generateRecommendations } from '../engine/recommendations.js';
import {
  calcCityGasBill,
  calcDistrictHeatingBill,
  calcWaterBill,
  calculateRealRentCosts,
} from '../engine/tariffs.js';
import { evaluateUncertainty } from '../engine/uncertainty.js';
import {
  lookupBuildingInfoByAddress,
  openKakaoAddressSearch,
  queryBuildingLedger,
} from '../services/building-ledger.js';
import {
  analyzeListingScreenshotWithGemini,
  analyzeListingWithGemini,
  compressImageFileToBase64,
  generateAiAdvisorReport,
} from '../services/gemini-client.js';
import {
  detectListingPlatform,
  fetchListingUrlMetadata,
  parseKoreanListingText,
} from '../services/listing-parser.js';
import {
  formatWon,
  renderBuildingSectionSvg,
  renderCostDonutChart,
  renderHeatLossBars,
  renderMonthlyStackedChart,
} from './charts.js';

const STORAGE_KEYS = {
  geminiKey: 'realrent_gemini_api_key',
  ledgerKey: 'realrent_ledger_api_key',
  historyList: 'realrent_history_items_v2',
};

const MAX_HISTORY_ITEMS = 10;

function createFreshEmptyState() {
  const defaultAreaM2 = 24;
  const defaultSpaceType = 'studio';
  const defaultPermitYear = 2015;
  const defaultFloorPosition = 'middle_floor';
  const defaultPreset = getAppliancePresetsForArea(defaultAreaM2, defaultSpaceType, defaultFloorPosition);
  const defaultCooling = getRecommendedCoolingSystem(defaultSpaceType, defaultAreaM2, defaultPermitYear);

  return {
    propertyName: '',
    address: '',
    weatherStation: 'seoul',
    climateZone: 'central2',
    monthlyRent: 0,
    deposit: 0,
    managementFee: 0,
    internetFee: 0,
    includeWaterInMgmt: false,
    includeInternetInMgmt: false,
    includeGasInMgmt: false,
    includeElectricInMgmt: false,
    includeDepositOpportunityCost: false,
    spaceType: defaultSpaceType,
    tariffType: 'residential',
    areaM2: defaultAreaM2,
    ceilingHeightM: 2.4,
    permitYear: defaultPermitYear,
    floorPosition: defaultFloorPosition,
    pilotiRatioPct: 0,
    exposedWallCount: 2,
    orientation: 'S',
    glazingType: 'auto',
    customWindowsEnabled: false,
    windowAreas: { S: 0, SE: 0, SW: 0, E: 0, W: 0, NE: 0, NW: 0, N: 0 },
    heatingSystem: 'gas_condensing',
    coolingSystem: defaultCooling.coolingSystem,
    coolingSystemCustomized: false,
    coolingAutoReason: defaultCooling.reason,
    heatingPowerW: null,
    heatingEfficiency: null,
    coolingPowerW: null,
    coolingEfficiency: null,
    lifestylePreset: 'commuter',
    occupants: 1,
    occupancyHoursPerDay: 12,
    heatingHoursPerDay: 8,
    coolingHoursPerDay: 6,
    heatingTempC: 21,
    coolingTempC: 25,
    waterUsage: getDefaultWaterUsage(1, defaultSpaceType),
    waterUsageCustomized: false,
    waterTonsPerMonth: 0,
    storageBoiler: getDefaultStorageBoilerConfig(),
    appliances: defaultPreset.appliances,
    appliancePresetLabel: defaultPreset.tierLabel,
    appliancesCustomized: false,
    ledgerVerified: false,
    pilotiRatioUserTouched: false,
    activeSampleId: null,
    selectedMonthIndex: 0,
  };
}

const state = createFreshEmptyState();

let currentStep = 1;
let activeInputMethod = 'screenshot';
let latestResult = null;
let savedHistory = loadHistory();

const $ = (id) => document.getElementById(id);

function formatCommaNumber(val) {
  if (val === '' || val === null || val === undefined) return '';
  const num = Number(String(val).replace(/[^\d]/g, ''));
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('ko-KR');
}

function parseCommaNumber(raw) {
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function formatCurrencyInputInPlace(el) {
  const raw = el.value;
  const selStart = el.selectionStart ?? raw.length;
  const digitsBeforeCursor = raw.slice(0, selStart).replace(/[^\d]/g, '').length;
  const digitsOnly = raw.replace(/[^\d]/g, '');
  const numeric = digitsOnly ? Number(digitsOnly) : 0;
  const formatted = digitsOnly ? numeric.toLocaleString('ko-KR') : '';

  if (el.value !== formatted) {
    el.value = formatted;
    let newPos = 0;
    let seenDigits = 0;
    while (newPos < formatted.length && seenDigits < digitsBeforeCursor) {
      if (/\d/.test(formatted[newPos])) seenDigits++;
      newPos++;
    }
    try {
      el.setSelectionRange(newPos, newPos);
    } catch {
      // ignore if input doesn't support selectionRange
    }
  }
  return numeric;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.historyList);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

function persistHistory() {
  try {
    localStorage.setItem(STORAGE_KEYS.historyList, JSON.stringify(savedHistory));
  } catch {
    // ignore storage quota errors
  }
}

function getStoredKey(keyName) {
  try {
    return localStorage.getItem(keyName) || '';
  } catch {
    return '';
  }
}

function setBanner(elId, message, type = '') {
  const el = $(elId);
  if (!el) return;
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.className = `status-banner ${type}`.trim();
  el.textContent = message;
}

/**
 * 순차 위저드 단계 전환 (1~5)
 */
function goToStep(stepNum, { scrollTop = true } = {}) {
  const target = Math.max(1, Math.min(5, Number(stepNum) || 1));
  if (target === 5) {
    runAnalysisAndRenderReport({ autoSave: true });
  }

  currentStep = target;
  for (let i = 1; i <= 5; i++) {
    const sec = $(`step-${i}`);
    if (sec) sec.hidden = i !== target;
  }

  const shell = document.querySelector('.wizard-shell');
  if (shell) shell.classList.toggle('report-mode', target === 5);

  document.querySelectorAll('.stepper-item').forEach((btn) => {
    const s = Number(btn.dataset.step);
    btn.classList.toggle('active', s === target);
    btn.classList.toggle('completed', s < target);
    btn.setAttribute('aria-current', s === target ? 'step' : 'false');
  });

  if (scrollTop) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

/**
 * STEP 1: 4가지 입력 방식 전환 (직접 입력 / 화면 캡처 / 매물 링크·텍스트 / 주소·건축물대장)
 */
function selectInputMethod(method) {
  activeInputMethod = method;
  document.querySelectorAll('.method-card').forEach((card) => {
    const active = card.dataset.method === method;
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
  });
  ['manual', 'screenshot', 'link', 'ledger'].forEach((m) => {
    const panel = $(`panel-${m}`);
    if (panel) panel.hidden = m !== method;
  });
}

function syncFormFromState() {
  $('propertyName').value = state.propertyName || '';
  $('address').value = state.address || '';
  $('step1AddressInput').value = state.address || '';
  const weather = resolveWeatherProfile(state.weatherStation, state.climateZone);
  state.weatherStation = weather.stationId;
  state.climateZone = weather.climateZone;
  if ($('weatherStation')) $('weatherStation').value = state.weatherStation;
  $('climateZone').value = state.climateZone || 'central2';
  $('monthlyRent').value = state.monthlyRent > 0 ? formatCommaNumber(state.monthlyRent) : '';
  $('deposit').value = state.deposit > 0 ? formatCommaNumber(state.deposit) : '';
  $('managementFee').value = state.managementFee > 0 ? formatCommaNumber(state.managementFee) : '';
  $('internetFee').value = state.internetFee > 0 ? formatCommaNumber(state.internetFee) : '';
  $('includeWaterInMgmt').checked = Boolean(state.includeWaterInMgmt);
  if ($('includeInternetInMgmt')) $('includeInternetInMgmt').checked = Boolean(state.includeInternetInMgmt);
  $('includeGasInMgmt').checked = Boolean(state.includeGasInMgmt);
  $('includeElectricInMgmt').checked = Boolean(state.includeElectricInMgmt);
  $('includeDepositOpportunityCost').checked = Boolean(state.includeDepositOpportunityCost);

  $('spaceType').value = state.spaceType || 'studio';
  $('tariffType').value = state.tariffType || 'residential';
  $('areaM2').value = state.areaM2 ?? 24;
  $('permitYear').value = state.permitYear ?? 2012;

  $('floorPosition').value = state.floorPosition || 'middle_floor';
  $('pilotiRatioPct').value = state.pilotiRatioPct ?? 60;
  $('exposedWallCount').value = String(state.exposedWallCount ?? 2);
  $('orientation').value = state.orientation || 'S';
  $('glazingType').value = state.glazingType || 'auto';

  $('customWindowsEnabled').checked = Boolean(state.customWindowsEnabled);
  for (const dir of EIGHT_DIRECTIONS) {
    const el = $(`win${dir}`);
    if (el) el.value = state.windowAreas?.[dir] ?? 0;
  }

  $('heatingSystem').value = state.heatingSystem || 'gas_condensing';
  $('coolingSystem').value = state.coolingSystem || 'inverter_ac';
  if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
  if ($('storageTempProfile')) $('storageTempProfile').value = state.storageBoiler.tempProfile || 'standard';
  if ($('storageUseOffPeakMeter')) $('storageUseOffPeakMeter').checked = state.storageBoiler.useOffPeakMeter !== false;
  $('heatingPowerW').value = state.heatingPowerW ?? '';
  $('heatingEfficiency').value = state.heatingEfficiency ?? '';
  $('coolingPowerW').value = state.coolingPowerW ?? '';
  $('coolingEfficiency').value = state.coolingEfficiency ?? '';

  $('lifestylePreset').value = state.lifestylePreset || 'commuter';
  $('occupants').value = state.occupants ?? 1;
  const waterDef = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
  if (!state.waterUsage) state.waterUsage = waterDef;
  if ($('showerPerDay')) $('showerPerDay').value = state.waterUsage.showerPerDay ?? waterDef.showerPerDay;
  if ($('showerMinutes')) $('showerMinutes').value = state.waterUsage.showerMinutes ?? waterDef.showerMinutes;
  if ($('dishwashPerDay')) $('dishwashPerDay').value = state.waterUsage.dishwashPerDay ?? waterDef.dishwashPerDay;
  if ($('dishwashMinutes')) $('dishwashMinutes').value = state.waterUsage.dishwashMinutes ?? waterDef.dishwashMinutes;
  if ($('laundryPerWeek')) $('laundryPerWeek').value = state.waterUsage.laundryPerWeek ?? waterDef.laundryPerWeek;
  if ($('extraHotWaterTons')) $('extraHotWaterTons').value = state.waterUsage.extraHotWaterTons ?? 0;
  if ($('hotWaterRatioPct')) {
    const wInfo = calculateWaterAndHotWater(state.waterUsage, state.occupants ?? 1, state.spaceType);
    $('hotWaterRatioPct').value = wInfo.hotWaterRatioPct;
  }

  $('occupancyHoursPerDay').value = state.occupancyHoursPerDay ?? 12;
  $('heatingHoursPerDay').value = state.heatingHoursPerDay ?? 8;
  $('coolingHoursPerDay').value = state.coolingHoursPerDay ?? 6;
  $('heatingTempC').value = state.heatingTempC ?? 21;
  $('coolingTempC').value = state.coolingTempC ?? 25;

  renderApplianceList();
  renderSamplePills();
}

function renderSamplePills() {
  const container = $('samplePillsContainer');
  container.innerHTML = SAMPLE_LISTINGS.map(
    (s) => `
    <button type="button" class="sample-pill ${state.activeSampleId === s.id ? 'active' : ''}"
      data-sample-id="${s.id}" title="${s.subtitle}">
      ${s.title}
    </button>
  `
  ).join('');
}

function applyAreaApplianceDefaults({ force = false } = {}) {
  if (!force && state.appliancesCustomized) return;
  const preset = getAppliancePresetsForArea(state.areaM2, state.spaceType, state.floorPosition);
  state.appliances = preset.appliances;
  state.appliancePresetLabel = preset.tierLabel;
  state.appliancesCustomized = false;
  renderApplianceList();
}

function applyDefaultWaterUsage({ force = false } = {}) {
  if (!force && state.waterUsageCustomized) return;
  state.waterUsage = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
  state.waterUsageCustomized = false;
  if ($('showerPerDay')) $('showerPerDay').value = state.waterUsage.showerPerDay;
  if ($('showerMinutes')) $('showerMinutes').value = state.waterUsage.showerMinutes;
  if ($('dishwashPerDay')) $('dishwashPerDay').value = state.waterUsage.dishwashPerDay;
  if ($('dishwashMinutes')) $('dishwashMinutes').value = state.waterUsage.dishwashMinutes;
  if ($('laundryPerWeek')) $('laundryPerWeek').value = state.waterUsage.laundryPerWeek;
  if ($('extraHotWaterTons')) $('extraHotWaterTons').value = state.waterUsage.extraHotWaterTons;
  if ($('hotWaterRatioPct')) {
    const wInfo = calculateWaterAndHotWater(state.waterUsage, state.occupants ?? 1, state.spaceType);
    $('hotWaterRatioPct').value = wInfo.hotWaterRatioPct;
  }
}

function applySpaceCoolingDefault({ force = false } = {}) {
  if (!force && state.coolingSystemCustomized) return;
  const rec = getRecommendedCoolingSystem(state.spaceType, state.areaM2, state.permitYear);
  state.coolingSystem = rec.coolingSystem;
  state.coolingAutoReason = rec.reason;
  state.coolingPowerW = null;
  state.coolingEfficiency = null;
  state.coolingSystemCustomized = false;
  if ($('coolingSystem')) $('coolingSystem').value = state.coolingSystem;
  if ($('coolingPowerW')) $('coolingPowerW').value = '';
  if ($('coolingEfficiency')) $('coolingEfficiency').value = '';
}

function renderApplianceList() {
  const container = $('applianceList');
  container.innerHTML = state.appliances
    .map((app, idx) => {
      const kwh = Math.round(((Number(app.watts) || 0) * (Number(app.hoursPerDay) || 0) * 30) / 1000);
      return `
    <div class="appliance-card ${app.enabled ? 'enabled' : ''}">
      <div class="appliance-top">
        <label class="appliance-name">
          <input type="checkbox" data-app-toggle="${idx}" ${app.enabled ? 'checked' : ''} />
          <span>${app.name}</span>
        </label>
        <span class="auto-tag tabular" data-app-kwh="${idx}">월 ${kwh}kWh</span>
      </div>
      <div class="appliance-inputs">
        <div class="input-unit-wrap">
          <input type="number" class="input tabular" data-app-watts="${idx}" value="${app.watts}" min="0" max="15000" aria-label="${app.name} 소비전력(W)" />
          <span class="input-unit">W</span>
        </div>
        <div class="input-unit-wrap">
          <input type="number" class="input tabular" data-app-hours="${idx}" value="${app.hoursPerDay}" min="0" max="24" step="0.1" aria-label="${app.name} 하루 사용시간" />
          <span class="input-unit">h/일</span>
        </div>
      </div>
    </div>
  `;
    })
    .join('');
}

function updateFormHelperUI() {
  const space = SPACE_TYPES[state.spaceType] || SPACE_TYPES.studio;
  const areaM2 = Math.max(6, Math.min(500, Number(state.areaM2) || space.defaultAreaM2));
  const ceilingHeightM = Math.max(2.0, Math.min(5.5, Number(state.ceilingHeightM) || space.ceilingHeightM));
  const permitYear = Number(state.permitYear) || 2012;
  const exposedWallCount = Math.max(
    1,
    Math.min(4, state.floorPosition === 'rooftop' ? Math.max(state.exposedWallCount || 4, 3) : (state.exposedWallCount || 2))
  );

  $('pyeongBadge').textContent = `약 ${(areaM2 / 3.3058).toFixed(1)}평`;
  const weather = resolveWeatherProfile(state.weatherStation, state.climateZone);
  const codeU = lookupCodeUValues(permitYear, weather.climateZone, space.isCommercial);
  $('codeEraBadge').textContent = codeU.eraLabel.split('(')[0].trim();

  if ($('internetFee')) {
    $('internetFee').disabled = Boolean(state.includeInternetInMgmt);
  }
  if ($('internetIncludedBadge')) {
    $('internetIncludedBadge').hidden = !state.includeInternetInMgmt;
  }
  if ($('kmaStationBadge')) {
    $('kmaStationBadge').textContent = `기상청 ${weather.shortName}(${weather.stationCode})`;
  }
  if ($('kmaClimateStrip')) {
    $('kmaClimateStrip').innerHTML = `
      <span>기상청 1991~2020 평년 · <strong>${weather.stationName}</strong></span>
      <span>연평균 <strong>${weather.annualMeanC}°C</strong> · 1월 ${weather.janTempC}°C · 8월 ${weather.augTempC}°C</span>
    `;
  }

  const floorMeta = FLOOR_POSITIONS[state.floorPosition] || FLOOR_POSITIONS.middle_floor;
  const pilotiPct = floorMeta.pilotiSupported ? Math.max(0, Math.min(100, Number(state.pilotiRatioPct) || 0)) : 0;
  const pilotiArea = Number(((areaM2 * pilotiPct) / 100).toFixed(1));
  $('floorPositionDesc').textContent = floorMeta.description;
  $('pilotiPanel').hidden = !floorMeta.pilotiSupported;
  $('pilotiRatioText').textContent = `${pilotiPct}% (${pilotiArea}㎡ 노출)`;
  $('buildingSectionContainer').innerHTML = renderBuildingSectionSvg(state.floorPosition, pilotiPct);
  if ($('sectionPopupDesc')) {
    $('sectionPopupDesc').textContent = `${floorMeta.label} — ${floorMeta.description}`;
  }

  const autoWin = estimateWindowAreasByOrientation(
    areaM2,
    ceilingHeightM,
    exposedWallCount,
    state.orientation,
    state.spaceType
  );
  const formatDirList = (obj) =>
    EIGHT_DIRECTIONS.filter((d) => Number(obj?.[d]) > 0)
      .map((d) => `${ORIENTATION_SOLAR_FACTORS[d].label.replace('향', '')} ${Number(obj[d]).toFixed(1)}`)
      .join(' · ') || '없음';
  const customTotalWin = EIGHT_DIRECTIONS.reduce((acc, d) => acc + (Number(state.windowAreas?.[d]) || 0), 0);
  $('windowAutoSummary').textContent = state.customWindowsEnabled
    ? `직접 입력 창면적: 총 ${customTotalWin.toFixed(1)}㎡ (${formatDirList(state.windowAreas)})`
    : `자동 추정 창면적: 총 ${autoWin.total}㎡ (${formatDirList(autoWin)})`;

  const heatSys = HEATING_SYSTEMS[state.heatingSystem] || HEATING_SYSTEMS.gas_condensing;
  const coolSys = COOLING_SYSTEMS[state.coolingSystem] || COOLING_SYSTEMS.inverter_ac;
  const isStorageBoiler = heatSys.id === 'electric_storage';
  const maxHeatHours = heatSys.maxHeatingHours || 24;
  if ($('heatingHoursPerDay')) {
    $('heatingHoursPerDay').max = String(maxHeatHours);
    if (Number(state.heatingHoursPerDay) > maxHeatHours) {
      state.heatingHoursPerDay = maxHeatHours;
      $('heatingHoursPerDay').value = String(maxHeatHours);
    }
  }
  if ($('hvacHoursLabel')) {
    $('hvacHoursLabel').textContent = isStorageBoiler
      ? '심야 축열 / 냉방 가동'
      : '난방 / 냉방 가동시간';
  }
  if ($('storageBoilerPanel')) {
    $('storageBoilerPanel').hidden = !isStorageBoiler;
    if (isStorageBoiler) {
      if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
      const sbProfile = STORAGE_BOILER_TEMP_PROFILES[state.storageBoiler.tempProfile] || STORAGE_BOILER_TEMP_PROFILES.standard;
      const tankVolL = Math.max(200, Math.min(1200, Math.round((areaM2 * 9.5) / 50) * 50));
      const tankAreaM2 = 5.54 * Math.pow(tankVolL / 1000, 2 / 3);
      const tankAgeF = permitYear < 2010 ? 1.18 : permitYear < 2018 ? 1.06 : 0.95;
      const tankUa = tankAreaM2 * 0.72 * tankAgeF;
      const janAmb = 0.55 * weather.janTempC + 0.45 * 18;
      const augAmb = 0.55 * weather.augTempC + 0.45 * 18;
      const janDailyLoss = (tankUa * Math.max(0, Math.max(35, sbProfile.monthlySetTempC[0] - 9) - janAmb) * 24) / 1000;
      const augDailyLoss = (tankUa * Math.max(0, Math.max(35, sbProfile.monthlySetTempC[7] - 4) - augAmb) * 24) / 1000;
      const janCoolC = (janDailyLoss / ((tankVolL / 1000) * 1.163)).toFixed(1);
      const augCoolC = (augDailyLoss / ((tankVolL / 1000) * 1.163)).toFixed(1);
      if ($('storageTankBadge')) $('storageTankBadge').textContent = `추정 축열조 ${tankVolL}L · 최대 ${maxHeatHours}h`;
      if ($('storagePhysicsStrip')) {
        $('storagePhysicsStrip').innerHTML = `
          <span>물 식는 속도: 겨울 <strong>약 ${janCoolC}°C/일</strong> · 여름 <strong>약 ${augCoolC}°C/일</strong></span>
          <span>1월 방열손실 약 <strong>${Math.round((janDailyLoss * 31) / heatSys.efficiency)}kWh</strong> · 8월 약 <strong>${Math.round((augDailyLoss * 31) / heatSys.efficiency)}kWh</strong></span>
        `;
      }
    }
  }
  if ($('heatingSystemNote')) $('heatingSystemNote').textContent = heatSys.notes || '';
  if ($('coolingSystemNote')) $('coolingSystemNote').textContent = coolSys.notes || '';
  if ($('coolingAutoTag')) {
    if (state.coolingSystemCustomized) {
      $('coolingAutoTag').textContent = '직접 선택';
      $('coolingAutoTag').className = 'auto-tag auto-tag-fixed';
      $('coolingAutoTag').title = '직접 선택한 냉방 설비';
    } else {
      $('coolingAutoTag').textContent = '자동 선택';
      $('coolingAutoTag').className = 'auto-tag auto-tag-fixed verified';
      $('coolingAutoTag').title = state.coolingAutoReason || space.label;
    }
  }
  const estHeatW = Math.max(heatSys.minPowerW || 0, Math.round(areaM2 * heatSys.capacityWPerM2));
  $('heatPowerEstTag').textContent =
    state.heatingPowerW > 0 ? '직접 입력' : `추정 ${estHeatW.toLocaleString()}W`;
  $('coolPowerEstTag').textContent =
    state.coolingPowerW > 0 ? '직접 입력' : `추정 ${Math.round(areaM2 * coolSys.capacityWPerM2).toLocaleString()}W`;

  $('occupancyHoursVal').textContent = `${state.occupancyHoursPerDay}시간`;
  $('hvacHoursVal').textContent = isStorageBoiler
    ? `심야축열 ${state.heatingHoursPerDay}h · 냉방 ${state.coolingHoursPerDay}h`
    : `난방 ${state.heatingHoursPerDay}h · 냉방 ${state.coolingHoursPerDay}h`;
  $('heatingTempVal').textContent = `${state.heatingTempC}°C`;
  $('coolingTempVal').textContent = `${state.coolingTempC}°C`;

  // 물 · 급탕(온수) 사용량 및 보일러 연동 미리보기 갱신
  const waterInfo = calculateWaterAndHotWater(state.waterUsage, state.occupants ?? 1, state.spaceType);
  state.waterTonsPerMonth = waterInfo.totalWaterTons;
  if ($('showerTonsTag')) $('showerTonsTag').textContent = `월 ${waterInfo.showerTons.toFixed(1)}톤`;
  if ($('dishwashTonsTag')) $('dishwashTonsTag').textContent = `월 ${waterInfo.dishwashTons.toFixed(1)}톤`;
  if ($('laundryTonsTag')) $('laundryTonsTag').textContent = `월 ${waterInfo.laundryTons.toFixed(1)}톤`;
  if ($('extraHotWaterTag')) {
    $('extraHotWaterTag').textContent =
      waterInfo.extraHotWaterTons > 0 ? `+${waterInfo.extraHotWaterTons.toFixed(1)}톤 반영` : '수도+보일러';
  }
  if ($('waterPresetBadge')) {
    $('waterPresetBadge').textContent = state.waterUsageCustomized ? '사용자 수정됨' : `${state.occupants ?? 1}인 기본 세팅`;
    $('waterPresetBadge').className = state.waterUsageCustomized
      ? 'auto-tag auto-tag-fixed-md'
      : 'auto-tag auto-tag-fixed-md verified';
  }
  if ($('waterPresetDesc')) {
    $('waterPresetDesc').textContent = state.waterUsageCustomized
      ? '직접 입력한 생활 물·급탕 패턴과 냉온수 비율이 수도요금·보일러 연료비에 반영 중입니다.'
      : `거주 인원 ${state.occupants ?? 1}명 표준(샤워·설거지·세탁 · 온수 ${waterInfo.autoHotWaterRatioPct}%)이 자동 적용되었습니다.`;
  }
  if ($('hotWaterRatioPct')) {
    $('hotWaterRatioPct').value = waterInfo.hotWaterRatioPct;
  }
  if ($('waterRatioModeTag')) {
    $('waterRatioModeTag').textContent = waterInfo.isCustomHotRatio ? '직접 조절' : '기본 자동';
    $('waterRatioModeTag').className = waterInfo.isCustomHotRatio
      ? 'auto-tag auto-tag-fixed'
      : 'auto-tag auto-tag-fixed verified';
  }
  if ($('waterRatioVal')) {
    $('waterRatioVal').textContent = `온수 ${waterInfo.hotWaterRatioPct}% (${waterInfo.hotWaterTons.toFixed(1)}톤) · 냉수 ${waterInfo.coldWaterRatioPct}% (${waterInfo.coldWaterTons.toFixed(1)}톤)`;
  }
  if ($('waterRatioHotBar')) $('waterRatioHotBar').style.width = `${waterInfo.hotWaterRatioPct}%`;
  if ($('waterRatioColdBar')) $('waterRatioColdBar').style.width = `${waterInfo.coldWaterRatioPct}%`;
  document.querySelectorAll('[data-hot-ratio]').forEach((btn) => {
    const key = btn.dataset.hotRatio;
    const isActive =
      key === 'auto'
        ? !waterInfo.isCustomHotRatio
        : waterInfo.isCustomHotRatio && Number(key) === waterInfo.hotWaterRatioPct;
    btn.classList.toggle('active', isActive);
  });
  if ($('waterSummaryTons')) {
    $('waterSummaryTons').textContent = `총 ${waterInfo.totalWaterTons.toFixed(1)}톤 (온수 ${waterInfo.hotWaterTons.toFixed(1)}톤 · 냉수 ${waterInfo.coldWaterTons.toFixed(1)}톤)`;
  }
  if ($('waterSummaryDetail')) {
    $('waterSummaryDetail').textContent = `화장실·세면 기본수 ${waterInfo.baseDomesticTons.toFixed(1)}톤 포함 · 온수 ${waterInfo.hotWaterRatioPct}%가 보일러 연료비에 반영`;
  }
  if ($('waterSummaryCost')) {
    const avgGroundC = weather.groundTempC.reduce((a, b) => a + b, 0) / weather.groundTempC.length;
    const dhwPipe = isStorageBoiler ? 1.04 : 1.12;
    const avgDhwThermalKwh = waterInfo.hotWaterTons * 1.163 * Math.max(10, 40 - avgGroundC) * dhwPipe;
    const eff = state.heatingEfficiency > 0 ? Number(state.heatingEfficiency) : heatSys.efficiency;
    const avgDhwFuelKwh =
      avgDhwThermalKwh / (heatSys.fuel === 'gas' || heatSys.fuel === 'district' || isStorageBoiler ? eff : 0.92);
    const useOffPeak = isStorageBoiler && state.storageBoiler?.useOffPeakMeter !== false;
    const estDhwWon =
      avgDhwFuelKwh <= 0
        ? 0
        : heatSys.fuel === 'gas'
          ? calcCityGasBill(avgDhwFuelKwh, weather.climateZone).totalWon
          : heatSys.fuel === 'district'
            ? calcDistrictHeatingBill(avgDhwFuelKwh, areaM2).totalWon
            : useOffPeak
              ? Math.round(avgDhwFuelKwh * 116) // 심야전력(갑) 연평균 세후 단가(약 116원/kWh)
              : Math.round(avgDhwFuelKwh * (space.isCommercial ? 145 : 175));
    const waterWonText = state.includeWaterInMgmt
      ? '수도 관리비 포함(0원)'
      : `수도 약 ${formatWon(calcWaterBill(waterInfo.totalWaterTons).totalWon)}`;
    const dhwWonText =
      state.includeGasInMgmt && heatSys.fuel !== 'electric'
        ? '급탕 관리비 포함'
        : useOffPeak
          ? `심야 급탕 월 약 ${formatWon(estDhwWon)}`
          : `급탕 보일러 월 약 ${formatWon(estDhwWon)}`;
    $('waterSummaryCost').textContent = `${waterWonText} · ${dhwWonText}`;
  }

  const enabledApps = (state.appliances || []).filter((a) => a.enabled);
  const estMonthlyAppKwh = Math.round(
    enabledApps.reduce((acc, a) => acc + ((Number(a.watts) || 0) * (Number(a.hoursPerDay) || 0) * 30) / 1000, 0)
  );
  const estUnitWon = space.isCommercial ? 145 : 165;
  const estAppWon = Math.round(estMonthlyAppKwh * estUnitWon);
  const presetLabel =
    state.appliancePresetLabel || getAppliancePresetsForArea(areaM2, state.spaceType, state.floorPosition).tierLabel;

  if ($('appliancePresetBadge')) {
    $('appliancePresetBadge').textContent = state.appliancesCustomized ? '사용자 수정됨' : '평수 자동 세팅';
    $('appliancePresetBadge').className = state.appliancesCustomized
      ? 'auto-tag auto-tag-fixed-md'
      : 'auto-tag auto-tag-fixed-md verified';
  }
  if ($('appliancePresetDesc')) {
    $('appliancePresetDesc').textContent = state.appliancesCustomized
      ? `직접 수정한 값이 적용 중입니다. (${presetLabel} 기준 재적용 가능)`
      : `${presetLabel}으로 W와 사용시간이 자동 세팅되었습니다.`;
  }
  if ($('applianceSummaryKwh')) {
    $('applianceSummaryKwh').textContent = `월 약 ${estMonthlyAppKwh.toLocaleString('ko-KR')} kWh`;
  }
  if ($('applianceSummaryDetail')) {
    $('applianceSummaryDetail').textContent = `선택 가전 ${enabledApps.length}개 · ${state.appliancesCustomized ? '직접 설정' : presetLabel}`;
  }
  if ($('applianceSummaryWon')) {
    $('applianceSummaryWon').textContent = `단독 전기요금 약 ${formatWon(estAppWon)} 수준`;
  }
  $('headerCompareCount').textContent = String(savedHistory.length);
}

/**
 * 분석 실행 및 STEP 5 보고서 렌더링 + 기록 자동 저장
 */
function runAnalysisAndRenderReport({ autoSave = true } = {}) {
  updateFormHelperUI();

  const sim = runBuildingEnergySimulation(state);
  const cost = calculateRealRentCosts(state, sim);
  const uncertainty = evaluateUncertainty(state, sim, cost);
  const recs = generateRecommendations(state, sim, cost);

  latestResult = { sim, cost, uncertainty, recs };

  const s = cost.summary;
  $('heroPropertyName').textContent = `${state.propertyName || '현재 매물'} · 연평균 실질 월 부담액`;
  $('heroRealRent').textContent = formatWon(s.avgRealMonthlyWon);
  $('heroNominalRent').textContent = `명목 월세 ${formatWon(s.monthlyRent)}`;
  $('heroDeltaPill').textContent = `+${formatWon(s.extraOverRentWon)} (+${s.extraOverRentPct}%)`;

  $('heroConfidence').textContent = `신뢰도 ${uncertainty.confidenceScore}점`;
  $('heroUncertainty').textContent = `오차 ±${uncertainty.utilityUncertaintyPct}%`;

  $('winterPeakMonth').textContent = s.winterPeak.label;
  $('winterPeakVal').textContent = formatWon(s.winterPeak.realMonthlyTotalWon);
  $('winterPeakUtil').textContent = `공과금 ${formatWon(s.winterPeak.utilityWon)}`;

  $('summerPeakMonth').textContent = s.summerPeak.label;
  $('summerPeakVal').textContent = formatWon(s.summerPeak.realMonthlyTotalWon);
  $('summerPeakUtil').textContent = `공과금 ${formatWon(s.summerPeak.utilityWon)}`;

  $('annualTotalVal').textContent = formatWon(s.annualTotalWon);
  $('annualUtilVal').textContent = `연 공과금 ${formatWon(s.annualUtilityWon)}`;

  $('heroRangeText').textContent = `예상 범위: 월 ${formatWon(uncertainty.expectedMinMonthlyWon)} ~ ${formatWon(uncertainty.expectedMaxMonthlyWon)}`;
  $('heroGradeBadge').textContent = `효율 ${sim.annual.energyPerformanceGrade.grade}`;

  $('monthlyChartContainer').innerHTML = renderMonthlyStackedChart(cost.monthlyBills);
  renderMonthDetailStrip(cost.monthlyBills[state.selectedMonthIndex] || cost.monthlyBills[0]);
  $('donutChartContainer').innerHTML = renderCostDonutChart(s);

  $('envelopeSourceText').textContent = `기상청 평년 ${sim.envelope.weatherStationName}(${sim.envelope.weatherStationCode}, 연평균 ${sim.envelope.annualMeanTempC}°C) · ${sim.envelope.climateZoneName} · ${sim.envelope.eraLabel.split('(')[0].trim()} · 열손실계수 H = ${sim.envelope.hTotalWPerK} W/K`;
  $('heatLossContainer').innerHTML = renderHeatLossBars(sim.envelope.heatLossShares);

  const modernRef = lookupCodeUValues(2024, state.climateZone, SPACE_TYPES[state.spaceType]?.isCommercial);
  const uRows = [
    { name: '외벽', cur: sim.envelope.uWall, ref: modernRef.wall },
    { name: '지붕', cur: sim.envelope.uRoof, ref: modernRef.roof },
    { name: '바닥·필로티', cur: sim.envelope.uFloor, ref: modernRef.floor },
    { name: '창호', cur: sim.envelope.uWindow, ref: modernRef.window },
  ];
  $('uValueTableBody').innerHTML = uRows
    .map((r) => {
      const ratio = r.cur / r.ref;
      const verdict =
        ratio <= 1.15
          ? '<span class="auto-tag verified">우수</span>'
          : ratio <= 1.9
            ? '<span class="auto-tag">보통</span>'
            : '<span class="auto-tag" style="background:#fdf1ee;color:#c94e3b;">취약</span>';
      return `<tr><td>${r.name}</td><td class="num"><strong>${r.cur}</strong></td><td class="num">${r.ref} 이하</td><td class="num">${verdict}</td></tr>`;
    })
    .join('');

  $('uncertaintyList').innerHTML = uncertainty.factors
    .map((f) => {
      const badgeClass = f.status === 'verified' ? 'verified' : '';
      const badgeLabel =
        f.status === 'verified' ? '확인' : f.status === 'partial' ? '부분' : f.status === 'inherent' ? '자연변동' : '평균추정';
      return `
      <div style="border:1px solid var(--border); border-radius:8px; padding:9px 11px; background:var(--surface-subtle);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <strong style="font-size:0.8rem;">${f.label}</strong>
          <span class="auto-tag ${badgeClass} tabular">${badgeLabel} ±${f.sigmaPct}%</span>
        </div>
        <div class="help-text" style="margin-top:3px;">${f.tip}</div>
      </div>
    `;
    })
    .join('');

  $('recommendationsContainer').innerHTML = recs.actions
    .map(
      (a) => `
    <article class="rec-card ${a.priority}">
      <div class="rec-top">
        <span class="rec-badge">${a.badge}</span>
        ${a.monthlySavingWon > 0 ? `<span class="rec-saving tabular">월 ${formatWon(a.monthlySavingWon)} 절감</span>` : ''}
      </div>
      <h4 class="rec-title">${a.title}</h4>
      <p class="rec-reason">${a.reason}</p>
      <p class="rec-check">${a.checklist}</p>
    </article>
  `
    )
    .join('');

  $('preContractChecklist').innerHTML = recs.preContractChecklist.map((c) => `<li>${c}</li>`).join('');

  if (autoSave) {
    saveCurrentToHistory({ forceNew: false });
  } else {
    renderCompareSection();
  }
}

function renderMonthDetailStrip(b) {
  if (!b) return;
  const generalTierLabel = b.generalElectricTierLabel || b.electricTierLabel;
  const alertHtml = b.isProgressiveAlert
    ? `<strong style="color:#c94e3b;">[${generalTierLabel}]</strong>`
    : `<span style="color:#276e4b;">[${generalTierLabel}]</span>`;
  const elecDetail =
    b.offPeakElectricWon > 0
      ? `일반전기 ${formatWon(b.generalElectricWon)} ${alertHtml} · 심야보일러 ${formatWon(b.offPeakElectricWon)} <span style="color:#276e4b;">[심야(갑)]</span>`
      : `전기 ${formatWon(b.electricWon)} ${alertHtml}`;
  const tankExtra =
    b.tankSetTempC !== null && b.tankSetTempC !== undefined
      ? ` · 축열 ${b.tankSetTempC}°C (식음 ${b.coolingRateCPerDay}°C/일)`
      : '';
  $('monthDetailStrip').innerHTML = `
    <span><strong>${b.label}</strong> (${b.outdoorTempC}°C) · 실질 <strong>${formatWon(b.realMonthlyTotalWon)}</strong>${tankExtra}</span>
    <span>${elecDetail} · 가스 ${formatWon(b.gasWon)} · 수도 ${formatWon(b.waterWon)}</span>
  `;
}

/**
 * 이전 분석 기록 자동 저장 및 다중 매물 비교 (최대 10개)
 */
function saveCurrentToHistory({ forceNew = false } = {}) {
  if (!latestResult) {
    runAnalysisAndRenderReport({ autoSave: false });
  }
  const s = latestResult.cost.summary;
  const floorLabel = FLOOR_POSITIONS[state.floorPosition]?.shortLabel || '';
  const name = (state.propertyName || state.address || '이름 없는 매물').trim();
  const signature = `${name}|${s.monthlyRent}|${latestResult.sim.envelope.areaM2}|${state.floorPosition}|${state.permitYear}|${state.heatingSystem}|${state.weatherStation}`;

  const entry = {
    id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    signature,
    selected: true,
    savedAt: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
    name,
    meta: `${state.permitYear}년 · ${latestResult.sim.envelope.areaM2}㎡ · ${floorLabel}`,
    grade: latestResult.sim.annual.energyPerformanceGrade.grade.split(' ')[0],
    monthlyRent: s.monthlyRent,
    avgRealMonthlyWon: s.avgRealMonthlyWon,
    extraOverRentWon: s.extraOverRentWon,
    extraPct: s.extraOverRentPct,
    winterPeakWon: s.winterPeak.realMonthlyTotalWon,
    summerPeakWon: s.summerPeak.realMonthlyTotalWon,
    annualTotalWon: s.annualTotalWon,
    snapshotState: JSON.parse(JSON.stringify(state)),
  };

  const existingIdx = forceNew ? -1 : savedHistory.findIndex((item) => item.signature === signature);
  if (existingIdx >= 0) {
    entry.id = savedHistory[existingIdx].id;
    entry.selected = savedHistory[existingIdx].selected;
    savedHistory[existingIdx] = entry;
  } else {
    savedHistory.unshift(entry);
    if (savedHistory.length > MAX_HISTORY_ITEMS) {
      savedHistory = savedHistory.slice(0, MAX_HISTORY_ITEMS);
    }
  }

  persistHistory();
  $('headerCompareCount').textContent = String(savedHistory.length);
  renderCompareSection();
}

function renderCompareSection() {
  $('compareCount').textContent = String(savedHistory.length);
  $('headerCompareCount').textContent = String(savedHistory.length);
  const container = $('compareContainer');

  if (savedHistory.length === 0) {
    container.innerHTML = `<div class="status-banner">저장된 분석 기록이 없습니다. 다른 집을 분석하면 자동으로 여기에 쌓여 여러 매물을 나란히 비교할 수 있습니다.</div>`;
    return;
  }

  const selectedItems = savedHistory.filter((item) => item.selected);
  const comparePool = selectedItems.length > 0 ? selectedItems : savedHistory;
  const minAvg = Math.min(...comparePool.map((c) => c.avgRealMonthlyWon));
  const maxAvg = Math.max(...comparePool.map((c) => c.avgRealMonthlyWon), 1);

  const barsHtml =
    comparePool.length >= 2
      ? `
      <div class="compare-bars">
        ${comparePool
          .map((c) => {
            const pct = Math.max(15, Math.round((c.avgRealMonthlyWon / maxAvg) * 100));
            const isWin = c.avgRealMonthlyWon === minAvg;
            return `
            <div class="compare-bar-item">
              <div class="compare-bar-head">
                <span><strong>${c.name}</strong>${isWin ? '<span class="winner-tag">실질 최저가</span>' : ''}</span>
                <span class="tabular"><strong>월 ${formatWon(c.avgRealMonthlyWon)}</strong> <small style="color:var(--text-muted);">(명목 ${formatWon(c.monthlyRent)})</small></span>
              </div>
              <div class="compare-bar-track">
                <div class="compare-bar-fill ${isWin ? 'winner' : ''}" style="width:${pct}%"></div>
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    `
      : '';

  const rowsHtml = savedHistory
    .map((c, idx) => {
      const isWin = c.selected && comparePool.length > 1 && c.avgRealMonthlyWon === minAvg;
      return `
        <tr class="${isWin ? 'compare-row-winner' : ''}">
          <td class="compare-check-col"><input type="checkbox" data-toggle-compare="${idx}" ${c.selected ? 'checked' : ''} aria-label="${c.name} 비교 포함" /></td>
          <td class="compare-name-col">
            <div class="compare-name-row"><strong>${c.name}</strong>${isWin ? '<span class="winner-tag">최저</span>' : ''}</div>
            <div class="help-text compare-meta-line">${c.meta} · 효율 ${c.grade}</div>
          </td>
          <td class="num tabular">${formatWon(c.monthlyRent)}</td>
          <td class="num tabular"><strong>${formatWon(c.avgRealMonthlyWon)}</strong><div class="help-text">+${c.extraPct}%</div></td>
          <td class="num tabular">${formatWon(c.winterPeakWon)}</td>
          <td class="num tabular">${formatWon(c.summerPeakWon)}</td>
          <td class="num tabular">${formatWon(c.annualTotalWon)}</td>
          <td class="num compare-action-col">
            <button type="button" class="btn btn-sm btn-soft" data-load-history="${idx}">불러오기</button>
            <button type="button" class="btn btn-sm" data-remove-compare="${idx}">삭제</button>
          </td>
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    ${barsHtml}
    <div class="compare-table-wrap">
      <table class="data-table compare-table" aria-label="여러 매물 실질 월세 비교표">
        <thead>
          <tr>
            <th class="compare-check-col">비교</th>
            <th>매물명 · 조건</th>
            <th class="num">명목 월세</th>
            <th class="num">실질 월세</th>
            <th class="num">겨울 피크</th>
            <th class="num">여름 피크</th>
            <th class="num">연간 총액</th>
            <th class="num">관리</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

function applyExtractedFields(extracted = {}) {
  Object.entries(extracted).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== '') {
      state[k] = v;
    }
  });
  if (extracted.address && !extracted.weatherStation) {
    const matched = inferWeatherStationFromAddress(extracted.address);
    if (matched) {
      state.weatherStation = matched.station;
      state.climateZone = matched.zone;
    } else if (!extracted.climateZone) {
      const z = inferClimateZoneFromAddress(extracted.address);
      if (z) state.climateZone = z;
    }
  }
  if (extracted.internetFee === 0 && extracted.includeInternetInMgmt === undefined) {
    state.includeInternetInMgmt = true;
  }
  const gu = extractSigunguCodeFromAddress(state.address);
  if (gu && !$('sigunguCd').value) {
    $('sigunguCd').value = gu.sigunguCd;
  }
  if (extracted.spaceType) {
    const sp = SPACE_TYPES[extracted.spaceType];
    if (sp) state.tariffType = sp.tariffType;
  }
  if (!extracted.coolingSystem && (extracted.spaceType || extracted.permitYear || extracted.areaM2)) {
    applySpaceCoolingDefault({ force: false });
  }
  if (extracted.areaM2 || extracted.spaceType || extracted.floorPosition) {
    applyAreaApplianceDefaults({ force: false });
  }
  state.activeSampleId = null;
  syncFormFromState();
  updateFormHelperUI();
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.add('open');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.remove('open');
}

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function bindEvents() {
  // 상단 브랜드 클릭 -> Step 1
  $('brandHomeBtn').addEventListener('click', (e) => {
    e.preventDefault();
    goToStep(1);
  });

  // 상단 스텝퍼 클릭 이동
  document.querySelectorAll('.stepper-item').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.step)));
  });

  // 다음 / 이전 버튼
  document.querySelectorAll('[data-next-step]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.nextStep)));
  });
  document.querySelectorAll('[data-prev-step]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.prevStep)));
  });

  // STEP 4 -> STEP 5 분석 보고서 실행
  $('btnRunAnalysis').addEventListener('click', () => goToStep(5));

  // 보고서 -> 다른 집 새로 분석하기 (모든 입력 정보 완전 초기화, 비교함 기록은 유지)
  $('btnNewProperty').addEventListener('click', () => {
    Object.assign(state, createFreshEmptyState());
    latestResult = null;
    $('listingUrl').value = '';
    $('listingText').value = '';
    if ($('platformTag')) $('platformTag').textContent = '링크 대기';
    ['sigunguCd', 'bjdongCd', 'bun', 'ji', 'newAppName', 'newAppWatts', 'newAppHours'].forEach((id) => {
      if ($(id)) $(id).value = '';
    });
    if ($('ledgerBadge')) {
      $('ledgerBadge').textContent = '미조회';
      $('ledgerBadge').className = 'auto-tag';
    }
    if ($('aiReportBox')) {
      $('aiReportBox').hidden = true;
      $('aiReportBox').textContent = '';
    }
    if ($('sampleAccordion')) {
      $('sampleAccordion').open = false;
    }
    clearListingAttachment({ clearBanner: true });
    setBanner('addressLookupStatus', '', '');
    selectInputMethod('screenshot');
    syncFormFromState();
    updateFormHelperUI();
    goToStep(1);
  });

  // 헤더 비교함 버튼 -> Step 5 보고서 비교 섹션으로 이동
  $('btnOpenHistoryDrawer').addEventListener('click', () => {
    goToStep(5, { scrollTop: false });
    setTimeout(() => {
      $('reportCompareSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  });

  // STEP 1: 4가지 입력 방식 카드 클릭
  document.querySelectorAll('.method-card').forEach((card) => {
    card.addEventListener('click', () => {
      const method = card.dataset.method;
      selectInputMethod(method);
      if (method === 'manual') {
        goToStep(2);
      }
    });
  });

  // 샘플 매물 선택 -> 평수별 가전·설비와 함께 조건 불러오기
  $('samplePillsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sample-id]');
    if (!btn) return;
    const sample = SAMPLE_LISTINGS.find((s) => s.id === btn.dataset.sampleId);
    if (!sample) return;
    Object.assign(state, JSON.parse(JSON.stringify(sample.data)));
    state.activeSampleId = sample.id;
    state.ledgerVerified = false;
    state.pilotiRatioUserTouched = true;
    state.appliancesCustomized = false;
    state.waterUsageCustomized = false;
    state.waterUsage = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
    state.coolingSystemCustomized = false;
    const preset = getAppliancePresetsForArea(state.areaM2, state.spaceType, state.floorPosition);
    state.appliances = preset.appliances;
    state.appliancePresetLabel = preset.tierLabel;
    state.coolingAutoReason = getRecommendedCoolingSystem(
      state.spaceType,
      state.areaM2,
      state.permitYear
    ).reason;
    syncFormFromState();
    updateFormHelperUI();
    setBanner('importStatus', `"${sample.title}" 샘플을 불러왔습니다. 아래 버튼을 눌러 조건을 확인하세요.`, 'success');
  });

  // 화면 캡처 사진 & PDF 업로드 / 드래그 / Ctrl+V 붙여넣기 / 삭제 -> Gemini 멀티모달 자동 추출
  let lastPreviewObjectUrl = '';
  let currentUploadAbortController = null;
  let uploadRequestSeq = 0;

  function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function clearListingAttachment({ clearBanner = true } = {}) {
    uploadRequestSeq += 1;
    if (currentUploadAbortController) {
      currentUploadAbortController.abort();
      currentUploadAbortController = null;
    }
    if (lastPreviewObjectUrl) {
      URL.revokeObjectURL(lastPreviewObjectUrl);
      lastPreviewObjectUrl = '';
    }
    const fileInput = $('screenshotFile');
    if (fileInput) fileInput.value = '';

    const previewImg = $('screenshotPreviewImg');
    if (previewImg) {
      previewImg.hidden = true;
      previewImg.removeAttribute('src');
    }
    const pdfBadge = $('pdfPreviewBadge');
    if (pdfBadge) pdfBadge.hidden = true;
    const previewName = $('screenshotPreviewName');
    if (previewName) previewName.textContent = '';
    const previewMeta = $('screenshotPreviewMeta');
    if (previewMeta) previewMeta.textContent = '';
    const previewWrap = $('screenshotPreviewWrap');
    if (previewWrap) previewWrap.hidden = true;

    const uploadBtn = $('btnUploadScreenshot');
    if (uploadBtn) {
      uploadBtn.disabled = false;
      uploadBtn.textContent = '사진 · PDF 선택';
    }
    if (clearBanner) {
      setBanner('importStatus', '', '');
    }
  }

  async function handleListingScreenshotFile(file) {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    const isImage = Boolean(file.type && file.type.startsWith('image/'));
    if (!isImage && !isPdf) {
      setBanner('importStatus', '이미지(PNG, JPG, WEBP) 또는 PDF 파일만 첨부할 수 있습니다.', 'warn');
      return;
    }

    selectInputMethod('screenshot');
    if (currentUploadAbortController) {
      currentUploadAbortController.abort();
    }
    const reqSeq = ++uploadRequestSeq;
    const abortController = new AbortController();
    currentUploadAbortController = abortController;

    if (lastPreviewObjectUrl) {
      URL.revokeObjectURL(lastPreviewObjectUrl);
      lastPreviewObjectUrl = '';
    }

    const previewImg = $('screenshotPreviewImg');
    const pdfBadge = $('pdfPreviewBadge');
    const previewName = $('screenshotPreviewName');
    const sizeText = formatFileSize(file.size);
    const displayName = file.name || (isPdf ? '첨부 PDF 문서' : '클립보드 캡처');

    if (isPdf) {
      previewImg.hidden = true;
      previewImg.removeAttribute('src');
      if (pdfBadge) pdfBadge.hidden = false;
    } else {
      lastPreviewObjectUrl = URL.createObjectURL(file);
      previewImg.src = lastPreviewObjectUrl;
      previewImg.hidden = false;
      if (pdfBadge) pdfBadge.hidden = true;
    }

    if (previewName) {
      previewName.textContent = sizeText ? `${displayName} (${sizeText})` : displayName;
    }
    $('screenshotPreviewMeta').textContent = isPdf ? 'PDF 문서 AI 판독 중...' : '캡처 이미지 AI 판독 중...';
    $('screenshotPreviewWrap').hidden = false;
    $('btnUploadScreenshot').disabled = true;
    $('btnUploadScreenshot').textContent = 'AI 판독 중...';
    setBanner(
      'importStatus',
      isPdf
        ? 'PDF 문서에서 매물·건물 정보를 추출하고 있습니다...'
        : '캡처 사진에서 매물 정보를 추출하고 있습니다...',
      ''
    );

    try {
      const clientApiKey = getStoredKey(STORAGE_KEYS.geminiKey);
      const { base64, mimeType } = await compressImageFileToBase64(file, 1600, 0.84, {
        maxPdfMB: clientApiKey ? 10 : 3.2,
      });
      if (reqSeq !== uploadRequestSeq || abortController.signal.aborted) return;

      const { parsed } = await analyzeListingScreenshotWithGemini(
        base64,
        mimeType,
        clientApiKey,
        { signal: abortController.signal }
      );
      if (reqSeq !== uploadRequestSeq || abortController.signal.aborted) return;

      const extractedCount = Object.entries(parsed).filter(
        ([k, v]) => k !== 'notes' && v !== null && v !== undefined && v !== ''
      ).length;
      if (extractedCount === 0) {
        $('screenshotPreviewMeta').textContent = '추출된 항목 없음';
        setBanner(
          'importStatus',
          isPdf
            ? 'PDF에서 가격·면적·건물 정보를 찾지 못했습니다. 매물 정보나 계약 조건이 포함된 PDF인지 확인해 주세요.'
            : '이미지에서 가격·면적 정보를 찾지 못했습니다. 매물 상세 영역을 캡처해 주세요.',
          'warn'
        );
      } else {
        applyExtractedFields(parsed);
        $('screenshotPreviewMeta').textContent = `${extractedCount}개 항목 자동 입력 완료`;
        setBanner(
          'importStatus',
          `${isPdf ? 'PDF 문서' : '캡처 사진'}에서 ${extractedCount}개 항목을 자동 입력했습니다! 아래 버튼을 눌러 확인해 주세요.`,
          'success'
        );
      }
    } catch (err) {
      if (reqSeq !== uploadRequestSeq || err?.name === 'UserCancelledError' || abortController.signal.aborted) {
        return;
      }
      $('screenshotPreviewMeta').textContent = '판독 실패';
      const errMsg =
        err && typeof err.message === 'string' && err.message.trim()
          ? err.message.trim()
          : String(err || 'AI 판독 중 알 수 없는 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      setBanner('importStatus', errMsg, 'error');
    } finally {
      if (reqSeq === uploadRequestSeq) {
        if (currentUploadAbortController === abortController) {
          currentUploadAbortController = null;
        }
        $('btnUploadScreenshot').disabled = false;
        $('btnUploadScreenshot').textContent = '사진 · PDF 선택';
      }
    }
  }

  $('btnRemoveAttachment')?.addEventListener('click', () => {
    clearListingAttachment({ clearBanner: true });
  });

  $('btnUploadScreenshot').addEventListener('click', () => $('screenshotFile').click());
  $('screenshotFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleListingScreenshotFile(file);
    e.target.value = '';
  });

  const dropZone = $('screenshotDropZone');
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleListingScreenshotFile(file);
  });

  document.addEventListener('paste', (e) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      const f = files[0];
      if (f && ((f.type && f.type.startsWith('image/')) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''))) {
        e.preventDefault();
        if (currentStep !== 1) goToStep(1);
        handleListingScreenshotFile(f);
        return;
      }
    }
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && (item.type.startsWith('image/') || item.type === 'application/pdf')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          if (currentStep !== 1) goToStep(1);
          handleListingScreenshotFile(blob);
          break;
        }
      }
    }
  });

  // 링크 & 텍스트 추출
  $('listingUrl').addEventListener('input', (e) => {
    const p = detectListingPlatform(e.target.value);
    $('platformTag').textContent = p ? p.name : '링크 대기';
  });

  $('btnFetchUrl').addEventListener('click', async () => {
    const btn = $('btnFetchUrl');
    btn.disabled = true;
    btn.textContent = '조회 중...';
    const res = await fetchListingUrlMetadata($('listingUrl').value.trim());
    btn.disabled = false;
    btn.textContent = '링크 조회';
    if (res.foundFields.length > 0) {
      applyExtractedFields(res.extracted);
      setBanner('importStatus', `${res.reason} (${res.foundFields.join(', ')})`, 'success');
    } else {
      setBanner('importStatus', res.reason, 'warn');
    }
  });

  $('btnParseText').addEventListener('click', () => {
    const text = $('listingText').value.trim();
    if (!text) {
      setBanner('importStatus', '매물 설명 텍스트를 먼저 붙여넣어 주세요.', 'warn');
      return;
    }
    const { extracted, foundFields } = parseKoreanListingText(text, $('listingUrl').value);
    if (foundFields.length === 0) {
      setBanner('importStatus', '인식된 항목이 없습니다. 월세·면적·준공년도가 포함된 설명을 넣어주세요.', 'warn');
      return;
    }
    applyExtractedFields(extracted);
    setBanner('importStatus', `${foundFields.length}개 항목 추출 완료: ${foundFields.join(', ')}`, 'success');
  });

  $('btnParseWithGemini').addEventListener('click', async () => {
    const text = $('listingText').value.trim();
    if (!text) {
      setBanner('importStatus', 'AI로 분석할 텍스트를 먼저 입력해 주세요.', 'warn');
      return;
    }
    const btn = $('btnParseWithGemini');
    btn.disabled = true;
    btn.textContent = 'AI 분석 중...';
    try {
      const { parsed } = await analyzeListingWithGemini(text, $('listingUrl').value, getStoredKey(STORAGE_KEYS.geminiKey));
      applyExtractedFields(parsed);
      setBanner('importStatus', 'Gemini AI가 매물 정보를 자동 입력했습니다. 아래 버튼을 눌러 확인하세요.', 'success');
    } catch (err) {
      setBanner('importStatus', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Gemini AI 추출';
    }
  });

  // 주소 검색 & 건축물대장 조회 (STEP 1, STEP 2 동기화)
  $('step1AddressInput').addEventListener('input', (e) => {
    state.address = e.target.value;
    $('address').value = e.target.value;
    const matched = inferWeatherStationFromAddress(e.target.value);
    if (matched) {
      state.weatherStation = matched.station;
      state.climateZone = matched.zone;
      if ($('weatherStation')) $('weatherStation').value = matched.station;
      $('climateZone').value = matched.zone;
    } else {
      const z = inferClimateZoneFromAddress(e.target.value);
      if (z) {
        state.climateZone = z;
        $('climateZone').value = z;
      }
    }
    updateFormHelperUI();
  });

  async function runAddressBuildingLookup(extraCodes = {}) {
    const addr = ($('step1AddressInput').value || $('address').value || '').trim();
    const btn = $('btnLookupAddress');
    btn.disabled = true;
    btn.textContent = '조회 중...';
    setBanner('addressLookupStatus', '건축물대장 및 건물 정보를 조회하고 있습니다...', '');

    const res = await lookupBuildingInfoByAddress({
      address: addr,
      sigunguCd: extraCodes.sigunguCd || $('sigunguCd').value,
      bjdongCd: extraCodes.bjdongCd || $('bjdongCd').value,
      bun: extraCodes.bun || $('bun').value,
      ji: extraCodes.ji || $('ji').value,
      ledgerServiceKey: getStoredKey(STORAGE_KEYS.ledgerKey),
      geminiApiKey: getStoredKey(STORAGE_KEYS.geminiKey),
    });

    btn.disabled = false;
    btn.textContent = '건물정보 조회';

    if (res.resolvedCodes) {
      if (res.resolvedCodes.sigunguCd) $('sigunguCd').value = res.resolvedCodes.sigunguCd;
      if (res.resolvedCodes.bjdongCd) $('bjdongCd').value = res.resolvedCodes.bjdongCd;
      if (res.resolvedCodes.bun) $('bun').value = res.resolvedCodes.bun;
      if (res.resolvedCodes.ji) $('ji').value = res.resolvedCodes.ji;
    }

    if (res.mode === 'official_ledger') {
      state.ledgerVerified = true;
      $('ledgerBadge').textContent = '대장 확인';
      $('ledgerBadge').className = 'auto-tag verified';
      applyExtractedFields(res.extracted);
      setBanner('addressLookupStatus', res.message, 'success');
    } else if (res.mode === 'ai_search_fallback') {
      $('ledgerBadge').textContent = 'AI 참고';
      $('ledgerBadge').className = 'auto-tag';
      applyExtractedFields(res.extracted);
      setBanner('addressLookupStatus', res.message, 'success');
    } else {
      if (res.inferredZone) {
        state.climateZone = res.inferredZone;
        $('climateZone').value = res.inferredZone;
        $('ledgerBadge').textContent = '기후권역 자동';
        updateFormHelperUI();
      }
      setBanner('addressLookupStatus', res.message, res.ok ? 'warn' : 'error');
    }
  }

  async function triggerKakaoSearch(triggerBtn) {
    triggerBtn.disabled = true;
    try {
      const picked = await openKakaoAddressSearch();
      if (picked) {
        state.address = picked.address;
        $('address').value = picked.address;
        $('step1AddressInput').value = picked.address;
        if (picked.buildingName) {
          state.propertyName = picked.buildingName;
          $('propertyName').value = picked.buildingName;
        }
        if (picked.address) {
          const matched = inferWeatherStationFromAddress(picked.address);
          if (matched) {
            state.weatherStation = matched.station;
            state.climateZone = matched.zone;
            if ($('weatherStation')) $('weatherStation').value = matched.station;
            $('climateZone').value = matched.zone;
          } else if (picked.climateZone) {
            state.climateZone = picked.climateZone;
            $('climateZone').value = picked.climateZone;
          }
        }
        if (picked.isApartment) {
          state.spaceType = 'apartment';
          $('spaceType').value = 'apartment';
          applySpaceCoolingDefault({ force: false });
          applyAreaApplianceDefaults({ force: false });
        }
        if (picked.sigunguCd) $('sigunguCd').value = picked.sigunguCd;
        if (picked.bjdongCd) $('bjdongCd').value = picked.bjdongCd;
        if (picked.bun) $('bun').value = picked.bun;
        if (picked.ji) $('ji').value = picked.ji;
        updateFormHelperUI();
        await runAddressBuildingLookup(picked);
      }
    } catch (err) {
      setBanner('addressLookupStatus', err.message, 'warn');
    } finally {
      triggerBtn.disabled = false;
    }
  }

  $('btnSearchAddress').addEventListener('click', () => triggerKakaoSearch($('btnSearchAddress')));
  $('btnSearchAddressStep2').addEventListener('click', () => triggerKakaoSearch($('btnSearchAddressStep2')));
  $('btnLookupAddress').addEventListener('click', () => runAddressBuildingLookup());

  $('btnQueryLedger').addEventListener('click', async () => {
    const res = await queryBuildingLedger({
      address: $('step1AddressInput').value || $('address').value,
      sigunguCd: $('sigunguCd').value,
      bjdongCd: $('bjdongCd').value,
      bun: $('bun').value,
      ji: $('ji').value,
      serviceKey: getStoredKey(STORAGE_KEYS.ledgerKey),
    });
    if (res.mode === 'live_api' && res.record) {
      state.ledgerVerified = true;
      applyExtractedFields({
        permitYear: res.record.permitYear,
        propertyName: res.record.bldNm || state.propertyName,
        address: res.record.platPlc || state.address,
      });
      setBanner('addressLookupStatus', res.message, 'success');
    } else {
      setBanner('addressLookupStatus', res.message, 'warn');
    }
  });

  // 기본 폼 입력 양방향 바인딩
  const directInputs = [
    ['propertyName', 'string'],
    ['address', 'address'],
    ['weatherStation', 'weatherStation'],
    ['climateZone', 'climateZone'],
    ['monthlyRent', 'currency'],
    ['deposit', 'currency'],
    ['managementFee', 'currency'],
    ['internetFee', 'currency'],
    ['spaceType', 'spaceType'],
    ['tariffType', 'string'],
    ['areaM2', 'areaM2'],
    ['permitYear', 'permitYear'],
    ['floorPosition', 'floorPosition'],
    ['pilotiRatioPct', 'piloti'],
    ['exposedWallCount', 'number'],
    ['orientation', 'string'],
    ['glazingType', 'string'],
    ['heatingSystem', 'heatingSystem'],
    ['coolingSystem', 'coolingSystem'],
    ['heatingPowerW', 'nullableNumber'],
    ['heatingEfficiency', 'nullableNumber'],
    ['coolingPowerW', 'nullableNumber'],
    ['coolingEfficiency', 'nullableNumber'],
    ['occupants', 'occupants'],
    ['occupancyHoursPerDay', 'number'],
    ['heatingHoursPerDay', 'number'],
    ['coolingHoursPerDay', 'number'],
    ['heatingTempC', 'number'],
    ['coolingTempC', 'number'],
  ];

  for (const [id, type] of directInputs) {
    const el = $(id);
    if (!el) continue;
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      if (type === 'currency') {
        state[id] = formatCurrencyInputInPlace(el);
      } else if (type === 'number') {
        state[id] = Number(el.value) || 0;
      } else if (type === 'occupants') {
        state.occupants = Math.max(1, Math.min(10, Number(el.value) || 1));
        applyDefaultWaterUsage({ force: false });
      } else if (type === 'nullableNumber') {
        state[id] = el.value === '' ? null : Number(el.value);
      } else if (type === 'weatherStation') {
        state.weatherStation = el.value;
        const st = KMA_WEATHER_STATIONS[el.value];
        if (st) {
          state.climateZone = st.climateZone;
          $('climateZone').value = st.climateZone;
        }
      } else if (type === 'climateZone') {
        state.climateZone = el.value;
        const defSt = DEFAULT_STATION_BY_ZONE[el.value];
        if (defSt) {
          state.weatherStation = defSt;
          if ($('weatherStation')) $('weatherStation').value = defSt;
        }
      } else if (type === 'address') {
        state.address = el.value;
        $('step1AddressInput').value = el.value;
        const matched = inferWeatherStationFromAddress(el.value);
        if (matched) {
          state.weatherStation = matched.station;
          state.climateZone = matched.zone;
          if ($('weatherStation')) $('weatherStation').value = matched.station;
          $('climateZone').value = matched.zone;
        } else {
          const z = inferClimateZoneFromAddress(el.value);
          if (z) {
            state.climateZone = z;
            $('climateZone').value = z;
          }
        }
      } else if (type === 'spaceType') {
        state.spaceType = el.value;
        const sp = SPACE_TYPES[el.value];
        if (sp) {
          state.tariffType = sp.tariffType;
          $('tariffType').value = sp.tariffType;
        }
        // 건물 용도에 맞춰 에어컨(냉방 설비)·가전기구·물사용 기본값 자동 세팅
        applySpaceCoolingDefault({ force: true });
        applyAreaApplianceDefaults({ force: false });
        applyDefaultWaterUsage({ force: false });
      } else if (type === 'areaM2') {
        state.areaM2 = Number(el.value) || 0;
        applyAreaApplianceDefaults({ force: false });
        if (!state.coolingSystemCustomized) {
          applySpaceCoolingDefault({ force: false });
        }
      } else if (type === 'permitYear') {
        state.permitYear = Number(el.value) || 0;
        if (!state.coolingSystemCustomized) {
          applySpaceCoolingDefault({ force: false });
        }
      } else if (type === 'heatingSystem') {
        state.heatingSystem = el.value;
        const hs = HEATING_SYSTEMS[el.value];
        if (hs?.id === 'electric_storage') {
          if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
          // 축열식 전기보일러 선택 시 심야 최대 시간(10시간)으로 자동 맞춤
          state.heatingHoursPerDay = Math.min(10, Math.max(8, Number(state.heatingHoursPerDay) || 10));
          if ($('heatingHoursPerDay')) {
            $('heatingHoursPerDay').max = '10';
            $('heatingHoursPerDay').value = String(state.heatingHoursPerDay);
          }
        } else if ($('heatingHoursPerDay')) {
          $('heatingHoursPerDay').max = '24';
        }
      } else if (type === 'coolingSystem') {
        state.coolingSystem = el.value;
        state.coolingSystemCustomized = true;
      } else if (type === 'floorPosition') {
        state.floorPosition = el.value;
        const fp = FLOOR_POSITIONS[el.value];
        if (fp && fp.pilotiSupported) {
          state.pilotiRatioPct = fp.defaultPilotiRatio;
          $('pilotiRatioPct').value = fp.defaultPilotiRatio;
        }
        applyAreaApplianceDefaults({ force: false });
      } else if (type === 'piloti') {
        state.pilotiRatioPct = Number(el.value) || 0;
        state.pilotiRatioUserTouched = true;
      } else {
        state[id] = el.value;
      }
      state.activeSampleId = null;
      updateFormHelperUI();
    });
  }

  [
    'includeWaterInMgmt',
    'includeInternetInMgmt',
    'includeGasInMgmt',
    'includeElectricInMgmt',
    'includeDepositOpportunityCost',
    'customWindowsEnabled',
  ].forEach((id) => {
    $(id)?.addEventListener('change', (e) => {
      state[id] = e.target.checked;
      updateFormHelperUI();
    });
  });

  EIGHT_DIRECTIONS.forEach((dir) => {
    const el = $(`win${dir}`);
    if (!el) return;
    el.addEventListener('input', (e) => {
      if (!state.windowAreas) state.windowAreas = {};
      state.windowAreas[dir] = Math.max(0, Number(e.target.value) || 0);
      state.customWindowsEnabled = true;
      $('customWindowsEnabled').checked = true;
      updateFormHelperUI();
    });
  });

  // 물 · 급탕(온수) 생활 패턴 입력 바인딩
  [
    ['showerPerDay', 12],
    ['showerMinutes', 60],
    ['dishwashPerDay', 12],
    ['dishwashMinutes', 45],
    ['laundryPerWeek', 21],
    ['extraHotWaterTons', 30],
  ].forEach(([fieldId, maxVal]) => {
    $(fieldId)?.addEventListener('input', (e) => {
      if (!state.waterUsage) {
        state.waterUsage = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
      }
      state.waterUsage[fieldId] = Math.min(maxVal, Math.max(0, Number(e.target.value) || 0));
      state.waterUsageCustomized = true;
      state.activeSampleId = null;
      updateFormHelperUI();
    });
  });

  $('btnResetWaterDefaults')?.addEventListener('click', () => {
    applyDefaultWaterUsage({ force: true });
    updateFormHelperUI();
  });

  // 냉온수 비율 슬라이더 및 빠른 선택 프리셋 바인딩
  $('hotWaterRatioPct')?.addEventListener('input', (e) => {
    if (!state.waterUsage) {
      state.waterUsage = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
    }
    state.waterUsage.hotWaterRatioPct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
    state.waterUsageCustomized = true;
    state.activeSampleId = null;
    updateFormHelperUI();
  });

  document.querySelectorAll('[data-hot-ratio]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.waterUsage) {
        state.waterUsage = getDefaultWaterUsage(state.occupants ?? 1, state.spaceType);
      }
      const key = btn.dataset.hotRatio;
      if (key === 'auto') {
        state.waterUsage.hotWaterRatioPct = null;
      } else {
        state.waterUsage.hotWaterRatioPct = Math.max(0, Math.min(100, Math.round(Number(key) || 0)));
        state.waterUsageCustomized = true;
      }
      state.activeSampleId = null;
      updateFormHelperUI();
    });
  });

  // 축열식 전기 보일러 설정(계절별 축열온도·심야계량기) 바인딩
  $('storageTempProfile')?.addEventListener('change', (e) => {
    if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
    state.storageBoiler.tempProfile = e.target.value;
    state.activeSampleId = null;
    updateFormHelperUI();
  });

  $('storageUseOffPeakMeter')?.addEventListener('change', (e) => {
    if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
    state.storageBoiler.useOffPeakMeter = e.target.checked;
    state.activeSampleId = null;
    updateFormHelperUI();
  });

  $('lifestylePreset').addEventListener('change', (e) => {
    const p = LIFESTYLE_PRESETS[e.target.value];
    if (!p) return;
    state.lifestylePreset = p.id;
    state.occupancyHoursPerDay = p.occupancyHoursPerDay;
    const maxH = HEATING_SYSTEMS[state.heatingSystem]?.maxHeatingHours || 24;
    state.heatingHoursPerDay = Math.min(maxH, p.heatingHoursPerDay);
    state.coolingHoursPerDay = p.coolingHoursPerDay;
    state.heatingTempC = p.heatingTempC;
    state.coolingTempC = p.coolingTempC;
    syncFormFromState();
    updateFormHelperUI();
  });

  $('applianceList').addEventListener('change', (e) => {
    const toggleIdx = e.target.dataset.appToggle;
    if (toggleIdx !== undefined) {
      state.appliances[Number(toggleIdx)].enabled = e.target.checked;
      state.appliancesCustomized = true;
      renderApplianceList();
      updateFormHelperUI();
    }
  });
  $('applianceList').addEventListener('input', (e) => {
    const wIdx = e.target.dataset.appWatts;
    const hIdx = e.target.dataset.appHours;
    if (wIdx !== undefined) {
      const i = Number(wIdx);
      state.appliances[i].watts = Math.max(0, Number(e.target.value) || 0);
      state.appliancesCustomized = true;
      const badge = document.querySelector(`[data-app-kwh="${i}"]`);
      if (badge) {
        const kwh = Math.round((state.appliances[i].watts * state.appliances[i].hoursPerDay * 30) / 1000);
        badge.textContent = `월 ${kwh}kWh`;
      }
      updateFormHelperUI();
    } else if (hIdx !== undefined) {
      const i = Number(hIdx);
      state.appliances[i].hoursPerDay = Math.min(24, Math.max(0, Number(e.target.value) || 0));
      state.appliancesCustomized = true;
      const badge = document.querySelector(`[data-app-kwh="${i}"]`);
      if (badge) {
        const kwh = Math.round((state.appliances[i].watts * state.appliances[i].hoursPerDay * 30) / 1000);
        badge.textContent = `월 ${kwh}kWh`;
      }
      updateFormHelperUI();
    }
  });

  $('btnResetAppliancesByArea').addEventListener('click', () => {
    applyAreaApplianceDefaults({ force: true });
    updateFormHelperUI();
  });

  $('btnAddAppliance').addEventListener('click', () => {
    const name = $('newAppName').value.trim();
    const watts = Number($('newAppWatts').value);
    const hours = Number($('newAppHours').value);
    if (!name || !(watts > 0) || !(hours > 0)) return;
    state.appliances.push({
      id: `custom_${Date.now()}`,
      name,
      watts,
      hoursPerDay: Math.min(24, hours),
      enabled: true,
      category: '사용자',
    });
    state.appliancesCustomized = true;
    $('newAppName').value = '';
    $('newAppWatts').value = '';
    $('newAppHours').value = '';
    renderApplianceList();
    updateFormHelperUI();
  });

  // 월별 차트 클릭/호버 상세 갱신
  const handleMonthSelect = (e) => {
    const g = e.target.closest('[data-month-index]');
    if (!g || !latestResult) return;
    const idx = Number(g.dataset.monthIndex);
    if (Number.isFinite(idx) && latestResult.cost.monthlyBills[idx]) {
      state.selectedMonthIndex = idx;
      renderMonthDetailStrip(latestResult.cost.monthlyBills[idx]);
    }
  };
  $('monthlyChartContainer').addEventListener('click', handleMonthSelect);
  $('monthlyChartContainer').addEventListener('mouseover', handleMonthSelect);

  // Gemini 심층 진단
  $('btnGenerateAiReport').addEventListener('click', async () => {
    if (!latestResult) return;
    const btn = $('btnGenerateAiReport');
    const box = $('aiReportBox');
    btn.disabled = true;
    btn.textContent = '진단 중...';
    box.hidden = false;
    box.textContent = 'Gemini AI가 열손실과 공과금 구조를 진단하고 있습니다...';
    try {
      const { report } = await generateAiAdvisorReport(
        state,
        latestResult.sim,
        latestResult.cost,
        latestResult.uncertainty,
        getStoredKey(STORAGE_KEYS.geminiKey)
      );
      box.textContent = report;
    } catch (err) {
      box.textContent = `안내: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Gemini 진단';
    }
  });

  // 다중 매물 비교 / 기록 관리
  $('btnSaveCompare').addEventListener('click', () => {
    saveCurrentToHistory({ forceNew: false });
    $('reportCompareSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('btnAddCurrentToCompare').addEventListener('click', () => saveCurrentToHistory({ forceNew: true }));
  $('btnClearHistory').addEventListener('click', () => {
    savedHistory = [];
    persistHistory();
    renderCompareSection();
  });

  $('compareContainer').addEventListener('change', (e) => {
    const idx = e.target.dataset.toggleCompare;
    if (idx !== undefined && savedHistory[Number(idx)]) {
      savedHistory[Number(idx)].selected = e.target.checked;
      persistHistory();
      renderCompareSection();
    }
  });

  $('compareContainer').addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-compare]');
    if (removeBtn) {
      savedHistory.splice(Number(removeBtn.dataset.removeCompare), 1);
      persistHistory();
      renderCompareSection();
      return;
    }
    const loadBtn = e.target.closest('[data-load-history]');
    if (loadBtn) {
      const item = savedHistory[Number(loadBtn.dataset.loadHistory)];
      if (item && item.snapshotState) {
        const snap = JSON.parse(JSON.stringify(item.snapshotState));
        // 구버전 기록 호환: 신규 필드 누락 시 안전 기본값 보정
        if (!snap.waterUsage) snap.waterUsage = getDefaultWaterUsage(snap.occupants ?? 1, snap.spaceType);
        if (!snap.storageBoiler) snap.storageBoiler = getDefaultStorageBoilerConfig();
        if (snap.includeInternetInMgmt === undefined) snap.includeInternetInMgmt = false;
        Object.assign(state, snap);
        syncFormFromState();
        updateFormHelperUI();
        goToStep(2);
      }
    }
  });

  // 모달 관리
  $('btnOpenSettings').addEventListener('click', async () => {
    $('settingGeminiKey').value = getStoredKey(STORAGE_KEYS.geminiKey);
    $('settingLedgerKey').value = getStoredKey(STORAGE_KEYS.ledgerKey);
    openModal('settingsModal');
    try {
      const resp = await fetch('/api/health');
      if (resp.ok) {
        const h = await resp.json();
        $('serverHealthInfo').textContent = `백엔드 연결됨 · Gemini 키: ${h.hasServerGeminiKey ? '설정됨' : '미설정'} · 건축물대장 키: ${h.hasServerLedgerKey ? '설정됨' : '미설정'}`;
      } else {
        throw new Error('static');
      }
    } catch {
      $('serverHealthInfo').textContent = '정적 웹 모드: 위 칸에 Gemini API 키를 입력하면 바로 AI 기능이 동작합니다.';
    }
  });

  $('btnSaveApiKeys').addEventListener('click', () => {
    try {
      localStorage.setItem(STORAGE_KEYS.geminiKey, $('settingGeminiKey').value.trim());
      localStorage.setItem(STORAGE_KEYS.ledgerKey, $('settingLedgerKey').value.trim());
    } catch {
      // ignore
    }
    closeModal('settingsModal');
  });

  $('btnClearApiKeys').addEventListener('click', () => {
    try {
      localStorage.removeItem(STORAGE_KEYS.geminiKey);
      localStorage.removeItem(STORAGE_KEYS.ledgerKey);
    } catch {
      // ignore
    }
    $('settingGeminiKey').value = '';
    $('settingLedgerKey').value = '';
  });

  $('btnOpenExport').addEventListener('click', () => {
    if (!latestResult) runAnalysisAndRenderReport({ autoSave: false });
    $('exportPreview').value = generateEnergyPlusIdfSnippet(state, latestResult.sim);
    openModal('exportModal');
  });

  $('btnDownloadIdf').addEventListener('click', () => {
    if (!latestResult) return;
    downloadFile('realrent-unit-model.idf', generateEnergyPlusIdfSnippet(state, latestResult.sim));
  });

  $('btnDownloadJson').addEventListener('click', () => {
    if (!latestResult) return;
    downloadFile(
      'realrent-openstudio-model.json',
      JSON.stringify(generateOpenStudioModelJson(state, latestResult.sim, latestResult.cost), null, 2),
      'application/json;charset=utf-8'
    );
  });

  $('btnOpenSectionGuide')?.addEventListener('click', () => openModal('sectionModal'));
  $('btnOpenSectionInline')?.addEventListener('click', () => openModal('sectionModal'));

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) closeModal(bg.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
    }
  });
}

// 앱 초기화
syncFormFromState();
bindEvents();
selectInputMethod('screenshot');
updateFormHelperUI();
goToStep(1, { scrollTop: false });
