/**
 * Vercel Serverless Function: Google Gemini 2.5 Flash 보안 프록시
 * - 텍스트·멀티모달(매물 캡처 이미지·PDF 문서) 및 선택적 Google Search Grounding 지원
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(400).json({
      ok: false,
      message: '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 상단 [API 설정]에서 키를 입력해 주세요.',
    });
  }

  const { prompt, inlineData, useGoogleSearch = false } = req.body || {};
  if (!prompt) {
    return res.status(400).json({ ok: false, message: 'prompt가 필요합니다.' });
  }

  const parts = [{ text: String(prompt) }];
  if (inlineData?.data && inlineData?.mimeType) {
    parts.push({ inline_data: { mime_type: inlineData.mimeType, data: inlineData.data } });
  }

  const payload = {
    contents: [{ parts }],
    generationConfig: { temperature: 0.2 },
  };
  if (useGoogleSearch) {
    payload.tools = [{ google_search: {} }];
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return res.status(502).json({ ok: false, message: `Gemini API 오류 (${resp.status}): ${errText.slice(0, 160)}` });
    }
    const data = await resp.json();
    const text =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('\n') || '';
    return res.status(200).json({ ok: true, text });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const message = isTimeout
      ? 'Gemini 분석 시간이 초과되었습니다. PDF 페이지가 많다면 핵심 페이지만 캡처해 다시 시도해 주세요.'
      : `Gemini 호출 실패: ${err.message}`;
    return res.status(502).json({ ok: false, message });
  }
}
