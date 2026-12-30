import * as ort from 'onnxruntime-web';
import { toGrayscale, gaussianBlur3x3, adaptiveThreshold } from './cvProcessor.js';

let sessionPromise = null;

/**
 * Loads and caches the lightweight ~26KB MNIST handwritten digit CNN (mnist-12.onnx)
 * locally in the browser using ONNX Runtime Web WASM (no external CDN or API calls).
 */
export async function getDigitSession(modelBytes = null) {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      ort.env.wasm.numThreads = 1;
      if (typeof window !== 'undefined') {
        ort.env.wasm.wasmPaths = '/ort/';
      }
      const source = modelBytes || '/models/mnist-12.onnx';
      return ort.InferenceSession.create(source, { executionProviders: ['wasm'] });
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

function computeOtsuStats(gray) {
  const hist = new Int32Array(256);
  let minVal = 255;
  let maxVal = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(gray[i])));
    hist[v]++;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  const total = gray.length;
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
  return { thresh: Math.max(60, Math.min(225, bestT)), minVal, maxVal };
}

/**
 * Extracts a single cell from the rectified 9x9 grid, distinguishes empty/smudge cells,
 * and produces a center-of-mass centered 28x28 Float32Array tensor (0=bg, 1=ink) for MNIST CNN.
 */
export function prepareCellTensor28x28(rectifiedGridCanvas, x0, y0, x1, y1) {
  const cellW = Math.max(16, x1 - x0);
  const cellH = Math.max(16, y1 - y0);
  const padX = Math.max(4, Math.round(cellW * 0.14));
  const padY = Math.max(4, Math.round(cellH * 0.14));

  const sx = Math.max(0, x0 + padX);
  const sy = Math.max(0, y0 + padY);
  const sw = Math.max(10, cellW - padX * 2);
  const sh = Math.max(10, cellH - padY * 2);

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = sw;
  rawCanvas.height = sh;
  const rctx = rawCanvas.getContext('2d');
  rctx.drawImage(rectifiedGridCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  const imgData = rctx.getImageData(0, 0, sw, sh);
  const gray = gaussianBlur3x3(toGrayscale(imgData.data, sw, sh), sw, sh);
  const { thresh: otsuT, minVal, maxVal } = computeOtsuStats(gray);

  if (maxVal - minVal < 20) {
    if (maxVal < 140) return { status: 'uncertain', inkRatio: 1, tensor: null };
    return { status: 'empty', inkRatio: 0, tensor: null };
  }

  let bgSum = 0;
  let bgCount = 0;
  let fgSum = 0;
  let fgCount = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] > otsuT) {
      bgSum += gray[i];
      bgCount++;
    } else {
      fgSum += gray[i];
      fgCount++;
    }
  }
  const bgMean = bgCount > 0 ? bgSum / bgCount : maxVal;
  const fgMean = fgCount > 0 ? fgSum / fgCount : minVal;

  if (bgMean - fgMean < 18) {
    return { status: 'empty', inkRatio: 0, tensor: null };
  }

  const adapBin = adaptiveThreshold(gray, sw, sh, 0.10);
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < gray.length; i++) {
    bin[i] = (gray[i] <= otsuT && gray[i] < bgMean - 18) || adapBin[i] ? 1 : 0;
  }

  const clean = new Uint8Array(sw * sh);
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const idx = y * sw + x;
      if (!bin[idx]) continue;
      let neighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (bin[(y + dy) * sw + (x + dx)]) neighbors++;
        }
      }
      if (neighbors >= 2) {
        clean[idx] = 1;
      }
    }
  }

  // Suppress thin grid-line remnants touching the outer 2px border of the cell crop
  const visited = new Uint8Array(sw * sh);
  const stack = [];
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const idx = y * sw + x;
      if (!clean[idx] || visited[idx]) continue;
      const onBorder = x <= 2 || x >= sw - 3 || y <= 2 || y >= sh - 3;
      if (!onBorder) continue;

      const comp = [];
      let cMinX = x;
      let cMaxX = x;
      let cMinY = y;
      let cMaxY = y;
      stack.push(idx);
      visited[idx] = 1;
      while (stack.length > 0) {
        const cur = stack.pop();
        comp.push(cur);
        const cx = cur % sw;
        const cy = Math.floor(cur / sw);
        if (cx < cMinX) cMinX = cx;
        if (cx > cMaxX) cMaxX = cx;
        if (cy < cMinY) cMinY = cy;
        if (cy > cMaxY) cMaxY = cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= sw || ny < 0 || ny >= sh) continue;
            const nIdx = ny * sw + nx;
            if (clean[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              stack.push(nIdx);
            }
          }
        }
      }
      const cw = cMaxX - cMinX + 1;
      const ch = cMaxY - cMinY + 1;
      const isHorizontalLine = cw > sw * 0.65 && ch <= 4;
      const isVerticalLine = ch > sh * 0.65 && cw <= 4;
      if (isHorizontalLine || isVerticalLine) {
        for (const p of comp) clean[p] = 0;
      }
    }
  }

  let darkCount = 0;
  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      if (!clean[y * sw + x]) continue;
      darkCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const inkRatio = darkCount / (sw * sh);
  if (darkCount < 14 || inkRatio < 0.004) {
    return { status: 'empty', inkRatio, tensor: null };
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  if (inkRatio >= 0.48 || (boxW < 4 && boxH < 6)) {
    return { status: 'uncertain', inkRatio, tensor: null };
  }

  // Soft grayscale intensity (0..255 white-on-black) preserving stroke weight
  const contrastSpan = Math.max(25, bgMean - fgMean);
  const softCanvas = document.createElement('canvas');
  softCanvas.width = boxW;
  softCanvas.height = boxH;
  const sctx = softCanvas.getContext('2d');
  const sImg = sctx.createImageData(boxW, boxH);
  for (let y = 0; y < boxH; y++) {
    for (let x = 0; x < boxW; x++) {
      const idx = (minY + y) * sw + (minX + x);
      const rawStrength = clean[idx] ? Math.max(0, Math.min(1, (bgMean - gray[idx]) / contrastSpan)) : 0;
      const v = Math.round(rawStrength * 255);
      const p = (y * boxW + x) * 4;
      sImg.data[p] = v;
      sImg.data[p + 1] = v;
      sImg.data[p + 2] = v;
      sImg.data[p + 3] = 255;
    }
  }
  sctx.putImageData(sImg, 0, 0);

  // Resize into 20x20 box inside 28x28 canvas, then shift to center of mass (MNIST convention)
  const scale = Math.min(20 / boxW, 20 / boxH);
  const dw = Math.max(1, Math.round(boxW * scale));
  const dh = Math.max(1, Math.round(boxH * scale));

  const tmp28 = document.createElement('canvas');
  tmp28.width = 28;
  tmp28.height = 28;
  const tctx = tmp28.getContext('2d');
  tctx.fillStyle = '#000000';
  tctx.fillRect(0, 0, 28, 28);
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(softCanvas, 0, 0, boxW, boxH, Math.round((28 - dw) / 2), Math.round((28 - dh) / 2), dw, dh);

  const d28 = tctx.getImageData(0, 0, 28, 28).data;
  let mass = 0;
  let cx = 0;
  let cy = 0;
  const rawArr = new Float32Array(784);
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const val = d28[(y * 28 + x) * 4] / 255;
      rawArr[y * 28 + x] = val;
      mass += val;
      cx += x * val;
      cy += y * val;
    }
  }

  const tensor = new Float32Array(784);
  if (mass > 0) {
    const shiftX = Math.round(13.5 - cx / mass);
    const shiftY = Math.round(13.5 - cy / mass);
    for (let y = 0; y < 28; y++) {
      for (let x = 0; x < 28; x++) {
        const srcX = x - shiftX;
        const srcY = y - shiftY;
        if (srcX >= 0 && srcX < 28 && srcY >= 0 && srcY < 28) {
          tensor[y * 28 + x] = rawArr[srcY * 28 + srcX];
        }
      }
    }
  }

  return { status: 'digit', inkRatio, tensor };
}

