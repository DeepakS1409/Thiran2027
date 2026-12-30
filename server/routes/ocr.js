const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'];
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

async function listAvailableGenerateModels(apiKey) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiGenerateContent({ apiKey, model, prompt, parts }) {
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const apiRes = await fetch(endpoint, {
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

    const bodyJson = typeof apiRes.json === 'function' ? await apiRes.json().catch(() => null) : null;
    return { status: apiRes.status, ok: apiRes.ok, bodyJson, model: cleanModel };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * GET /api/ocr/status
 * Checks whether GEMINI_API_KEY is configured and lists available v1beta generateContent models.
 */
router.get('/status', requireAuth, requireRole('SUPER_ADMIN', 'STAFF'), async (_req, res) => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const configuredModel = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODELS[0]).replace(/^models\//, '').trim();
  if (!apiKey) {
    return res.json({
      geminiConfigured: false,
      configuredModel,
      availableModels: [],
      mode: 'offline-only',
    });
  }
  const availableModels = await listAvailableGenerateModels(apiKey);
  return res.json({
    geminiConfigured: true,
    configuredModel,
    configuredModelAvailable: availableModels.length === 0 ? null : availableModels.includes(configuredModel),
    availableModels: availableModels.slice(0, 15),
    mode: 'hybrid',
  });
});

/**
 * POST /api/ocr/handwriting
 * Recognizes handwritten Region A participant-detail crops using Gemini API Free Tier.
 * Automatically tries verified v1beta models if the primary model returns 404,
 * and returns { ok: false, fallback: true, quotaExhausted, reason } on missing key, 429 quota, or network error.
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
      'For registerNumber, preserve every digit and letter in exact left-to-right order (including leading zeros; distinguish 0/O, 1/7, 2/Z, 5/S, 6/G, 8/B carefully).',
      'For mobileNumber, extract the exact handwritten 10-digit mobile number without guessing, correcting, or inventing digits.',
      'For college and department, preserve short abbreviations verbatim (such as SECE, IT, CSE, ECE).',
      'If a box is blank or unreadable, return empty string "" with confidence 0.',
      'Never invent or guess missing characters.',
      `Return ONLY valid JSON matching: {"fields": { "<key>": { "value": string, "confidence": integer 0-100 } }} for keys: ${fieldOrder.map((f) => f.key).join(', ')}.`,
    ].join(' ');

    const primaryModel = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODELS[0]).replace(/^models\//, '').trim();
    const candidates = [primaryModel, ...DEFAULT_GEMINI_MODELS.filter((m) => m !== primaryModel)];

    let attempt = await callGeminiGenerateContent({ apiKey, model: candidates[0], prompt, parts });

    // If primary model returns 404 or is unavailable (e.g. 400/403/404), query official v1beta/models list & retry
    if (attempt.status === 404 || attempt.status === 400 || attempt.status === 403) {
      const officialModels = await listAvailableGenerateModels(apiKey);
      const retryCandidate =
        officialModels.find((m) => candidates.includes(m) && m !== attempt.model) ||
        officialModels.find((m) => m.includes('flash-lite') && m !== attempt.model) ||
        officialModels.find((m) => m.includes('flash') && m !== attempt.model) ||
        candidates.find((m) => m !== attempt.model);

      if (retryCandidate) {
        attempt = await callGeminiGenerateContent({ apiKey, model: retryCandidate, prompt, parts });
      }
    }

    if (attempt.status === 429) {
      const apiErrMsg = attempt.bodyJson?.error?.message || 'Quota exceeded';
      return res.json({
        ok: false,
        fallback: true,
        errorType: 'quota_exhausted',
        quotaExhausted: true,
        cooldownSeconds: 120,
        reason: `Gemini free-tier quota exhausted (429: ${apiErrMsg}). Switched to Tesseract Fallback.`,
      });
    }

    if (attempt.status === 404) {
      const apiErrMsg = attempt.bodyJson?.error?.message || 'Model not found';
      return res.json({
        ok: false,
        fallback: true,
        errorType: 'model_not_found',
        quotaExhausted: false,
        cooldownSeconds: 0,
        reason: `Gemini model configuration error (404 on ${attempt.model}): ${apiErrMsg}. Switched to Tesseract Fallback.`,
      });
    }

    if (attempt.status === 503) {
      const apiErrMsg = attempt.bodyJson?.error?.message || 'Service unavailable';
      return res.json({
        ok: false,
        fallback: true,
        errorType: 'service_unavailable',
        quotaExhausted: false,
        cooldownSeconds: 45,
        reason: `Gemini service temporarily unavailable (503: ${apiErrMsg}). Switched to Tesseract Fallback.`,
      });
    }

    if (!attempt.ok) {
      const apiErrMsg = attempt.bodyJson?.error?.message || `HTTP ${attempt.status}`;
      const isQuotaText = /quota|resource_exhausted|rate limit/i.test(apiErrMsg);
      return res.json({
        ok: false,
        fallback: true,
        errorType: isQuotaText ? 'quota_exhausted' : 'api_error',
        quotaExhausted: isQuotaText,
        cooldownSeconds: isQuotaText ? 120 : 30,
        reason: `Gemini API (${attempt.model}) error: ${apiErrMsg}. Switched to Tesseract Fallback.`,
      });
    }

    const payload = attempt.bodyJson;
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
      const rawConf = Number(entry.confidence);
      const scaledConf =
        Number.isFinite(rawConf)
          ? rawConf > 0 && rawConf <= 1
            ? Math.round(rawConf * 100)
            : Math.max(0, Math.min(100, Math.round(rawConf)))
          : 0;
      normalizedFields[key] = {
        value: typeof entry.value === 'string' ? entry.value.trim() : '',
        confidence: scaledConf,
      };
    }

    return res.json({
      ok: true,
      fallback: false,
      model: attempt.model,
      fields: normalizedFields,
      rawResponseText: text.slice(0, 1000),
    });
  } catch (err) {
    return res.json({
      ok: false,
      fallback: true,
      errorType: err?.name === 'AbortError' ? 'timeout' : 'network_error',
      quotaExhausted: false,
      cooldownSeconds: 30,
      reason:
        err?.name === 'AbortError'
          ? 'Gemini API request timed out. Switched to Tesseract Fallback.'
          : 'Gemini network error. Switched to Tesseract Fallback.',
    });
  }
});

module.exports = router;
