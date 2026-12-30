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
 * Computes Otsu's optimal luminance threshold separating paper from background.
 */
function computeOtsuThreshold(gray) {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i += 2) {
    const v = Math.max(0, Math.min(255, Math.round(gray[i])));
    hist[v]++;
  }
  const total = Math.ceil(gray.length / 2);
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestT = 140;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      bestT = t;
    }
  }
  return Math.max(95, Math.min(220, bestT));
}

/**
 * Dynamically detects the actual A4 paper quadrilateral anywhere in the camera frame
 * regardless of position, size (8%..95%), rotation, or perspective.
 * Ignores unrelated background objects by scoring rectangularity and internal ink/line structure.
 */
export function detectPaperBoundary(gray, w, h) {
  const thresh = computeOtsuThreshold(gray);

  // Sample on a fast coarse grid (~220px wide) for <5ms connected-component labeling
  const step = Math.max(2, Math.floor(w / 220));
  const sw = Math.floor(w / step);
  const sh = Math.floor(h / step);
  const mask = new Uint8Array(sw * sh);
  const visited = new Uint8Array(sw * sh);

  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const gx = sx * step;
      const gy = sy * step;
      mask[sy * sw + sx] = gray[gy * w + gx] >= thresh ? 1 : 0;
    }
  }

  // Check if entire frame is already bright paper (>= 90% bright)
  let brightCount = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) brightCount++;
  if (brightCount / mask.length >= 0.90) {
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

  const queue = new Int32Array(sw * sh);
  let bestPaper = null;
  let bestScore = -1;

  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      const start = sy * sw + sx;
      if (!mask[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let count = 0;
      let minX = sx, maxX = sx, minY = sy, maxY = sy;
      let tl = { v: Infinity, x: sx, y: sy };
      let tr = { v: -Infinity, x: sx, y: sy };
      let br = { v: -Infinity, x: sx, y: sy };
      let bl = { v: Infinity, x: sx, y: sy };

      while (head < tail) {
        const idx = queue[head++];
        const py = Math.floor(idx / sw);
        const px = idx - py * sw;
        count++;

        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        const s1 = px + py;
        const s2 = px - py;
        if (s1 < tl.v) tl = { v: s1, x: px, y: py };
        if (s2 > tr.v) tr = { v: s2, x: px, y: py };
        if (s1 > br.v) br = { v: s1, x: px, y: py };
        if (s2 < bl.v) bl = { v: s2, x: px, y: py };

        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= sh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= sw) continue;
            const nIdx = ny * sw + nx;
            if (mask[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      const areaRatio = count / (sw * sh);
      if (areaRatio < 0.08 || areaRatio > 0.92) continue;

      // Count dark ink pixels trapped inside this paper's bounding box (holes inside bright paper)
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const bboxArea = bw * bh;
      const fillRatio = count / Math.max(1, bboxArea);
      if (fillRatio < 0.45) continue;

      let internalInk = 0;
      for (let py = minY + 2; py < maxY - 2; py++) {
        for (let px = minX + 2; px < maxX - 2; px++) {
          if (!mask[py * sw + px]) internalInk++;
        }
      }
      const inkDensity = internalInk / Math.max(1, bboxArea);
      // Printed Sudoku sheet has 3%..40% internal dark lines/text (unlike a blank wall/glare)
      const structureBonus = inkDensity >= 0.02 && inkDensity <= 0.45 ? 1.5 : 0.6;
      const score = areaRatio * fillRatio * structureBonus;

      if (score > bestScore) {
        bestScore = score;
        bestPaper = [
          { x: (tl.x * step) / w, y: (tl.y * step) / h },
          { x: (tr.x * step) / w, y: (tr.y * step) / h },
          { x: (br.x * step) / w, y: (br.y * step) / h },
          { x: (bl.x * step) / w, y: (bl.y * step) / h },
        ];
      }
    }
  }

  if (!bestPaper) {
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
    corners: bestPaper,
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
 * Finds local peak indices in a 1D projection array above `minVal` with `minDist` spacing.
 */
function findPeaks(arr, start, end, minVal, minDist) {
  const candidates = [];
  for (let i = start; i <= end; i++) {
    if (arr[i] >= minVal) {
      candidates.push({ idx: i, val: arr[i] });
    }
  }
  candidates.sort((a, b) => b.val - a.val);
  const selected = [];
  for (const c of candidates) {
    if (selected.every((s) => Math.abs(s - c.idx) >= minDist)) {
      selected.push(c.idx);
    }
  }
  return selected.sort((a, b) => a - b);
}

/**
 * Given sorted peak positions, finds the best sequence of 10 evenly-spaced lines
 * representing a 9x9 Sudoku grid (0..9).
 */
function match10GridLines(peaks, expectedSpanMin, expectedSpanMax) {
  if (peaks.length < 10) return null;
  let best = null;
  let bestErr = Infinity;

  for (let i = 0; i < peaks.length - 9; i++) {
    for (let j = i + 9; j < peaks.length; j++) {
      const span = peaks[j] - peaks[i];
      if (span < expectedSpanMin || span > expectedSpanMax) continue;

      const step = span / 9;
      const matched = [peaks[i]];
      let totalErr = 0;
      let ok = true;

      for (let k = 1; k < 9; k++) {
        const target = peaks[i] + k * step;
        let closest = -1;
        let minDiff = step * 0.28;
        for (const p of peaks) {
          const d = Math.abs(p - target);
          if (d < minDiff) {
            minDiff = d;
            closest = p;
          }
        }
        if (closest === -1) {
          ok = false;
          break;
        }
        matched.push(closest);
        totalErr += minDiff;
      }

      if (ok) {
        matched.push(peaks[j]);
        const normErr = totalErr / span;
        if (normErr < bestErr) {
          bestErr = normErr;
          best = matched;
        }
      }
    }
  }

  return best;
}

/**
 * Finds the largest Sudoku-like connected component (outer border + 3x3 mesh)
 * and returns its 4 corners [TL, TR, BR, BL] in pixel coordinates, or null.
 */
function findSudokuMeshComponent(bin, w, h) {
  const yMin = Math.floor(h * 0.02);
  const yMax = Math.floor(h * 0.98);
  const xMin = Math.floor(w * 0.02);
  const xMax = Math.floor(w * 0.98);

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let best = null;
  let bestScore = 0;

  for (let y = yMin; y < yMax; y += 2) {
    for (let x = xMin; x < xMax; x += 2) {
      const startIdx = y * w + x;
      if (!bin[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x, maxX = x, minY = y, maxY = y;
      let count = 0;
      let tl = { v: Infinity, x, y };
      let tr = { v: -Infinity, x, y };
      let br = { v: -Infinity, x, y };
      let bl = { v: Infinity, x, y };

      while (head < tail) {
        const idx = queue[head++];
        const py = Math.floor(idx / w);
        const px = idx - py * w;
        count++;

        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        const s1 = px + py;
        const s2 = px - py;
        if (s1 < tl.v) tl = { v: s1, x: px, y: py };
        if (s2 > tr.v) tr = { v: s2, x: px, y: py };
        if (s1 > br.v) br = { v: s1, x: px, y: py };
        if (s2 < bl.v) bl = { v: s2, x: px, y: py };

        // 8-connected neighbors within search band
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < yMin || ny >= yMax) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < xMin || nx >= xMax) continue;
            const nIdx = ny * w + nx;
            if (bin[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = bw / Math.max(1, bh);
      const bboxArea = bw * bh;
      const touchesImageEdge = minX <= xMin + 2 || maxX >= xMax - 2 || minY <= yMin + 2 || maxY >= yMax - 2;

      // Reject oversized page/UI frames and edge-touching borders
      if (
        !touchesImageEdge &&
        bw >= w * 0.25 &&
        bw <= w * 0.88 &&
        bh >= h * 0.20 &&
        bh <= h * 0.82 &&
        aspect >= 0.72 &&
        aspect <= 1.38 &&
        count >= bw * 3 &&
        count <= bboxArea * 0.40
      ) {
        const score = bboxArea;
        if (score > bestScore) {
          bestScore = score;
          best = [
            { x: tl.x / w, y: tl.y / h },
            { x: tr.x / w, y: tr.y / h },
            { x: br.x / w, y: br.y / h },
            { x: bl.x / w, y: bl.y / h },
          ];
        }
      }
    }
  }

  return best;
}

/**
 * Matches 4 equally-spaced 3x3 thick box lines (0, 3, 6, 9) if thin inner lines are faint.
 */
function match4BoxLines(peaks, expectedSpanMin, expectedSpanMax) {
  if (peaks.length < 4) return null;
  let best = null;
  let bestErr = Infinity;

  for (let i = 0; i < peaks.length - 3; i++) {
    for (let j = i + 3; j < peaks.length; j++) {
      const span = peaks[j] - peaks[i];
      if (span < expectedSpanMin || span > expectedSpanMax) continue;
      const step = span / 3;
      const m1 = peaks.find((p) => Math.abs(p - (peaks[i] + step)) < step * 0.22);
      const m2 = peaks.find((p) => Math.abs(p - (peaks[i] + 2 * step)) < step * 0.22);
      if (m1 !== undefined && m2 !== undefined) {
        const err =
          (Math.abs(m1 - (peaks[i] + step)) + Math.abs(m2 - (peaks[i] + 2 * step))) / span;
        if (err < bestErr) {
          bestErr = err;
          best = [peaks[i], m1, m2, peaks[j]];
        }
      }
    }
  }
  return best;
}

/**
 * Scores a candidate 4-corner quadrilateral [TL, TR, BR, BL] by warping to 360x360
 * and checking Sudoku-specific 10x10 line continuity, 3x3 thick-line symmetry, and aspect ratio.
 */
function scoreCandidateQuad(srcCanvas, normCorners, w, h, thresh = 0.06) {
  if (!normCorners || normCorners.length !== 4) return null;

  const topW = Math.hypot(normCorners[1].x - normCorners[0].x, normCorners[1].y - normCorners[0].y) * w;
  const botW = Math.hypot(normCorners[2].x - normCorners[3].x, normCorners[2].y - normCorners[3].y) * w;
  const leftH = Math.hypot(normCorners[3].x - normCorners[0].x, normCorners[3].y - normCorners[0].y) * h;
  const rightH = Math.hypot(normCorners[2].x - normCorners[1].x, normCorners[2].y - normCorners[1].y) * h;
  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  const aspect = avgW / Math.max(1, avgH);

  if (avgW < w * 0.16 || avgH < h * 0.14 || aspect < 0.65 || aspect > 1.45) {
    return null;
  }

  const S = 360;
  const mini = warpPerspective(srcCanvas, normCorners, S, S);
  const mData = mini.getContext('2d').getImageData(0, 0, S, S);
  const mBin = adaptiveThreshold(
    gaussianBlur3x3(toGrayscale(mData.data, S, S), S, S),
    S,
    S,
    thresh
  );

  const rowC = new Int32Array(S);
  const colC = new Int32Array(S);
  for (let y = 0; y < S; y++) {
    let rc = 0;
    for (let x = 0; x < S; x++) {
      if (mBin[y * S + x]) {
        rc++;
        colC[x]++;
      }
    }
    rowC[y] = rc;
  }

  let hStrong = 0;
  let vStrong = 0;
  let boxStrong = 0;
  let continuitySum = 0;

  for (let k = 0; k < 10; k++) {
    const exp = (k * (S - 1)) / 9;
    let maxH = 0;
    let maxV = 0;
    for (let p = Math.max(0, Math.round(exp - 8)); p <= Math.min(S - 1, Math.round(exp + 8)); p++) {
      if (rowC[p] > maxH) maxH = rowC[p];
      if (colC[p] > maxV) maxV = colC[p];
    }
    const hs = maxH / S;
    const vs = maxV / S;
    continuitySum += hs + vs;
    if (hs >= 0.24) hStrong++;
    if (vs >= 0.24) vStrong++;
    if (k % 3 === 0) {
      if (hs >= 0.35) boxStrong++;
      if (vs >= 0.35) boxStrong++;
    }
  }

  const aspectScore = 1 - Math.min(1, Math.abs(1 - aspect));
  const symmetryScore = (hStrong + vStrong) / 20;
  const totalScore = continuitySum * 2 + boxStrong * 1.5 + aspectScore * 3 + symmetryScore * 5;

  return {
    corners: normCorners,
    score: totalScore,
    hStrong,
    vStrong,
    boxStrong,
    avgW,
    avgH,
  };
}

/**
 * Generates candidate quadrilaterals from a binary mask using full-frame
 * 10-line projection, 4-box projection, and connected-component mesh.
 */
function generateCandidatesFromBinary(bin, w, h) {
  const candidates = [];
  const yStart = Math.floor(h * 0.02);
  const yEnd = Math.floor(h * 0.98);
  const xStart = Math.floor(w * 0.02);
  const xEnd = Math.floor(w * 0.98);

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

  const smoothRow = new Float32Array(h);
  const smoothCol = new Float32Array(w);
  let maxRow = 1;
  let maxCol = 1;
  for (let y = yStart + 1; y < yEnd - 1; y++) {
    const v = (rowCounts[y - 1] + rowCounts[y] + rowCounts[y + 1]) / 3;
    smoothRow[y] = v;
    if (v > maxRow) maxRow = v;
  }
  for (let x = xStart + 1; x < xEnd - 1; x++) {
    const v = (colCounts[x - 1] + colCounts[x] + colCounts[x + 1]) / 3;
    smoothCol[x] = v;
    if (v > maxCol) maxCol = v;
  }

  const rowPeaks = findPeaks(
    smoothRow,
    yStart,
    yEnd - 1,
    Math.max((xEnd - xStart) * 0.12, maxRow * 0.28),
    Math.max(5, Math.floor(h / 55))
  );
  const colPeaks = findPeaks(
    smoothCol,
    xStart,
    xEnd - 1,
    Math.max((yEnd - yStart) * 0.10, maxCol * 0.28),
    Math.max(5, Math.floor(w / 55))
  );

  const minSpan = Math.min(w, h) * 0.16;
  const h10 = match10GridLines(rowPeaks, minSpan, h * 0.94);
  const v10 = match10GridLines(colPeaks, minSpan, w * 0.94);
  const h4 = match4BoxLines(rowPeaks, minSpan, h * 0.94);
  const v4 = match4BoxLines(colPeaks, minSpan, w * 0.94);

  if (h10 && v10) {
    candidates.push([
      { x: v10[0] / w, y: h10[0] / h },
      { x: v10[9] / w, y: h10[0] / h },
      { x: v10[9] / w, y: h10[9] / h },
      { x: v10[0] / w, y: h10[9] / h },
    ]);
  }
  if (h4 && v4) {
    candidates.push([
      { x: v4[0] / w, y: h4[0] / h },
      { x: v4[3] / w, y: h4[0] / h },
      { x: v4[3] / w, y: h4[3] / h },
      { x: v4[0] / w, y: h4[3] / h },
    ]);
  }

  const mesh = findSudokuMeshComponent(bin, w, h);
  if (mesh) candidates.push(mesh);

  return candidates;
}

/**
 * Detects the Sudoku grid corners automatically (or uses manualCorners),
 * ranks candidate quadrilaterals by Sudoku geometry, rectifies into 720x720,
 * and validates all 10x10 boundaries. Never falls back to template coordinates.
 */
export function detectAndRectifySudokuGrid(srcCanvas, bin, w, h, manualCorners = null) {
  let normCorners = manualCorners;
  let usedMethod = manualCorners ? 'manual' : 'auto';
  let usedLowContrast = false;

  if (!normCorners) {
    // Pass 1: Standard adaptive binary candidates
    let rawCandidates = generateCandidatesFromBinary(bin, w, h);
    let scored = rawCandidates
      .map((c) => scoreCandidateQuad(srcCanvas, c, w, h))
      .filter((s) => s && s.hStrong >= 6 && s.vStrong >= 6)
      .sort((a, b) => b.score - a.score);

    // Pass 2 (Intelligent Fallback for low-contrast / mild-blur): gentler threshold t = 0.04
    if (scored.length === 0) {
      const srcData = srcCanvas.getContext('2d').getImageData(0, 0, w, h);
      const altBin = adaptiveThreshold(
        gaussianBlur3x3(toGrayscale(srcData.data, w, h), w, h),
        w,
        h,
        0.04
      );
      rawCandidates = generateCandidatesFromBinary(altBin, w, h);
      scored = rawCandidates
        .map((c) => scoreCandidateQuad(srcCanvas, c, w, h, 0.04))
        .filter((s) => s && s.hStrong >= 6 && s.vStrong >= 6)
        .sort((a, b) => b.score - a.score);
      if (scored.length > 0) usedLowContrast = true;
    }

    if (scored.length > 0) {
      normCorners = scored[0].corners;
    }
  }

  if (!normCorners || normCorners.length !== 4) {
    return {
      detected: false,
      valid: false,
      reason: 'Could not automatically locate all 4 Sudoku grid corners. Adjust rotation or use "Adjust Corners".',
      corners: null,
      gridBox: null,
      hLines: null,
      vLines: null,
      rectifiedGridCanvas: null,
    };
  }

  // Validate quadrilateral geometry before warping
  const topW = Math.hypot(normCorners[1].x - normCorners[0].x, normCorners[1].y - normCorners[0].y) * w;
  const botW = Math.hypot(normCorners[2].x - normCorners[3].x, normCorners[2].y - normCorners[3].y) * w;
  const leftH = Math.hypot(normCorners[3].x - normCorners[0].x, normCorners[3].y - normCorners[0].y) * h;
  const rightH = Math.hypot(normCorners[2].x - normCorners[1].x, normCorners[2].y - normCorners[1].y) * h;
  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  const aspect = avgW / Math.max(1, avgH);

  if (avgW < w * 0.16 || avgH < h * 0.14 || aspect < 0.65 || aspect > 1.45) {
    return {
      detected: false,
      valid: false,
      reason: `Detected grid geometry invalid (aspect ${aspect.toFixed(2)}). Adjust corners manually.`,
      corners: normCorners,
      gridBox: null,
      hLines: null,
      vLines: null,
      rectifiedGridCanvas: null,
    };
  }

  // Rectify the Sudoku grid into an exact 720x720 square (80px per cell)
  const RECT_SIZE = 720;
  const rectifiedGridCanvas = warpPerspective(srcCanvas, normCorners, RECT_SIZE, RECT_SIZE);

  // Re-detect & geometrically validate 10x10 grid lines inside rectified 720x720 square
  const rCtx = rectifiedGridCanvas.getContext('2d');
  const rData = rCtx.getImageData(0, 0, RECT_SIZE, RECT_SIZE);
  const rGray = gaussianBlur3x3(toGrayscale(rData.data, RECT_SIZE, RECT_SIZE), RECT_SIZE, RECT_SIZE);

  const measureRectifiedLines = (thresh) => {
    const rBin = adaptiveThreshold(rGray, RECT_SIZE, RECT_SIZE, thresh);
    const rRowCounts = new Int32Array(RECT_SIZE);
    const rColCounts = new Int32Array(RECT_SIZE);
    for (let y = 0; y < RECT_SIZE; y++) {
      let rc = 0;
      for (let x = 0; x < RECT_SIZE; x++) {
        if (rBin[y * RECT_SIZE + x]) {
          rc++;
          rColCounts[x]++;
        }
      }
      rRowCounts[y] = rc;
    }

    const snapLine = (counts, expected) => {
      let bestPos = Math.min(RECT_SIZE - 1, Math.max(0, Math.round(expected)));
      let maxVal = -1;
      for (let p = Math.max(0, Math.round(expected - 14)); p <= Math.min(RECT_SIZE - 1, Math.round(expected + 14)); p++) {
        if (counts[p] > maxVal) {
          maxVal = counts[p];
          bestPos = p;
        }
      }
      return { pos: bestPos, strength: maxVal / RECT_SIZE };
    };

    const hL = [];
    const vL = [];
    let hS = 0;
    let vS = 0;
    let bS = 0;
    for (let k = 0; k < 10; k++) {
      const expected = (k * (RECT_SIZE - 1)) / 9;
      const hRes = snapLine(rRowCounts, expected);
      const vRes = snapLine(rColCounts, expected);
      hL.push(hRes.pos);
      vL.push(vRes.pos);
      if (hRes.strength >= 0.24) hS++;
      if (vRes.strength >= 0.24) vS++;
      if (k % 3 === 0) {
        if (hRes.strength >= 0.30) bS++;
        if (vRes.strength >= 0.30) bS++;
      }
    }
    return { rectHLines: hL, rectVLines: vL, hStrong: hS, vStrong: vS, boxStrong: bS };
  };

  let lineStats = measureRectifiedLines(usedLowContrast ? 0.04 : 0.07);
  // If all 3x3 box lines are strong (boxStrong >= 6) but thin inner lines are faint, retry with t=0.035
  if ((lineStats.hStrong < 7 || lineStats.vStrong < 7) && lineStats.boxStrong >= 6) {
    lineStats = measureRectifiedLines(0.035);
  }

  const { rectHLines, rectVLines, hStrong, vStrong } = lineStats;
  const has10Boundaries =
    Array.isArray(rectHLines) &&
    rectHLines.length === 10 &&
    Array.isArray(rectVLines) &&
    rectVLines.length === 10 &&
    rectHLines.every((v, i) => i === 0 || v > rectHLines[i - 1]) &&
    rectVLines.every((v, i) => i === 0 || v > rectVLines[i - 1]);
  const geometricallyValid =
    has10Boundaries && (usedMethod === 'manual' ? hStrong >= 4 && vStrong >= 4 : hStrong >= 7 && vStrong >= 7);

  if (!geometricallyValid) {
    return {
      detected: false,
      valid: false,
      reason: `9×9 grid boundaries not geometrically confirmed (${hStrong}/10 horizontal, ${vStrong}/10 vertical). Adjust corners or retake.`,
      corners: normCorners,
      gridBox: {
        x: Math.min(normCorners[0].x, normCorners[3].x),
        y: Math.min(normCorners[0].y, normCorners[1].y),
        w: avgW / w,
        h: avgH / h,
      },
      hLines: null,
      vLines: null,
      rectifiedGridCanvas: null,
    };
  }

  return {
    detected: true,
    valid: true,
    reason: `9×9 Sudoku grid locked (${hStrong}/10 H, ${vStrong}/10 V boundaries) and rectified to 720×720 (81 cells).`,
    corners: normCorners,
    gridBox: {
      x: Math.min(normCorners[0].x, normCorners[3].x),
      y: Math.min(normCorners[0].y, normCorners[1].y),
      w: avgW / w,
      h: avgH / h,
    },
    gridDimensions: { rows: 9, cols: 9, totalCells: 81 },
    hLines: rectHLines,
    vLines: rectVLines,
    rectifiedGridCanvas,
  };
}

/**
 * Legacy wrapper preserved for compatibility.
 */
export function detectSudokuGridBounds(bin, w, h) {
  const yStart = Math.floor(h * 0.28);
  const yEnd = Math.floor(h * 0.90);
  const xStart = Math.floor(w * 0.04);
  const xEnd = Math.floor(w * 0.96);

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

  const rowPeaks = findPeaks(rowCounts, yStart, yEnd - 1, (xEnd - xStart) * 0.30, 8);
  const colPeaks = findPeaks(colCounts, xStart, xEnd - 1, (yEnd - yStart) * 0.25, 8);
  const hLines = match10GridLines(rowPeaks, h * 0.24, h * 0.85);
  const vLines = match10GridLines(colPeaks, w * 0.30, w * 0.92);

  if (hLines && vLines) {
    return {
      detected: true,
      gridBox: {
        x: vLines[0] / w,
        y: hLines[0] / h,
        w: (vLines[9] - vLines[0]) / w,
        h: (hLines[9] - hLines[0]) / h,
      },
    };
  }

  return {
    detected: false,
    gridBox: null,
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
