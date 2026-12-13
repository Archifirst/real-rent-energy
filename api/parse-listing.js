/**
 * Vercel Serverless Function: 부동산 링크 공개 메타데이터 안전 페치 (SSRF 방어 포함)
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { enforceAccessCode } from './_access.js';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  return ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  if (!enforceAccessCode(req, res)) {
    return;
  }
  const url = String(req.body?.url || '').trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return res.status(400).json({ ok: false, message: '유효하지 않은 URL입니다.' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return res.status(400).json({ ok: false, message: 'http/https 링크만 지원합니다.' });
  }
  try {
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (records.some((r) => isPrivateIp(r.address))) {
      return res.status(400).json({ ok: false, message: '보안상 사설 IP는 조회할 수 없습니다.' });
    }
  } catch {
    return res.status(400).json({ ok: false, message: '도메인을 확인할 수 없습니다.' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RealRentEnergyBot/1.0)',
        'Accept-Language': 'ko-KR,ko;q=0.9',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      return res.status(200).json({
        ok: false,
        message: `대상 사이트 접근 제한 (HTTP ${response.status}). 매물 텍스트를 복사해 붙여넣어 주세요.`,
      });
    }
    const html = (await response.text()).slice(0, 250000);
    const titleMatch =
      html.match(/<meta[^>]+(?:property|name)=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const descMatch = html.match(
      /<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i
    );
    return res.status(200).json({
      ok: true,
      title: titleMatch ? titleMatch[1].trim() : '',
      description: descMatch ? descMatch[1].trim() : '',
      snippet: '',
    });
  } catch {
    clearTimeout(timer);
    return res.status(200).json({
      ok: false,
      message: '링크 메타데이터 조회에 실패했습니다. 매물 설명 텍스트를 직접 붙여넣어 주세요.',
    });
  }
}
