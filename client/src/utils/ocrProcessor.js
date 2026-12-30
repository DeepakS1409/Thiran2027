import { createWorker, PSM } from 'tesseract.js';
import {
  toGrayscale,
  gaussianBlur3x3,
  adaptiveThreshold,
  detectPaperBoundary,
  warpPerspective,
  estimateSkewAngle,
  detectAndRectifySudokuGrid,
  decodeSheetQR,
} from './cvProcessor.js';
import { prepareCellTensor28x28, classifyDigitCNN } from './digitCnn.js';

/**
 * Full image preprocessing pipeline:
 * 1. Optional user crop
 * 2. Optional automatic paper boundary detection + perspective warp
 * 3. Noise reduction (3x3 Gaussian) + adaptive thresholding
 * 4. Skew estimation & rotation correction (-detectedSkewDeg + manual rotationDeg)
 * 5. Mild contrast normalization (preserving local detail for shadows)
 * 6. 10x10 Sudoku grid line detection & 720x720 square rectification
 */
export function preprocessSheetImage(
  imageElement,
  {
    rotationDeg = 0,
    contrastBoost = true,
    crop = null,
    autoPerspective = true,
    autoDeskew = true,
    manualGridCorners = null,
  } = {}
) {
  const w = imageElement.naturalWidth || imageElement.width;
  const h = imageElement.naturalHeight || imageElement.height;

  const sx = crop ? Math.round(crop.x * w) : 0;
  const sy = crop ? Math.round(crop.y * h) : 0;
  const sw = crop ? Math.max(10, Math.round(crop.w * w)) : w;
  const sh = crop ? Math.max(10, Math.round(crop.h * h)) : h;

  let workCanvas = document.createElement('canvas');
  workCanvas.width = sw;
  workCanvas.height = sh;
  let wctx = workCanvas.getContext('2d');
  wctx.fillStyle = '#ffffff';
  wctx.fillRect(0, 0, sw, sh);
  wctx.drawImage(imageElement, sx, sy, sw, sh, 0, 0, sw, sh);

  const maxDim = 1500;
  if (sw > maxDim || sh > maxDim) {
    const scale = Math.min(maxDim / sw, maxDim / sh);
    const scaled = document.createElement('canvas');
    scaled.width = Math.round(sw * scale);
    scaled.height = Math.round(sh * scale);
    scaled.getContext('2d').drawImage(workCanvas, 0, 0, scaled.width, scaled.height);
    workCanvas = scaled;
    wctx = workCanvas.getContext('2d');
  }

  let paperDetected = false;
  if (autoPerspective) {
    const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
    const gray = gaussianBlur3x3(
      toGrayscale(imgData.data, workCanvas.width, workCanvas.height),
      workCanvas.width,
      workCanvas.height
    );
    const paper = detectPaperBoundary(gray, workCanvas.width, workCanvas.height);
    if (paper.detected) {
      paperDetected = true;
      workCanvas = warpPerspective(workCanvas, paper.corners, 1050, 1485);
      wctx = workCanvas.getContext('2d');
    }
  }

  const curW = workCanvas.width;
  const curH = workCanvas.height;
  const curData = wctx.getImageData(0, 0, curW, curH);
  const blurred = gaussianBlur3x3(toGrayscale(curData.data, curW, curH), curW, curH);
  const bin = adaptiveThreshold(blurred, curW, curH);

  let detectedSkewDeg = 0;
  if (autoDeskew) {
    detectedSkewDeg = estimateSkewAngle(bin, curW, curH);
  }

  // Negate detected clockwise skew to straighten upright
  const totalRotation = rotationDeg - detectedSkewDeg;
  if (Math.abs(totalRotation) > 0.2) {
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = curW;
    rotCanvas.height = curH;
    const rctx = rotCanvas.getContext('2d');
    rctx.fillStyle = '#ffffff';
    rctx.fillRect(0, 0, curW, curH);
    rctx.translate(curW / 2, curH / 2);
    rctx.rotate((totalRotation * Math.PI) / 180);
    rctx.drawImage(workCanvas, -curW / 2, -curH / 2);
    workCanvas = rotCanvas;
    wctx = workCanvas.getContext('2d');
  }

  if (contrastBoost) {
    const imgData = wctx.getImageData(0, 0, curW, curH);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      // Gentle stretch that avoids crushing shadowed strokes
      const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.2 + 128));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    wctx.putImageData(imgData, 0, 0);
  }

  // Detect 10x10 grid lines and rectify Sudoku grid into 720x720 square
  const finalData = wctx.getImageData(0, 0, curW, curH);
  const finalBin = adaptiveThreshold(
    gaussianBlur3x3(toGrayscale(finalData.data, curW, curH), curW, curH),
    curW,
    curH,
    0.10
  );
  const gridResult = detectAndRectifySudokuGrid(workCanvas, finalBin, curW, curH, manualGridCorners);

  return {
    canvas: workCanvas,
    paperDetected,
    detectedSkewDeg,
    gridDetected: gridResult.detected,
    gridValid: gridResult.valid,
    gridReason: gridResult.reason,
    gridCorners: gridResult.corners,
    gridBox: gridResult.gridBox,
    hLines: gridResult.hLines,
    vLines: gridResult.vLines,
    rectifiedGridCanvas: gridResult.rectifiedGridCanvas,
  };
}

