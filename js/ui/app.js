/**
 * 실월세 Lab — 메인 애플리케이션 컨트롤러
 * - 상태 관리, 확인 버튼 기반 시뮬레이션, 매물 스크린샷 Vision AI, 주소->건물정보 조회, 모달, 매물 비교
 */

import { lookupCodeUValues } from '../data/building-codes.js';
import {
  COOLING_SYSTEMS,
  DEFAULT_APPLIANCES,
  FLOOR_POSITIONS,
  HEATING_SYSTEMS,
  LIFESTYLE_PRESETS,
  SAMPLE_LISTINGS,
  SPACE_TYPES,
} from '../data/presets.js';
import { extractSigunguCodeFromAddress, inferClimateZoneFromAddress } from '../data/regions.js';
import { generateEnergyPlusIdfSnippet, generateOpenStudioModelJson } from '../engine/openstudio-export.js';
import { estimateWindowAreasByOrientation, runBuildingEnergySimulation } from '../engine/physics.js';
import { generateRecommendations } from '../engine/recommendations.js';
import { calculateRealRentCosts } from '../engine/tariffs.js';
import { evaluateUncertainty } from '../engine/uncertainty.js';
import {
  lookupBuildingInfoByAddress,
  openKakaoAddressSearch,
  queryBuildingLedger,
} from '../services/building-ledger.js';
import {
  analyzeBlueprintWithGemini,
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
  compareList: 'realrent_compare_items',
};

const state = {
  ...JSON.parse(JSON.stringify(SAMPLE_LISTINGS[0].data)),
  appliances: DEFAULT_APPLIANCES.map((a) => ({ ...a })),
  blueprintUValues: { wall: 0.24, roof: 0.18, floor: 0.22, window: 1.4, shgc: 0.45 },
  ledgerVerified: false,
  pilotiRatioUserTouched: true,
  activeSampleId: SAMPLE_LISTINGS[0].id,
  selectedMonthIndex: 0,
};

let latestResult = null;
let hasAnalyzed = false;
let isResultStale = false;
let savedComparisons = loadSavedComparisons();

const $ = (id) => document.getElementById(id);

function loadSavedComparisons() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.compareList);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 3) : [];
  } catch {
    return [];
  }
}

