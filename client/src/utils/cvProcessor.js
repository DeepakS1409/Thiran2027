import jsQR from 'jsqr';

/**
 * Converts RGBA ImageData to Float32 grayscale array [0..255].
 */
export function toGrayscale(rgba, w, h) {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
  }
  return gray;
}

/**
 * 3x3 Gaussian smoothing for noise reduction.
 */
export function gaussianBlur3x3(gray, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        out[y * w + x] = gray[y * w + x];
        continue;
      }
      const i = y * w + x;
      out[i] =
        (gray[i - w - 1] + 2 * gray[i - w] + gray[i - w + 1] +
         2 * gray[i - 1] + 4 * gray[i] + 2 * gray[i + 1] +
         gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1]) / 16;
    }
  }
  return out;
}

/**
 * Bradley-Roth integral-image adaptive thresholding.
 * Returns Uint8Array where 1 = dark ink/border pixel, 0 = bright paper background.
 */
export function adaptiveThreshold(gray, w, h, t = 0.15) {
  const integral = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x];
      integral[y * w + x] = rowSum + (y > 0 ? integral[(y - 1) * w + x] : 0);
    }
  }

  const s = Math.max(8, Math.round(Math.min(w, h) / 16));
  const half = Math.floor(s / 2);
  const bin = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - half);
    const y2 = Math.min(h - 1, y + half);
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - half);
      const x2 = Math.min(w - 1, x + half);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[y2 * w + x2] -
        (y1 > 0 ? integral[(y1 - 1) * w + x2] : 0) -
        (x1 > 0 ? integral[y2 * w + (x1 - 1)] : 0) +
        (y1 > 0 && x1 > 0 ? integral[(y1 - 1) * w + (x1 - 1)] : 0);
      bin[y * w + x] = gray[y * w + x] * count < sum * (1 - t) ? 1 : 0;
    }
  }
  return bin;
}

/**
 * Detects bright paper quadrilateral against a darker background.
 * Returns { detected: boolean, corners: [{x,y}, {x,y}, {x,y}, {x,y}] } in normalized [0..1] coords.
 */
export function detectPaperBoundary(gray, w, h) {
  // Compute Otsu-like threshold between paper and desk
  let sum = 0;
  for (let i = 0; i < gray.length; i++) sum += gray[i];
  const mean = sum / gray.length;
  const thresh = Math.max(110, Math.min(200, mean * 0.95));

  // Sample border vs interior to check if there is a dark desk border around bright paper
  let borderDark = 0;
  let borderTotal = 0;
  for (let x = 0; x < w; x += 4) {
    borderTotal += 2;
    if (gray[x] < thresh) borderDark++;
    if (gray[(h - 1) * w + x] < thresh) borderDark++;
  }
  if (borderDark / borderTotal < 0.25) {
    // Image is already tight-cropped to the paper
    return {
      detected: false,
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    };
  }

  // Find extreme corners of bright paper mask (x+y min -> TL, x-y max -> TR, x+y max -> BR, x-y min -> BL)
  let tl = { val: Infinity, x: 0, y: 0 };
  let tr = { val: -Infinity, x: w - 1, y: 0 };
  let br = { val: -Infinity, x: w - 1, y: h - 1 };
  let bl = { val: Infinity, x: 0, y: h - 1 };

  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      if (gray[y * w + x] >= thresh) {
        const s1 = x + y;
        const s2 = x - y;
        if (s1 < tl.val) tl = { val: s1, x, y };
        if (s2 > tr.val) tr = { val: s2, x, y };
        if (s1 > br.val) br = { val: s1, x, y };
        if (s2 < bl.val) bl = { val: s2, x, y };
      }
    }
  }

  const area =
    0.5 *
    Math.abs(
      tl.x * tr.y - tr.x * tl.y +
      tr.x * br.y - br.x * tr.y +
      br.x * bl.y - bl.x * br.y +
      bl.x * tl.y - tl.x * bl.y
    );

  // Only accept if paper covers at least 25% of frame
  if (area < w * h * 0.25) {
    return {
      detected: false,
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    };
  }

  return {
    detected: true,
    corners: [
      { x: tl.x / w, y: tl.y / h },
      { x: tr.x / w, y: tr.y / h },
      { x: br.x / w, y: br.y / h },
      { x: bl.x / w, y: bl.y / h },
    ],
  };
}