function computeCellOtsu(gray) {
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
 * Extracts, binarizes, despeckles, and centers a single Sudoku cell
 * from the rectified 720x720 grid canvas using detected line coordinates.
 */
export function prepareCellForOCR(rectifiedGridCanvas, x0, y0, x1, y1) {
  const cellW = Math.max(16, x1 - x0);
  const cellH = Math.max(16, y1 - y0);
  // Trim 14% inner margin to exclude grid border lines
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
  const { thresh: otsuT, minVal, maxVal } = computeCellOtsu(gray);

  // Uniform paper without ink vs uniform dark smudge
  if (maxVal - minVal < 20) {
    if (maxVal < 140) {
      return { status: 'uncertain', inkRatio: 1, cellCanvas: null };
    }
    return { status: 'empty', inkRatio: 0, cellCanvas: null };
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
    return { status: 'empty', inkRatio: 0, cellCanvas: null };
  }

  const adapBin = adaptiveThreshold(gray, sw, sh, 0.10);
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < gray.length; i++) {
    // Combine Otsu (preserves solid thick strokes) with adaptive threshold (handles shadows)
    bin[i] = (gray[i] <= otsuT && gray[i] < bgMean - 18) || adapBin[i] ? 1 : 0;
  }

  // Despeckle: remove isolated single dark pixels with < 2 dark neighbors
  const clean = new Uint8Array(sw * sh);
  let darkCount = 0;
  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;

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
        darkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const total = sw * sh;
  const inkRatio = darkCount / total;

  // Empty cell (low threshold preserves thin handwritten '1' or '7')
  if (darkCount < 14 || inkRatio < 0.004) {
    return { status: 'empty', inkRatio, cellCanvas: null };
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;

  // Smudge or tiny noise speck -> mark uncertain rather than assuming 0
  if (inkRatio >= 0.70 || (boxW < 4 && boxH < 6)) {
    return { status: 'uncertain', inkRatio, cellCanvas: null };
  }

  // Render clean binary digit centered in a 128x128 white-padded canvas for Tesseract LSTM
  const binCanvas = document.createElement('canvas');
  binCanvas.width = sw;
  binCanvas.height = sh;
  const bctx = binCanvas.getContext('2d');
  const outImg = bctx.createImageData(sw, sh);
  for (let i = 0; i < clean.length; i++) {
    const val = clean[i] ? 0 : 255;
    outImg.data[i * 4] = val;
    outImg.data[i * 4 + 1] = val;
    outImg.data[i * 4 + 2] = val;
    outImg.data[i * 4 + 3] = 255;
  }
  bctx.putImageData(outImg, 0, 0);

  const outSize = 128;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const octx = outCanvas.getContext('2d');
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, outSize, outSize);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';

  const targetBox = 76;
  const scale = Math.min(targetBox / boxW, targetBox / boxH);
  const dw = Math.max(1, Math.round(boxW * scale));
  const dh = Math.max(1, Math.round(boxH * scale));
  const dx = Math.round((outSize - dw) / 2);
  const dy = Math.round((outSize - dh) / 2);

  octx.drawImage(binCanvas, minX, minY, boxW, boxH, dx, dy, dw, dh);

  return { status: 'digit', inkRatio, cellCanvas: outCanvas };
}

export const PARTICIPANT_FIELD_SCHEMAS = [
  {
    key: 'participantName',
    resultKey: 'detectedName',
    type: 'name',
    // A4 template: label "Participant Name:" at x=19..51mm, write-in line x=52..118mm, baseline y=58mm
    valueBoxMm: { x0: 51.5, y0: 50.2, x1: 120.5, y1: 60.5 },
    labelAliases: ['participant name', 'name'],
  },
  {
    key: 'registerNumber',
    resultKey: 'detectedRegNo',
    type: 'registerNumber',
    // A4 template: label "Register No.:" at x=122..145mm, write-in line x=146..191mm, baseline y=58mm
    valueBoxMm: { x0: 145.0, y0: 50.2, x1: 194.5, y1: 60.5 },
    labelAliases: ['register no', 'register number', 'reg no', 'reg number'],
  },
  {
    key: 'college',
    resultKey: 'detectedCollege',
    type: 'text',
    // A4 template: label "College Name:" at x=19..45mm, write-in line x=46..191mm, baseline y=67mm
    valueBoxMm: { x0: 45.5, y0: 59.5, x1: 194.5, y1: 69.5 },
    labelAliases: ['college name', 'college'],
  },
  {
    key: 'department',
    resultKey: 'detectedDepartment',
    type: 'text',
    // A4 template: label "Department:" at x=19..42mm, write-in line x=43..118mm, baseline y=76mm
    valueBoxMm: { x0: 42.5, y0: 68.5, x1: 120.5, y1: 79.0 },
    labelAliases: ['department', 'dept'],
  },
  {
    key: 'mobileNumber',
    resultKey: 'detectedMobileNumber',
    type: 'mobileNumber',
    // A4 template: label "Mobile No.:" at x=19..41mm, write-in line x=42..118mm, baseline y=83mm
    valueBoxMm: { x0: 41.5, y0: 78.2, x1: 120.5, y1: 85.8 },
    labelAliases: ['mobile no', 'mobile number', 'mobile', 'phone'],
  },
];

const STATIC_TEMPLATE_PHRASES = [
  'participant name',
  'register no',
  'register number',
  'reg no',
  'reg number',
  'college name',
  'college',
  'department',
  'dept',
  'mobile no',
  'mobile number',
  'question id',
  'year',
  'class',
  'thiran',
  'thiran 2027',
  'thiran 2026',
  'sudoku challenge',
  'round 1',
  'round 2',
  'easy',
  'medium',
  'instructions',
  'fill every row',
  'write digits',
  'do not overwrite',
  'scoring',
];

