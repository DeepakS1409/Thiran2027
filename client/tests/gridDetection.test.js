import assert from 'assert';
import {
  toGrayscale,
  gaussianBlur3x3,
  adaptiveThreshold,
  estimateSkewAngle,
  detectPaperBoundary,
  warpPerspective,
  detectAndRectifySudokuGrid,
} from '../src/utils/cvProcessor.js';

/**
 * Minimal pure-JS Canvas mock supporting 2D pixel buffer operations needed by cvProcessor.
 */
function createBufferCanvas(w = 720, h = 720, fill = 255) {
  let curW = w;
  let curH = h;
  let data = new Uint8ClampedArray(curW * curH * 4);
  for (let i = 0; i < curW * curH; i++) {
    data[i * 4] = fill;
    data[i * 4 + 1] = fill;
    data[i * 4 + 2] = fill;
    data[i * 4 + 3] = 255;
  }
  const obj = {
    get width() {
      return curW;
    },
    set width(nw) {
      curW = nw;
      data = new Uint8ClampedArray(curW * curH * 4);
      obj._data = data;
    },
    get height() {
      return curH;
    },
    set height(nh) {
      curH = nh;
      data = new Uint8ClampedArray(curW * curH * 4);
      obj._data = data;
    },
    _data: data,
    getContext() {
      return {
        getImageData: (sx, sy, sw, sh) => {
          const out = new Uint8ClampedArray(sw * sh * 4);
          for (let y = 0; y < sh; y++) {
            for (let x = 0; x < sw; x++) {
              const rx = sx + x;
              const ry = sy + y;
              const di = (y * sw + x) * 4;
              if (rx >= 0 && rx < curW && ry >= 0 && ry < curH) {
                const si = (ry * curW + rx) * 4;
                out[di] = data[si];
                out[di + 1] = data[si + 1];
                out[di + 2] = data[si + 2];
                out[di + 3] = 255;
              } else {
                out[di] = out[di + 1] = out[di + 2] = out[di + 3] = 255;
              }
            }
          }
          return { data: out };
        },
        createImageData: (sw, sh) => ({ data: new Uint8ClampedArray(sw * sh * 4) }),
        putImageData: (img) => {
          for (let i = 0; i < img.data.length && i < data.length; i++) {
            data[i] = img.data[i];
          }
        },
      };
    },
  };
  return obj;
}

// Mock document.createElement('canvas') for warpPerspective in Node
globalThis.document = {
  createElement: () => createBufferCanvas(720, 720, 255),
};

function drawRect(buf, w, h, x0, y0, x1, y1, val = 20) {
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
      const i = (y * w + x) * 4;
      buf[i] = buf[i + 1] = buf[i + 2] = val;
    }
  }
}

function buildSyntheticA4Sheet({ shadow = false, tiltDeg = 0, faintInnerLines = false } = {}) {
  const W = 700;
  const H = 990;
  const canvas = createBufferCanvas(W, H, 248);
  const buf = canvas._data;

  // Distractor: Participant Details Box at y = 0.168..0.269
  drawRect(buf, W, H, 50, 166, 650, 168, 25);
  drawRect(buf, W, H, 50, 266, 650, 268, 25);
  drawRect(buf, W, H, 50, 166, 52, 268, 25);
  drawRect(buf, W, H, 648, 166, 650, 268, 25);

  // Actual 9x9 Sudoku grid at x = 110..560 (450px), y = 296..746 (450px) -> 50px per cell
  const gx = 110;
  const gy = 296;
  const gSize = 450;
  const cell = 50;

  for (let k = 0; k <= 9; k++) {
    const isBox = k % 3 === 0;
    const thick = isBox ? 3 : 1;
    const lineColor = isBox ? 15 : faintInnerLines ? 135 : 25;
    const posY = gy + k * cell;
    const posX = gx + k * cell;
    drawRect(buf, W, H, gx, posY - Math.floor(thick / 2), gx + gSize, posY + Math.floor(thick / 2), lineColor);
    drawRect(buf, W, H, posX - Math.floor(thick / 2), gy, posX + Math.floor(thick / 2), gy + gSize, lineColor);
  }

  // Place ink marks in specific cells across all 9 rows & 9 cols (diagonal + off-diagonal)
  const marked = Array.from({ length: 9 }, () => Array(9).fill(false));
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (r === c || (r + c) % 3 === 0) {
        marked[r][c] = true;
        const cx = gx + c * cell + 16;
        const cy = gy + r * cell + 14;
        drawRect(buf, W, H, cx, cy, cx + 16, cy + 22, 20);
      }
    }
  }

  // Optional uneven shadow across left half
  if (shadow) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < W * 0.52) {
          const i = (y * W + x) * 4;
          buf[i] = Math.max(0, buf[i] - 95);
          buf[i + 1] = Math.max(0, buf[i + 1] - 95);
          buf[i + 2] = Math.max(0, buf[i + 2] - 95);
        }
      }
    }
  }

  // Optional clockwise tilt
  if (tiltDeg !== 0) {
    const rot = createBufferCanvas(W, H, 248);
    const rad = (tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const sx = Math.round((x - W / 2) * cos + (y - H / 2) * sin + W / 2);
        const sy = Math.round(-(x - W / 2) * sin + (y - H / 2) * cos + H / 2);
        if (sx >= 0 && sx < W && sy >= 0 && sy < H) {
          const si = (sy * W + sx) * 4;
          const di = (y * W + x) * 4;
          rot._data[di] = buf[si];
          rot._data[di + 1] = buf[si + 1];
          rot._data[di + 2] = buf[si + 2];
        }
      }
    }
    return { canvas: rot, W, H, marked };
  }

  return { canvas, W, H, marked };
}