/**
 * Solves 8x8 linear system Ax = b via Gaussian elimination for perspective homography.
 */
function solveHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x: sx, y: sy } = srcPts[i];
    const { x: dx, y: dy } = dstPts[i];
    A.push([dx, dy, 1, 0, 0, 0, -sx * dx, -sx * dy]);
    b.push(sx);
    A.push([0, 0, 0, dx, dy, 1, -sy * dx, -sy * dy]);
    b.push(sy);
  }

  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
    }
    [A[i], A[maxRow]] = [A[maxRow], A[i]];
    [b[i], b[maxRow]] = [b[maxRow], b[i]];

    const pivot = A[i][i] || 1e-12;
    for (let k = i + 1; k < n; k++) {
      const factor = A[k][i] / pivot;
      for (let j = i; j < n; j++) A[k][j] -= factor * A[i][j];
      b[k] -= factor * b[i];
    }
  }

  const h = new Array(8).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < n; j++) sum -= A[i][j] * h[j];
    h[i] = sum / (A[i][i] || 1e-12);
  }
  return [...h, 1];
}

/**
 * Applies perspective warp from normalized 4 corners [TL, TR, BR, BL] into upright output canvas.
 */
export function warpPerspective(srcCanvas, normCorners, outW = 1050, outH = 1485) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const srcCtx = srcCanvas.getContext('2d');
  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

  const srcPts = normCorners.map((p) => ({ x: p.x * sw, y: p.y * sh }));
  const dstPts = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];

  const H = solveHomography(srcPts, dstPts);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(outW, outH);
  const dst = outImg.data;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;

      const ix = Math.round(sx);
      const iy = Math.round(sy);
      const di = (y * outW + x) * 4;

      if (ix >= 0 && ix < sw && iy >= 0 && iy < sh) {
        const si = (iy * sw + ix) * 4;
        dst[di] = srcData[si];
        dst[di + 1] = srcData[si + 1];
        dst[di + 2] = srcData[si + 2];
        dst[di + 3] = 255;
      } else {
        dst[di] = 255;
        dst[di + 1] = 255;
        dst[di + 2] = 255;
        dst[di + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Estimates dominant horizontal line skew angle in [-10, +10] degrees using projection variance.
 */
export function estimateSkewAngle(bin, w, h) {
  let bestAngle = 0;
  let bestScore = -1;

  for (let deg = -10; deg <= 10; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const tanA = Math.tan(rad);
    const proj = new Int32Array(h);

    for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.85); y += 2) {
      for (let x = Math.floor(w * 0.1); x < Math.floor(w * 0.9); x += 3) {
        if (bin[y * w + x]) {
          const ry = Math.round(y - (x - w / 2) * tanA);
          if (ry >= 0 && ry < h) proj[ry]++;
        }
      }
    }

    let score = 0;
    for (let i = 0; i < h; i++) score += proj[i] * proj[i];
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }

  return bestAngle;
}

/**
 * Detects the 9x9 Sudoku grid bounding box via horizontal & vertical dark-line projection profiles.
 * Returns normalized { x, y, w, h } and detected flag.
 */
export function detectSudokuGridBounds(bin, w, h) {
  const yStart = Math.floor(h * 0.22);
  const yEnd = Math.floor(h * 0.88);
  const xStart = Math.floor(w * 0.06);
  const xEnd = Math.floor(w * 0.94);

  const rowCounts = new Int32Array(h);
  const colCounts = new Int32Array(w);

  for (let y = yStart; y < yEnd; y++) {
    let rc = 0;
    for (let x = xStart; x < xEnd; x++) {
      if (bin[y * w + x]) {
        rc++;
        colCounts[x]++;
      }
    }
    rowCounts[y] = rc;
  }

  const minRowLine = (xEnd - xStart) * 0.38;
  const minColLine = (yEnd - yStart) * 0.32;

  let top = -1;
  let bottom = -1;
  for (let y = yStart; y < yEnd; y++) {
    if (rowCounts[y] >= minRowLine) {
      if (top === -1) top = y;
      bottom = y;
    }
  }

  let left = -1;
  let right = -1;
  for (let x = xStart; x < xEnd; x++) {
    if (colCounts[x] >= minColLine) {
      if (left === -1) left = x;
      right = x;
    }
  }

  if (top !== -1 && bottom - top > h * 0.25 && left !== -1 && right - left > w * 0.35) {
    return {
      detected: true,
      gridBox: {
        x: left / w,
        y: top / h,
        w: (right - left) / w,
        h: (bottom - top) / h,
      },
    };
  }

  // Fallback to A4 printed template proportions
  return {
    detected: false,
    gridBox: { x: 0.157, y: 0.299, w: 0.686, h: 0.485 },
  };
}

