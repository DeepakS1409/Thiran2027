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

function extractField(text, regex) {
  const m = text.match(regex);
  return m ? m[1].trim() : '';
}

/**
 * Runs QR decoding, header OCR (participant details), and exact 81-cell digit OCR
 * using the rectified 720x720 grid and detected 10x10 boundaries.
 */
export async function analyzeAnswerSheet({
  processedCanvas,
  rectifiedGridCanvas,
  hLines,
  vLines,
  gridValid = false,
  gridReason = '',
  givenPuzzle = null,
  onProgress = () => {},
}) {
  if (!gridValid || !rectifiedGridCanvas || !hLines || !vLines) {
    throw new Error(
      gridReason ||
        'Sudoku grid boundaries could not be reliably locked. Please retake or adjust rotation/crop so all 4 grid corners are clear.'
    );
  }

  onProgress('Decoding QR code & initializing OCR...');
  const qrResult = decodeSheetQR(processedCanvas);

  const worker = await createWorker('eng');

  try {
    // 1. Scan top header for Question ID & Participant Details
    onProgress('Extracting participant details & Question ID...');
    const headerCanvas = document.createElement('canvas');
    headerCanvas.width = processedCanvas.width;
    headerCanvas.height = Math.round(processedCanvas.height * 0.30);
    headerCanvas
      .getContext('2d')
      .drawImage(
        processedCanvas,
        0,
        0,
        headerCanvas.width,
        headerCanvas.height,
        0,
        0,
        headerCanvas.width,
        headerCanvas.height
      );

    const headerRes = await worker.recognize(headerCanvas);
    const headerText = headerRes.data.text || '';
    const headerConfidence = Math.round(headerRes.data.confidence || 0);

    const qMatch = headerText.match(/THIRAN[-_\s]?R([12])[-_\s]?(\d{3})/i);
    const ocrQuestionId = qMatch ? `THIRAN-R${qMatch[1]}-${qMatch[2]}` : '';
    const detectedQuestionId = qrResult?.questionId || ocrQuestionId;

    const roundMatch = headerText.match(/ROUND\s*([12])/i);
    const detectedRound = qrResult?.round || (roundMatch ? Number(roundMatch[1]) : null);

    const detectedRegNo = extractField(
      headerText,
      /Register\s*No\.?\s*[:\-]?\s*([A-Z0-9]{4,18})/i
    ).toUpperCase();
    const detectedName = extractField(
      headerText,
      /Participant\s*Name\s*[:\-]?\s*([A-Za-z .]{2,45})/i
    );
    const detectedCollege = extractField(
      headerText,
      /College\s*Name\s*[:\-]?\s*([A-Za-z0-9 &.,()-]{3,60})/i
    );
    const detectedDepartment = extractField(
      headerText,
      /Department\s*[:\-]?\s*([A-Za-z &.-]{2,30})/i
    );

    // 2. Recognize all 81 cells individually from rectifiedGridCanvas using hLines[0..9] and vLines[0..9]
    await worker.setParameters({
      tessedit_char_whitelist: '123456789',
      tessedit_pageseg_mode: PSM.SINGLE_CHAR,
    });

    const recognizedGrid = Array.from({ length: 9 }, () => Array(9).fill(0));
    const confidenceGrid = Array.from({ length: 9 }, () => Array(9).fill(100));
    const retryCells = [];

    for (let r = 0; r < 9; r++) {
      onProgress(`Recognizing Sudoku row ${r + 1} of 9...`);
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

        const res = await worker.recognize(prepared.cellCanvas);
        const digitStr = (res.data.text || '').replace(/[^1-9]/g, '');
        if (digitStr.length === 1) {
          recognizedGrid[r][c] = parseInt(digitStr[0], 10);
          confidenceGrid[r][c] = Math.round(res.data.confidence || 0);
        } else if (digitStr.length > 1) {
          // Ambiguous multi-digit or overwritten handwriting
          recognizedGrid[r][c] = parseInt(digitStr[0], 10);
          confidenceGrid[r][c] = Math.min(55, Math.round(res.data.confidence || 50));
        } else {
          // Queue for fallback PSM.SINGLE_WORD pass before marking uncertain
          retryCells.push({ r, c, cellCanvas: prepared.cellCanvas });
        }
      }
    }

    if (retryCells.length > 0) {
      onProgress(`Re-checking ${retryCells.length} cell(s) with alternate OCR mode...`);
      await worker.setParameters({
        tessedit_char_whitelist: '123456789',
        tessedit_pageseg_mode: PSM.SINGLE_WORD,
      });
      for (const item of retryCells) {
        const res = await worker.recognize(item.cellCanvas);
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

    onProgress('Analysis complete.');
    return {
      qrDecoded: Boolean(qrResult),
      detectedQuestionId,
      detectedRound,
      detectedRegNo,
      detectedName,
      detectedCollege,
      detectedDepartment,
      headerConfidence,
      headerText,
      recognizedGrid,
      confidenceGrid,
    };
  } finally {
    await worker.terminate();
  }
}
