/**
 * Vercel Serverless 공통 접근 암호 검증 유틸리티 (OWASP timingSafeEqual)
 * - 환경변수 APP_ACCESS_CODE가 설정된 경우에만 접근 암호를 요구합니다.
 * - SHA-256 해시 후 상수 시간 비교(timingSafeEqual)로 타이밍 공격 및 길이 유출을 방지합니다.
 */
import crypto from 'node:crypto';

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

export function getConfiguredAccessCode() {
  return String(process.env.APP_ACCESS_CODE || '').trim();
}

export function isAccessCodeRequired() {
  return getConfiguredAccessCode().length > 0;
}

export function extractSubmittedAccessCode(req) {
  const headerVal = req?.headers?.['x-app-access-code'] ?? req?.headers?.['X-App-Access-Code'];
  if (Array.isArray(headerVal)) return String(headerVal[0] || '').trim();
  return String(headerVal || '').trim();
}

export function verifyAccessCode(req) {
  const expected = getConfiguredAccessCode();
  if (!expected) return true;
  const submitted = extractSubmittedAccessCode(req);
  if (!submitted) return false;
  return crypto.timingSafeEqual(sha256Buffer(expected), sha256Buffer(submitted));
}

export function enforceAccessCode(req, res) {
  if (verifyAccessCode(req)) return true;
  res.setHeader('Cache-Control', 'no-store');
  res.status(401).json({
    ok: false,
    code: 'ACCESS_CODE_REQUIRED',
    message: '접근 암호가 필요합니다. 공유받은 초대 링크로 접속하거나 접근 암호를 입력해 주세요.',
  });
  return false;
}
