/**
 * 인터랙티브 SVG 시각화 모듈 (의존성 0, 모바일·데스크톱 선명한 벡터 렌더링)
 * 1. 건물 수직 단면도 (반지하·1층·필로티 걸침 비율·중간층·최상층·옥탑층 직관 시각화)
 * 2. 12개월 실질 월세 스택 막대 차트 (누진 3단계 경보 + 인터랙티브 호버)
 * 3. 실질 월 부담액 구성 도넛 차트
 * 4. 부위별 열손실 비중 바 차트
 */

export function formatWon(n) {
  const num = Math.round(Number(n) || 0);
  return `${num.toLocaleString('ko-KR')}원`;
}

export function formatManWon(n) {
  const val = (Number(n) || 0) / 10000;
  return `${val >= 100 ? Math.round(val).toLocaleString('ko-KR') : val.toFixed(1)}만`;
}

/**
 * 1. 건축 단면도 SVG: 개별 실(Unit)의 수직 위치 및 필로티 걸침 비율 시각화
 */
export function renderBuildingSectionSvg(floorPosition, pilotiRatioPct = 100) {
  const ratio = Math.max(0, Math.min(100, Number(pilotiRatioPct) || 0));
  const activeFill = '#2563EB';
  const activeStroke = '#1D4ED8';
  const neutralFill = '#F1F5F9';
  const neutralStroke = '#CBD5E1';

  const isRoof = floorPosition === 'rooftop';
  const isTop = floorPosition === 'top_floor';
  const isMid = floorPosition === 'middle_floor';
  const isPiloti = floorPosition === 'piloti_second';
  const isFirst = floorPosition === 'first_floor';
  const isSemi = floorPosition === 'semi_basement';

  // 필로티 1층 왼쪽 구간(주차장 외기 노출) 폭 계산
  const bldgX = 48;
  const bldgW = 144;
  const pilotiOpenW = isPiloti ? Math.round((bldgW * ratio) / 100) : 0;
  const pilotiClosedW = bldgW - pilotiOpenW;

  const badgeText = {
    rooftop: '옥탑층: 지붕 + 4면 외기 직접 노출',
    top_floor: '최상층: 상부 지붕 외기·복사열 노출',
    middle_floor: '중간층: 상·하부 난방세대 완충 (최적)',
    piloti_second: `필로티 2층: 바닥 ${ratio}% 외기 노출`,
    first_floor: '1층: 하부 지면·주차장 냉기 전달',
    semi_basement: '반지하: 지중 외벽·채광 저하·결로 주의',
  }[floorPosition] || '';

  return `
  <svg viewBox="0 0 240 176" class="section-svg" role="img" aria-label="${badgeText}">
    <!-- 하늘 & 지면 -->
    <rect x="0" y="0" width="240" height="132" fill="#F8FAFC" rx="10" />
    <rect x="0" y="132" width="240" height="44" fill="#E2E8F0" rx="0" />
    <line x1="12" y1="132" x2="228" y2="132" stroke="#94A3B8" stroke-width="1.5" />

    <!-- 옥탑방 -->
    <rect x="92" y="14" width="60" height="22" rx="2"
      fill="${isRoof ? activeFill : neutralFill}"
      stroke="${isRoof ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="122" y="29" text-anchor="middle" font-size="9" font-weight="600"
      fill="${isRoof ? '#FFFFFF' : '#64748B'}">옥탑</text>

    <!-- 4층 (최상층) -->
    <rect x="${bldgX}" y="36" width="${bldgW}" height="24"
      fill="${isTop ? activeFill : neutralFill}"
      stroke="${isTop ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="120" y="51" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isTop ? '#FFFFFF' : '#64748B'}">최상층 (지붕 직하)</text>

    <!-- 3층 (중간층) -->
    <rect x="${bldgX}" y="60" width="${bldgW}" height="24"
      fill="${isMid ? activeFill : neutralFill}"
      stroke="${isMid ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="120" y="75" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isMid ? '#FFFFFF' : '#64748B'}">중간층</text>

    <!-- 2층 (필로티 위 2층) -->
    <rect x="${bldgX}" y="84" width="${bldgW}" height="24"
      fill="${isPiloti ? activeFill : neutralFill}"
      stroke="${isPiloti ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="120" y="99" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isPiloti ? '#FFFFFF' : '#64748B'}">2층${isPiloti ? ` (필로티 ${ratio}%)` : ''}</text>

    <!-- 1층 (필로티 모드 시 왼쪽은 개방 주차장, 오른쪽은 난방세대/로비) -->
    ${
      isPiloti
        ? `
          <rect x="${bldgX}" y="108" width="${pilotiOpenW}" height="24"
            fill="#FEF2F2" stroke="#FCA5A5" stroke-dasharray="3 2" stroke-width="1.2" />
          ${
            pilotiOpenW >= 18
              ? `<line x1="${bldgX + 8}" y1="108" x2="${bldgX + 8}" y2="132" stroke="#475569" stroke-width="3" />`
              : ''
          }
          ${
            pilotiOpenW >= 54
              ? `<line x1="${bldgX + pilotiOpenW - 8}" y1="108" x2="${bldgX + pilotiOpenW - 8}" y2="132" stroke="#475569" stroke-width="3" />
                 <text x="${bldgX + pilotiOpenW / 2}" y="123" text-anchor="middle" font-size="8.5" font-weight="700" fill="#DC2626">외기(주차장)</text>`
              : ''
          }
          ${
            pilotiClosedW > 0
              ? `<rect x="${bldgX + pilotiOpenW}" y="108" width="${pilotiClosedW}" height="24"
                  fill="#E2E8F0" stroke="#CBD5E1" stroke-width="1.2" />
                 ${pilotiClosedW >= 36 ? `<text x="${bldgX + pilotiOpenW + pilotiClosedW / 2}" y="123" text-anchor="middle" font-size="8" fill="#475569">하부세대</text>` : ''}`
              : ''
          }
        `
        : `
          <rect x="${bldgX}" y="108" width="${bldgW}" height="24"
            fill="${isFirst ? activeFill : neutralFill}"
            stroke="${isFirst ? activeStroke : neutralStroke}" stroke-width="1.5" />
          <text x="120" y="123" text-anchor="middle" font-size="9.5" font-weight="600"
            fill="${isFirst ? '#FFFFFF' : '#64748B'}">1층 (지면 접면)</text>
        `
    }

    <!-- 반지하층 -->
    <rect x="${bldgX}" y="132" width="${bldgW}" height="22"
      fill="${isSemi ? activeFill : '#CBD5E1'}"
      stroke="${isSemi ? activeStroke : '#94A3B8'}" stroke-width="1.5" />
    <text x="120" y="146" text-anchor="middle" font-size="9" font-weight="600"
      fill="${isSemi ? '#FFFFFF' : '#475569'}">반지하 / 지하층</text>

    <!-- 열손실 강조 화살표 -->
    ${
      isTop || isRoof
        ? `<text x="198" y="34" font-size="9" font-weight="700" fill="#E11D48">↑ 지붕 열손실</text>`
        : ''
    }
    ${
      isPiloti && ratio > 0
        ? `<text x="12" y="122" font-size="8.5" font-weight="700" fill="#DC2626">냉기↑</text>`
        : ''
    }

    <!-- 하단 요약 캡션 -->
    <text x="120" y="169" text-anchor="middle" font-size="9.5" font-weight="600" fill="#1E293B">${badgeText}</text>
  </svg>`;
}