function saveComparisonsToStorage() {
  try {
    localStorage.setItem(STORAGE_KEYS.compareList, JSON.stringify(savedComparisons));
  } catch {
    // ignore storage errors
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

function syncFormFromState() {
  $('propertyName').value = state.propertyName || '';
  $('address').value = state.address || '';
  $('climateZone').value = state.climateZone || 'central2';
  $('monthlyRent').value = state.monthlyRent ?? 0;
  $('deposit').value = state.deposit ?? 0;
  $('managementFee').value = state.managementFee ?? 0;
  $('internetFee').value = state.internetFee ?? 0;
  $('includeWaterInMgmt').checked = Boolean(state.includeWaterInMgmt);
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
  $('winS').value = state.windowAreas?.S ?? 0;
  $('winE').value = state.windowAreas?.E ?? 0;
  $('winW').value = state.windowAreas?.W ?? 0;
  $('winN').value = state.windowAreas?.N ?? 0;

  $('blueprintOverrideEnabled').checked = Boolean(state.blueprintOverrideEnabled);
  $('bpWallU').value = state.blueprintUValues?.wall ?? '';
  $('bpRoofU').value = state.blueprintUValues?.roof ?? '';
  $('bpFloorU').value = state.blueprintUValues?.floor ?? '';
  $('bpWindowU').value = state.blueprintUValues?.window ?? '';

  $('heatingSystem').value = state.heatingSystem || 'gas_condensing';
  $('coolingSystem').value = state.coolingSystem || 'inverter_ac';
  $('heatingPowerW').value = state.heatingPowerW ?? '';
  $('heatingEfficiency').value = state.heatingEfficiency ?? '';
  $('coolingPowerW').value = state.coolingPowerW ?? '';
  $('coolingEfficiency').value = state.coolingEfficiency ?? '';

  $('lifestylePreset').value = state.lifestylePreset || 'commuter';
  $('occupants').value = state.occupants ?? 1;
  $('waterTonsPerMonth').value = state.waterTonsPerMonth ?? 6.0;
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

function renderApplianceList() {
  const container = $('applianceList');
  container.innerHTML = state.appliances
    .map(
      (app, idx) => `
    <div class="appliance-card ${app.enabled ? 'enabled' : ''}">
      <div class="appliance-top">
        <label class="appliance-name">
          <input type="checkbox" data-app-toggle="${idx}" ${app.enabled ? 'checked' : ''} />
          <span>${app.name}</span>
        </label>
        <span class="auto-tag tabular">${Math.round((app.watts * app.hoursPerDay * 30) / 1000)}kWh/월</span>
      </div>
      <div class="appliance-inputs">
        <input type="number" class="input tabular" data-app-watts="${idx}" value="${app.watts}" min="0" max="15000" aria-label="${app.name} 소비전력(W)" title="소비전력(W)" />
        <input type="number" class="input tabular" data-app-hours="${idx}" value="${app.hoursPerDay}" min="0" max="24" step="0.1" aria-label="${app.name} 일 사용시간" title="하루 사용시간(h)" />
      </div>
    </div>
  `
    )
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

  const pyeong = (areaM2 / 3.3058).toFixed(1);
  $('pyeongBadge').textContent = `약 ${pyeong}평`;
  const codeU = lookupCodeUValues(permitYear, state.climateZone, space.isCommercial);
  $('codeEraBadge').textContent = codeU.eraLabel.split('(')[0].trim();

  const floorMeta = FLOOR_POSITIONS[state.floorPosition] || FLOOR_POSITIONS.middle_floor;
  const pilotiPct = floorMeta.pilotiSupported ? Math.max(0, Math.min(100, Number(state.pilotiRatioPct) || 0)) : 0;
  const pilotiArea = Number(((areaM2 * pilotiPct) / 100).toFixed(1));
  $('floorPositionDesc').textContent = floorMeta.description;
  $('pilotiPanel').hidden = !floorMeta.pilotiSupported;
  $('pilotiRatioText').textContent = `${pilotiPct}% (${pilotiArea}㎡ 외기 노출)`;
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
  const customTotalWin =
    (Number(state.windowAreas?.N) || 0) +
    (Number(state.windowAreas?.E) || 0) +
    (Number(state.windowAreas?.S) || 0) +
    (Number(state.windowAreas?.W) || 0);
  $('windowAutoSummary').textContent = state.customWindowsEnabled
    ? `직접 입력 총 창면적: ${customTotalWin.toFixed(1)}㎡ (외벽 대비 창면적비 ${Math.round((customTotalWin / autoWin.grossWallArea) * 100)}%)`
    : `자동 추정 창면적: 총 ${autoWin.total}㎡ (남 ${autoWin.S} / 동 ${autoWin.E} / 서 ${autoWin.W} / 북 ${autoWin.N}㎡)`;

  const heatSys = HEATING_SYSTEMS[state.heatingSystem] || HEATING_SYSTEMS.gas_condensing;
  const coolSys = COOLING_SYSTEMS[state.coolingSystem] || COOLING_SYSTEMS.inverter_ac;
  $('heatingSystemNote').textContent = heatSys.notes || '';
  $('coolingSystemNote').textContent = coolSys.notes || '';
  $('heatPowerEstTag').textContent =
    state.heatingPowerW > 0 ? '직접 입력' : `추정 ${Math.round(areaM2 * heatSys.capacityWPerM2).toLocaleString()}W`;
  $('coolPowerEstTag').textContent =
    state.coolingPowerW > 0 ? '직접 입력' : `추정 ${Math.round(areaM2 * coolSys.capacityWPerM2).toLocaleString()}W`;

  $('occupancyHoursVal').textContent = `${state.occupancyHoursPerDay}시간/일`;
  $('hvacHoursVal').textContent = `난방 ${state.heatingHoursPerDay}h · 냉방 ${state.coolingHoursPerDay}h`;
  $('heatingTempVal').textContent = `${state.heatingTempC}°C`;
  $('coolingTempVal').textContent = `${state.coolingTempC}°C`;

  const estMonthlyAppKwh = Math.round(
    (state.appliances || [])
      .filter((a) => a.enabled)
      .reduce((acc, a) => acc + ((Number(a.watts) || 0) * (Number(a.hoursPerDay) || 0) * 30) / 1000, 0)
  );
  $('applianceSummaryKwh').textContent = `월평균 약 ${estMonthlyAppKwh}kWh`;

  if (hasAnalyzed && isResultStale) {
    $('staleResultBanner').hidden = false;
    $('btnRunAnalysis').textContent = '변경된 내용 확인 · 다시 분석하기';
    $('mobileStickyLabel').textContent = '조건 변경됨 · 재분석 필요';
    $('btnScrollToResult').textContent = '다시 분석하기';
  }
}

function onInputChanged() {
  if (hasAnalyzed) {
    isResultStale = true;
  }
  updateFormHelperUI();
}

function runAnalysisAndReveal({ scrollToResult = true } = {}) {
  updateFormHelperUI();

  const sim = runBuildingEnergySimulation(state);
  const cost = calculateRealRentCosts(state, sim);
  const uncertainty = evaluateUncertainty(state, sim, cost);
  const recs = generateRecommendations(state, sim, cost);

  latestResult = { sim, cost, uncertainty, recs };
  hasAnalyzed = true;
  isResultStale = false;

  $('resultPlaceholderCard').hidden = true;
  $('resultDashboardContent').hidden = false;
  $('staleResultBanner').hidden = true;
  $('btnRunAnalysis').textContent = '입력 내용 확인 · 다시 분석하기';
  $('mobileStickyLabel').textContent = '연평균 실질 월 부담액';
  $('btnScrollToResult').textContent = '분석 결과 보기 ↑';
  $('applianceSummaryKwh').textContent = `월평균 약 ${Math.round(sim.annual.applianceKwh / 12)}kWh`;

  const s = cost.summary;
  $('heroPropertyName').textContent = `${state.propertyName || '현재 매물'} · 연평균 실질 월 부담액`;
  $('heroRealRent').textContent = formatWon(s.avgRealMonthlyWon);
  $('mobileRealRent').textContent = formatWon(s.avgRealMonthlyWon);
  $('heroNominalRent').textContent = `명목 월세 ${formatWon(s.monthlyRent)}`;
  $('heroDeltaPill').textContent = `+${formatWon(s.extraOverRentWon)} (+${s.extraOverRentPct}%)`;

  $('heroConfidence').textContent = `신뢰도 ${uncertainty.confidenceScore}점`;
  $('heroUncertainty').textContent = `공과금 오차 ±${uncertainty.utilityUncertaintyPct}%`;

  $('winterPeakMonth').textContent = s.winterPeak.label;
  $('winterPeakVal').textContent = formatWon(s.winterPeak.realMonthlyTotalWon);
  $('winterPeakUtil').textContent = `공과금 ${formatWon(s.winterPeak.utilityWon)}`;

  $('summerPeakMonth').textContent = s.summerPeak.label;
  $('summerPeakVal').textContent = formatWon(s.summerPeak.realMonthlyTotalWon);
  $('summerPeakUtil').textContent = `공과금 ${formatWon(s.summerPeak.utilityWon)}`;

  $('annualTotalVal').textContent = formatWon(s.annualTotalWon);
  $('annualUtilVal').textContent = `연 공과금 ${formatWon(s.annualUtilityWon)}`;

  $('heroRangeText').textContent = `오차 반영 예상 범위: 월 ${formatWon(uncertainty.expectedMinMonthlyWon)} ~ ${formatWon(uncertainty.expectedMaxMonthlyWon)}`;
  $('heroGradeBadge').textContent = `에너지 효율 ${sim.annual.energyPerformanceGrade.grade}`;

  $('monthlyChartContainer').innerHTML = renderMonthlyStackedChart(cost.monthlyBills);
  renderMonthDetailStrip(cost.monthlyBills[state.selectedMonthIndex] || cost.monthlyBills[0]);
  $('donutChartContainer').innerHTML = renderCostDonutChart(s);

  $('envelopeSourceText').textContent = `${sim.envelope.source} · ${sim.envelope.climateZoneName} · 총 열손실계수 H = ${sim.envelope.hTotalWPerK} W/K`;
  $('heatLossContainer').innerHTML = renderHeatLossBars(sim.envelope.heatLossShares);

  const modernRef = lookupCodeUValues(2024, state.climateZone, SPACE_TYPES[state.spaceType]?.isCommercial);
  const uRows = [
    { name: '거실 외벽', cur: sim.envelope.uWall, ref: modernRef.wall },
    { name: '지붕 / 최상층 반자', cur: sim.envelope.uRoof, ref: modernRef.roof },
    { name: '바닥 / 필로티 슬래브', cur: sim.envelope.uFloor, ref: modernRef.floor },
    { name: '창호 (유리+프레임)', cur: sim.envelope.uWindow, ref: modernRef.window },
  ];
  $('uValueTableBody').innerHTML = uRows
    .map((r) => {
      const ratio = r.cur / r.ref;
      const verdict =
        ratio <= 1.15
          ? '<span class="auto-tag verified">최신 고단열</span>'
          : ratio <= 1.9
            ? '<span class="auto-tag">보통(준구축)</span>'
            : '<span class="auto-tag" style="background:#fff1f2;color:#be123c;">단열 취약</span>';
      return `
      <tr>
        <td>${r.name}</td>
        <td class="num"><strong>${r.cur}</strong></td>
        <td class="num">${r.ref} 이하</td>
        <td class="num">${verdict}</td>
      </tr>
    `;
    })
    .join('');

  $('uncertaintyList').innerHTML = uncertainty.factors
    .map((f) => {
      const badgeClass = f.status === 'verified' ? 'verified' : '';
      const badgeLabel =
        f.status === 'verified' ? '확인됨' : f.status === 'partial' ? '부분 확인' : f.status === 'inherent' ? '자연 변동' : '평균 추정';
      return `
      <div style="border:1px solid var(--border); border-radius:8px; padding:10px 12px; background:var(--surface-subtle);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
          <strong style="font-size:0.82rem;">${f.label}</strong>
          <span class="auto-tag ${badgeClass} tabular">${badgeLabel} (±${f.sigmaPct}%)</span>
        </div>
        <div class="help-text">${f.tip}</div>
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
        ${a.monthlySavingWon > 0 ? `<span class="rec-saving tabular">예상 절감 월 ${formatWon(a.monthlySavingWon)}</span>` : ''}
      </div>
      <h4 class="rec-title">${a.title}</h4>
      <p class="rec-reason">${a.reason}</p>
      <p class="rec-check">현장 팁: ${a.checklist}</p>
    </article>
  `
    )
    .join('');

  $('preContractChecklist').innerHTML = recs.preContractChecklist.map((c) => `<li>${c}</li>`).join('');
  renderCompareTab();

  if (scrollToResult) {
    $('heroSummaryCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderMonthDetailStrip(b) {
  if (!b) return;
  const alertHtml = b.isProgressiveAlert
    ? `<strong style="color:#dc2626;">[${b.electricTierLabel}]</strong>`
    : `<span style="color:#059669;">[${b.electricTierLabel}]</span>`;
  $('monthDetailStrip').innerHTML = `
    <span><strong>${b.label}</strong> (평균외기 ${b.outdoorTempC}°C) · 실질 <strong>${formatWon(b.realMonthlyTotalWon)}</strong></span>
    <span>전기 ${b.electricKwh}kWh(${formatWon(b.electricWon)}) ${alertHtml} · 가스/난방 ${formatWon(b.gasWon)} · 수도 ${formatWon(b.waterWon)}</span>
  `;
}

function renderCompareTab() {
  $('compareCount').textContent = String(savedComparisons.length);
  const container = $('compareContainer');

  if (savedComparisons.length === 0) {
    container.innerHTML = `
      <div class="status-banner">
        아직 비교함에 저장된 매물이 없습니다. 상단 <strong>[매물 비교함에 저장]</strong> 버튼을 눌러 현재 매물을 담고, 다른 샘플 매물이나 후보 집을 불러와 비교해 보세요!
      </div>
    `;
    return;
  }

  const minAvg = Math.min(...savedComparisons.map((c) => c.avgRealMonthlyWon));

  container.innerHTML = `
    <div class="compare-grid">
      ${savedComparisons
        .map(
          (c, idx) => `
        <div class="compare-card ${c.avgRealMonthlyWon === minAvg && savedComparisons.length > 1 ? 'winner' : ''}">
          ${c.avgRealMonthlyWon === minAvg && savedComparisons.length > 1 ? '<span class="winner-tag">실질 최저 부담</span>' : ''}
          <div style="font-weight:800; font-size:0.88rem; margin-bottom:4px;">${c.name}</div>
          <div class="help-text" style="margin-bottom:8px;">${c.meta}</div>
          <div style="font-size:1.12rem; font-weight:900; color:var(--text);" class="tabular">월 ${formatWon(c.avgRealMonthlyWon)}</div>
          <div class="help-text tabular">명목 월세 ${formatWon(c.monthlyRent)} (+${c.extraPct}%)</div>
          <div class="help-text tabular" style="margin-top:4px;">겨울 피크: <strong>${formatWon(c.winterPeakWon)}</strong></div>
          <div class="help-text tabular">여름 피크: ${formatWon(c.summerPeakWon)}</div>
          <div class="help-text tabular">연간 총액: ${formatWon(c.annualTotalWon)}</div>
          <button type="button" class="btn btn-sm" style="margin-top:8px; width:100%;" data-remove-compare="${idx}">비교함에서 삭제</button>
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

function saveCurrentToCompare() {
  if (!latestResult || isResultStale) {
    runAnalysisAndReveal({ scrollToResult: false });
  }
  const s = latestResult.cost.summary;
  const floorLabel = FLOOR_POSITIONS[state.floorPosition]?.shortLabel || '';
  const entry = {
    name: state.propertyName || '이름 없는 매물',
    meta: `${state.permitYear}년 · ${latestResult.sim.envelope.areaM2}㎡ · ${floorLabel}`,
    monthlyRent: s.monthlyRent,
    avgRealMonthlyWon: s.avgRealMonthlyWon,
    extraPct: s.extraOverRentPct,
    winterPeakWon: s.winterPeak.realMonthlyTotalWon,
    summerPeakWon: s.summerPeak.realMonthlyTotalWon,
    annualTotalWon: s.annualTotalWon,
  };
  if (savedComparisons.length >= 3) {
    savedComparisons.shift();
  }
  savedComparisons.push(entry);
  saveComparisonsToStorage();
  renderCompareTab();
  switchTab('compare');
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
}

function applyExtractedFields(extracted = {}) {
  Object.entries(extracted).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== '') {
      state[k] = v;
    }
  });
  if (extracted.address && !extracted.climateZone) {
    const z = inferClimateZoneFromAddress(extracted.address);
    if (z) state.climateZone = z;
  }
  const gu = extractSigunguCodeFromAddress(state.address);
  if (gu && !$('sigunguCd').value) {
    $('sigunguCd').value = gu.sigunguCd;
  }
  state.activeSampleId = null;
  syncFormFromState();
  onInputChanged();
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
  $('samplePillsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sample-id]');
    if (!btn) return;
    const sample = SAMPLE_LISTINGS.find((s) => s.id === btn.dataset.sampleId);
    if (!sample) return;
    Object.assign(state, JSON.parse(JSON.stringify(sample.data)));
    state.activeSampleId = sample.id;
    state.ledgerVerified = false;
    state.pilotiRatioUserTouched = true;
    state.appliances = DEFAULT_APPLIANCES.map((a) => ({
      ...a,
      enabled: sample.data.floorPosition === 'semi_basement' && a.id === 'dehumidifier' ? true : a.enabled,
    }));
    syncFormFromState();
    onInputChanged();
    setBanner('importStatus', `샘플 매물 "${sample.title}"을 불러왔습니다. 조건을 확인한 뒤 [실질 월세 분석하기] 버튼을 눌러 결과를 확인하세요.`, 'success');
  });

  async function handleListingScreenshotFile(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      setBanner('importStatus', '이미지 파일(PNG, JPG, WebP) 캡처만 분석할 수 있습니다.', 'warn');
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    $('screenshotPreviewImg').src = previewUrl;
    $('screenshotPreviewMeta').textContent = `${file.name || '클립보드 캡처'} 분석 중...`;
    $('screenshotPreviewWrap').hidden = false;
    $('btnUploadScreenshot').disabled = true;
    $('btnUploadScreenshot').textContent = 'AI 판독 중...';
    setBanner('importStatus', '매물 스크린샷을 Gemini AI가 판독하여 항목을 추출하고 있습니다...', '');

    try {
      const { base64, mimeType } = await compressImageFileToBase64(file, 1600, 0.84);
      const { parsed, via } = await analyzeListingScreenshotWithGemini(
        base64,
        mimeType,
        getStoredKey(STORAGE_KEYS.geminiKey)
      );
      const extractedCount = Object.entries(parsed).filter(
        ([k, v]) => k !== 'notes' && v !== null && v !== undefined && v !== ''
      ).length;
      if (extractedCount === 0) {
        setBanner(
          'importStatus',
          '이미지에서 매물 가격·면적·층수 정보를 찾지 못했습니다. 매물 상세 정보 영역이 잘 보이도록 캡처해 다시 올려주세요.',
          'warn'
        );
      } else {
        applyExtractedFields(parsed);
        $('screenshotPreviewMeta').textContent = `추출 완료 (${extractedCount}개 항목 자동 반영)`;
        setBanner(
          'importStatus',
          `스크린샷에서 ${extractedCount}개 항목을 자동 입력했습니다! (${via === 'direct_byok' ? '브라우저 키' : '서버 AI'}) 아래 내용을 확인한 뒤 [실질 월세 분석하기]를 눌러주세요.${parsed.notes ? ` 메모: ${parsed.notes}` : ''}`,
          'success'
        );
      }
    } catch (err) {
      $('screenshotPreviewMeta').textContent = '판독 실패';
      setBanner('importStatus', err.message, 'error');
    } finally {
      $('btnUploadScreenshot').disabled = false;
      $('btnUploadScreenshot').textContent = '캡처 사진 선택';
    }
  }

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
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          handleListingScreenshotFile(blob);
          break;
        }
      }
    }
  });

  async function runAddressBuildingLookup(extraCodes = {}) {
    const btn = $('btnLookupAddress');
    btn.disabled = true;
    btn.textContent = '조회 중...';
    setBanner('addressLookupStatus', '주소지를 바탕으로 건축물대장·건물 정보를 조회하고 있습니다...', '');

    const res = await lookupBuildingInfoByAddress({
      address: $('address').value,
      sigunguCd: extraCodes.sigunguCd || $('sigunguCd').value,
      bjdongCd: extraCodes.bjdongCd || $('bjdongCd').value,
      bun: extraCodes.bun || $('bun').value,
      ji: extraCodes.ji || $('ji').value,
      ledgerServiceKey: getStoredKey(STORAGE_KEYS.ledgerKey),
      geminiApiKey: getStoredKey(STORAGE_KEYS.geminiKey),
    });

    btn.disabled = false;
    btn.textContent = '건물정보 불러오기';

    if (res.resolvedCodes) {
      if (res.resolvedCodes.sigunguCd) $('sigunguCd').value = res.resolvedCodes.sigunguCd;
      if (res.resolvedCodes.bjdongCd) $('bjdongCd').value = res.resolvedCodes.bjdongCd;
      if (res.resolvedCodes.bun) $('bun').value = res.resolvedCodes.bun;
      if (res.resolvedCodes.ji) $('ji').value = res.resolvedCodes.ji;
    }

    if (res.mode === 'official_ledger') {
      state.ledgerVerified = true;
      $('ledgerBadge').textContent = '건축물대장 확인';
      $('ledgerBadge').className = 'auto-tag verified';
      applyExtractedFields(res.extracted);
      setBanner('addressLookupStatus', res.message, 'success');
    } else if (res.mode === 'ai_search_fallback') {
      $('ledgerBadge').textContent = 'AI 공개정보 참고';
      $('ledgerBadge').className = 'auto-tag';
      applyExtractedFields(res.extracted);
      setBanner('addressLookupStatus', res.message, 'success');
    } else {
      if (res.inferredZone) {
        state.climateZone = res.inferredZone;
        $('climateZone').value = res.inferredZone;
        $('ledgerBadge').textContent = '기후권역 자동';
        onInputChanged();
      }
      setBanner('addressLookupStatus', res.message, res.ok ? 'warn' : 'error');
    }
  }

  $('btnSearchAddress').addEventListener('click', async () => {
    const btn = $('btnSearchAddress');
    btn.disabled = true;
    btn.textContent = '검색 열기...';
    try {
      const picked = await openKakaoAddressSearch();
      if (picked) {
        state.address = picked.address;
        $('address').value = picked.address;
        if (picked.buildingName) {
          state.propertyName = picked.buildingName;
          $('propertyName').value = picked.buildingName;
        }
        if (picked.climateZone) {
          state.climateZone = picked.climateZone;
          $('climateZone').value = picked.climateZone;
        }
        if (picked.isApartment) {
          state.spaceType = 'apartment';
          $('spaceType').value = 'apartment';
        }
        if (picked.sigunguCd) $('sigunguCd').value = picked.sigunguCd;
        if (picked.bjdongCd) $('bjdongCd').value = picked.bjdongCd;
        if (picked.bun) $('bun').value = picked.bun;
        if (picked.ji) $('ji').value = picked.ji;
        onInputChanged();
        await runAddressBuildingLookup(picked);
      }
    } catch (err) {
      setBanner('addressLookupStatus', err.message, 'warn');
    } finally {
      btn.disabled = false;
      btn.textContent = '주소 검색';
    }
  });

  $('btnLookupAddress').addEventListener('click', () => runAddressBuildingLookup());

  $('listingUrl').addEventListener('input', (e) => {
    const p = detectListingPlatform(e.target.value);
    $('platformTag').textContent = p ? p.name : '링크 대기';
  });

  $('btnFetchUrl').addEventListener('click', async () => {
    const url = $('listingUrl').value.trim();
    const btn = $('btnFetchUrl');
    btn.disabled = true;
    btn.textContent = '조회 중...';
    setBanner('importStatus', '매물 링크에서 공개 메타데이터를 확인하고 있습니다...', '');

    const res = await fetchListingUrlMetadata(url);
    btn.disabled = false;
    btn.textContent = '링크 조회';

    if (res.foundFields.length > 0) {
      applyExtractedFields(res.extracted);
      setBanner('importStatus', `${res.reason} (추출 항목: ${res.foundFields.join(', ')})`, 'success');
    } else {
      setBanner('importStatus', res.reason, 'warn');
    }
  });

  $('btnParseText').addEventListener('click', () => {
    const text = $('listingText').value.trim();
    if (!text) {
      setBanner('importStatus', '매물 페이지의 설명 텍스트를 먼저 붙여넣어 주세요.', 'warn');
      return;
    }
    const { extracted, foundFields } = parseKoreanListingText(text, $('listingUrl').value);
    if (foundFields.length === 0) {
      setBanner('importStatus', '인식된 숫자/키워드가 적습니다. 보증금/월세·면적·준공년도가 포함된 설명을 넣어주세요.', 'warn');
      return;
    }
    applyExtractedFields(extracted);
    setBanner('importStatus', `텍스트에서 ${foundFields.length}개 항목을 추출해 반영했습니다: ${foundFields.join(', ')}`, 'success');
  });

  $('btnParseWithGemini').addEventListener('click', async () => {
    const text = $('listingText').value.trim();
    if (!text) {
      setBanner('importStatus', 'AI로 분석할 매물 텍스트를 먼저 입력해 주세요.', 'warn');
      return;
    }
    const btn = $('btnParseWithGemini');
    btn.disabled = true;
    btn.textContent = 'AI 분석 중...';
    try {
      const { parsed, via } = await analyzeListingWithGemini(text, $('listingUrl').value, getStoredKey(STORAGE_KEYS.geminiKey));
      applyExtractedFields(parsed);
      setBanner(
        'importStatus',
        `Gemini AI(${via === 'direct_byok' ? '브라우저 키' : '서버 프록시'})가 매물 정보를 구조화해 반영했습니다.${parsed.notes ? ` 메모: ${parsed.notes}` : ''}`,
        'success'
      );
    } catch (err) {
      setBanner('importStatus', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Gemini AI 정밀 추출';
    }
  });

  $('btnUploadBlueprint').addEventListener('click', () => $('blueprintFile').click());
  $('blueprintFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setBanner('blueprintStatus', '파일 크기가 10MB를 초과합니다. 더 가벼운 이미지나 PDF를 업로드해 주세요.', 'error');
      return;
    }

    setBanner('blueprintStatus', `"${file.name}" 도면을 Gemini 멀티모달 AI로 판독하는 중입니다...`, '');
    try {
      const { base64, mimeType } = await compressImageFileToBase64(file, 1800, 0.85);
      const { parsed } = await analyzeBlueprintWithGemini(
        base64,
        mimeType,
        getStoredKey(STORAGE_KEYS.geminiKey)
      );
      if (parsed.areaM2) state.areaM2 = parsed.areaM2;
      if (parsed.floorPosition) state.floorPosition = parsed.floorPosition;
      if (parsed.pilotiRatioPct !== null && parsed.pilotiRatioPct !== undefined) {
        state.pilotiRatioPct = parsed.pilotiRatioPct;
        state.pilotiRatioUserTouched = true;
      }
      if (parsed.exposedWallCount) state.exposedWallCount = parsed.exposedWallCount;
      if (parsed.uValues && Object.values(parsed.uValues).some((v) => v !== null)) {
        state.blueprintOverrideEnabled = true;
        state.blueprintUValues = {
          wall: parsed.uValues.wall ?? state.blueprintUValues.wall,
          roof: parsed.uValues.roof ?? state.blueprintUValues.roof,
          floor: parsed.uValues.floor ?? state.blueprintUValues.floor,
          window: parsed.uValues.window ?? state.blueprintUValues.window,
          shgc: parsed.uValues.shgc ?? state.blueprintUValues.shgc,
        };
      }
      if (parsed.windowAreas && Object.values(parsed.windowAreas).some((v) => v !== null && v > 0)) {
        state.customWindowsEnabled = true;
        state.windowAreas = {
          N: parsed.windowAreas.N || 0,
          E: parsed.windowAreas.E || 0,
          S: parsed.windowAreas.S || 0,
          W: parsed.windowAreas.W || 0,
        };
      }
      syncFormFromState();
      onInputChanged();
      setBanner('blueprintStatus', `도면 판독 완료 (도면 실측값 최우선 반영): ${parsed.summary || '단열·평면 정보 적용됨'}`, 'success');
    } catch (err) {
      setBanner(
        'blueprintStatus',
        `${err.message} (도면의 열관류율 값을 아신다면 아래 "도면 열관류율 직접 입력" 칸에 바로 넣으실 수 있습니다.)`,
        'warn'
      );
    } finally {
      e.target.value = '';
    }
  });

  $('btnQueryLedger').addEventListener('click', async () => {
    const btn = $('btnQueryLedger');
    btn.disabled = true;
    btn.textContent = '조회 중...';
    const res = await queryBuildingLedger({
      address: $('address').value,
      sigunguCd: $('sigunguCd').value,
      bjdongCd: $('bjdongCd').value,
      bun: $('bun').value,
      ji: $('ji').value,
      serviceKey: getStoredKey(STORAGE_KEYS.ledgerKey),
    });
    btn.disabled = false;
    btn.textContent = '건축물대장 조회';

    if (res.mode === 'live_api' && res.record) {
      if (res.record.permitYear) state.permitYear = res.record.permitYear;
      if (res.record.bldNm) state.propertyName = res.record.bldNm;
      if (res.record.platPlc) state.address = res.record.platPlc;
      if (res.inferredZone) state.climateZone = res.inferredZone;
      state.ledgerVerified = true;
      syncFormFromState();
      onInputChanged();
      setBanner(
        'ledgerStatus',
        `${res.message} · 사용승인일 ${res.record.useAprDay || '-'} · 구조: ${res.record.strctCdNm || '-'} · 지상 ${res.record.grndFlrCnt || '-'}층 / 지하 ${res.record.ugrndFlrCnt || 0}층`,
        'success'
      );
    } else {
      if (res.inferredZone) {
        state.climateZone = res.inferredZone;
        $('climateZone').value = res.inferredZone;
      }
      if (res.detectedSigungu && !$('sigunguCd').value) {
        $('sigunguCd').value = res.detectedSigungu.sigunguCd;
      }
      onInputChanged();
      setBanner('ledgerStatus', res.message, res.ok ? 'warn' : 'error');
    }
  });

  const directInputs = [
    ['propertyName', 'string'],
    ['address', 'address'],
    ['climateZone', 'string'],
    ['monthlyRent', 'number'],
    ['deposit', 'number'],
    ['managementFee', 'number'],
    ['internetFee', 'number'],
    ['spaceType', 'spaceType'],
    ['tariffType', 'string'],
    ['areaM2', 'number'],
    ['permitYear', 'number'],
    ['floorPosition', 'floorPosition'],
    ['pilotiRatioPct', 'piloti'],
    ['exposedWallCount', 'number'],
    ['orientation', 'string'],
    ['glazingType', 'string'],
    ['heatingSystem', 'string'],
    ['coolingSystem', 'string'],
    ['heatingPowerW', 'nullableNumber'],
    ['heatingEfficiency', 'nullableNumber'],
    ['coolingPowerW', 'nullableNumber'],
    ['coolingEfficiency', 'nullableNumber'],
    ['occupants', 'number'],
    ['waterTonsPerMonth', 'number'],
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
      if (type === 'number') {
        state[id] = Number(el.value) || 0;
      } else if (type === 'nullableNumber') {
        state[id] = el.value === '' ? null : Number(el.value);
      } else if (type === 'address') {
        state.address = el.value;
        const z = inferClimateZoneFromAddress(el.value);
        if (z) {
          state.climateZone = z;
          $('climateZone').value = z;
        }
      } else if (type === 'spaceType') {
        state.spaceType = el.value;
        const sp = SPACE_TYPES[el.value];
        if (sp) {
          state.tariffType = sp.tariffType;
          $('tariffType').value = sp.tariffType;
        }
      } else if (type === 'floorPosition') {
        state.floorPosition = el.value;
        const fp = FLOOR_POSITIONS[el.value];
        if (fp && fp.pilotiSupported) {
          state.pilotiRatioPct = fp.defaultPilotiRatio;
          $('pilotiRatioPct').value = fp.defaultPilotiRatio;
        }
      } else if (type === 'piloti') {
        state.pilotiRatioPct = Number(el.value) || 0;
        state.pilotiRatioUserTouched = true;
      } else {
        state[id] = el.value;
      }
      state.activeSampleId = null;
      onInputChanged();
    });
  }

  const checkIds = [
    'includeWaterInMgmt',
    'includeGasInMgmt',
    'includeElectricInMgmt',
    'includeDepositOpportunityCost',
    'customWindowsEnabled',
    'blueprintOverrideEnabled',
  ];
  for (const id of checkIds) {
    $(id).addEventListener('change', (e) => {
      state[id] = e.target.checked;
      onInputChanged();
    });
  }

  const winMap = [
    ['winS', 'S'],
    ['winE', 'E'],
    ['winW', 'W'],
    ['winN', 'N'],
  ];
  for (const [elId, dir] of winMap) {
    $(elId).addEventListener('input', (e) => {
      state.windowAreas[dir] = Math.max(0, Number(e.target.value) || 0);
      state.customWindowsEnabled = true;
      $('customWindowsEnabled').checked = true;
      onInputChanged();
    });
  }

  const bpMap = [
    ['bpWallU', 'wall'],
    ['bpRoofU', 'roof'],
    ['bpFloorU', 'floor'],
    ['bpWindowU', 'window'],
  ];
  for (const [elId, key] of bpMap) {
    $(elId).addEventListener('input', (e) => {
      const val = Number(e.target.value);
      if (val > 0) {
        state.blueprintUValues[key] = val;
        state.blueprintOverrideEnabled = true;
        $('blueprintOverrideEnabled').checked = true;
        onInputChanged();
      }
    });
  }

  $('lifestylePreset').addEventListener('change', (e) => {
    const p = LIFESTYLE_PRESETS[e.target.value];
    if (!p) return;
    state.lifestylePreset = p.id;
    state.occupancyHoursPerDay = p.occupancyHoursPerDay;
    state.heatingHoursPerDay = p.heatingHoursPerDay;
    state.coolingHoursPerDay = p.coolingHoursPerDay;
    state.heatingTempC = p.heatingTempC;
    state.coolingTempC = p.coolingTempC;
    syncFormFromState();
    onInputChanged();
  });

  $('applianceList').addEventListener('change', (e) => {
    const toggleIdx = e.target.dataset.appToggle;
    if (toggleIdx !== undefined) {
      state.appliances[Number(toggleIdx)].enabled = e.target.checked;
      renderApplianceList();
      onInputChanged();
    }
  });
  $('applianceList').addEventListener('input', (e) => {
    const wIdx = e.target.dataset.appWatts;
    const hIdx = e.target.dataset.appHours;
    if (wIdx !== undefined) {
      state.appliances[Number(wIdx)].watts = Math.max(0, Number(e.target.value) || 0);
      onInputChanged();
    } else if (hIdx !== undefined) {
      state.appliances[Number(hIdx)].hoursPerDay = Math.min(24, Math.max(0, Number(e.target.value) || 0));
      onInputChanged();
    }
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
    $('newAppName').value = '';
    $('newAppWatts').value = '';
    $('newAppHours').value = '';
    renderApplianceList();
    onInputChanged();
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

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

  $('btnGenerateAiReport').addEventListener('click', async () => {
    if (!latestResult) return;
    const btn = $('btnGenerateAiReport');
    const box = $('aiReportBox');
    btn.disabled = true;
    btn.textContent = 'AI 분석 중...';
    box.hidden = false;
    box.textContent = 'Gemini AI가 건물 열손실과 공과금 구조를 진단하고 있습니다...';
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
      btn.textContent = 'Gemini 심층 진단';
    }
  });

  $('btnSaveCompare').addEventListener('click', saveCurrentToCompare);
  $('btnAddCurrentToCompare').addEventListener('click', saveCurrentToCompare);
  $('compareContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-compare]');
    if (!btn) return;
    savedComparisons.splice(Number(btn.dataset.removeCompare), 1);
    saveComparisonsToStorage();
    renderCompareTab();
  });

  $('btnOpenSettings').addEventListener('click', async () => {
    $('settingGeminiKey').value = getStoredKey(STORAGE_KEYS.geminiKey);
    $('settingLedgerKey').value = getStoredKey(STORAGE_KEYS.ledgerKey);
    openModal('settingsModal');
    try {
      const resp = await fetch('/api/health');
      if (resp.ok) {
        const h = await resp.json();
        $('serverHealthInfo').textContent = `백엔드 프록시 연결됨 · 서버 Gemini 키: ${h.hasServerGeminiKey ? '설정됨' : '미설정'} · 서버 건축물대장 키: ${h.hasServerLedgerKey ? '설정됨' : '미설정'}`;
      } else {
        throw new Error('static');
      }
    } catch {
      $('serverHealthInfo').textContent = '정적 웹 모드 (GitHub Pages 등): 위 칸에 Gemini API 키를 입력하면 브라우저에서 바로 AI 분석이 동작합니다.';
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
    if (!latestResult || isResultStale) {
      runAnalysisAndReveal({ scrollToResult: false });
    }
    $('exportPreview').value = generateEnergyPlusIdfSnippet(state, latestResult.sim);
    openModal('exportModal');
  });

  $('btnDownloadIdf').addEventListener('click', () => {
    if (!latestResult) return;
    const content = generateEnergyPlusIdfSnippet(state, latestResult.sim);
    downloadFile('realrent-unit-model.idf', content);
  });

  $('btnDownloadJson').addEventListener('click', () => {
    if (!latestResult) return;
    const content = JSON.stringify(
      generateOpenStudioModelJson(state, latestResult.sim, latestResult.cost),
      null,
      2
    );
    downloadFile('realrent-openstudio-model.json', content, 'application/json;charset=utf-8');
  });

  $('btnOpenSectionGuide').addEventListener('click', () => openModal('sectionModal'));
  $('btnOpenSectionInline').addEventListener('click', () => openModal('sectionModal'));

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

  $('btnRunAnalysis').addEventListener('click', () => runAnalysisAndReveal({ scrollToResult: true }));
  $('btnRunAnalysisFromRight').addEventListener('click', () => runAnalysisAndReveal({ scrollToResult: true }));
  $('btnReanalyzeStale').addEventListener('click', () => runAnalysisAndReveal({ scrollToResult: false }));

  $('btnScrollToResult').addEventListener('click', () => {
    if (!hasAnalyzed || isResultStale) {
      runAnalysisAndReveal({ scrollToResult: true });
    } else {
      $('heroSummaryCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

syncFormFromState();
bindEvents();
updateFormHelperUI();