function normalizeForLabelCheck(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isPrintedLabelOrTemplateText(value, fieldSchemas = PARTICIPANT_FIELD_SCHEMAS) {
  const norm = normalizeForLabelCheck(value);
  if (!norm) return true;

  const allLabels = new Set(STATIC_TEMPLATE_PHRASES);
  for (const f of fieldSchemas) {
    for (const alias of f.labelAliases || []) {
      allLabels.add(normalizeForLabelCheck(alias));
    }
  }

  if (allLabels.has(norm)) return true;

  // Reject if the extracted text is composed solely of known label words
  const tokens = norm.split(' ').filter(Boolean);
  const labelWords = new Set(
    Array.from(allLabels)
      .flatMap((p) => p.split(' '))
      .filter((w) => w.length >= 2)
  );
  if (tokens.length > 0 && tokens.every((t) => labelWords.has(t))) {
    return true;
  }
  return false;
}

export function sanitizeAndValidateFieldValue(
  rawText,
  fieldSchema,
  confidence = 100,
  minConfidence = 55,
  fieldSchemas = PARTICIPANT_FIELD_SCHEMAS
) {
  let cleaned = String(rawText || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip accidental leading label if handwriting started very close to the printed label
  for (const alias of fieldSchema.labelAliases || []) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
    cleaned = cleaned.replace(new RegExp(`^${escaped}\\.?\\s*[:\\-]?\\s*`, 'i'), '').trim();
  }

  // Trim leading/trailing punctuation and underline artifacts
  cleaned = cleaned.replace(/^[:\-_.\s]+|[:\-_.\s]+$/g, '').trim();

  const rawConf = Number(confidence || 0);
  const normConf = rawConf > 0 && rawConf <= 1 ? Math.round(rawConf * 100) : Math.round(rawConf);

  if (!cleaned || isPrintedLabelOrTemplateText(cleaned, fieldSchemas)) {
    return { value: '', rawValue: String(rawText || '').trim(), confidence: 0, empty: !cleaned, needsReview: false };
  }

  if (/question\s*id|thiran[-_\s]?r[12]/i.test(cleaned)) {
    return { value: '', rawValue: String(rawText || '').trim(), confidence: 0, empty: false, needsReview: false };
  }

  if (normConf < minConfidence) {
    return { value: '', rawValue: cleaned, confidence: normConf, empty: false, needsReview: true, reason: 'low_confidence' };
  }

  if (fieldSchema.type === 'registerNumber') {
    const reg = cleaned.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9\-/]{0,17}$/.test(reg) || isPrintedLabelOrTemplateText(reg, fieldSchemas)) {
      return { value: '', rawValue: cleaned, confidence: normConf, empty: false, needsReview: true, reason: 'invalid_format' };
    }
    return { value: reg, rawValue: String(rawText || '').trim(), confidence: normConf, empty: false, needsReview: false };
  }

  if (fieldSchema.type === 'mobileNumber') {
    let digits = cleaned.replace(/[\s\-()+]/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    }
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return {
        value: '',
        rawValue: cleaned,
        confidence: normConf,
        empty: false,
        needsReview: true,
        reason: 'invalid_indian_mobile',
      };
    }
    return { value: digits, rawValue: String(rawText || '').trim(), confidence: normConf, empty: false, needsReview: false };
  }

  if (fieldSchema.type === 'name') {
    if (!/[A-Za-z].*[A-Za-z]/.test(cleaned) || cleaned.length < 2 || cleaned.length > 55) {
      return { value: '', rawValue: cleaned, confidence: normConf, empty: false, needsReview: true, reason: 'invalid_format' };
    }
    return { value: cleaned, rawValue: String(rawText || '').trim(), confidence: normConf, empty: false, needsReview: false };
  }

  // Generic text field (college, department, year, class, etc.)
  if (!/[A-Za-z0-9]/.test(cleaned) || cleaned.length > 75) {
    return { value: '', rawValue: cleaned, confidence: normConf, empty: false, needsReview: true, reason: 'invalid_format' };
  }
  return { value: cleaned, rawValue: String(rawText || '').trim(), confidence: normConf, empty: false, needsReview: false };
}

export function computeA4Transform({ width, height, paperDetected, gridBox, gridCorners = null }) {
  if (paperDetected) {
    return {
      mmToX: (mm) => (mm / 210) * width,
      mmToY: (mm) => (mm / 297) * height,
      mmToPoint: (mmX, mmY) => ({ x: (mmX / 210) * width, y: (mmY / 297) * height }),
    };
  }
  if (Array.isArray(gridCorners) && gridCorners.length === 4) {
    const tlx = gridCorners[0].x * width;
    const tly = gridCorners[0].y * height;
    const ux = (gridCorners[1].x * width - tlx) / 144;
    const uy = (gridCorners[1].y * height - tly) / 144;
    const vx = (gridCorners[3].x * width - tlx) / 144;
    const vy = (gridCorners[3].y * height - tly) / 144;
    if (Math.hypot(ux, uy) > 0.2 && Math.hypot(vx, vy) > 0.2) {
      const mmToPoint = (mmX, mmY) => ({
        x: tlx + (mmX - 33) * ux + (mmY - 89) * vx,
        y: tly + (mmX - 33) * uy + (mmY - 89) * vy,
      });
      return {
        mmToX: (mm) => mmToPoint(mm, 89).x,
        mmToY: (mm) => mmToPoint(33, mm).y,
        mmToPoint,
      };
    }
  }
  if (gridBox && gridBox.w > 0.05 && gridBox.h > 0.05) {
    // Sudoku grid on A4 template: x=33..177mm (144mm), y=89..233mm (144mm)
    const scaleX = (gridBox.w * width) / 144;
    const scaleY = (gridBox.h * height) / 144;
    const originX = gridBox.x * width - 33 * scaleX;
    const originY = gridBox.y * height - 89 * scaleY;
    return {
      mmToX: (mm) => originX + mm * scaleX,
      mmToY: (mm) => originY + mm * scaleY,
      mmToPoint: (mmX, mmY) => ({ x: originX + mmX * scaleX, y: originY + mmY * scaleY }),
    };
  }
  return null;
}

