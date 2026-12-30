import assert from 'node:assert/strict';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';

// Mock DOM/Canvas for Node evaluation of digitCnn.js & ocrProcessor.js
function makeMockCanvas(width = 720, height = 720) {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return {
    width,
    height,
    _data: data,
    getContext() {
      const self = this;
      return {
        fillStyle: '#ffffff',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        fillRect(fx = 0, fy = 0, fw = self.width, fh = self.height) {
          const isBlack = String(this.fillStyle).toLowerCase() === '#000000';
          const v = isBlack ? 0 : 255;
          for (let y = Math.max(0, fy); y < Math.min(self.height, fy + fh); y++) {
            for (let x = Math.max(0, fx); x < Math.min(self.width, fx + fw); x++) {
              const idx = (y * self.width + x) * 4;
              self._data[idx] = v;
              self._data[idx + 1] = v;
              self._data[idx + 2] = v;
              self._data[idx + 3] = 255;
            }
          }
        },
        drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh) {
          if (!src?._data) return;
          for (let y = 0; y < dh; y++) {
            const srcY = Math.min(src.height - 1, Math.max(0, Math.floor(sy + (y / dh) * sh)));
            for (let x = 0; x < dw; x++) {
              const srcX = Math.min(src.width - 1, Math.max(0, Math.floor(sx + (x / dw) * sw)));
              const sIdx = (srcY * src.width + srcX) * 4;
              const dIdx = ((dy + y) * self.width + (dx + x)) * 4;
              if (dIdx >= 0 && dIdx + 3 < self._data.length) {
                self._data[dIdx] = src._data[sIdx];
                self._data[dIdx + 1] = src._data[sIdx + 1];
                self._data[dIdx + 2] = src._data[sIdx + 2];
                self._data[dIdx + 3] = src._data[sIdx + 3];
              }
            }
          }
        },
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(imgData) {
          self._data = imgData.data;
        },
        getImageData(sx, sy, sw, sh) {
          const out = new Uint8ClampedArray(sw * sh * 4);
          for (let y = 0; y < sh; y++) {
            for (let x = 0; x < sw; x++) {
              const sIdx = ((sy + y) * self.width + (sx + x)) * 4;
              const dIdx = (y * sw + x) * 4;
              out[dIdx] = self._data[sIdx] ?? 255;
              out[dIdx + 1] = self._data[sIdx + 1] ?? 255;
              out[dIdx + 2] = self._data[sIdx + 2] ?? 255;
              out[dIdx + 3] = self._data[sIdx + 3] ?? 255;
            }
          }
          return { width: sw, height: sh, data: out };
        },
      };
    },
  };
}

globalThis.document = {
  createElement(tag) {
    if (tag === 'canvas') return makeMockCanvas(100, 100);
    return {};
  },
};

const { prepareCellTensor28x28, classifyDigitCNN } = await import('../src/utils/digitCnn.js');
const modelBytes = fs.readFileSync(new URL('../public/models/mnist-12.onnx', import.meta.url));

function drawSegment(canvas, x0, y0, x1, y1, radius = 3, shade = 20) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  for (let i = 0; i <= steps; i++) {
    const cx = x0 + ((x1 - x0) * i) / steps;
    const cy = y0 + ((y1 - y0) * i) / steps;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) {
          const px = Math.round(cx + dx);
          const py = Math.round(cy + dy);
          if (px >= 0 && px < canvas.width && py >= 0 && py < canvas.height) {
            const idx = (py * canvas.width + px) * 4;
            canvas._data[idx] = shade;
            canvas._data[idx + 1] = shade;
            canvas._data[idx + 2] = shade;
          }
        }
      }
    }
  }
}

function drawSyntheticDigit(canvas, ox, oy, digit, { tilt = 0, radius = 3, shade = 20 } = {}) {
  const pt = (nx, ny) => {
    const x = nx - 40;
    const y = ny - 40;
    return [ox + 40 + x + y * tilt, oy + 40 + y];
  };
  const seg = (a, b) => {
    const [x0, y0] = pt(a[0], a[1]);
    const [x1, y1] = pt(b[0], b[1]);
    drawSegment(canvas, x0, y0, x1, y1, radius, shade);
  };

  if (digit === 1) {
    seg([40, 18], [40, 62]);
  } else if (digit === 2) {
    seg([24, 24], [38, 18]);
    seg([38, 18], [54, 26]);
    seg([54, 26], [24, 60]);
    seg([24, 60], [56, 60]);
  } else if (digit === 3) {
    seg([24, 20], [52, 20]);
    seg([52, 20], [36, 38]);
    seg([36, 38], [54, 48]);
    seg([54, 48], [44, 60]);
    seg([44, 60], [24, 58]);
  } else if (digit === 4) {
    seg([26, 18], [26, 42]);
    seg([26, 42], [56, 42]);
    seg([48, 18], [48, 62]);
  } else if (digit === 5) {
    seg([54, 20], [26, 20]);
    seg([26, 20], [26, 38]);
    seg([26, 38], [52, 42]);
    seg([52, 42], [50, 58]);
    seg([50, 58], [24, 58]);
  } else if (digit === 6) {
    seg([48, 18], [26, 34]);
    seg([26, 34], [26, 56]);
    seg([26, 56], [52, 56]);
    seg([52, 56], [52, 40]);
    seg([52, 40], [26, 40]);
  } else if (digit === 7) {
    seg([22, 20], [56, 20]);
    seg([56, 20], [34, 62]);
  } else if (digit === 8) {
    seg([28, 20], [52, 20]);
    seg([52, 20], [28, 40]);
    seg([28, 40], [52, 40]);
    seg([52, 40], [52, 60]);
    seg([52, 60], [28, 60]);
    seg([28, 60], [28, 40]);
    seg([28, 20], [52, 40]);
  } else if (digit === 9) {
    seg([52, 20], [28, 20]);
    seg([28, 20], [28, 38]);
    seg([28, 38], [52, 38]);
    seg([52, 20], [52, 62]);
  }
}

