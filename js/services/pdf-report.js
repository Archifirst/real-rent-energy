/**
 * 실월세 Lab — STEP 5 분석 보고서 PDF 파일 저장 모듈
 * - 클릭 시에만 html2canvas + jsPDF를 CDN에서 지연 로드 (초기 로딩 부담 0)
 * - 카드 단위로 A4 페이지에 배치하여 차트·표·텍스트가 페이지 경계에서 잘리지 않도록 구성
 * - 오프라인/CDN 불가 시 브라우저 인쇄(PDF 저장) 모드로 안전 폴백
 */

const HTML2CANVAS_SRC = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
const JSPDF_SRC = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js';

const loadedScripts = new Map();

function loadExternalScript(src) {
  if (loadedScripts.has(src)) return loadedScripts.get(src);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(src);
      reject(new Error(`스크립트 로드 실패: ${src}`));
    };
    document.head.appendChild(script);
  });
  loadedScripts.set(src, promise);
  return promise;
}

async function ensurePdfLibraries() {
  const tasks = [];
  if (typeof window.html2canvas !== 'function') {
    tasks.push(loadExternalScript(HTML2CANVAS_SRC));
  }
  if (!window.jspdf?.jsPDF) {
    tasks.push(loadExternalScript(JSPDF_SRC));
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
  if (typeof window.html2canvas !== 'function' || !window.jspdf?.jsPDF) {
    throw new Error('PDF 변환 라이브러리를 불러오지 못했습니다.');
  }
  return {
    html2canvas: window.html2canvas,
    jsPDF: window.jspdf.jsPDF,
  };
}

function buildSafeFilename(propertyName) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const cleanName = String(propertyName || '분석매물')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, '_')
    .slice(0, 32);
  return `실월세_보고서_${cleanName || '분석매물'}_${y}${m}${d}.pdf`;
}

async function captureElementCanvas(html2canvas, el) {
  const liveSvgs = Array.from(el.querySelectorAll('svg'));
  const svgRects = liveSvgs.map((svg) => {
    const r = svg.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });

  return html2canvas(el, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    onclone: (_clonedDoc, clonedEl) => {
      // html2canvas에서 responsive SVG 크기가 누락되지 않도록 실제 렌더 픽셀 크기를 명시
      const clonedSvgs = Array.from(clonedEl.querySelectorAll('svg'));
      clonedSvgs.forEach((svg, idx) => {
        const rect = svgRects[idx];
        if (rect && rect.width > 0 && rect.height > 0) {
          svg.setAttribute('width', String(rect.width));
          svg.setAttribute('height', String(rect.height));
        }
      });
    },
  });
}

function appendCanvasToPdf(doc, canvas, state, layout) {
  const { marginX, marginTop, contentW, maxY, gapMm } = layout;
  const imgW = contentW;
  const imgH = (canvas.height * imgW) / canvas.width;
  const usablePageH = maxY - marginTop;

  // 단일 카드가 A4 한 페이지 안에 들어가는 경우
  if (imgH <= usablePageH) {
    if (state.cursorY > marginTop && state.cursorY + imgH > maxY) {
      doc.addPage();
      state.cursorY = marginTop;
    }
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', marginX, state.cursorY, imgW, imgH, undefined, 'FAST');
    state.cursorY += imgH + gapMm;
    return;
  }

  // 매우 긴 카드(추천 항목이 많은 경우 등)는 페이지 높이에 맞춰 분할 배치
  if (state.cursorY > marginTop) {
    doc.addPage();
    state.cursorY = marginTop;
  }
  const pxPerMm = canvas.width / imgW;
  const sliceMaxPx = Math.floor(usablePageH * pxPerMm);
  let offsetPx = 0;

  while (offsetPx < canvas.height) {
    const sliceH = Math.min(sliceMaxPx, canvas.height - offsetPx);
    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sliceH;
    const ctx = sliceCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
    ctx.drawImage(canvas, 0, offsetPx, canvas.width, sliceH, 0, 0, canvas.width, sliceH);

    const sliceMmH = sliceH / pxPerMm;
    doc.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', marginX, state.cursorY, imgW, sliceMmH, undefined, 'FAST');
    offsetPx += sliceH;
    if (offsetPx < canvas.height) {
      doc.addPage();
      state.cursorY = marginTop;
    } else {
      state.cursorY += sliceMmH + gapMm;
    }
  }
}

/**
 * 현재 화면의 STEP 5 분석 보고서를 A4 PDF 파일로 다운로드
 */
export async function exportReportToPdf({ propertyName = '' } = {}) {
  const reportEl = document.getElementById('step-5');
  if (!reportEl) {
    throw new Error('보고서 영역을 찾을 수 없습니다.');
  }

  const blocks = [
    document.getElementById('heroSummaryCard'),
    ...Array.from(reportEl.querySelectorAll('.report-stack > .report-card')),
  ].filter(Boolean);

  if (blocks.length === 0) {
    throw new Error('저장할 보고서 내용이 없습니다.');
  }

  let libs;
  try {
    libs = await ensurePdfLibraries();
  } catch {
    // 오프라인 등으로 라이브러리 로드 실패 시 브라우저 기본 PDF 인쇄로 폴백
    window.print();
    return { fallbackPrint: true };
  }

  const { html2canvas, jsPDF } = libs;
  reportEl.classList.add('pdf-exporting');

  try {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const layout = {
      marginX: 11,
      marginTop: 12,
      contentW: pageW - 22,
      maxY: pageH - 12,
      gapMm: 5.5,
    };
    const cursor = { cursorY: layout.marginTop };

    for (const block of blocks) {
      const canvas = await captureElementCanvas(html2canvas, block);
      appendCanvasToPdf(doc, canvas, cursor, layout);
    }

    const filename = buildSafeFilename(propertyName);
    doc.save(filename);
    return { fallbackPrint: false, filename };
  } finally {
    reportEl.classList.remove('pdf-exporting');
  }
}