function getBoxPixelRect(processedCanvas, boxMm, transform) {
  if (typeof transform?.mmToPoint === 'function') {
    const p00 = transform.mmToPoint(boxMm.x0, boxMm.y0);
    const p10 = transform.mmToPoint(boxMm.x1, boxMm.y0);
    const p11 = transform.mmToPoint(boxMm.x1, boxMm.y1);
    const p01 = transform.mmToPoint(boxMm.x0, boxMm.y1);
    const x0 = Math.max(0, Math.round(Math.min(p00.x, p10.x, p11.x, p01.x)));
    const y0 = Math.max(0, Math.round(Math.min(p00.y, p10.y, p11.y, p01.y)));
    const x1 = Math.min(processedCanvas.width, Math.round(Math.max(p00.x, p10.x, p11.x, p01.x)));
    const y1 = Math.min(processedCanvas.height, Math.round(Math.max(p00.y, p10.y, p11.y, p01.y)));
    return { x0, y0, x1, y1 };
  }
  return {
    x0: Math.max(0, Math.round(transform.mmToX(boxMm.x0))),
    y0: Math.max(0, Math.round(transform.mmToY(boxMm.y0))),
    x1: Math.min(processedCanvas.width, Math.round(transform.mmToX(boxMm.x1))),
    y1: Math.min(processedCanvas.height, Math.round(transform.mmToY(boxMm.y1))),
  };
}

export function prepareFieldBoxForOCR(processedCanvas, boxMm, transform) {
  if (!transform || !boxMm) return { empty: true, canvas: null };

  const x0 = Math.max(0, Math.round(transform.mmToX(boxMm.x0)));
  const y0 = Math.max(0, Math.round(transform.mmToY(boxMm.y0)));
  const x1 = Math.min(processedCanvas.width, Math.round(transform.mmToX(boxMm.x1)));
  const y1 = Math.min(processedCanvas.height, Math.round(transform.mmToY(boxMm.y1)));

  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 16 || sh < 10) return { empty: true, canvas: null };

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = sw;
  rawCanvas.height = sh;
  const rctx = rawCanvas.getContext('2d');
  rctx.drawImage(processedCanvas, x0, y0, sw, sh, 0, 0, sw, sh);

  const imgData = rctx.getImageData(0, 0, sw, sh);
  const gray = gaussianBlur3x3(toGrayscale(imgData.data, sw, sh), sw, sh);
  const { thresh: otsuT, minVal, maxVal } = computeCellOtsu(gray);
  if (maxVal - minVal < 18 && maxVal >= 140) {
    return { empty: true, canvas: null };
  }

  const adap = adaptiveThreshold(gray, sw, sh, 0.10);
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < gray.length; i++) {
    bin[i] = gray[i] <= otsuT || adap[i] ? 1 : 0;
  }

  // Suppress horizontal underline rules in the bottom 35% of the write-in box
  const underlineStart = Math.floor(sh * 0.65);
  for (let y = underlineStart; y < sh; y++) {
    let rowDark = 0;
    for (let x = 0; x < sw; x++) {
      if (bin[y * sw + x]) rowDark++;
    }
    if (rowDark >= sw * 0.50) {
      for (let x = 0; x < sw; x++) bin[y * sw + x] = 0;
    }
  }

  let darkCount = 0;
  for (let i = 0; i < bin.length; i++) {
    if (bin[i]) darkCount++;
  }
  const inkRatio = darkCount / (sw * sh);
  if (darkCount < 18 || inkRatio < 0.004) {
    return { empty: true, canvas: null };
  }

  const scale = 2;
  const pad = 12;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw * scale + pad * 2;
  outCanvas.height = sh * scale + pad * 2;
  const octx = outCanvas.getContext('2d');
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  const binCanvas = document.createElement('canvas');
  binCanvas.width = sw;
  binCanvas.height = sh;
  const bctx = binCanvas.getContext('2d');
  const outImg = bctx.createImageData(sw, sh);
  for (let i = 0; i < bin.length; i++) {
    const v = bin[i] ? 0 : 255;
    outImg.data[i * 4] = v;
    outImg.data[i * 4 + 1] = v;
    outImg.data[i * 4 + 2] = v;
    outImg.data[i * 4 + 3] = 255;
  }
  bctx.putImageData(outImg, 0, 0);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(binCanvas, 0, 0, sw, sh, pad, pad, sw * scale, sh * scale);

  return { empty: false, canvas: outCanvas };
}

/**
 * Prepares a cropped Region A write-in box preserving soft grayscale stroke gradients
 * (for Gemini Vision and grayscale-preserving Tesseract fallback) while suppressing underlines.
 */
export function prepareFieldBoxGrayscaleForVision(processedCanvas, boxMm, transform) {
  if (!transform || !boxMm) return { empty: true, canvas: null, dataUrl: '' };

  const { x0, y0, x1, y1 } = getBoxPixelRect(processedCanvas, boxMm, transform);

  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 16 || sh < 10) return { empty: true, canvas: null, dataUrl: '' };

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = sw;
  rawCanvas.height = sh;
  const rctx = rawCanvas.getContext('2d');
  rctx.drawImage(processedCanvas, x0, y0, sw, sh, 0, 0, sw, sh);

  const imgData = rctx.getImageData(0, 0, sw, sh);
  const gray = gaussianBlur3x3(toGrayscale(imgData.data, sw, sh), sw, sh);
  const { thresh: otsuT, minVal, maxVal } = computeCellOtsu(gray);
  if (maxVal - minVal < 18 && maxVal >= 140) {
    return { empty: true, canvas: null, dataUrl: '' };
  }

  const adap = adaptiveThreshold(gray, sw, sh, 0.10);
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < gray.length; i++) {
    bin[i] = gray[i] <= otsuT || adap[i] ? 1 : 0;
  }

  // Suppress horizontal underline rules in the bottom 35%
  const underlineStart = Math.floor(sh * 0.65);
  const underlineRows = new Uint8Array(sh);
  for (let y = underlineStart; y < sh; y++) {
    let rowDark = 0;
    for (let x = 0; x < sw; x++) {
      if (bin[y * sw + x]) rowDark++;
    }
    if (rowDark >= sw * 0.50) {
      underlineRows[y] = 1;
      for (let x = 0; x < sw; x++) bin[y * sw + x] = 0;
    }
  }

  let darkCount = 0;
  for (let i = 0; i < bin.length; i++) {
    if (bin[i]) darkCount++;
  }
  const inkRatio = darkCount / (sw * sh);
  if (darkCount < 12 || inkRatio < 0.0008) {
    return { empty: true, canvas: null, dataUrl: '' };
  }

  // Soft-normalized grayscale (whitens paper background & underline, preserves pen anti-aliasing)
  const span = Math.max(25, maxVal - minVal);
  const softCanvas = document.createElement('canvas');
  softCanvas.width = sw;
  softCanvas.height = sh;
  const sctx = softCanvas.getContext('2d');
  const outImg = sctx.createImageData(sw, sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = y * sw + x;
      let v = 255;
      if (!underlineRows[y]) {
        const norm = Math.max(0, Math.min(1, (gray[idx] - minVal) / span));
        v = Math.round(norm * 255);
      }
      const p = idx * 4;
      outImg.data[p] = v;
      outImg.data[p + 1] = v;
      outImg.data[p + 2] = v;
      outImg.data[p + 3] = 255;
    }
  }
  sctx.putImageData(outImg, 0, 0);

  const scale = 2;
  const pad = 10;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw * scale + pad * 2;
  outCanvas.height = sh * scale + pad * 2;
  const octx = outCanvas.getContext('2d');
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(softCanvas, 0, 0, sw, sh, pad, pad, sw * scale, sh * scale);

  const dataUrl = typeof outCanvas.toDataURL === 'function' ? outCanvas.toDataURL('image/png') : '';
  return { empty: false, canvas: outCanvas, dataUrl };
}

