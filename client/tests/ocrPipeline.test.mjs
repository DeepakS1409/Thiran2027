import assert from 'node:assert/strict';

// Minimal mock DOM & Canvas for testing prepareCellForOCR & analyzeAnswerSheet in Node
function makeMockCanvas(width = 720, height = 720, pixelFn = null) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const v = pixelFn ? pixelFn(x, y, width, height) : 255;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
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
        fillRect() {},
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

const { prepareCellForOCR } = await import('../src/utils/ocrProcessor.js');

// 1. Test 81 cells: thin '1'-like vertical stroke in (r=0,c=0), thick block in (r=4,c=5), smudge in (r=8,c=8), empty elsewhere
const rectCanvas = makeMockCanvas(720, 720, (x, y) => {
  // Cell (0,0): x in [0..80], y in [0..80] -> thin 3px vertical stroke in center (inkRatio ~0.014, previously dropped by 0.018!)
  if (x >= 38 && x <= 40 && y >= 22 && y <= 58) return 20;
  // Cell (4,5): col 5 [400..480], row 4 [320..400] -> thick stroke
  if (x >= 425 && x <= 455 && y >= 340 && y <= 380) return 15;
  // Cell (8,8): col 8 [640..720], row 8 [640..720] -> solid smudge (>=70% dark)
  if (x >= 645 && x <= 715 && y >= 645 && y <= 715) return 10;
  return 250;
});

const lines = Array.from({ length: 10 }, (_, k) => Math.round((k * 719) / 9));

let digitCount = 0;
let emptyCount = 0;
let uncertainCount = 0;

for (let r = 0; r < 9; r++) {
  for (let c = 0; c < 9; c++) {
    const res = prepareCellForOCR(rectCanvas, lines[c], lines[r], lines[c + 1], lines[r + 1]);
    if (r === 0 && c === 0) {
      assert.equal(res.status, 'digit', 'Thin vertical stroke cell (0,0) must be detected as digit, not empty');
      assert.equal(res.cellCanvas.width, 128);
      assert.equal(res.cellCanvas.height, 128);
      digitCount++;
    } else if (r === 4 && c === 5) {
      assert.equal(res.status, 'digit', 'Thick stroke cell (4,5) must be detected as digit');
      digitCount++;
    } else if (r === 8 && c === 8) {
      assert.equal(res.status, 'uncertain', 'Smudged cell (8,8) must be flagged uncertain');
      uncertainCount++;
    } else {
      assert.equal(res.status, 'empty', `Cell (${r},${c}) should be empty`);
      emptyCount++;
    }
  }
}

assert.equal(digitCount, 2);
assert.equal(uncertainCount, 1);
assert.equal(emptyCount, 78);

console.log('✓ 81-cell extraction, thin stroke preservation, smudge detection, and empty-cell filtering verified');
