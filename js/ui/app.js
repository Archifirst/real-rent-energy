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
import { exportReportToPdf } from '../services/pdf-report.js';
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
  return {
    propertyName: '',
    address: '',
    weatherStation: '',
    climateZone: '',
    monthlyRent: null,
    deposit: 0,
    managementFee: 0,
    internetFee: 0,
    includeWaterInMgmt: false,
    includeInternetInMgmt: false,
    includeGasInMgmt: false,
    includeElectricInMgmt: false,
    includeDepositOpportunityCost: false,
    spaceType: '',
    tariffType: '',
    areaM2: null,
    ceilingHeightM: 2.4,
    permitYear: null,
    floorPosition: '',
    pilotiRatioPct: 0,
    exposedWallCount: '',
    orientation: '',
    glazingType: '',
    customWindowsEnabled: false,
    windowAreas: { S: 0, SE: 0, SW: 0, E: 0, W: 0, NE: 0, NW: 0, N: 0 },
    heatingSystem: '',
    coolingSystem: '',
    coolingSystemCustomized: false,
    coolingAutoReason: '',
    heatingPowerW: null,
    heatingEfficiency: null,
    coolingPowerW: null,
    coolingEfficiency: null,
    lifestylePreset: '',
    occupants: null,
    occupancyHoursPerDay: 12,
    heatingHoursPerDay: 8,
    coolingHoursPerDay: 6,
    heatingTempC: 21,
    coolingTempC: 25,
    waterUsage: null,
    waterUsageCustomized: false,
    waterTonsPerMonth: 0,
    storageBoiler: getDefaultStorageBoilerConfig(),
    appliances: [],
    appliancePresetLabel: '',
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
const validatedSteps = new Set();

const STEP_SHORT_NAMES = {
  1: '입력 방식',
  2: '계약·건물 정보',
  3: '층·창호 조건',
  4: '설비·생활 패턴',
};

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

function formatCurrencyInputInPlace(el, { allowNullEmpty = false } = {}) {
  const raw = el.value;
  const selStart = el.selectionStart ?? raw.length;
  const digitsBeforeCursor = raw.slice(0, selStart).replace(/[^\d]/g, '').length;
  const digitsOnly = raw.replace(/[^\d]/g, '');
  const numeric = digitsOnly ? Number(digitsOnly) : (allowNullEmpty ? null : 0);
  const formatted = digitsOnly ? Number(digitsOnly).toLocaleString('ko-KR') : '';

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

function validateStep(stepNum) {
  const missing = [];
  const push = (elementId, label) => {
    missing.push({
      step: stepNum,
      stepLabel: `STEP ${stepNum} · ${STEP_SHORT_NAMES[stepNum]}`,
      elementId,
      label,
    });
  };

  if (stepNum === 1) {
    return missing;
  } else if (stepNum === 2) {
    if (!state.propertyName || !String(state.propertyName).trim()) {
      push('propertyName', '매물명');
    }
    if (
      state.monthlyRent === null ||
      state.monthlyRent === undefined ||
      state.monthlyRent === '' ||
      !Number.isFinite(Number(state.monthlyRent)) ||
      Number(state.monthlyRent) < 0
    ) {
      push('monthlyRent', '월세');
    }
    if (!state.spaceType || !SPACE_TYPES[state.spaceType]) {
      push('spaceType', '공간 유형');
    }
    if (!(Number(state.areaM2) >= 6 && Number(state.areaM2) <= 500)) {
      push('areaM2', '전용면적');
    }
    if (!(Number(state.permitYear) >= 1960 && Number(state.permitYear) <= 2028)) {
      push('permitYear', '준공·허가년도');
    }
    if (!state.tariffType) {
      push('tariffType', '전기요금 계약종별');
    }
    if (!state.weatherStation || !KMA_WEATHER_STATIONS[state.weatherStation]) {
      push('weatherStation', '기상청 기준 지역');
    }
    if (!state.climateZone) {
      push('climateZone', '기후권역');
    }
  } else if (stepNum === 3) {
    if (!state.floorPosition || !FLOOR_POSITIONS[state.floorPosition]) {
      push('floorPosition', '층 위치');
    }
    if (!(Number(state.exposedWallCount) >= 1 && Number(state.exposedWallCount) <= 4)) {
      push('exposedWallCount', '외기 접합 외벽 수');
    }
    if (!state.orientation || !ORIENTATION_SOLAR_FACTORS[state.orientation]) {
      push('orientation', '주 채광 향');
    }
    if (!state.glazingType) {
      push('glazingType', '창호 사양');
    }
  } else if (stepNum === 4) {
    if (!state.heatingSystem || !HEATING_SYSTEMS[state.heatingSystem]) {
      push('heatingSystem', '난방 설비');
    }
    if (!state.coolingSystem || !COOLING_SYSTEMS[state.coolingSystem]) {
      push('coolingSystem', '냉방 설비');
    }
    if (!state.lifestylePreset || !LIFESTYLE_PRESETS[state.lifestylePreset]) {
      push('lifestylePreset', '생활 패턴');
    }
    if (!(Number(state.occupants) >= 1 && Number(state.occupants) <= 10)) {
      push('occupants', '거주 인원');
    }
  }
  return missing;
}

function validateAllSteps() {
  return [1, 2, 3, 4].flatMap((s) => validateStep(s));
}

function applyStepValidationVisuals(stepNum, missingItems) {
  const sec = $(`step-${stepNum}`);
  if (sec) {
    sec.querySelectorAll('.input-invalid').forEach((el) => el.classList.remove('input-invalid'));
    sec.querySelectorAll('.field-invalid').forEach((el) => el.classList.remove('field-invalid'));
  }

  for (const item of missingItems) {
    const el = $(item.elementId);
    if (el) {
      el.classList.add('input-invalid');
      const field = el.closest('.field');
      if (field) field.classList.add('field-invalid');
    }
  }

  const bannerId = `step${stepNum}ValidationBanner`;
  if (missingItems.length > 0) {
    const names = missingItems.map((m) => m.label).join(', ');
    const msg =
      stepNum === 1
        ? '먼저 위 4가지 입력 방식 중 하나를 선택해 주세요.'
        : `누락된 항목(${missingItems.length}개): ${names}을(를) 입력·선택해 주세요.`;
    setBanner(bannerId, msg, 'error');
  } else {
    setBanner(bannerId, '', '');
  }
}

function refreshValidatedStepHighlights() {
  validatedSteps.forEach((s) => {
    const missing = validateStep(s);
    applyStepValidationVisuals(s, missing);
    if (missing.length === 0) {
      validatedSteps.delete(s);
    }
  });
  updateStepperCompletionState();
}

function clearAllValidationHighlights() {
  validatedSteps.clear();
  document.querySelectorAll('.input-invalid').forEach((el) => el.classList.remove('input-invalid'));
  document.querySelectorAll('.field-invalid').forEach((el) => el.classList.remove('field-invalid'));
  for (let s = 1; s <= 4; s++) {
    setBanner(`step${s}ValidationBanner`, '', '');
  }
  updateStepperCompletionState();
}

function updateStepperCompletionState() {
  document.querySelectorAll('.stepper-item').forEach((btn) => {
    const s = Number(btn.dataset.step);
    const isCompleted = s <= 4 ? validateStep(s).length === 0 : Boolean(latestResult && validateAllSteps().length === 0);
    btn.classList.toggle('completed', isCompleted && s !== currentStep);
  });
}

function focusFieldElement(elementId) {
  if (!elementId) return;
  const el = $(elementId);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (typeof el.focus === 'function' && elementId !== 'methodGrid') {
    setTimeout(() => {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }, 180);
  }
}

function openMissingFieldsModal(missingItems) {
  const listEl = $('missingFieldsList');
  if (!listEl) return;

  const grouped = [1, 2, 3, 4]
    .map((s) => ({
      step: s,
      items: missingItems.filter((m) => m.step === s),
    }))
    .filter((g) => g.items.length > 0);

  listEl.innerHTML = grouped
    .map(
      (g) => `
      <div class="missing-step-group">
        <div class="missing-step-head">
          <span class="missing-step-title">STEP ${g.step} · ${STEP_SHORT_NAMES[g.step]} (${g.items.length}개)</span>
          <button type="button" class="missing-step-jump" data-jump-missing-step="${g.step}" data-jump-focus-id="${g.items[0].elementId}">이동 →</button>
        </div>
        <div class="missing-chips">
          ${g.items.map((item) => `<span class="missing-chip">${item.label}</span>`).join('')}
        </div>
      </div>
    `
    )
    .join('');

  const firstGroup = grouped[0];
  const jumpBtn = $('btnGoToFirstMissing');
  if (jumpBtn && firstGroup) {
    jumpBtn.dataset.step = String(firstGroup.step);
    jumpBtn.dataset.focusId = firstGroup.items[0].elementId;
    jumpBtn.textContent = `STEP ${firstGroup.step} (${STEP_SHORT_NAMES[firstGroup.step]})로 이동`;
  }
  openModal('missingFieldsModal');
}

/**
 * 순차 위저드 단계 전환 (1~5)
 * - 1~2단계를 완료해야 3~4단계로 진행 가능
 * - 1~4단계 필수 항목을 모두 입력해야 5단계(보고서) 진입 가능
 */
function goToStep(stepNum, { scrollTop = true, skipValidation = false, focusElementId = null } = {}) {
  const target = Math.max(1, Math.min(5, Number(stepNum) || 1));

  if (!skipValidation) {
    if (target === 5) {
      const allMissing = validateAllSteps();
      if (allMissing.length > 0) {
        for (let s = 1; s <= 4; s++) {
          const stepMissing = allMissing.filter((m) => m.step === s);
          if (stepMissing.length > 0) {
            validatedSteps.add(s);
            applyStepValidationVisuals(s, stepMissing);
          } else if (validatedSteps.has(s)) {
            applyStepValidationVisuals(s, []);
          }
        }
        openMissingFieldsModal(allMissing);
        return false;
      }
    } else if (target > currentStep) {
      for (let s = 1; s < target; s++) {
        const stepMissing = validateStep(s);
        if (stepMissing.length > 0) {
          validatedSteps.add(s);
          applyStepValidationVisuals(s, stepMissing);
          if (currentStep !== s) {
            goToStep(s, { scrollTop: false, skipValidation: true, focusElementId: stepMissing[0].elementId });
          } else {
            focusFieldElement(stepMissing[0].elementId);
          }
          return false;
        }
        if (validatedSteps.has(s)) {
          applyStepValidationVisuals(s, []);
          validatedSteps.delete(s);
        }
      }
    }
  }

  if (target === 5) {
    runAnalysisAndRenderReport({ autoSave: false });
  }

  currentStep = target;
  for (let i = 1; i <= 5; i++) {
    const sec = $(`step-${i}`);
    if (sec) sec.hidden = i !== target;
  }

  const shell = document.querySelector('.wizard-shell');
  if (shell) shell.classList.toggle('report-mode', target === 5);
  document.body.classList.toggle('report-mode', target === 5);

  document.querySelectorAll('.stepper-item').forEach((btn) => {
    const s = Number(btn.dataset.step);
    btn.classList.toggle('active', s === target);
    btn.setAttribute('aria-current', s === target ? 'step' : 'false');
  });
  updateStepperCompletionState();

  if (focusElementId) {
    setTimeout(() => focusFieldElement(focusElementId), 40);
  } else if (scrollTop) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  return true;
}

/**
 * STEP 1: 4가지 입력 방식 전환 (기본: 부동산 캡처·PDF / 매물 링크·텍스트 / 주소·건축물대장 / 직접 입력)
 */
function selectInputMethod(method) {
  activeInputMethod = method || 'screenshot';
  document.querySelectorAll('.method-card').forEach((card) => {
    const active = card.dataset.method === activeInputMethod;
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
  });
  ['manual', 'screenshot', 'link', 'ledger'].forEach((m) => {
    const panel = $(`panel-${m}`);
    if (panel) panel.hidden = m !== activeInputMethod;
  });
}

function syncSelectEmptyAttributes() {
  document.querySelectorAll('select').forEach((sel) => {
    sel.dataset.empty = sel.value === '' ? 'true' : 'false';
  });
}

function syncFormFromState() {
  $('propertyName').value = state.propertyName || '';
  $('address').value = state.address || '';
  $('step1AddressInput').value = state.address || '';
  if (state.weatherStation && KMA_WEATHER_STATIONS[state.weatherStation]) {
    const weather = resolveWeatherProfile(state.weatherStation, state.climateZone);
    state.weatherStation = weather.stationId;
    state.climateZone = weather.climateZone;
  }
  if ($('weatherStation')) $('weatherStation').value = state.weatherStation || '';
  $('climateZone').value = state.climateZone || '';
  $('monthlyRent').value =
    state.monthlyRent !== null && state.monthlyRent !== undefined && state.monthlyRent !== ''
      ? formatCommaNumber(state.monthlyRent)
      : '';
  $('deposit').value = state.deposit > 0 ? formatCommaNumber(state.deposit) : '';
  $('managementFee').value = state.managementFee > 0 ? formatCommaNumber(state.managementFee) : '';
  $('internetFee').value = state.internetFee > 0 ? formatCommaNumber(state.internetFee) : '';
  $('includeWaterInMgmt').checked = Boolean(state.includeWaterInMgmt);
  if ($('includeInternetInMgmt')) $('includeInternetInMgmt').checked = Boolean(state.includeInternetInMgmt);
  $('includeGasInMgmt').checked = Boolean(state.includeGasInMgmt);
  $('includeElectricInMgmt').checked = Boolean(state.includeElectricInMgmt);
  $('includeDepositOpportunityCost').checked = Boolean(state.includeDepositOpportunityCost);

  $('spaceType').value = state.spaceType || '';
  $('tariffType').value = state.tariffType || '';
  $('areaM2').value = state.areaM2 !== null && state.areaM2 !== undefined && state.areaM2 !== '' ? state.areaM2 : '';
  $('permitYear').value =
    state.permitYear !== null && state.permitYear !== undefined && state.permitYear !== '' ? state.permitYear : '';

  $('floorPosition').value = state.floorPosition || '';
  $('pilotiRatioPct').value = state.pilotiRatioPct ?? 60;
  $('exposedWallCount').value =
    state.exposedWallCount !== null && state.exposedWallCount !== undefined && state.exposedWallCount !== ''
      ? String(state.exposedWallCount)
      : '';
  $('orientation').value = state.orientation || '';
  $('glazingType').value = state.glazingType || '';

  $('customWindowsEnabled').checked = Boolean(state.customWindowsEnabled);
  for (const dir of EIGHT_DIRECTIONS) {
    const el = $(`win${dir}`);
    if (el) el.value = state.windowAreas?.[dir] ?? 0;
  }

  $('heatingSystem').value = state.heatingSystem || '';
  $('coolingSystem').value = state.coolingSystem || '';
  if (!state.storageBoiler) state.storageBoiler = getDefaultStorageBoilerConfig();
  if ($('storageTempProfile')) $('storageTempProfile').value = state.storageBoiler.tempProfile || 'standard';
  if ($('storageUseOffPeakMeter')) $('storageUseOffPeakMeter').checked = state.storageBoiler.useOffPeakMeter !== false;
  $('heatingPowerW').value = state.heatingPowerW ?? '';
  $('heatingEfficiency').value = state.heatingEfficiency ?? '';
  $('coolingPowerW').value = state.coolingPowerW ?? '';
  $('coolingEfficiency').value = state.coolingEfficiency ?? '';

  $('lifestylePreset').value = state.lifestylePreset || '';
  $('occupants').value =
    state.occupants !== null && state.occupants !== undefined && state.occupants !== '' ? state.occupants : '';
  const hasOcc = Number(state.occupants) >= 1;
  if (hasOcc) {
    const waterDef = getDefaultWaterUsage(state.occupants, state.spaceType || 'studio');
    if (!state.waterUsage) state.waterUsage = waterDef;
    if ($('showerPerDay')) $('showerPerDay').value = state.waterUsage.showerPerDay ?? waterDef.showerPerDay;
    if ($('showerMinutes')) $('showerMinutes').value = state.waterUsage.showerMinutes ?? waterDef.showerMinutes;
    if ($('dishwashPerDay')) $('dishwashPerDay').value = state.waterUsage.dishwashPerDay ?? waterDef.dishwashPerDay;
    if ($('dishwashMinutes')) $('dishwashMinutes').value = state.waterUsage.dishwashMinutes ?? waterDef.dishwashMinutes;
    if ($('laundryPerWeek')) $('laundryPerWeek').value = state.waterUsage.laundryPerWeek ?? waterDef.laundryPerWeek;
    if ($('extraHotWaterTons')) $('extraHotWaterTons').value = state.waterUsage.extraHotWaterTons ?? 0;
    if ($('hotWaterRatioPct')) {
      const wInfo = calculateWaterAndHotWater(state.waterUsage, state.occupants, state.spaceType || 'studio');
      $('hotWaterRatioPct').value = wInfo.hotWaterRatioPct;
    }
  } else {
    ['showerPerDay', 'showerMinutes', 'dishwashPerDay', 'dishwashMinutes', 'laundryPerWeek', 'extraHotWaterTons'].forEach(
      (fid) => {
        if ($(fid)) $(fid).value = '';
      }
    );
    if ($('hotWaterRatioPct')) $('hotWaterRatioPct').value = 50;
  }

  $('occupancyHoursPerDay').value = state.occupancyHoursPerDay ?? 12;
  $('heatingHoursPerDay').value = state.heatingHoursPerDay ?? 8;
  $('coolingHoursPerDay').value = state.coolingHoursPerDay ?? 6;
  $('heatingTempC').value = state.heatingTempC ?? 21;
  $('coolingTempC').value = state.coolingTempC ?? 25;

  syncSelectEmptyAttributes();
  renderApplianceList();
  renderStep1HistoryList();
}

function renderStep1HistoryList() {
  const countBadge = $('step1HistoryCount');
  if (countBadge) countBadge.textContent = `${savedHistory.length}개`;
  const container = $('step1HistoryList');
  if (!container) return;

  if (savedHistory.length === 0) {
    container.innerHTML = `<p class="step1-history-empty">저장된 기록이 없습니다. 분석 보고서에서 '+ 현재 집 저장' 버튼을 눌러 기록을 남겨보세요.</p>`;
    return;
  }

  container.innerHTML = savedHistory
    .map(
      (c, idx) => `
      <div class="step1-history-item">
        <div class="step1-history-info">
          <span class="step1-history-name">${c.name}</span>
          <span class="step1-history-meta">${c.meta} · 효율 ${c.grade} · 명목 ${formatWon(c.monthlyRent)}</span>
        </div>
        <div class="step1-history-right">
          <span class="step1-history-rent tabular">실질 월 ${formatWon(c.avgRealMonthlyWon)}</span>
          <button type="button" class="btn btn-sm btn-soft" data-step1-load-history="${idx}">불러오기</button>
          <button type="button" class="btn btn-sm btn-primary" data-step1-report-history="${idx}">보고서</button>
          <button type="button" class="btn btn-sm" data-step1-remove-history="${idx}">삭제</button>
        </div>
      </div>
    `
    )
    .join('');
}

function loadSavedHistoryEntry(idx, targetStep = 2) {
  const item = savedHistory[Number(idx)];
  if (!item || !item.snapshotState) return false;
  const snap = JSON.parse(JSON.stringify(item.snapshotState));
  // 구버전 기록 호환: 신규 필드 누락 시 안전 기본값 보정
  if (!snap.waterUsage) snap.waterUsage = getDefaultWaterUsage(snap.occupants ?? 1, snap.spaceType || 'studio');
  if (!snap.storageBoiler) snap.storageBoiler = getDefaultStorageBoilerConfig();
  if (snap.includeInternetInMgmt === undefined) snap.includeInternetInMgmt = false;
  if (snap.monthlyRent === undefined || snap.monthlyRent === null) snap.monthlyRent = item.monthlyRent ?? 0;
  Object.assign(state, snap);
  clearAllValidationHighlights();
  syncFormFromState();
  updateFormHelperUI();
  goToStep(targetStep, { skipValidation: true });
  return true;
}

function applyAreaApplianceDefaults({ force = false } = {}) {
  if (!force && state.appliancesCustomized) return;
  const hasArea = Number(state.areaM2) >= 6;
  const hasSpace = Boolean(state.spaceType && SPACE_TYPES[state.spaceType]);
  if (!hasArea || !hasSpace) {
    if (!force) {
      state.appliances = [];
      state.appliancePresetLabel = '';
      state.appliancesCustomized = false;
      renderApplianceList();
      return;
    }
  }
  const effectiveSpace = hasSpace ? state.spaceType : 'studio';
  const effectiveArea = hasArea ? Number(state.areaM2) : SPACE_TYPES[effectiveSpace].defaultAreaM2;
  const preset = getAppliancePresetsForArea(effectiveArea, effectiveSpace, state.floorPosition || 'middle_floor');
  state.appliances = preset.appliances;
  state.appliancePresetLabel = preset.tierLabel;
  state.appliancesCustomized = false;
  renderApplianceList();
}

function applyDefaultWaterUsage({ force = false } = {}) {
  if (!force && state.waterUsageCustomized) return;
  const hasOcc = Number(state.occupants) >= 1;
  if (!hasOcc && !force) {
    state.waterUsage = null;
    state.waterUsageCustomized = false;
    return;
  }
  const effectiveOcc = hasOcc ? Number(state.occupants) : 1;
  state.waterUsage = getDefaultWaterUsage(effectiveOcc, state.spaceType || 'studio');
  state.waterUsageCustomized = false;
  if ($('showerPerDay')) $('showerPerDay').value = state.waterUsage.showerPerDay;
  if ($('showerMinutes')) $('showerMinutes').value = state.waterUsage.showerMinutes;
  if ($('dishwashPerDay')) $('dishwashPerDay').value = state.waterUsage.dishwashPerDay;
  if ($('dishwashMinutes')) $('dishwashMinutes').value = state.waterUsage.dishwashMinutes;
  if ($('laundryPerWeek')) $('laundryPerWeek').value = state.waterUsage.laundryPerWeek;
  if ($('extraHotWaterTons')) $('extraHotWaterTons').value = state.waterUsage.extraHotWaterTons;
  if ($('hotWaterRatioPct')) {
    const wInfo = calculateWaterAndHotWater(state.waterUsage, effectiveOcc, state.spaceType || 'studio');
    $('hotWaterRatioPct').value = wInfo.hotWaterRatioPct;
  }
}

function applySpaceCoolingDefault({ force = false } = {}) {
  if (!force && state.coolingSystemCustomized) return;
  if (!state.spaceType || !SPACE_TYPES[state.spaceType]) {
    if (!state.coolingSystemCustomized) {
      state.coolingSystem = '';
      state.coolingAutoReason = '';
      if ($('coolingSystem')) $('coolingSystem').value = '';
    }
    return;
  }
  const effectiveArea = Number(state.areaM2) >= 6 ? Number(state.areaM2) : SPACE_TYPES[state.spaceType].defaultAreaM2;
  const effectiveYear = Number(state.permitYear) >= 1960 ? Number(state.permitYear) : 2015;
  const rec = getRecommendedCoolingSystem(state.spaceType, effectiveArea, effectiveYear);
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
  if (!state.appliances || state.appliances.length === 0) {
    container.innerHTML = `<div class="help-text" style="grid-column:1/-1; padding:10px 4px;">STEP 2에서 공간 유형과 전용면적을 입력하면 평수별 기본 가전 목록과 소비전력이 자동으로 채워집니다.</div>`;
    return;
  }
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
  syncSelectEmptyAttributes();

  const hasSpace = Boolean(state.spaceType && SPACE_TYPES[state.spaceType]);
  const space = hasSpace ? SPACE_TYPES[state.spaceType] : SPACE_TYPES.studio;
  const hasArea = Number(state.areaM2) >= 6;
  const areaM2 = hasArea ? Math.max(6, Math.min(500, Number(state.areaM2))) : space.defaultAreaM2;
  const ceilingHeightM = Math.max(2.0, Math.min(5.5, Number(state.ceilingHeightM) || space.ceilingHeightM));
  const hasYear = Number(state.permitYear) >= 1960 && Number(state.permitYear) <= 2028;
  const permitYear = hasYear ? Number(state.permitYear) : 2015;
  const hasWeather = Boolean(state.weatherStation && KMA_WEATHER_STATIONS[state.weatherStation]);
  const weather = resolveWeatherProfile(state.weatherStation || 'seoul', state.climateZone || 'central2');
  const hasExposed = Number(state.exposedWallCount) >= 1;
  const exposedWallCount = hasExposed
    ? Math.max(
        1,
        Math.min(4, state.floorPosition === 'rooftop' ? Math.max(Number(state.exposedWallCount), 3) : Number(state.exposedWallCount))
      )
    : 2;

  $('pyeongBadge').textContent = hasArea ? `약 ${(areaM2 / 3.3058).toFixed(1)}평` : '미입력';
  if (hasYear) {
    const codeU = lookupCodeUValues(permitYear, weather.climateZone, space.isCommercial);
    $('codeEraBadge').textContent = codeU.eraLabel.split('(')[0].trim();
  } else {
    $('codeEraBadge').textContent = '미입력';
  }

  if ($('internetFee')) {
    $('internetFee').disabled = Boolean(state.includeInternetInMgmt);
  }
  if ($('internetIncludedBadge')) {
    $('internetIncludedBadge').hidden = !state.includeInternetInMgmt;
  }
  if ($('kmaStationBadge')) {
    $('kmaStationBadge').textContent = hasWeather
      ? `기상청 ${weather.shortName}(${weather.stationCode})`
      : '미선택';
  }
  if ($('kmaClimateStrip')) {
    $('kmaClimateStrip').innerHTML = hasWeather
      ? `
      <span>기상청 1991~2020 평년 · <strong>${weather.stationName}</strong></span>
      <span>연평균 <strong>${weather.annualMeanC}°C</strong> · 1월 ${weather.janTempC}°C · 8월 ${weather.augTempC}°C</span>
    `
      : `<span>주소를 입력하거나 기상청 기준 지역을 선택하면 평년 기후가 자동 반영됩니다.</span>`;
  }

  const hasFloor = Boolean(state.floorPosition && FLOOR_POSITIONS[state.floorPosition]);
  const floorMeta = hasFloor ? FLOOR_POSITIONS[state.floorPosition] : null;
  const pilotiPct = floorMeta?.pilotiSupported ? Math.max(0, Math.min(100, Number(state.pilotiRatioPct) || 0)) : 0;
  const pilotiArea = Number(((areaM2 * pilotiPct) / 100).toFixed(1));
  $('floorPositionDesc').textContent = floorMeta ? floorMeta.description : '층 위치를 선택해 주세요.';
  $('pilotiPanel').hidden = !floorMeta?.pilotiSupported;
  $('pilotiRatioText').textContent = `${pilotiPct}% (${pilotiArea}㎡ 노출)`;
  $('buildingSectionContainer').innerHTML = renderBuildingSectionSvg(state.floorPosition || 'middle_floor', pilotiPct);
  if ($('sectionPopupDesc')) {
    $('sectionPopupDesc').textContent = floorMeta
      ? `${floorMeta.label} — ${floorMeta.description}`
      : '층 위치를 선택하면 해당 위치의 열손실 경계조건이 표시됩니다.';
  }

  const formatDirList = (obj) =>
    EIGHT_DIRECTIONS.filter((d) => Number(obj?.[d]) > 0)
      .map((d) => `${ORIENTATION_SOLAR_FACTORS[d].label.replace('향', '')} ${Number(obj[d]).toFixed(1)}`)
      .join(' · ') || '없음';
  const customTotalWin = EIGHT_DIRECTIONS.reduce((acc, d) => acc + (Number(state.windowAreas?.[d]) || 0), 0);
  if (state.customWindowsEnabled) {
    $('windowAutoSummary').textContent = `직접 입력 창면적: 총 ${customTotalWin.toFixed(1)}㎡ (${formatDirList(state.windowAreas)})`;
  } else if (state.orientation && hasSpace && hasArea && hasExposed) {
    const autoWin = estimateWindowAreasByOrientation(
      areaM2,
      ceilingHeightM,
      exposedWallCount,
      state.orientation,
      state.spaceType
    );
    $('windowAutoSummary').textContent = `자동 추정 창면적: 총 ${autoWin.total}㎡ (${formatDirList(autoWin)})`;
  } else {
    $('windowAutoSummary').textContent = '주 채광 향과 외벽 수를 선택하면 면적 기준 창면적이 자동 추정됩니다.';
  }

  const hasHeatSys = Boolean(state.heatingSystem && HEATING_SYSTEMS[state.heatingSystem]);
  const hasCoolSys = Boolean(state.coolingSystem && COOLING_SYSTEMS[state.coolingSystem]);
  const heatSys = hasHeatSys ? HEATING_SYSTEMS[state.heatingSystem] : HEATING_SYSTEMS.gas_condensing;
  const coolSys = hasCoolSys ? COOLING_SYSTEMS[state.coolingSystem] : COOLING_SYSTEMS.inverter_ac;
  const isStorageBoiler = hasHeatSys && heatSys.id === 'electric_storage';
  const maxHeatHours = hasHeatSys ? (heatSys.maxHeatingHours || 24) : 24;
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
  if ($('heatingSystemNote')) $('heatingSystemNote').textContent = hasHeatSys ? (heatSys.notes || '') : '';
  if ($('coolingSystemNote')) $('coolingSystemNote').textContent = hasCoolSys ? (coolSys.notes || '') : '';
  if ($('coolingAutoTag')) {
    if (!hasCoolSys) {
      $('coolingAutoTag').textContent = '미선택';
      $('coolingAutoTag').className = 'auto-tag auto-tag-fixed';
      $('coolingAutoTag').title = 'STEP 2에서 공간 유형을 선택하면 냉방 설비가 자동 추천됩니다.';
    } else if (state.coolingSystemCustomized) {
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
    state.heatingPowerW > 0 ? '직접 입력' : hasHeatSys ? `추정 ${estHeatW.toLocaleString()}W` : '난방 미선택';
  $('coolPowerEstTag').textContent =
    state.coolingPowerW > 0
      ? '직접 입력'
      : hasCoolSys
        ? `추정 ${Math.round(areaM2 * coolSys.capacityWPerM2).toLocaleString()}W`
        : '냉방 미선택';

  $('occupancyHoursVal').textContent = `${state.occupancyHoursPerDay}시간`;
  $('hvacHoursVal').textContent = isStorageBoiler
    ? `심야축열 ${state.heatingHoursPerDay}h · 냉방 ${state.coolingHoursPerDay}h`
    : `난방 ${state.heatingHoursPerDay}h · 냉방 ${state.coolingHoursPerDay}h`;
  $('heatingTempVal').textContent = `${state.heatingTempC}°C`;
  $('coolingTempVal').textContent = `${state.coolingTempC}°C`;

  // 물 · 급탕(온수) 사용량 및 보일러 연동 미리보기 갱신
  const hasOcc = Number(state.occupants) >= 1;
  if (hasOcc || state.waterUsage) {
    const effOcc = hasOcc ? Number(state.occupants) : 1;
    const waterInfo = calculateWaterAndHotWater(state.waterUsage, effOcc, state.spaceType || 'studio');
    state.waterTonsPerMonth = waterInfo.totalWaterTons;
    if ($('showerTonsTag')) $('showerTonsTag').textContent = `월 ${waterInfo.showerTons.toFixed(1)}톤`;
    if ($('dishwashTonsTag')) $('dishwashTonsTag').textContent = `월 ${waterInfo.dishwashTons.toFixed(1)}톤`;
    if ($('laundryTonsTag')) $('laundryTonsTag').textContent = `월 ${waterInfo.laundryTons.toFixed(1)}톤`;
    if ($('extraHotWaterTag')) {
      $('extraHotWaterTag').textContent =
        waterInfo.extraHotWaterTons > 0 ? `+${waterInfo.extraHotWaterTons.toFixed(1)}톤 반영` : '수도+보일러';
    }
    if ($('waterPresetBadge')) {
      $('waterPresetBadge').textContent = state.waterUsageCustomized ? '사용자 수정됨' : `${effOcc}인 기본 세팅`;
      $('waterPresetBadge').className = state.waterUsageCustomized
        ? 'auto-tag auto-tag-fixed-md'
        : 'auto-tag auto-tag-fixed-md verified';
    }
    if ($('waterPresetDesc')) {
      $('waterPresetDesc').textContent = state.waterUsageCustomized
        ? '직접 입력한 생활 물·급탕 패턴과 냉온수 비율이 수도요금·보일러 연료비에 반영 중입니다.'
        : `거주 인원 ${effOcc}명 표준(샤워·설거지·세탁 · 온수 ${waterInfo.autoHotWaterRatioPct}%)이 자동 적용되었습니다.`;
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
                ? Math.round(avgDhwFuelKwh * 116)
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
  } else {
    state.waterTonsPerMonth = 0;
    if ($('showerTonsTag')) $('showerTonsTag').textContent = '미입력';
    if ($('dishwashTonsTag')) $('dishwashTonsTag').textContent = '미입력';
    if ($('laundryTonsTag')) $('laundryTonsTag').textContent = '미입력';
    if ($('extraHotWaterTag')) $('extraHotWaterTag').textContent = '수도+보일러';
    if ($('waterPresetBadge')) {
      $('waterPresetBadge').textContent = '인원 미입력';
      $('waterPresetBadge').className = 'auto-tag auto-tag-fixed-md';
    }
    if ($('waterPresetDesc')) {
      $('waterPresetDesc').textContent = '거주 인원을 입력하면 샤워·설거지·세탁 기준 물·급탕량이 자동 계산됩니다.';
    }
    if ($('waterRatioModeTag')) {
      $('waterRatioModeTag').textContent = '대기 중';
      $('waterRatioModeTag').className = 'auto-tag auto-tag-fixed';
    }
    if ($('waterRatioVal')) $('waterRatioVal').textContent = '거주 인원 입력 시 자동 계산';
    if ($('waterRatioHotBar')) $('waterRatioHotBar').style.width = '50%';
    if ($('waterRatioColdBar')) $('waterRatioColdBar').style.width = '50%';
    if ($('waterSummaryTons')) $('waterSummaryTons').textContent = '거주 인원 입력 대기';
    if ($('waterSummaryDetail')) $('waterSummaryDetail').textContent = '거주 인원을 입력하면 온수·냉수 사용량이 자동 세팅됩니다.';
    if ($('waterSummaryCost')) $('waterSummaryCost').textContent = '-';
  }

  const hasApps = Array.isArray(state.appliances) && state.appliances.length > 0;
  const enabledApps = (state.appliances || []).filter((a) => a.enabled);
  const estMonthlyAppKwh = Math.round(
    enabledApps.reduce((acc, a) => acc + ((Number(a.watts) || 0) * (Number(a.hoursPerDay) || 0) * 30) / 1000, 0)
  );
  const estUnitWon = space.isCommercial ? 145 : 165;
  const estAppWon = Math.round(estMonthlyAppKwh * estUnitWon);
  const presetLabel = state.appliancePresetLabel || '';

  if ($('appliancePresetBadge')) {
    if (!hasApps) {
      $('appliancePresetBadge').textContent = '면적 입력 대기';
      $('appliancePresetBadge').className = 'auto-tag auto-tag-fixed-md';
    } else {
      $('appliancePresetBadge').textContent = state.appliancesCustomized ? '사용자 수정됨' : '평수 자동 세팅';
      $('appliancePresetBadge').className = state.appliancesCustomized
        ? 'auto-tag auto-tag-fixed-md'
        : 'auto-tag auto-tag-fixed-md verified';
    }
  }
  if ($('appliancePresetDesc')) {
    $('appliancePresetDesc').textContent = !hasApps
      ? 'STEP 2에서 공간 유형과 전용면적을 입력하면 평수별 기본 가전 W와 사용시간이 자동 세팅됩니다.'
      : state.appliancesCustomized
        ? `직접 수정한 값이 적용 중입니다. (${presetLabel} 기준 재적용 가능)`
        : `${presetLabel}으로 W와 사용시간이 자동 세팅되었습니다.`;
  }
  if ($('applianceSummaryKwh')) {
    $('applianceSummaryKwh').textContent = `월 약 ${estMonthlyAppKwh.toLocaleString('ko-KR')} kWh`;
  }
  if ($('applianceSummaryDetail')) {
    $('applianceSummaryDetail').textContent = hasApps
      ? `선택 가전 ${enabledApps.length}개 · ${state.appliancesCustomized ? '직접 설정' : presetLabel}`
      : '선택 가전 0개 · 면적·용도 입력 대기';
  }
  if ($('applianceSummaryWon')) {
    $('applianceSummaryWon').textContent = `단독 전기요금 약 ${formatWon(estAppWon)} 수준`;
  }
  $('headerCompareCount').textContent = String(savedHistory.length);
  updateStepperCompletionState();
}

/**
 * 분석 실행 및 STEP 5 보고서 렌더링 (기본 자동 저장 안 함 — 사용자가 '+ 현재 집 저장' 클릭 시에만 저장)
 */
function runAnalysisAndRenderReport({ autoSave = false } = {}) {
  if (!state.waterUsage) {
    state.waterUsage = getDefaultWaterUsage(state.occupants || 1, state.spaceType || 'studio');
  }
  if (!state.appliances || state.appliances.length === 0) {
    applyAreaApplianceDefaults({ force: false });
  }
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
 * 이전 분석 기록 수동 저장 및 다중 매물 비교 (최대 10개)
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
  renderStep1HistoryList();
  const container = $('compareContainer');

  if (savedHistory.length === 0) {
    container.innerHTML = `<div class="status-banner">저장된 분석 기록이 없습니다. 비교하고 싶은 집이 있다면 우측 상단의 '+ 현재 집 저장' 버튼을 눌러 기록을 남겨보세요.</div>`;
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
      if (z) {
        state.climateZone = z;
        if (!state.weatherStation && DEFAULT_STATION_BY_ZONE[z]) {
          state.weatherStation = DEFAULT_STATION_BY_ZONE[z];
        }
      }
    }
  } else if (extracted.climateZone && !state.weatherStation && DEFAULT_STATION_BY_ZONE[extracted.climateZone]) {
    state.weatherStation = DEFAULT_STATION_BY_ZONE[extracted.climateZone];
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
  if (!extracted.coolingSystem && state.spaceType && (extracted.spaceType || extracted.permitYear || extracted.areaM2)) {
    applySpaceCoolingDefault({ force: false });
  }
  if (state.spaceType && Number(state.areaM2) >= 6 && (extracted.areaM2 || extracted.spaceType || extracted.floorPosition)) {
    applyAreaApplianceDefaults({ force: false });
  }
  if (Number(state.occupants) >= 1 && (extracted.occupants || extracted.spaceType)) {
    applyDefaultWaterUsage({ force: false });
  }
  state.activeSampleId = null;
  syncFormFromState();
  updateFormHelperUI();
  refreshValidatedStepHighlights();
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.add('open');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.remove('open');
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
    if ($('savedHistoryAccordion')) {
      $('savedHistoryAccordion').open = false;
    }
    clearListingAttachment({ clearBanner: true });
    setBanner('addressLookupStatus', '', '');
    clearAllValidationHighlights();
    selectInputMethod('screenshot');
    syncFormFromState();
    updateFormHelperUI();
    goToStep(1, { skipValidation: true });
  });

  // 헤더 비교함 버튼 -> 1~4단계 완료 시 보고서 비교 섹션, 미입력 시 STEP 1 이전 기록 불러오기 펼침
  $('btnOpenHistoryDrawer').addEventListener('click', () => {
    if (validateAllSteps().length === 0) {
      const moved = goToStep(5, { scrollTop: false });
      if (moved) {
        setTimeout(() => {
          $('reportCompareSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
      return;
    }
    goToStep(1, { scrollTop: false, skipValidation: true });
    const acc = $('savedHistoryAccordion');
    if (acc) {
      acc.open = true;
      setTimeout(() => acc.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    }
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

  // STEP 1: 저장된 이전 기록 불러오기 / 보고서 바로 보기 / 삭제
  $('step1HistoryList')?.addEventListener('click', (e) => {
    const loadBtn = e.target.closest('[data-step1-load-history]');
    if (loadBtn) {
      loadSavedHistoryEntry(loadBtn.dataset.step1LoadHistory, 2);
      return;
    }
    const reportBtn = e.target.closest('[data-step1-report-history]');
    if (reportBtn) {
      loadSavedHistoryEntry(reportBtn.dataset.step1ReportHistory, 5);
      return;
    }
    const removeBtn = e.target.closest('[data-step1-remove-history]');
    if (removeBtn) {
      savedHistory.splice(Number(removeBtn.dataset.step1RemoveHistory), 1);
      persistHistory();
      renderCompareSection();
    }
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
        if (!state.weatherStation && DEFAULT_STATION_BY_ZONE[z]) {
          state.weatherStation = DEFAULT_STATION_BY_ZONE[z];
          if ($('weatherStation')) $('weatherStation').value = DEFAULT_STATION_BY_ZONE[z];
        }
      }
    }
    updateFormHelperUI();
    refreshValidatedStepHighlights();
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
        if (!state.weatherStation && DEFAULT_STATION_BY_ZONE[res.inferredZone]) {
          state.weatherStation = DEFAULT_STATION_BY_ZONE[res.inferredZone];
          if ($('weatherStation')) $('weatherStation').value = DEFAULT_STATION_BY_ZONE[res.inferredZone];
        }
        $('ledgerBadge').textContent = '기후권역 자동';
        updateFormHelperUI();
        refreshValidatedStepHighlights();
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
            if (!state.weatherStation && DEFAULT_STATION_BY_ZONE[picked.climateZone]) {
              state.weatherStation = DEFAULT_STATION_BY_ZONE[picked.climateZone];
              if ($('weatherStation')) $('weatherStation').value = DEFAULT_STATION_BY_ZONE[picked.climateZone];
            }
          }
        }
        if (picked.isApartment) {
          state.spaceType = 'apartment';
          $('spaceType').value = 'apartment';
          state.tariffType = SPACE_TYPES.apartment.tariffType;
          $('tariffType').value = state.tariffType;
          applySpaceCoolingDefault({ force: false });
          applyAreaApplianceDefaults({ force: false });
        }
        if (picked.sigunguCd) $('sigunguCd').value = picked.sigunguCd;
        if (picked.bjdongCd) $('bjdongCd').value = picked.bjdongCd;
        if (picked.bun) $('bun').value = picked.bun;
        if (picked.ji) $('ji').value = picked.ji;
        updateFormHelperUI();
        refreshValidatedStepHighlights();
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
    ['monthlyRent', 'requiredCurrency'],
    ['deposit', 'currency'],
    ['managementFee', 'currency'],
    ['internetFee', 'currency'],
    ['spaceType', 'spaceType'],
    ['tariffType', 'string'],
    ['areaM2', 'areaM2'],
    ['permitYear', 'permitYear'],
    ['floorPosition', 'floorPosition'],
    ['pilotiRatioPct', 'piloti'],
    ['exposedWallCount', 'exposedWallCount'],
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
      if (type === 'requiredCurrency') {
        state[id] = formatCurrencyInputInPlace(el, { allowNullEmpty: true });
      } else if (type === 'currency') {
        state[id] = formatCurrencyInputInPlace(el);
      } else if (type === 'number') {
        state[id] = Number(el.value) || 0;
      } else if (type === 'exposedWallCount') {
        state.exposedWallCount = el.value === '' ? '' : Number(el.value);
      } else if (type === 'occupants') {
        if (el.value === '') {
          state.occupants = null;
        } else {
          const parsedOcc = Number(el.value);
          state.occupants = Number.isFinite(parsedOcc) && parsedOcc >= 1 ? Math.min(10, Math.round(parsedOcc)) : null;
        }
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
            if (!state.weatherStation && DEFAULT_STATION_BY_ZONE[z]) {
              state.weatherStation = DEFAULT_STATION_BY_ZONE[z];
              if ($('weatherStation')) $('weatherStation').value = DEFAULT_STATION_BY_ZONE[z];
            }
          }
        }
      } else if (type === 'spaceType') {
        state.spaceType = el.value;
        const sp = SPACE_TYPES[el.value];
        if (sp) {
          state.tariffType = sp.tariffType;
          $('tariffType').value = sp.tariffType;
          // 건물 용도에 맞춰 에어컨(냉방 설비)·가전기구·물사용 기본값 자동 세팅
          applySpaceCoolingDefault({ force: true });
          applyAreaApplianceDefaults({ force: false });
          applyDefaultWaterUsage({ force: false });
        } else {
          if (!state.coolingSystemCustomized) {
            state.coolingSystem = '';
            state.coolingAutoReason = '';
            if ($('coolingSystem')) $('coolingSystem').value = '';
          }
          applyAreaApplianceDefaults({ force: false });
        }
      } else if (type === 'areaM2') {
        state.areaM2 = el.value === '' ? null : Number(el.value);
        applyAreaApplianceDefaults({ force: false });
        if (!state.coolingSystemCustomized && state.spaceType) {
          applySpaceCoolingDefault({ force: false });
        }
      } else if (type === 'permitYear') {
        state.permitYear = el.value === '' ? null : Number(el.value);
        if (!state.coolingSystemCustomized && state.spaceType) {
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
        state.coolingSystemCustomized = Boolean(el.value);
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
      refreshValidatedStepHighlights();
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
    const val = e.target.value;
    if (!val) {
      state.lifestylePreset = '';
      updateFormHelperUI();
      refreshValidatedStepHighlights();
      return;
    }
    const p = LIFESTYLE_PRESETS[val];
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
    refreshValidatedStepHighlights();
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

  // 다중 매물 비교 / 기록 관리 (수동 저장 전용)
  function flashSaveFeedback(btn, defaultLabel) {
    if (!btn) return;
    btn.textContent = '저장 완료 ✓';
    setTimeout(() => {
      if (btn.textContent === '저장 완료 ✓') {
        btn.textContent = defaultLabel;
      }
    }, 1500);
  }

  $('btnSaveCompare').addEventListener('click', () => {
    saveCurrentToHistory({ forceNew: false });
    flashSaveFeedback($('btnSaveCompare'), '비교함에 저장');
    $('reportCompareSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('btnAddCurrentToCompare').addEventListener('click', () => {
    saveCurrentToHistory({ forceNew: false });
    flashSaveFeedback($('btnAddCurrentToCompare'), '+ 현재 집 저장');
  });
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
      loadSavedHistoryEntry(loadBtn.dataset.loadHistory, 2);
    }
  });

  // 누락 정보 팝업에서 해당 단계·필드로 바로 이동
  $('missingFieldsList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump-missing-step]');
    if (!btn) return;
    const step = Number(btn.dataset.jumpMissingStep);
    const focusId = btn.dataset.jumpFocusId || null;
    closeModal('missingFieldsModal');
    goToStep(step, { scrollTop: false, skipValidation: true, focusElementId: focusId });
  });

  $('btnGoToFirstMissing')?.addEventListener('click', () => {
    const btn = $('btnGoToFirstMissing');
    const step = Number(btn?.dataset.step) || 1;
    const focusId = btn?.dataset.focusId || null;
    closeModal('missingFieldsModal');
    goToStep(step, { scrollTop: false, skipValidation: true, focusElementId: focusId });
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

  $('btnDownloadPdf')?.addEventListener('click', async () => {
    const btn = $('btnDownloadPdf');
    if (!btn || btn.disabled) return;
    if (!latestResult) runAnalysisAndRenderReport({ autoSave: false });
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'PDF 생성 중...';
    try {
      await exportReportToPdf({
        propertyName: state.propertyName || state.address || '분석매물',
      });
    } catch (err) {
      alert(`PDF 생성 중 오류가 발생했습니다: ${err?.message || err}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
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

// 앱 초기화 (STEP 1 기본 부동산 캡처·PDF 선택, STEP 2~4 미선택 상태로 시작)
syncFormFromState();
bindEvents();
selectInputMethod('screenshot');
updateFormHelperUI();
goToStep(1, { scrollTop: false, skipValidation: true });
