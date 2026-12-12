/**
 * Vercel Serverless Function: 서버 환경변수 연결 상태 확인 (/api/health)
 */
export default function handler(req, res) {
  return res.status(200).json({
    ok: true,
    hasServerGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    hasServerLedgerKey: Boolean(process.env.DATA_GO_KR_SERVICE_KEY),
  });
}