function measureRectifiedCellInk(rectCanvas, x0, y0, x1, y1) {
  const padX = Math.round((x1 - x0) * 0.16);
  const padY = Math.round((y1 - y0) * 0.16);
  let dark = 0;
  let total = 0;
  const buf = rectCanvas._data;
  for (let y = y0 + padY; y < y1 - padY; y++) {
    for (let x = x0 + padX; x < x1 - padX; x++) {
      const i = (y * rectCanvas.width + x) * 4;
      if (buf[i] < 135) dark++;
      total++;
    }
  }
  return dark / Math.max(1, total);
}

// 1. Test upright sheet with Participant Details Box distractor -> must lock onto Sudoku grid, NOT details box
{
  const { canvas, W, H, marked } = buildSyntheticA4Sheet();
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, 'Upright grid must validate');
  assert.ok(res.gridBox.y > 0.28, `Grid top (${res.gridBox.y.toFixed(3)}) must ignore Participant Details Box at 0.268`);

  let matchedCells = 0;
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const ink = measureRectifiedCellInk(
        res.rectifiedGridCanvas,
        res.vLines[c],
        res.hLines[r],
        res.vLines[c + 1],
        res.hLines[r + 1]
      );
      const hasMark = ink > 0.03;
      assert.strictEqual(hasMark, marked[r][c], `Cell (${r},${c}) mismatch: got ${hasMark}, expected ${marked[r][c]}`);
      matchedCells++;
    }
  }
  assert.strictEqual(matchedCells, 81);
  console.log('✓ Upright A4 sheet: ignored details box, locked 10×10 lines, 81/81 cell positions exact');
}

// 2. Test shadowed / unevenly illuminated sheet
{
  const { canvas, W, H, marked } = buildSyntheticA4Sheet({ shadow: true });
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, 'Shadowed grid must still validate');
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const ink = measureRectifiedCellInk(
        res.rectifiedGridCanvas,
        res.vLines[c],
        res.hLines[r],
        res.vLines[c + 1],
        res.hLines[r + 1]
      );
      assert.strictEqual(ink > 0.03, marked[r][c], `Shadowed cell (${r},${c}) mismatch`);
    }
  }
  console.log('✓ Unevenly shadowed A4 sheet: adaptive thresholding + 81/81 cell positions exact');
}

// 3. Test rotated/tilted sheet (+4.5 deg) -> skew detection must detect positive clockwise tilt
{
  const { canvas, W, H } = buildSyntheticA4Sheet({ tiltDeg: 4.5 });
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H);
  const skew = estimateSkewAngle(bin, W, H);
  assert.ok(skew >= 3.5 && skew <= 5.5, `Expected skew ~+4.5°, got ${skew}°`);
  console.log(`✓ Tilted A4 sheet (+4.5°): estimateSkewAngle detected ${skew}° (negated on correction)`);
}