const variants = [
  { name: 'standard', tilt: 0, radius: 3, shade: 20 },
  { name: 'tilted_pos', tilt: 0.14, radius: 3, shade: 20 },
  { name: 'tilted_neg', tilt: -0.14, radius: 3, shade: 20 },
  { name: 'light_pen', tilt: 0, radius: 2.5, shade: 115 },
  { name: 'thick_dark', tilt: 0, radius: 4, shade: 10 },
];

let totalSamples = 0;
let correct = 0;
let incorrect = 0;
let flaggedUncertainOnWrong = 0;
let highConfWrong = 0;
const perDigit = {};
const tStart = performance.now();

for (let d = 1; d <= 9; d++) {
  perDigit[d] = { total: 0, correct: 0, preds: [] };
  for (const v of variants) {
    const c = makeMockCanvas(80, 80);
    c.getContext().fillRect(0, 0, 80, 80);
    drawSyntheticDigit(c, 0, 0, d, v);
    const prep = prepareCellTensor28x28(c, 0, 0, 80, 80);
    totalSamples++;
    perDigit[d].total++;
    if (prep.status !== 'digit') {
      incorrect++;
      flaggedUncertainOnWrong++;
      perDigit[d].preds.push(`${v.name}:${prep.status}`);
      continue;
    }
    const res = await classifyDigitCNN(prep.tensor, modelBytes);
    perDigit[d].preds.push(`${v.name}:${res.digit}(${res.confidence}%)`);
    if (res.digit === d) {
      correct++;
      perDigit[d].correct++;
    } else {
      incorrect++;
      if (res.confidence < 70) flaggedUncertainOnWrong++;
      else highConfWrong++;
    }
  }
}

const elapsedMs = Math.round(performance.now() - tStart);

// Empty & smudge checks
let emptyCorrect = 0;
for (let i = 0; i < 10; i++) {
  const c = makeMockCanvas(80, 80);
  const prep = prepareCellTensor28x28(c, 0, 0, 80, 80);
  if (prep.status === 'empty') emptyCorrect++;
}

const smudge = makeMockCanvas(80, 80);
for (let y = 5; y < 75; y++) {
  for (let x = 5; x < 75; x++) {
    const idx = (y * 80 + x) * 4;
    smudge._data[idx] = 15;
    smudge._data[idx + 1] = 15;
    smudge._data[idx + 2] = 15;
  }
}
const smudgePrep = prepareCellTensor28x28(smudge, 0, 0, 80, 80);

// 81-cell coordinate mapping check
const fullGrid = makeMockCanvas(720, 720);
const lines = Array.from({ length: 10 }, (_, k) => Math.round((k * 719) / 9));
for (let r = 0; r < 9; r++) {
  for (let c = 0; c < 9; c++) {
    const d = ((r + c) % 9) + 1;
    drawSyntheticDigit(fullGrid, lines[c], lines[r], d, { tilt: 0, radius: 3, shade: 20 });
  }
}
let mapped81 = 0;
for (let r = 0; r < 9; r++) {
  for (let c = 0; c < 9; c++) {
    const prep = prepareCellTensor28x28(fullGrid, lines[c], lines[r], lines[c + 1], lines[r + 1]);
    if (prep.status === 'digit') mapped81++;
  }
}

console.log(JSON.stringify({
  syntheticCnnAudit: {
    totalSamples,
    correct,
    incorrect,
    flaggedUncertainOnWrong,
    highConfWrong,
    elapsedMs,
    avgMsPerCell: +(elapsedMs / totalSamples).toFixed(2),
    emptyCorrect,
    smudgeStatus: smudgePrep.status,
    mapped81Cells: mapped81,
    perDigit,
  },
}, null, 2));