/**
 * 2. 12개월 실질 월세 스택 바 차트 (SVG)
 */
export function renderMonthlyStackedChart(monthlyBills) {
  if (!Array.isArray(monthlyBills) || monthlyBills.length === 0) return '';

  const width = 620;
  const height = 250;
  const pad = { top: 24, right: 16, bottom: 38, left: 52 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxTotal = Math.max(...monthlyBills.map((b) => b.realMonthlyTotalWon), 100000);
  // 보기 좋은 10만원 단위 눈금 상한
  const step = maxTotal > 1500000 ? 500000 : maxTotal > 800000 ? 250000 : 200000;
  const yMax = Math.ceil((maxTotal * 1.1) / step) * step;

  const yTicks = [];
  for (let v = 0; v <= yMax; v += step) {
    yTicks.push(v);
  }

  const slotW = plotW / 12;
  const barW = Math.min(30, slotW * 0.62);

  const colors = {
    rent: '#334155',
    fixed: '#6366F1',
    gas: '#E11D48',
    electric: '#F59E0B',
    water: '#0D9488',
  };

  const gridLines = yTicks
    .map((tick) => {
      const y = pad.top + plotH - (tick / yMax) * plotH;
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#E2E8F0" stroke-dasharray="3 3" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748B" class="tabular">${formatManWon(tick)}</text>
      `;
    })
    .join('');

  const bars = monthlyBills
    .map((b, idx) => {
      const cx = pad.left + idx * slotW + slotW / 2;
      const x = cx - barW / 2;

      const segments = [
        { key: 'rent', val: b.rentWon, color: colors.rent },
        { key: 'fixed', val: b.fixedMgmtWon + b.depositOpportunityWon, color: colors.fixed },
        { key: 'water', val: b.waterWon, color: colors.water },
        { key: 'gas', val: b.gasWon, color: colors.gas },
        { key: 'electric', val: b.electricWon, color: colors.electric },
      ];

      let cursorY = pad.top + plotH;
      const rects = segments
        .filter((s) => s.val > 0)
        .map((s) => {
          const segH = (s.val / yMax) * plotH;
          cursorY -= segH;
          return `<rect x="${x}" y="${cursorY.toFixed(1)}" width="${barW}" height="${Math.max(1, segH).toFixed(1)}" fill="${s.color}" rx="1.5" />`;
        })
        .join('');

      const topY = cursorY;
      const isPeak = b.month === 1 || b.month === 8;

      return `
        <g class="chart-bar-group" data-month-index="${idx}" tabindex="0" role="button"
           aria-label="${b.label} 실질 월 부담액 ${formatWon(b.realMonthlyTotalWon)}">
          <rect x="${pad.left + idx * slotW}" y="${pad.top}" width="${slotW}" height="${plotH}" fill="transparent" class="bar-hit-area" />
          ${rects}
          ${
            b.isProgressiveAlert
              ? `<circle cx="${cx}" cy="${Math.max(10, topY - 8)}" r="4" fill="#DC2626" />`
              : ''
          }
          <text x="${cx}" y="${Math.max(14, topY - (b.isProgressiveAlert ? 15 : 5))}" text-anchor="middle"
            font-size="9.5" font-weight="${isPeak ? '700' : '500'}" fill="${isPeak ? '#0F172A' : '#64748B'}" class="tabular">
            ${formatManWon(b.realMonthlyTotalWon)}
          </text>
          <text x="${cx}" y="${height - 14}" text-anchor="middle" font-size="11"
            font-weight="${isPeak ? '700' : '500'}" fill="${isPeak ? '#0F172A' : '#475569'}">${b.label}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${width} ${height}" class="monthly-chart-svg" role="img" aria-label="월별 실질 월세 및 공과금 추이 차트">
        ${gridLines}
        <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${pad.top + plotH}" stroke="#94A3B8" />
        ${bars}
      </svg>
      <div class="chart-legend">
        <span><i style="background:${colors.rent}"></i>명목 월세</span>
        <span><i style="background:${colors.fixed}"></i>관리비·고정비</span>
        <span><i style="background:${colors.gas}"></i>가스·난방</span>
        <span><i style="background:${colors.electric}"></i>전기</span>
        <span><i style="background:${colors.water}"></i>수도</span>
        <span class="legend-alert"><i class="dot-alert"></i>전기 누진 3단계</span>
      </div>
    </div>
  `;
}

/**
 * 3. 실질 월 부담액 구성 도넛 차트 (SVG)
 */
export function renderCostDonutChart(summary) {
  const items = [
    { label: '명목 월세', value: summary.monthlyRent, color: '#334155' },
    { label: '관리비·인터넷', value: summary.fixedNonRentMonthly, color: '#6366F1' },
    { label: '가스·난방비', value: summary.avgGasWon, color: '#E11D48' },
    { label: '전기요금', value: summary.avgElectricWon, color: '#F59E0B' },
    { label: '수도요금', value: summary.avgWaterWon, color: '#0D9488' },
  ];
  if (summary.depositOpportunityMonthly > 0) {
    items.push({ label: '보증금 기회비용', value: summary.depositOpportunityMonthly, color: '#8B5CF6' });
  }

  const total = Math.max(1, items.reduce((s, i) => s + i.value, 0));
  const r = 54;
  const cx = 70;
  const cy = 70;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  const circles = items
    .filter((i) => i.value > 0)
    .map((item) => {
      const pct = item.value / total;
      const dash = pct * circumference;
      const circle = `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent"
          stroke="${item.color}" stroke-width="18"
          stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})" />
      `;
      offset += dash;
      return circle;
    })
    .join('');

  const legendRows = items
    .map((item) => {
      const pct = ((item.value / total) * 100).toFixed(1);
      return `
        <div class="donut-row">
          <span class="donut-label"><i style="background:${item.color}"></i>${item.label}</span>
          <span class="donut-val tabular">${formatWon(item.value)} <small>(${pct}%)</small></span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="donut-grid">
      <svg viewBox="0 0 140 140" class="donut-svg" role="img" aria-label="실질 월세 구성 비율">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="#F1F5F9" stroke-width="18" />
        ${circles}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="10" fill="#64748B">월 평균</text>
        <text x="${cx}" y="${cy + 13}" text-anchor="middle" font-size="14" font-weight="800" fill="#0F172A" class="tabular">${formatManWon(total)}</text>
      </svg>
      <div class="donut-legend">${legendRows}</div>
    </div>
  `;
}

/**
 * 4. 부위별 열손실 비중 수평 바 차트
 */
export function renderHeatLossBars(heatLossShares = []) {
  const sorted = [...heatLossShares].sort((a, b) => b.sharePct - a.sharePct);
  const barColors = {
    window: '#2563EB',
    wall: '#475569',
    floor: '#E11D48',
    roof: '#D97706',
    ventilation: '#0D9488',
  };

  return sorted
    .map((part) => {
      const color = barColors[part.key] || '#3B82F6';
      const uBadge = part.uValue !== null ? `U = ${part.uValue} W/㎡·K` : `체적 ${part.areaM2} ㎥`;
      return `
        <div class="heatloss-item">
          <div class="heatloss-head">
            <span class="heatloss-name">${part.label}</span>
            <span class="heatloss-meta tabular">
              <span class="u-pill">${uBadge}</span>
              <strong>${part.sharePct}%</strong>
            </span>
          </div>
          <div class="heatloss-track">
            <div class="heatloss-fill" style="width:${Math.min(100, Math.max(2, part.sharePct))}%; background:${color};"></div>
          </div>
        </div>
      `;
    })
    .join('');
}