// 4. Test blank/unaligned sheet -> must reject with valid: false
{
  const blank = createBufferCanvas(700, 990, 250);
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(blank._data, 700, 990), 700, 990), 700, 990);
  const res = detectAndRectifySudokuGrid(blank, bin, 700, 990);
  assert.strictEqual(res.valid, false, 'Blank/unaligned sheet must be rejected');
  console.log('✓ Unaligned/missing grid rejected cleanly (valid: false)');
}

// 5. Test A4 sheet with faint grey (rgb 135) 1px inner lines (matching PrintPapersPage.jsx)
{
  const { canvas, W, H, marked } = buildSyntheticA4Sheet({ faintInnerLines: true });
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H, 0.10);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, `Faint inner-line A4 sheet must lock cleanly: ${res.reason}`);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const ink = measureRectifiedCellInk(
        res.rectifiedGridCanvas,
        res.vLines[c],
        res.hLines[r],
        res.vLines[c + 1],
        res.hLines[r + 1]
      );
      assert.strictEqual(ink > 0.03, marked[r][c], `Faint-line cell (${r},${c}) mismatch`);
    }
  }
  console.log('✓ Faint grey 1px inner-line A4 sheet locked & mapped 81/81 cells accurately');
}

// 6. Test A4 sheet inside an oversized outer page/UI frame (reproduces screenshot bug)
{
  const { canvas, W, H, marked } = buildSyntheticA4Sheet({ faintInnerLines: true });
  // Draw an oversized outer page/UI rectangle around the entire sheet
  drawRect(canvas._data, W, H, 15, 20, W - 15, 23, 15);
  drawRect(canvas._data, W, H, 15, H - 23, W - 15, H - 20, 15);
  drawRect(canvas._data, W, H, 15, 20, 18, H - 20, 15);
  drawRect(canvas._data, W, H, W - 18, 20, W - 15, H - 20, 15);

  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H, 0.10);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, `Must lock onto Sudoku grid inside outer page frame: ${res.reason}`);
  assert.ok(res.gridBox.w < 0.72, `Must NOT select oversized outer page frame (w=${res.gridBox.w.toFixed(3)})`);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const ink = measureRectifiedCellInk(
        res.rectifiedGridCanvas,
        res.vLines[c],
        res.hLines[r],
        res.vLines[c + 1],
        res.hLines[r + 1]
      );
      assert.strictEqual(ink > 0.03, marked[r][c], `Framed sheet cell (${r},${c}) mismatch`);
    }
  }
  console.log('✓ Oversized outer page/UI frame ignored; locked exact 9×9 grid & 81/81 cells');
}

// 7. Test different camera distance & portrait phone resolution (1080x1920, small distant grid 28% width)
{
  const W = 540;
  const H = 960;
  const canvas = createBufferCanvas(W, H, 245);
  const gx = 190;
  const gy = 320;
  const cell = 24;
  const gSize = cell * 9; // 216px (~40% of W, 22.5% of H)
  for (let k = 0; k <= 9; k++) {
    const thick = k % 3 === 0 ? 3 : 1;
    drawRect(canvas._data, W, H, gx, gy + k * cell - Math.floor(thick / 2), gx + gSize, gy + k * cell + Math.floor(thick / 2), 20);
    drawRect(canvas._data, W, H, gx + k * cell - Math.floor(thick / 2), gy, gx + k * cell + Math.floor(thick / 2), gy + gSize, 20);
  }
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H, 0.10);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, `Portrait distant grid must lock: ${res.reason}`);
  assert.ok(res.gridBox.w >= 0.35 && res.gridBox.w <= 0.45, `Expected ~0.40 width, got ${res.gridBox.w}`);
  console.log('✓ Portrait phone resolution & distant grid locked accurately');
}

// 8. Test low-contrast + mild-blur sheet (fallback preprocessing pass)
{
  const W = 700;
  const H = 990;
  const canvas = createBufferCanvas(W, H, 210);
  const gx = 110;
  const gy = 296;
  const cell = 50;
  const gSize = 450;
  for (let k = 0; k <= 9; k++) {
    const thick = k % 3 === 0 ? 3 : 1;
    const col = k % 3 === 0 ? 130 : 165; // Low contrast lines on 210 background
    drawRect(canvas._data, W, H, gx, gy + k * cell - Math.floor(thick / 2), gx + gSize, gy + k * cell + Math.floor(thick / 2), col);
    drawRect(canvas._data, W, H, gx + k * cell - Math.floor(thick / 2), gy, gx + k * cell + Math.floor(thick / 2), gy + gSize, col);
  }
  // Apply mild blur
  const blurred = gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H);
  for (let i = 0; i < W * H; i++) {
    canvas._data[i * 4] = canvas._data[i * 4 + 1] = canvas._data[i * 4 + 2] = blurred[i];
  }
  const bin = adaptiveThreshold(blurred, W, H, 0.10);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, `Low-contrast blurred sheet must lock via fallback pass: ${res.reason}`);
  console.log('✓ Low-contrast + mild-blur sheet locked via alternate threshold pass');
}

