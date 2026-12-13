import { createWorker } from 'tesseract.js';
import {
  toGrayscale,
  gaussianBlur3x3,
  adaptiveThreshold,
  detectPaperBoundary,
  warpPerspective,
  estimateSkewAngle,
  detectSudokuGridBounds,
  decodeSheetQR,
} from './cvProcessor';

/**
 * Full image preprocessing pipeline:
 * 1. Optional user crop
 * 2. Optional automatic paper boundary detection + perspective warp
 * 3. Noise reduction (3x3 Gaussian) + adaptive thresholding
 * 4. Optional automatic skew/rotation correction + manual rotation
 * 5. Contrast enhancement
 * 6. Sudoku 9x9 grid boundary detection
 */
export function preprocessSheetImage(
  imageElement,
  {
    rotationDeg = 0,
    contrastBoost = true,
    crop = null,
    autoPerspective = true,
    autoDeskew = true,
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

  // Downscale slightly for fast CV analysis if huge (>1800px wide)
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

  // Noise reduction & adaptive thresholding for skew + grid detection
  const curW = workCanvas.width;
  const curH = workCanvas.height;
  const curData = wctx.getImageData(0, 0, curW, curH);
  const blurred = gaussianBlur3x3(toGrayscale(curData.data, curW, curH), curW, curH);
  const bin = adaptiveThreshold(blurred, curW, curH);

  let detectedSkewDeg = 0;
  if (autoDeskew) {
    detectedSkewDeg = estimateSkewAngle(bin, curW, curH);
  }

  const totalRotation = rotationDeg + detectedSkewDeg;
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
      const boosted = gray < 150 ? Math.max(0, gray * 0.6) : Math.min(255, gray * 1.18);
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    wctx.putImageData(imgData, 0, 0);
  }

  // Re-run grid detection on final straightened/contrast-enhanced canvas
  const finalData = wctx.getImageData(0, 0, curW, curH);
  const finalBin = adaptiveThreshold(
    gaussianBlur3x3(toGrayscale(finalData.data, curW, curH), curW, curH),
    curW,
    curH
  );
  const { detected: gridDetected, gridBox } = detectSudokuGridBounds(finalBin, curW, curH);

  return {
    canvas: workCanvas,
    paperDetected,
    detectedSkewDeg,
    gridDetected,
    gridBox,
  };
}

/**
 * Measures dark ink ratio in the inner region of a cell canvas.
 */
function measureCellInk(cellCanvas) {
  const ctx = cellCanvas.getContext('2d');
  const { width, height } = cellCanvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  let darkPixels = 0;
  const total = width * height;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 145) darkPixels++;
  }
  return darkPixels / total;
}

function extractField(text, regex) {
  const m = text.match(regex);
  return m ? m[1].trim() : '';
}

/**
 * Runs QR decoding, header OCR (participant details), and 9x9 cell digit OCR.
 */
export async function analyzeAnswerSheet({
  processedCanvas,
  gridBox = { x: 0.157, y: 0.299, w: 0.686, h: 0.485 },
  givenPuzzle = null,
  onProgress = () => {},
}) {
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

    // 2. Recognize 9x9 Sudoku grid cells
    await worker.setParameters({
      tessedit_char_whitelist: '123456789',
      tessedit_pageseg_mode: '10',
    });

    const gx = Math.round(gridBox.x * processedCanvas.width);
    const gy = Math.round(gridBox.y * processedCanvas.height);
    const gw = Math.round(gridBox.w * processedCanvas.width);
    const gh = Math.round(gridBox.h * processedCanvas.height);

    const cellW = gw / 9;
    const cellH = gh / 9;

    const recognizedGrid = Array.from({ length: 9 }, () => Array(9).fill(0));
    const confidenceGrid = Array.from({ length: 9 }, () => Array(9).fill(100));

    let scannedCells = 0;
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        scannedCells++;
        if (scannedCells % 9 === 0) {
          onProgress(`Recognizing Sudoku cells (Row ${r + 1}/9)...`);
        }

        if (givenPuzzle && givenPuzzle[r]?.[c] > 0) {
          recognizedGrid[r][c] = givenPuzzle[r][c];
          confidenceGrid[r][c] = 100;
          continue;
        }

        const marginX = cellW * 0.17;
        const marginY = cellH * 0.17;
        const sx = Math.max(0, Math.round(gx + c * cellW + marginX));
        const sy = Math.max(0, Math.round(gy + r * cellH + marginY));
        const sw = Math.max(12, Math.round(cellW - marginX * 2));
        const sh = Math.max(12, Math.round(cellH - marginY * 2));

        const cellCanvas = document.createElement('canvas');
        cellCanvas.width = 64;
        cellCanvas.height = 64;
        const cctx = cellCanvas.getContext('2d');
        cctx.fillStyle = '#ffffff';
        cctx.fillRect(0, 0, 64, 64);
        cctx.drawImage(processedCanvas, sx, sy, sw, sh, 6, 6, 52, 52);

        const inkRatio = measureCellInk(cellCanvas);

        // Clean empty cell (below ink threshold)
        if (inkRatio <= 0.024) {
          recognizedGrid[r][c] = 0;
          confidenceGrid[r][c] = 100;
          continue;
        }

        // Ambiguous smudge / too dense (>72% dark) -> do not assume 0, flag low confidence
        if (inkRatio >= 0.72) {
          recognizedGrid[r][c] = 0;
          confidenceGrid[r][c] = 35;
          continue;
        }

        const res = await worker.recognize(cellCanvas);
        const digitStr = (res.data.text || '').replace(/[^1-9]/g, '');
        if (digitStr.length === 1) {
          recognizedGrid[r][c] = parseInt(digitStr, 10);
          confidenceGrid[r][c] = Math.round(res.data.confidence || 0);
        } else if (digitStr.length > 1) {
          // Multiple digits detected -> ambiguous handwriting
          recognizedGrid[r][c] = parseInt(digitStr[0], 10);
          confidenceGrid[r][c] = Math.min(55, Math.round(res.data.confidence || 50));
        } else {
          // Ink clearly present, but OCR failed to classify digit -> flag uncertain
          recognizedGrid[r][c] = 0;
          confidenceGrid[r][c] = 40;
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
