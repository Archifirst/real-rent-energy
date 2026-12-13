/**
 * Vercel Serverless Function: 서버 환경변수 연결 상태 & 접근 암호 검증 (/api/health)
 */
import { isAccessCodeRequired, verifyAccessCode } from './_access.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const requiresAccessCode = isAccessCodeRequired();
  const accessVerified = verifyAccessCode(req);

  return res.status(200).json({
    ok: true,
    requiresAccessCode,
    accessVerified,
    hasServerGeminiKey: accessVerified && Boolean(process.env.GEMINI_API_KEY),
    hasServerLedgerKey: accessVerified && Boolean(process.env.DATA_GO_KR_SERVICE_KEY),
  });
}
