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

function formatDecimal(n, digits = 2) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return num.toFixed(digits).replace(/\.?0+$/, '');
}

/**
 * 1. 건축 단면도 SVG: 개별 실(Unit)의 수직 위치 및 필로티 걸침 비율 시각화
 */
export function renderBuildingSectionSvg(floorPosition, pilotiRatioPct = 100) {
  const ratio = Math.max(0, Math.min(100, Number(pilotiRatioPct) || 0));
  const activeFill = '#3AAEA9';
  const activeStroke = '#2B8A86';
  const neutralFill = '#F2F6F4';
  const neutralStroke = '#C5D5D0';

  const isRoof = floorPosition === 'rooftop';
  const isTop = floorPosition === 'top_floor';
  const isMid = floorPosition === 'middle_floor';
  const isPiloti = floorPosition === 'piloti_second';
  const isFirst = floorPosition === 'first_floor';
  const isSemi = floorPosition === 'semi_basement';

  // 필로티 1층 왼쪽 구간(주차장 외기 노출) 폭 계산
  const bldgX = 68;
  const bldgW = 144;
  const centerX = bldgX + bldgW / 2;
  const pilotiOpenW = isPiloti ? Math.round((bldgW * ratio) / 100) : 0;
  const pilotiClosedW = bldgW - pilotiOpenW;

  const badgeText = {
    rooftop: '옥탑층: 지붕 + 4면 외기 직접 노출',
    top_floor: '최상층: 상부 지붕 외기·복사열 노출',
    middle_floor: '중간층: 상·하부 난방세대 완충',
    piloti_second: `필로티 2층: 바닥 ${ratio}% 외기 노출`,
    first_floor: '1층: 하부 지면·주차장 냉기 전달',
    semi_basement: '반지하: 지중 외벽·채광 저하·결로 주의',
  }[floorPosition] || '';

  return `
  <svg viewBox="0 0 280 190" class="section-svg" role="img" aria-label="${badgeText}">
    <!-- 하늘 & 지면 -->
    <rect x="0" y="0" width="280" height="144" fill="#F6FAF8" rx="10" />
    <rect x="0" y="144" width="280" height="46" fill="#DCE6E2" rx="0" />
    <line x1="12" y1="144" x2="268" y2="144" stroke="#89A2A7" stroke-width="1.5" />

    <!-- 열손실 강조 라벨 (잘림 없이 상단·좌측 여유 공간에 배치) -->
    ${
      isRoof
        ? `<text x="${centerX}" y="16" text-anchor="middle" font-size="9.5" font-weight="700" fill="#C94E3B">↑ 지붕·외벽 열손실</text>`
        : ''
    }
    ${
      isTop
        ? `<text x="176" y="41" text-anchor="start" font-size="9.5" font-weight="700" fill="#C94E3B">↑ 지붕 열손실</text>`
        : ''
    }
    ${
      isPiloti && ratio > 0
        ? `<text x="34" y="135" text-anchor="middle" font-size="9" font-weight="700" fill="#C94E3B">냉기↑</text>`
        : ''
    }

    <!-- 옥탑방 -->
    <rect x="110" y="24" width="60" height="24" rx="2"
      fill="${isRoof ? activeFill : neutralFill}"
      stroke="${isRoof ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="${centerX}" y="39" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isRoof ? '#FFFFFF' : '#64748B'}">옥탑층</text>

    <!-- 4층 (최상층) -->
    <rect x="${bldgX}" y="48" width="${bldgW}" height="24"
      fill="${isTop ? activeFill : neutralFill}"
      stroke="${isTop ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="${centerX}" y="63" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isTop ? '#FFFFFF' : '#64748B'}">최상층</text>

    <!-- 3층 (중간층) -->
    <rect x="${bldgX}" y="72" width="${bldgW}" height="24"
      fill="${isMid ? activeFill : neutralFill}"
      stroke="${isMid ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="${centerX}" y="87" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isMid ? '#FFFFFF' : '#64748B'}">중간층</text>

    <!-- 2층 (필로티 위 2층) -->
    <rect x="${bldgX}" y="96" width="${bldgW}" height="24"
      fill="${isPiloti ? activeFill : neutralFill}"
      stroke="${isPiloti ? activeStroke : neutralStroke}" stroke-width="1.5" />
    <text x="${centerX}" y="111" text-anchor="middle" font-size="9.5" font-weight="600"
      fill="${isPiloti ? '#FFFFFF' : '#64748B'}">${isPiloti ? `필로티 위 2층 · ${ratio}%` : '2층'}</text>

    <!-- 1층 (필로티 모드 시 왼쪽은 개방 주차장, 오른쪽은 난방세대/로비) -->
    ${
      isPiloti
        ? `
          <rect x="${bldgX}" y="120" width="${pilotiOpenW}" height="24"
            fill="#FDF1EE" stroke="#E8A295" stroke-dasharray="3 2" stroke-width="1.2" />
          ${
            pilotiOpenW >= 18
              ? `<line x1="${bldgX + 8}" y1="120" x2="${bldgX + 8}" y2="144" stroke="#567C83" stroke-width="3" />`
              : ''
          }
          ${
            pilotiOpenW >= 54
              ? `<line x1="${bldgX + pilotiOpenW - 8}" y1="120" x2="${bldgX + pilotiOpenW - 8}" y2="144" stroke="#567C83" stroke-width="3" />
                 <text x="${bldgX + pilotiOpenW / 2}" y="135" text-anchor="middle" font-size="8.5" font-weight="700" fill="#C94E3B">외기 주차장</text>`
              : ''
          }
          ${
            pilotiClosedW > 0
              ? `<rect x="${bldgX + pilotiOpenW}" y="120" width="${pilotiClosedW}" height="24"
                  fill="#E4ECE9" stroke="#C5D5D0" stroke-width="1.2" />
                 ${pilotiClosedW >= 36 ? `<text x="${bldgX + pilotiOpenW + pilotiClosedW / 2}" y="135" text-anchor="middle" font-size="8" fill="#3C595F">하부세대</text>` : ''}`
              : ''
          }
        `
        : `
          <rect x="${bldgX}" y="120" width="${bldgW}" height="24"
            fill="${isFirst ? activeFill : neutralFill}"
            stroke="${isFirst ? activeStroke : neutralStroke}" stroke-width="1.5" />
          <text x="${centerX}" y="135" text-anchor="middle" font-size="9.5" font-weight="600"
            fill="${isFirst ? '#FFFFFF' : '#64748B'}">1층</text>
        `
    }

    <!-- 반지하층 -->
    <rect x="${bldgX}" y="144" width="${bldgW}" height="22"
      fill="${isSemi ? activeFill : '#CBD5E1'}"
      stroke="${isSemi ? activeStroke : '#94A3B8'}" stroke-width="1.5" />
    <text x="${centerX}" y="158" text-anchor="middle" font-size="9" font-weight="600"
      fill="${isSemi ? '#FFFFFF' : '#475569'}">반지하 / 지하층</text>

    <!-- 하단 요약 캡션 -->
    <text x="${centerX}" y="182" text-anchor="middle" font-size="9.5" font-weight="600" fill="#1B3034">${badgeText}</text>
  </svg>`;
}