/**
 * Decodes QR code from the sheet (full image and top-right header region).
 */
export function decodeSheetQR(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  // 1. Try top-right quadrant first (where A4 PDF places QR)
  const rx = Math.floor(w * 0.55);
  const ry = 0;
  const rw = w - rx;
  const rh = Math.floor(h * 0.35);
  const regionData = ctx.getImageData(rx, ry, rw, rh);
  const qrTopRight = jsQR(regionData.data, rw, rh, { inversionAttempts: 'attemptBoth' });
  if (qrTopRight?.data) {
    return parseQRPayload(qrTopRight.data);
  }

  // 2. Try full canvas
  const fullData = ctx.getImageData(0, 0, w, h);
  const qrFull = jsQR(fullData.data, w, h, { inversionAttempts: 'attemptBoth' });
  if (qrFull?.data) {
    return parseQRPayload(qrFull.data);
  }

  return null;
}

/**
 * Evaluates captured/uploaded sheet quality: blur (Laplacian variance),
 * lighting (mean luminance & dynamic range), and alignment/perspective.
 */
export function assessImageQuality(canvas, { detectedSkewDeg = 0, gridDetected = false } = {}) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, w, h);
  const gray = toGrayscale(data, w, h);

  // 1. Lighting: mean luminance & standard deviation
  let sum = 0;
  let sumSq = 0;
  const step = 4;
  let count = 0;
  for (let i = 0; i < gray.length; i += step) {
    const v = gray[i];
    sum += v;
    sumSq += v * v;
    count++;
  }
  const meanLum = sum / count;
  const stdLum = Math.sqrt(Math.max(0, sumSq / count - meanLum * meanLum));

  // 2. Blur: Laplacian variance on sampled interior
  let lapSum = 0;
  let lapSq = 0;
  let lapCount = 0;
  const y0 = Math.floor(h * 0.2);
  const y1 = Math.floor(h * 0.8);
  const x0 = Math.floor(w * 0.2);
  const x1 = Math.floor(w * 0.8);
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const idx = y * w + x;
      const lap =
        gray[idx - w] + gray[idx + w] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
      lapSum += lap;
      lapSq += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapSum / Math.max(1, lapCount);
  const blurVariance = Math.round(lapSq / Math.max(1, lapCount) - lapMean * lapMean);

  const warnings = [];
  const isBlurry = blurVariance < 45;
  const isTooDark = meanLum < 75;
  const isOverexposed = meanLum > 238 || stdLum < 18;
  const isTilted = Math.abs(detectedSkewDeg) > 6;

  if (isBlurry) warnings.push(`Image appears blurry (sharpness ${blurVariance} < 45). Hold steady and retake.`);
  if (isTooDark) warnings.push('Lighting is too dark. Move to brighter lighting.');
  if (isOverexposed) warnings.push('Image is overexposed or low contrast. Avoid direct glare.');
  if (isTilted) warnings.push(`Sheet is tilted (${detectedSkewDeg}°). Align all 4 corners inside the guide.`);
  if (!gridDetected) warnings.push('9×9 Sudoku grid not clearly locked. Ensure all 4 corners are visible.');

  return {
    blurVariance,
    meanLum: Math.round(meanLum),
    stdLum: Math.round(stdLum),
    isBlurry,
    isTooDark,
    isOverexposed,
    isTilted,
    gridDetected,
    ok: !isBlurry && !isTooDark && !isOverexposed,
    warnings,
  };
}

function parseQRPayload(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed.questionId) {
      return {
        questionId: String(parsed.questionId).trim().toUpperCase(),
        round: parsed.round ? Number(parsed.round) : null,
        raw,
      };
    }
  } catch {
    const match = String(raw).match(/THIRAN[-_\s]?R([12])[-_\s]?(\d{3})/i);
    if (match) {
      return {
        questionId: `THIRAN-R${match[1]}-${match[2]}`,
        round: Number(match[1]),
        raw,
      };
    }
  }
  return null;
}
