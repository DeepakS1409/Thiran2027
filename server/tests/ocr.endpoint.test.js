const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');

function postJson(baseUrl, reqPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      `${baseUrl}${reqPath}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { raw };
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function run() {
  const origAdminsFindOne = dal.admins.findOne;
  const origFetch = globalThis.fetch;
  const origApiKey = process.env.GEMINI_API_KEY;
  const origModel = process.env.GEMINI_MODEL;

  try {
    dal.admins.findOne = async ({ email }) => {
      if (email === 'volunteer@sece.ac.in') {
        return { _id: 'staff_1', email, name: 'Staff', role: 'STAFF', isActive: true };
      }
      return null;
    };

    const ocrRoutes = require('../routes/ocr');
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/ocr', ocrRoutes);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const staffToken = jwt.sign({ id: 'staff_1', email: 'volunteer@sece.ac.in', role: 'STAFF' }, JWT_SECRET);
    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    try {
      // 1. Auth required
      const unauth = await postJson(baseUrl, '/api/ocr/handwriting', { fields: [] });
      assert.strictEqual(unauth.status, 401);

      // 2. Empty fields validation
      const badReq = await postJson(baseUrl, '/api/ocr/handwriting', { fields: [] }, staffToken);
      assert.strictEqual(badReq.status, 400);

      // 3. Missing GEMINI_API_KEY returns non-blocking fallback
      delete process.env.GEMINI_API_KEY;
      const noKeyRes = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(noKeyRes.status, 200);
      assert.strictEqual(noKeyRes.body.ok, false);
      assert.strictEqual(noKeyRes.body.fallback, true);
      assert.strictEqual(noKeyRes.body.quotaExhausted, false);

      // 4. Gemini 429 quota exhausted returns quotaExhausted: true + errorType: 'quota_exhausted'
      process.env.GEMINI_API_KEY = 'fake-test-key';
      globalThis.fetch = async () => ({
        status: 429,
        ok: false,
        json: async () => ({ error: { message: 'Resource has been exhausted' } }),
      });
      const quotaRes = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(quotaRes.status, 200);
      assert.strictEqual(quotaRes.body.ok, false);
      assert.strictEqual(quotaRes.body.fallback, true);
      assert.strictEqual(quotaRes.body.quotaExhausted, true);
      assert.strictEqual(quotaRes.body.errorType, 'quota_exhausted');
      assert.strictEqual(quotaRes.body.cooldownSeconds, 120);

      // 4b. Gemini 503 service unavailable returns service_unavailable (not quotaExhausted)
      globalThis.fetch = async () => ({
        status: 503,
        ok: false,
        json: async () => ({ error: { message: 'Model overloaded' } }),
      });
      const res503 = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(res503.body.fallback, true);
      assert.strictEqual(res503.body.quotaExhausted, false);
      assert.strictEqual(res503.body.errorType, 'service_unavailable');

      // 4c. Gemini 404 model not found returns model_not_found (never quota_exhausted)
      globalThis.fetch = async () => ({
        status: 404,
        ok: false,
        json: async () => ({ error: { message: 'Model not found' } }),
      });
      const res404 = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(res404.body.fallback, true);
      assert.strictEqual(res404.body.quotaExhausted, false);
      assert.strictEqual(res404.body.errorType, 'model_not_found');

      // 4d. Network failure returns network_error
      globalThis.fetch = async () => {
        throw new Error('ECONNRESET');
      };
      const netRes = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(netRes.body.fallback, true);
      assert.strictEqual(netRes.body.quotaExhausted, false);
      assert.strictEqual(netRes.body.errorType, 'network_error');

      // 5. Successful Gemini structured JSON response using default gemini-3.5-flash-lite
      globalThis.fetch = async (url, opts) => {
        assert.ok(url.includes('gemini-3.5-flash-lite:generateContent'));
        assert.strictEqual(opts.headers['x-goog-api-key'], 'fake-test-key');
        return {
          status: 200,
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        fields: {
                          participantName: { value: 'Deepak S', confidence: 93 },
                          registerNumber: { value: '01', confidence: 96 },
                          college: { value: 'SECE', confidence: 92 },
                          department: { value: 'IT', confidence: 91 },
                          mobileNumber: { value: '9876543210', confidence: 94 },
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      };

      const okRes = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        {
          fields: [
            { key: 'participantName', label: 'Participant Name', imageBase64: samplePng },
            { key: 'registerNumber', label: 'Register No', imageBase64: samplePng },
            { key: 'college', label: 'College Name', imageBase64: samplePng },
            { key: 'department', label: 'Department', imageBase64: samplePng },
            { key: 'mobileNumber', label: 'Mobile No', imageBase64: samplePng },
          ],
        },
        staffToken
      );
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.body.ok, true);
      assert.strictEqual(okRes.body.model, 'gemini-3.5-flash-lite');
      assert.strictEqual(okRes.body.fields.participantName.value, 'Deepak S');
      assert.strictEqual(okRes.body.fields.registerNumber.value, '01');
      assert.strictEqual(okRes.body.fields.college.value, 'SECE');
      assert.strictEqual(okRes.body.fields.department.value, 'IT');
      assert.strictEqual(okRes.body.fields.mobileNumber.value, '9876543210');
      assert.strictEqual(okRes.body.fields.mobileNumber.confidence, 94);
      assert.strictEqual(JSON.stringify(okRes.body).includes('fake-test-key'), false);

      // 6. 404/403 on primary model triggers v1beta/models lookup & automatic retry
      globalThis.fetch = async (url) => {
        if (url.endsWith('/v1beta/models')) {
          return {
            status: 200,
            ok: true,
            json: async () => ({
              models: [
                { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
              ],
            }),
          };
        }
        if (url.includes('gemini-3.5-flash-lite:generateContent')) {
          return {
            status: 404,
            ok: false,
            json: async () => ({ error: { message: 'Model not found in region' } }),
          };
        }
        return {
          status: 200,
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        fields: { participantName: { value: 'Deepak S', confidence: 95 } },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      };
      const retry404Res = await postJson(
        baseUrl,
        '/api/ocr/handwriting',
        { fields: [{ key: 'participantName', label: 'Participant Name', imageBase64: samplePng }] },
        staffToken
      );
      assert.strictEqual(retry404Res.status, 200);
      assert.strictEqual(retry404Res.body.ok, true);
      assert.strictEqual(retry404Res.body.model, 'gemini-2.5-flash-lite');
      assert.strictEqual(retry404Res.body.fields.participantName.value, 'Deepak S');
    } finally {
      server.close();
    }

    console.log('✓ Gemini Region A endpoint auth, 429 quota fallback, and structured JSON verified');
  } finally {
    dal.admins.findOne = origAdminsFindOne;
    globalThis.fetch = origFetch;
    if (origApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origApiKey;
    if (origModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = origModel;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