function levenshtein(a, b) {
  const s = String(a || '').toLowerCase();
  const t = String(b || '').toLowerCase();
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const dp = Array.from({ length: s.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= t.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[s.length][t.length];
}

/**
 * Finds a matching registered participant for optional suggestion ONLY.
 * Never overwrites or alters the extracted handwritten OCR values.
 */
export function matchParticipantRoster(fieldValues, _fieldStatus, participants = []) {
  if (!Array.isArray(participants) || participants.length === 0) return { matched: false, participant: null };

  const reg = String(fieldValues.registerNumber || '').trim().toUpperCase();
  let best = null;

  if (reg) {
    best = participants.find((p) => String(p.registerNumber || '').toUpperCase() === reg) || null;
    if (!best && reg.length >= 3) {
      let bestDist = Infinity;
      for (const p of participants) {
        const d = levenshtein(reg, String(p.registerNumber || '').toUpperCase());
        if (d <= 1 && d < bestDist) {
          bestDist = d;
          best = p;
        }
      }
    }
  }

  if (!best && fieldValues.participantName) {
    const name = String(fieldValues.participantName).trim().toLowerCase();
    let bestDist = Infinity;
    for (const p of participants) {
      const pName = String(p.name || '').trim().toLowerCase();
      if (!pName) continue;
      const d = levenshtein(name, pName);
      const maxAllowed = Math.max(1, Math.floor(pName.length * 0.2));
      if (d <= maxAllowed && d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }

  if (!best) return { matched: false, participant: null };
  return {
    matched: true,
    participant: {
      registerNumber: best.registerNumber || '',
      name: best.name || '',
      college: best.college || '',
      department: best.department || '',
      mobileNumber: best.mobileNumber || best.phone || '',
    },
  };
}

export function parseHeaderFieldsFallback(headerText, fieldSchemas = PARTICIPANT_FIELD_SCHEMAS) {
  const results = {};
  const lines = String(headerText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !/^(?:thiran\s*20\d\d|sri\s+eshwar\s+college\s+of\s+engineering|sudoku\s+challenge|instructions\s*:)/i.test(
          l
        )
    );

  const allLabelBoundary = fieldSchemas
    .flatMap((f) => f.labelAliases || [])
    .concat(['question id'])
    .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'))
    .join('|');

  for (const field of fieldSchemas) {
    let extracted = '';
    for (const alias of field.labelAliases || []) {
      const aliasRe = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
      const lineRe = new RegExp(
        `(?:^|\\s)${aliasRe}\\.?\\s*[:\\-]\\s*(.*?)(?=(?:${allLabelBoundary})\\.?\\s*[:\\-]|$)`,
        'i'
      );
      for (const line of lines) {
        const m = line.match(lineRe);
        if (m && m[1]) {
          const candidate = sanitizeAndValidateFieldValue(m[1], field, 100, 55, fieldSchemas);
          if (candidate.value) {
            extracted = candidate.value;
            break;
          }
        }
      }
      if (extracted) break;
    }
    results[field.key] = extracted;
  }
  return results;
}

export function computeRegionABounds({ width, height, paperDetected, gridBox }) {
  // Region A is strictly above the Sudoku grid (Region B starts at y=89mm on A4)
  let bottomY = Math.round(height * 0.30);
  if (gridBox && gridBox.y > 0.08) {
    bottomY = Math.max(20, Math.round(gridBox.y * height) - 4);
  } else if (paperDetected) {
    bottomY = Math.round((86 / 297) * height);
  }
  bottomY = Math.min(height, Math.max(20, bottomY));
  return { x: 0, y: 0, width, height: bottomY };
}

export function validateScanStructure({
  hLines,
  vLines,
  recognizedGrid,
  confidenceGrid,
  fieldValues = {},
  fieldSchemas = PARTICIPANT_FIELD_SCHEMAS,
}) {
  const errors = [];
  const validH =
    Array.isArray(hLines) &&
    hLines.length === 10 &&
    hLines.every((v, i) => i === 0 || v > hLines[i - 1]);
  const validV =
    Array.isArray(vLines) &&
    vLines.length === 10 &&
    vLines.every((v, i) => i === 0 || v > vLines[i - 1]);

  if (!validH || !validV) {
    errors.push('Sudoku grid must have 10 horizontal and 10 vertical boundaries (9×9 = 81 cells).');
  }

  const validGrid =
    Array.isArray(recognizedGrid) &&
    recognizedGrid.length === 9 &&
    recognizedGrid.every(
      (row) => Array.isArray(row) && row.length === 9 && row.every((c) => Number.isInteger(c) && c >= 0 && c <= 9)
    );
  const validConf =
    Array.isArray(confidenceGrid) &&
    confidenceGrid.length === 9 &&
    confidenceGrid.every((row) => Array.isArray(row) && row.length === 9);

  if (!validGrid || !validConf) {
    errors.push('Recognized Sudoku output must be a 9×9 matrix (81 cells).');
  }

  for (const field of fieldSchemas) {
    const val = fieldValues[field.key];
    if (val && isPrintedLabelOrTemplateText(val, fieldSchemas)) {
      errors.push(`Field "${field.key}" matched static template label "${val}".`);
    }
  }

  return {
    valid: errors.length === 0,
    rows: 9,
    cols: 9,
    totalCells: 81,
    errors,
  };
}

/**
 * Runs QR decoding, Region A (participant details above grid) OCR,
 * and Region B (9x9 = 81 cells) Sudoku digit OCR.
 */
let geminiCooldownUntil = 0;
let geminiCooldownReason = '';
let geminiCooldownErrorType = '';

export function getGeminiCooldownState() {
  const remainingMs = Math.max(0, geminiCooldownUntil - Date.now());
  return {
    active: remainingMs > 0,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    reason: geminiCooldownReason,
    errorType: geminiCooldownErrorType,
  };
}

export function resetGeminiCooldown() {
  geminiCooldownUntil = 0;
  geminiCooldownReason = '';
  geminiCooldownErrorType = '';
}

export async function analyzeAnswerSheet({
  processedCanvas,
  rectifiedGridCanvas,
  hLines,
  vLines,
  paperDetected = false,
  gridBox = null,
  gridCorners = null,
  gridValid = false,
  gridReason = '',
  givenPuzzle = null,
  fieldSchemas = PARTICIPANT_FIELD_SCHEMAS,
  recognizeHandwritingOnline = null,
  participants = [],
  skipRegionAOcr = false,
  onProgress = () => {},
}) {
  const has10Boundaries =
    Array.isArray(hLines) &&
    hLines.length === 10 &&
    Array.isArray(vLines) &&
    vLines.length === 10 &&
    hLines.every((v, i) => i === 0 || v > hLines[i - 1]) &&
    vLines.every((v, i) => i === 0 || v > vLines[i - 1]);

  if (!gridValid || !rectifiedGridCanvas || !has10Boundaries) {
    throw new Error(
      gridReason ||
        '9×9 Sudoku grid boundaries (10×10 lines) could not be reliably locked. Please retake or adjust rotation/crop so all 4 grid corners are clear.'
    );
  }

  onProgress('Decoding QR code...');
  const qrResult = decodeSheetQR(processedCanvas);

  let worker = null;
  const ensureTesseractWorker = async () => {
    if (!worker) worker = await createWorker('eng');
    return worker;
  };

  try {
    let headerText = '';
    let headerConfidence = 100;
    let detectedQuestionId = qrResult?.questionId || '';
    let detectedRound = qrResult?.round || null;

    const fieldValues = {};
    const fieldStatus = {};
    const fieldCrops = {};
    const fieldDiagnostics = {};
    const uncertainFields = [];
    let regionAEngine = skipRegionAOcr ? 'Skipped (Round 3 Assigned)' : 'Tesseract Fallback';
    let regionAModel = '';
    let geminiQuotaExhausted = false;
    let geminiErrorType = '';
    let geminiNotice = '';
    let rawGeminiText = '';
    let rosterSuggestion = null;

    if (!skipRegionAOcr) {
      // REGION A: Participant Details & Question ID strictly ABOVE the Sudoku grid
      onProgress('Region A: Extracting Question ID & participant details above grid...');
      const regionA = computeRegionABounds({
        width: processedCanvas.width,
        height: processedCanvas.height,
        paperDetected,
        gridBox,
      });
      const headerCanvas = document.createElement('canvas');
      headerCanvas.width = regionA.width;
      headerCanvas.height = regionA.height;
      headerCanvas
        .getContext('2d')
        .drawImage(
          processedCanvas,
          regionA.x,
          regionA.y,
          regionA.width,
          regionA.height,
          0,
          0,
          regionA.width,
          regionA.height
        );

      const tWorker = await ensureTesseractWorker();
      const headerRes = await tWorker.recognize(headerCanvas);
      headerText = headerRes.data.text || '';
      headerConfidence = Math.round(headerRes.data.confidence || 0);

      const qMatch = headerText.match(/THIRAN[-_\s]?R([123])[-_\s]?(\d{3})/i);
      const ocrQuestionId = qMatch ? `THIRAN-R${qMatch[1]}-${qMatch[2]}` : '';
      detectedQuestionId = qrResult?.questionId || ocrQuestionId;

      const roundMatch = headerText.match(/ROUND\s*([123])/i);
      detectedRound = qrResult?.round || (roundMatch ? Number(roundMatch[1]) : null);
    }

    // 1b. Template-guided value-region cropping for all configured participant fields (skipped in Round 3)
    const transform = skipRegionAOcr
      ? null
      : computeA4Transform({
          width: processedCanvas.width,
          height: processedCanvas.height,
          paperDetected,
          gridBox,
          gridCorners,
        });

    if (!skipRegionAOcr && transform) {
      const preparedBoxes = new Map();
      const onlinePayload = [];

      for (const field of fieldSchemas) {
        const box = prepareFieldBoxGrayscaleForVision(processedCanvas, field.valueBoxMm, transform);
        preparedBoxes.set(field.key, box);
        if (box.dataUrl) {
          fieldCrops[field.key] = box.dataUrl;
        }
        if (!box.empty && box.dataUrl) {
          onlinePayload.push({
            key: field.key,
            label: field.labelAliases?.[0] || field.key,
            imageBase64: box.dataUrl,
          });
        }
      }

      let onlineFields = null;
      if (onlinePayload.length > 0 && typeof recognizeHandwritingOnline === 'function') {
        const cooldown = getGeminiCooldownState();
        if (cooldown.active) {
          geminiQuotaExhausted = cooldown.errorType === 'quota_exhausted';
          geminiErrorType = cooldown.errorType;
          geminiNotice = `${cooldown.reason} (Retrying Gemini after ${cooldown.remainingSeconds}s cooldown)`;
        } else {
          try {
            onProgress('Region A: Recognizing handwritten details (Gemini)...');
            const onlineRes = await recognizeHandwritingOnline(onlinePayload);
            if (onlineRes?.ok && onlineRes.fields) {
              resetGeminiCooldown();
              onlineFields = onlineRes.fields;
              rawGeminiText = onlineRes.rawResponseText || '';
              regionAEngine = 'Gemini';
              regionAModel = onlineRes.model || 'gemini-3.5-flash-lite';
            } else {
              geminiQuotaExhausted = Boolean(onlineRes?.quotaExhausted);
              geminiErrorType = onlineRes?.errorType || (geminiQuotaExhausted ? 'quota_exhausted' : 'api_error');
              geminiNotice = onlineRes?.reason || 'Switched to Tesseract Fallback.';
              const cdSec = Number(onlineRes?.cooldownSeconds || 0);
              if (cdSec > 0) {
                geminiCooldownUntil = Date.now() + cdSec * 1000;
                geminiCooldownReason = geminiNotice;
                geminiCooldownErrorType = geminiErrorType;
              }
            }
          } catch (err) {
            geminiErrorType = 'network_error';
            geminiNotice = err?.message
              ? `Gemini network error (${err.message}). Switched to Tesseract Fallback.`
              : 'Gemini network error. Switched to Tesseract Fallback.';
            geminiCooldownUntil = Date.now() + 30_000;
            geminiCooldownReason = geminiNotice;
            geminiCooldownErrorType = geminiErrorType;
          }
        }
      }

      if (!onlineFields && onlinePayload.length > 0) {
        onProgress('Region A: Running Tesseract Fallback + Roster Match...');
        const tWorker = await ensureTesseractWorker();
        await tWorker.setParameters({
          tessedit_char_whitelist: '',
          tessedit_pageseg_mode: PSM.SINGLE_LINE,
        });
      }

      for (const field of fieldSchemas) {
        const box = preparedBoxes.get(field.key);
        if (!box || box.empty || !box.canvas) {
          fieldValues[field.key] = '';
          fieldStatus[field.key] = { value: '', rawValue: '', confidence: 0, empty: true, needsReview: false };
          fieldDiagnostics[field.key] = {
            source: 'empty-box',
            rawValue: '',
            parsedValue: '',
            confidence: 0,
            needsReview: false,
            reason: 'no_ink_detected',
          };
          continue;
        }

        let rawText = '';
        let conf = 0;
        let source = 'offline-tesseract';
        if (onlineFields && onlineFields[field.key]) {
          rawText = onlineFields[field.key].value || '';
          conf = Number(onlineFields[field.key].confidence || 0);
          source = regionAEngine;
        } else {
          const tWorker = await ensureTesseractWorker();
          const fieldRes = await tWorker.recognize(box.canvas);
          rawText = fieldRes.data.text || '';
          conf = Math.round(fieldRes.data.confidence || 0);
        }

        const validated = sanitizeAndValidateFieldValue(rawText, field, conf, 55, fieldSchemas);
        fieldValues[field.key] = validated.value;
        fieldStatus[field.key] = validated;
        fieldDiagnostics[field.key] = {
          source,
          rawValue: String(rawText || '').trim(),
          parsedValue: validated.value,
          confidence: validated.confidence,
          needsReview: Boolean(validated.needsReview),
          reason: validated.reason || (validated.value ? 'ok' : 'empty_or_filtered'),
        };
        if (validated.needsReview) {
          uncertainFields.push(field.key);
        }
      }

      if (participants.length > 0) {
        const rosterMatch = matchParticipantRoster(fieldValues, fieldStatus, participants);
        if (rosterMatch.matched) {
          rosterSuggestion = rosterMatch.participant;
        }
      }
    } else if (!skipRegionAOcr) {
      const fallback = parseHeaderFieldsFallback(headerText, fieldSchemas);
      for (const field of fieldSchemas) {
        const val = fallback[field.key] || '';
        fieldValues[field.key] = val;
        fieldStatus[field.key] = {
          value: val,
          confidence: val ? headerConfidence : 0,
          empty: !val,
          needsReview: !val && headerConfidence < 65,
        };
        if (fieldStatus[field.key].needsReview) {
          uncertainFields.push(field.key);
        }
      }
      if (participants.length > 0) {
        const rosterMatch = matchParticipantRoster(fieldValues, fieldStatus, participants);
        if (rosterMatch.matched) {
          rosterSuggestion = rosterMatch.participant;
        }
      }
    }

    const detectedName = fieldValues.participantName || '';
    const detectedRegNo = fieldValues.registerNumber || '';
    const detectedCollege = fieldValues.college || '';
    const detectedDepartment = fieldValues.department || '';
    const detectedMobileNumber = fieldValues.mobileNumber || '';

    // REGION B: 9x9 Sudoku digits (81 cells) via in-browser ONNX handwritten digit CNN (offline, zero API calls)
    const recognizedGrid = Array.from({ length: 9 }, () => Array(9).fill(0));
    const confidenceGrid = Array.from({ length: 9 }, () => Array(9).fill(100));
    const cellCropsGrid = Array.from({ length: 9 }, () => Array(9).fill(''));
    let regionBEngine = 'onnx-digit-cnn';
    let useTesseractFallback = false;

    const captureCellCrop = (r, c) => {
      try {
        const x0 = Math.max(0, Math.round(vLines[c]));
        const y0 = Math.max(0, Math.round(hLines[r]));
        const x1 = Math.min(rectifiedGridCanvas.width, Math.round(vLines[c + 1]));
        const y1 = Math.min(rectifiedGridCanvas.height, Math.round(hLines[r + 1]));
        const cw = Math.max(8, x1 - x0);
        const ch = Math.max(8, y1 - y0);
        const thumb = document.createElement('canvas');
        thumb.width = 40;
        thumb.height = 40;
        const tctx = thumb.getContext('2d');
        tctx.drawImage(rectifiedGridCanvas, x0, y0, cw, ch, 0, 0, 40, 40);
        cellCropsGrid[r][c] = thumb.toDataURL('image/png');
      } catch {
        cellCropsGrid[r][c] = '';
      }
    };

    try {
      for (let r = 0; r < 9; r++) {
        onProgress(`Region B (Digit CNN): Recognizing row ${r + 1} of 9...`);
        for (let c = 0; c < 9; c++) {
          captureCellCrop(r, c);
          if (givenPuzzle && givenPuzzle[r]?.[c] > 0) {
            recognizedGrid[r][c] = givenPuzzle[r][c];
            confidenceGrid[r][c] = 100;
            continue;
          }

          const prepared = prepareCellTensor28x28(
            rectifiedGridCanvas,
            vLines[c],
            hLines[r],
            vLines[c + 1],
            hLines[r + 1]
          );

          if (prepared.status === 'empty') {
            recognizedGrid[r][c] = 0;
            confidenceGrid[r][c] = 100;
            continue;
          }

          if (prepared.status === 'uncertain' || !prepared.tensor) {
            recognizedGrid[r][c] = 0;
            confidenceGrid[r][c] = 35;
            continue;
          }

          const pred = await classifyDigitCNN(prepared.tensor);
          recognizedGrid[r][c] = pred.digit;
          confidenceGrid[r][c] = pred.confidence;
        }
      }
    } catch {
      useTesseractFallback = true;
      regionBEngine = 'tesseract-fallback';
    }

    if (useTesseractFallback) {
      const tWorker = await ensureTesseractWorker();
      await tWorker.setParameters({
        tessedit_char_whitelist: '123456789',
        tessedit_pageseg_mode: PSM.SINGLE_CHAR,
      });
      const retryCells = [];

      for (let r = 0; r < 9; r++) {
        onProgress(`Region B (Offline OCR fallback): Recognizing row ${r + 1} of 9...`);
        for (let c = 0; c < 9; c++) {
          if (givenPuzzle && givenPuzzle[r]?.[c] > 0) {
            recognizedGrid[r][c] = givenPuzzle[r][c];
            confidenceGrid[r][c] = 100;
            continue;
          }

          const prepared = prepareCellForOCR(
            rectifiedGridCanvas,
            vLines[c],
            hLines[r],
            vLines[c + 1],
            hLines[r + 1]
          );

          if (prepared.status === 'empty') {
            recognizedGrid[r][c] = 0;
            confidenceGrid[r][c] = 100;
            continue;
          }

          if (prepared.status === 'uncertain' || !prepared.cellCanvas) {
            recognizedGrid[r][c] = 0;
            confidenceGrid[r][c] = 35;
            continue;
          }

          const res = await tWorker.recognize(prepared.cellCanvas);
          const digitStr = (res.data.text || '').replace(/[^1-9]/g, '');
          if (digitStr.length === 1) {
            recognizedGrid[r][c] = parseInt(digitStr[0], 10);
            confidenceGrid[r][c] = Math.round(res.data.confidence || 0);
          } else if (digitStr.length > 1) {
            recognizedGrid[r][c] = parseInt(digitStr[0], 10);
            confidenceGrid[r][c] = Math.min(55, Math.round(res.data.confidence || 50));
          } else {
            retryCells.push({ r, c, cellCanvas: prepared.cellCanvas });
          }
        }
      }

      if (retryCells.length > 0) {
        onProgress(`Re-checking ${retryCells.length} cell(s) with alternate OCR mode...`);
        await tWorker.setParameters({
          tessedit_char_whitelist: '123456789',
          tessedit_pageseg_mode: PSM.SINGLE_WORD,
        });
        for (const item of retryCells) {
          const res = await tWorker.recognize(item.cellCanvas);
          const digitStr = (res.data.text || '').replace(/[^1-9]/g, '');
          if (digitStr.length === 1) {
            recognizedGrid[item.r][item.c] = parseInt(digitStr[0], 10);
            confidenceGrid[item.r][item.c] = Math.round(res.data.confidence || 0);
          } else if (digitStr.length > 1) {
            recognizedGrid[item.r][item.c] = parseInt(digitStr[0], 10);
            confidenceGrid[item.r][item.c] = Math.min(55, Math.round(res.data.confidence || 50));
          } else {
            recognizedGrid[item.r][item.c] = 0;
            confidenceGrid[item.r][item.c] = 35;
          }
        }
      }
    }

    const scanValidation = validateScanStructure({
      hLines,
      vLines,
      recognizedGrid,
      confidenceGrid,
      fieldValues,
      fieldSchemas,
    });

    onProgress('Analysis complete.');
    return {
      qrDecoded: Boolean(qrResult),
      detectedQuestionId,
      detectedRound,
      detectedRegNo,
      detectedName,
      detectedCollege,
      detectedDepartment,
      detectedMobileNumber,
      fieldValues,
      fieldStatus,
      fieldCrops,
      fieldDiagnostics,
      rawGeminiText,
      rosterSuggestion,
      uncertainFields,
      headerConfidence,
      headerText,
      recognizedGrid,
      confidenceGrid,
      cellCropsGrid,
      scanValidation,
      regionAEngine,
      regionAModel,
      regionBEngine,
      geminiQuotaExhausted,
      geminiErrorType,
      geminiNotice,
    };
  } finally {
    if (worker) await worker.terminate();
  }
}
