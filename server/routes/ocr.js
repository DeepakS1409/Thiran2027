const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite';
const MAX_FIELDS = 10;
const MAX_IMAGE_CHARS = 700_000;

function extractBase64Parts(dataUrlOrBase64) {
  const raw = String(dataUrlOrBase64 || '').trim();
  const match = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (match) {
    return {
      mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
      data: match[2],
    };
  }
  if (/^[A-Za-z0-9+/=]+$/.test(raw)) {
    return { mimeType: 'image/png', data: raw };
  }
  return null;
}

/**
 * POST /api/ocr/handwriting
 * Recognizes handwritten Region A participant-detail crops using Gemini API Free Tier.
 * Returns { ok: false, fallback: true, quotaExhausted, reason } on missing key, 429 quota, or network error
 * so the client automatically falls back to free offline Tesseract.js + roster matching without blocking.
 */
router.post('/handwriting', requireAuth, requireRole('SUPER_ADMIN', 'STAFF'), async (req, res) => {
  try {
    const { fields } = req.body || {};
    if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_FIELDS) {
      return res.status(400).json({ error: `fields must be a non-empty array of at most ${MAX_FIELDS} cropped field images.` });
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return res.json({
        ok: false,
        fallback: true,
        quotaExhausted: false,
        reason: 'GEMINI_API_KEY is not configured on the server. Using free offline OCR.',
      });
    }

    const parts = [];
    const fieldOrder = [];
    for (const f of fields) {
      const key = String(f?.key || '').trim();
      const label = String(f?.label || key).trim();
      if (!key || !f?.imageBase64 || String(f.imageBase64).length > MAX_IMAGE_CHARS) {
        return res.status(400).json({ error: 'Invalid or oversized cropped field payload.' });
      }
      const parsed = extractBase64Parts(f.imageBase64);
      if (!parsed) {
        return res.status(400).json({ error: `Invalid image format for field "${key}".` });
      }
      fieldOrder.push({ key, label });
      parts.push({ text: `Field key="${key}" (${label}):` });
      parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
    }

    const prompt = [
      'You are reading cropped handwritten participant-detail fields from a competition answer sheet.',
      'Each image is ONLY the write-in box for the specified field key.',
      'Read ONLY the handwritten text entered by the participant.',
      'Ignore any printed labels, colons, headings, or horizontal underlines.',
      'If a box is blank or unreadable, return empty string "" with confidence 0.',
      'Never invent or guess missing characters.',
      `Return ONLY valid JSON matching: {"fields": { "<key>": { "value": string, "confidence": number (0-100) } }} for keys: ${fieldOrder.map((f) => f.key).join(', ')}.`,
    ].join(' ');

    const model = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    let apiRes;
    try {
      apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }, ...parts] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (apiRes.status === 429) {
      return res.json({
        ok: false,
        fallback: true,
        quotaExhausted: true,
        reason: 'Gemini free-tier quota exhausted (429). Automatically switched to free offline OCR.',
      });
    }

    if (!apiRes.ok) {
      return res.json({
        ok: false,
        fallback: true,
        quotaExhausted: false,
        reason: `Gemini API unavailable (HTTP ${apiRes.status}). Automatically switched to free offline OCR.`,
      });
    }

    const payload = await apiRes.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    let parsedJson = null;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedJson = JSON.parse(jsonMatch[0]);
      }
    }

    if (!parsedJson || typeof parsedJson !== 'object' || !parsedJson.fields) {
      return res.json({
        ok: false,
        fallback: true,
        quotaExhausted: false,
        reason: 'Gemini response could not be parsed. Automatically switched to free offline OCR.',
      });
    }

    const normalizedFields = {};
    for (const { key } of fieldOrder) {
      const entry = parsedJson.fields[key] || {};
      normalizedFields[key] = {
        value: typeof entry.value === 'string' ? entry.value.trim() : '',
        confidence: Number.isFinite(Number(entry.confidence))
          ? Math.max(0, Math.min(100, Math.round(Number(entry.confidence))))
          : 0,
      };
    }

    return res.json({
      ok: true,
      fallback: false,
      model,
      fields: normalizedFields,
    });
  } catch (err) {
    return res.json({
      ok: false,
      fallback: true,
      quotaExhausted: false,
      reason:
        err?.name === 'AbortError'
          ? 'Gemini API request timed out. Automatically switched to free offline OCR.'
          : 'Gemini API request failed. Automatically switched to free offline OCR.',
    });
  }
});

module.exports = router;