/**
 * Classifies a 28x28 Float32Array tensor into Sudoku digit 1..9 with calibrated softmax confidence.
 */
export async function classifyDigitCNN(tensorData, modelBytes = null) {
  const session = await getDigitSession(modelBytes);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const inputTensor = new ort.Tensor('float32', tensorData, [1, 1, 28, 28]);
  const out = await session.run({ [inputName]: inputTensor });
  const logits = out[outputName].data;

  // Softmax over Sudoku digits 1..9 (index 1..9)
  let maxLogit = -Infinity;
  for (let d = 1; d <= 9; d++) {
    if (logits[d] > maxLogit) maxLogit = logits[d];
  }
  let sumExp = 0;
  const probs = new Float32Array(10);
  for (let d = 1; d <= 9; d++) {
    const e = Math.exp(logits[d] - maxLogit);
    probs[d] = e;
    sumExp += e;
  }

  let bestDigit = 1;
  let bestProb = 0;
  let secondBestProb = 0;
  for (let d = 1; d <= 9; d++) {
    probs[d] /= sumExp;
    if (probs[d] > bestProb) {
      secondBestProb = bestProb;
      bestProb = probs[d];
      bestDigit = d;
    } else if (probs[d] > secondBestProb) {
      secondBestProb = probs[d];
    }
  }

  let confidence = Math.round(bestProb * 100);
  const margin = bestProb - secondBestProb;
  if (logits[0] > logits[bestDigit] || margin < 0.18) {
    confidence = Math.min(confidence, 62);
  }

  return {
    digit: bestDigit,
    confidence,
    probs,
  };
}