/**
 * 2. 12개월 실질 월세 스택 바 차트 (SVG)
 */
export function renderMonthlyStackedChart(monthlyBills) {
  if (!Array.isArray(monthlyBills) || monthlyBills.length === 0) return '';

  const width = 720;
  const height = 285;
  const pad = { top: 28, right: 18, bottom: 42, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxTotal = Math.max(...monthlyBills.map((b) => b.realMonthlyTotalWon), 100000);
  // 보기 좋은 10만원 단위 눈금 상한
  const step = maxTotal > 1500000 ? 500000 : maxTotal > 800000 ? 250000 : 200000;
  const yMax = Math.ceil((maxTotal * 1.12) / step) * step;

  const yTicks = [];
  for (let v = 0; v <= yMax; v += step) {
    yTicks.push(v);
  }

  const slotW = plotW / 12;
  const barW = Math.min(36, slotW * 0.62);

  const colors = {
    rent: '#567C83',
    fixed: '#3AAEA9',
    gas: '#D95F4B',
    electric: '#E0A443',
    water: '#A2D5AB',
  };

  const gridLines = yTicks
    .map((tick) => {
      const y = pad.top + plotH - (tick / yMax) * plotH;
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#DCE6E2" stroke-dasharray="3 3" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11.5" fill="#637E83" class="tabular">${formatManWon(tick)}</text>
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
              ? `<circle cx="${cx}" cy="${Math.max(10, topY - 9)}" r="4.5" fill="#D95F4B" />`
              : ''
          }
          <text x="${cx}" y="${Math.max(15, topY - (b.isProgressiveAlert ? 17 : 6))}" text-anchor="middle"
            font-size="10.8" font-weight="${isPeak ? '700' : '500'}" fill="${isPeak ? '#1B3034' : '#637E83'}" class="tabular">
            ${formatManWon(b.realMonthlyTotalWon)}
          </text>
          <text x="${cx}" y="${height - 15}" text-anchor="middle" font-size="12"
            font-weight="${isPeak ? '700' : '500'}" fill="${isPeak ? '#1B3034' : '#3C595F'}">${b.label}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${width} ${height}" class="monthly-chart-svg" role="img" aria-label="월별 실질 월세 및 공과금 추이 차트">
        ${gridLines}
        <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${pad.top + plotH}" stroke="#89A2A7" />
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
    { label: '명목 월세', value: summary.monthlyRent, color: '#567C83' },
    { label: '관리비·인터넷', value: summary.fixedNonRentMonthly, color: '#3AAEA9' },
    { label: '가스·난방비', value: summary.avgGasWon, color: '#D95F4B' },
    { label: '전기요금', value: summary.avgElectricWon, color: '#E0A443' },
    { label: '수도요금', value: summary.avgWaterWon, color: '#A2D5AB' },
  ];
  if (summary.depositOpportunityMonthly > 0) {
    items.push({ label: '보증금 기회비용', value: summary.depositOpportunityMonthly, color: '#7D9EA4' });
  }

  const total = Math.max(1, items.reduce((s, i) => s + i.value, 0));
  const r = 64;
  const ringWidth = 20;
  const rOuter = r + ringWidth / 2;
  const rInner = r - ringWidth / 2;
  const cx = 86;
  const cy = 86;

  // SVG <circle> + stroke-dasharray는 12시 이음새에서 Skia 렌더링 깨짐(계단·삼각 노치)이
  // 발생할 수 있으므로, 외곽/내곽 원호를 직접 연결한 정확한 환형(annular sector) <path>로 그립니다.
  const activeItems = items.filter((i) => i.value > 0);
  const startOffsetRad = -Math.PI / 2;
  let cumVal = 0;

  const slices = activeItems
    .map((item, idx) => {
      const pct = item.value / total;
      if (activeItems.length === 1 || pct >= 0.9999) {
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${item.color}" stroke-width="${ringWidth}" />`;
      }

      const startAngle = startOffsetRad + (cumVal / total) * Math.PI * 2;
      cumVal += item.value;
      const isLast = idx === activeItems.length - 1;
      const endAngle = isLast
        ? startOffsetRad + Math.PI * 2
        : startOffsetRad + (cumVal / total) * Math.PI * 2;

      const sweepAngle = endAngle - startAngle;
      const largeArc = sweepAngle > Math.PI ? 1 : 0;

      const ox1 = cx + rOuter * Math.cos(startAngle);
      const oy1 = cy + rOuter * Math.sin(startAngle);
      const ox2 = cx + rOuter * Math.cos(endAngle);
      const oy2 = cy + rOuter * Math.sin(endAngle);
      const ix2 = cx + rInner * Math.cos(endAngle);
      const iy2 = cy + rInner * Math.sin(endAngle);
      const ix1 = cx + rInner * Math.cos(startAngle);
      const iy1 = cy + rInner * Math.sin(startAngle);

      const d = [
        `M ${ox1.toFixed(3)} ${oy1.toFixed(3)}`,
        `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${ox2.toFixed(3)} ${oy2.toFixed(3)}`,
        `L ${ix2.toFixed(3)} ${iy2.toFixed(3)}`,
        `A ${rInner} ${rInner} 0 ${largeArc} 0 ${ix1.toFixed(3)} ${iy1.toFixed(3)}`,
        'Z',
      ].join(' ');

      return `<path d="${d}" fill="${item.color}" />`;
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
      <svg viewBox="0 0 172 172" class="donut-svg" shape-rendering="geometricPrecision" role="img" aria-label="실질 월세 구성 비율">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#EEF3F1" stroke-width="${ringWidth}" />
        ${slices}
        <text x="${cx}" y="${cy - 5}" text-anchor="middle" font-size="11" fill="#637E83">월 평균</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="16" font-weight="800" fill="#1B3034" class="tabular">${formatManWon(total)}</text>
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
    window: '#3AAEA9',
    wall: '#567C83',
    floor: '#D95F4B',
    roof: '#E0A443',
    ventilation: '#7AB88A',
  };

  return sorted
    .map((part) => {
      const color = barColors[part.key] || '#3B82F6';
      const uBadge =
        part.uValue !== null
          ? `U = ${formatDecimal(part.uValue, 2)} W/㎡·K`
          : `체적 ${formatDecimal(part.areaM2, 2)} ㎥`;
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