// 9. Test Dynamic Paper Detection: off-center paper on desk + blank white background distractor
{
  const W = 900;
  const H = 700;
  const canvas = createBufferCanvas(W, H, 45); // Dark desk background

  // Distractor on left: blank bright rectangle (e.g. glare/wall) with no internal Sudoku lines
  drawRect(canvas._data, W, H, 30, 80, 220, 340, 235);

  // Off-center A4 paper on the right (x: 460..820, y: 120..620)
  drawRect(canvas._data, W, H, 460, 120, 820, 620, 248);
  // Draw Sudoku grid inside the off-center paper (gx: 505..775, gy: 240..510 -> 30px per cell)
  const gx = 505;
  const gy = 240;
  const cell = 30;
  const gSize = cell * 9;
  for (let k = 0; k <= 9; k++) {
    const thick = k % 3 === 0 ? 3 : 1;
    drawRect(canvas._data, W, H, gx, gy + k * cell - Math.floor(thick / 2), gx + gSize, gy + k * cell + Math.floor(thick / 2), 15);
    drawRect(canvas._data, W, H, gx + k * cell - Math.floor(thick / 2), gy, gx + k * cell + Math.floor(thick / 2), gy + gSize, 15);
  }

  const gray = gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H);
  const paper = detectPaperBoundary(gray, W, H);
  assert.strictEqual(paper.detected, true, 'Off-center paper must be detected');
  assert.ok(paper.corners[0].x > 0.45 && paper.corners[0].x < 0.56, `Expected paper TL x ~0.51, got ${paper.corners[0].x.toFixed(3)}`);

  const warpedPaper = warpPerspective(canvas, paper.corners, 700, 990);
  const pBin = adaptiveThreshold(
    gaussianBlur3x3(toGrayscale(warpedPaper._data, 700, 990), 700, 990),
    700,
    990,
    0.10
  );
  const gridRes = detectAndRectifySudokuGrid(warpedPaper, pBin, 700, 990);
  assert.strictEqual(gridRes.valid, true, `Grid inside off-center warped paper must lock: ${gridRes.reason}`);
  console.log('✓ Dynamic off-center paper detected (ignored blank distractor) & inner grid locked');
}

// 10. Test off-center Sudoku grid in top-left corner (zero fixed-position assumptions)
{
  const W = 800;
  const H = 800;
  const canvas = createBufferCanvas(W, H, 248);
  const gx = 40; // x = 5%
  const gy = 60; // y = 7.5%
  const cell = 36;
  const gSize = cell * 9; // 324px (40.5% width)
  for (let k = 0; k <= 9; k++) {
    const thick = k % 3 === 0 ? 3 : 1;
    drawRect(canvas._data, W, H, gx, gy + k * cell - Math.floor(thick / 2), gx + gSize, gy + k * cell + Math.floor(thick / 2), 15);
    drawRect(canvas._data, W, H, gx + k * cell - Math.floor(thick / 2), gy, gx + k * cell + Math.floor(thick / 2), gy + gSize, 15);
  }
  const bin = adaptiveThreshold(gaussianBlur3x3(toGrayscale(canvas._data, W, H), W, H), W, H, 0.10);
  const res = detectAndRectifySudokuGrid(canvas, bin, W, H);
  assert.strictEqual(res.valid, true, `Top-left off-center grid must lock: ${res.reason}`);
  assert.ok(res.gridBox.x < 0.08 && res.gridBox.y < 0.10, `Grid box must follow top-left position, got (${res.gridBox.x.toFixed(3)}, ${res.gridBox.y.toFixed(3)})`);
  console.log('✓ Top-left off-center grid locked dynamically without fixed-coordinate assumptions');
}
