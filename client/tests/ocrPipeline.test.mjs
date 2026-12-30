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

const {
  prepareCellForOCR,
  PARTICIPANT_FIELD_SCHEMAS,
  isPrintedLabelOrTemplateText,
  sanitizeAndValidateFieldValue,
  computeA4Transform,
  prepareFieldBoxForOCR,
  parseHeaderFieldsFallback,
  computeRegionABounds,
  validateScanStructure,
  matchParticipantRoster,
  prepareFieldBoxGrayscaleForVision,
} = await import('../src/utils/ocrProcessor.js');
const { prepareCellTensor28x28, classifyDigitCNN } = await import('../src/utils/digitCnn.js');
const fs = await import('node:fs');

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

// 2. Test printed-label rejection & dynamic field validation
const extendedSchemas = [
  ...PARTICIPANT_FIELD_SCHEMAS,
  { key: 'year', type: 'text', labelAliases: ['year'] },
  { key: 'className', type: 'text', labelAliases: ['class'] },
];

for (const label of [
  'Participant Name:',
  'Register No.:',
  'College Name:',
  'Department:',
  'Question ID:',
  'Year:',
  'Class:',
  'THIRAN 2027',
  'SUDOKU CHALLENGE',
  'INSTRUCTIONS',
]) {
  assert.equal(
    isPrintedLabelOrTemplateText(label, extendedSchemas),
    true,
    `Static label/heading "${label}" must be rejected`
  );
}

assert.equal(
  sanitizeAndValidateFieldValue('Name: Deepak S', extendedSchemas[0], 90, 55, extendedSchemas).value,
  'Deepak S'
);
assert.equal(
  sanitizeAndValidateFieldValue('Register No: 01', extendedSchemas[1], 88, 55, extendedSchemas).value,
  '01'
);
assert.equal(
  sanitizeAndValidateFieldValue('College Name: Sri Eshwar College of Engineering', extendedSchemas[2], 92, 55, extendedSchemas).value,
  'Sri Eshwar College of Engineering'
);
assert.equal(
  sanitizeAndValidateFieldValue('Department: Information Technology', extendedSchemas[3], 91, 55, extendedSchemas).value,
  'Information Technology'
);
const yearSchema = extendedSchemas.find((f) => f.key === 'year');
const classSchema = extendedSchemas.find((f) => f.key === 'className');
assert.equal(
  sanitizeAndValidateFieldValue('Year: II', yearSchema, 90, 55, extendedSchemas).value,
  'II'
);
assert.equal(
  sanitizeAndValidateFieldValue('Class: IT-A', classSchema, 90, 55, extendedSchemas).value,
  'IT-A'
);

// Low confidence leaves value empty and flags needsReview
const lowConf = sanitizeAndValidateFieldValue('Deepak S', extendedSchemas[0], 40, 55, extendedSchemas);
assert.equal(lowConf.value, '');
assert.equal(lowConf.needsReview, true);

// 3. Test fallback parser when fields on the A4 sheet are completely blank
const blankHeader = [
  'THIRAN 2027',
  'Sri Eshwar College of Engineering (SECE)',
  'Participant Name:          Register No.:',
  'College Name:',
  'Department:                Question ID: THIRAN-R1-001',
].join('\n');
const parsedBlank = parseHeaderFieldsFallback(blankHeader, extendedSchemas);
assert.equal(parsedBlank.participantName, '');
assert.equal(parsedBlank.registerNumber, '');
assert.equal(parsedBlank.college, '');
assert.equal(parsedBlank.department, '');

// 4. Test template-guided value-box cropping & underline suppression (1050x1485 A4 at 5px/mm)
const a4Canvas = makeMockCanvas(1050, 1485, (x, y) => {
  // Draw horizontal underline in Participant Name box (x=52.5..117.5mm -> 262..587px, y=58.5mm -> 292px)
  if (x >= 262 && x <= 587 && y >= 291 && y <= 292) return 20;
  // Draw handwritten ink inside Register No box (x=146.5..190.5mm -> 732..952px, y=52..57mm -> 260..285px)
  if (x >= 760 && x <= 820 && y >= 262 && y <= 282) return 25;
  return 250;
});
const tf = computeA4Transform({ width: 1050, height: 1485, paperDetected: true, gridBox: null });
const nameBox = prepareFieldBoxForOCR(a4Canvas, PARTICIPANT_FIELD_SCHEMAS[0].valueBoxMm, tf);
assert.equal(nameBox.empty, true, 'Empty write-in box with only underline rule must be treated as empty');

const regBox = prepareFieldBoxForOCR(a4Canvas, PARTICIPANT_FIELD_SCHEMAS[1].valueBoxMm, tf);
assert.equal(regBox.empty, false, 'Write-in box with handwritten ink must be sent to OCR');
assert.ok(regBox.canvas, 'Non-empty write-in box must produce cropped canvas');

// Grid-anchored transform without paperDetected
const gridTf = computeA4Transform({
  width: 1050,
  height: 1485,
  paperDetected: false,
  gridBox: { x: 33 / 210, y: 89 / 297, w: 144 / 210, h: 144 / 297 },
});
assert.ok(Math.abs(gridTf.mmToX(52.5) - tf.mmToX(52.5)) < 1);
assert.ok(Math.abs(gridTf.mmToY(50.8) - tf.mmToY(50.8)) < 1);

console.log('✓ Participant field label filtering, underline suppression, A4/grid-box transforms, and empty-field handling verified');

// 5. Test Region A bounds (strictly above Sudoku grid at different positions/distances)
const regAByGrid = computeRegionABounds({
  width: 1000,
  height: 1400,
  paperDetected: false,
  gridBox: { x: 0.18, y: 0.38, w: 0.65, h: 0.45 },
});
assert.ok(regAByGrid.height < 0.38 * 1400, 'Region A must stay strictly above Region B (Sudoku grid)');

const regAByPaper = computeRegionABounds({
  width: 1050,
  height: 1485,
  paperDetected: true,
  gridBox: null,
});
assert.ok(regAByPaper.height < (89 / 297) * 1485, 'Region A on A4 must stay above grid start (89mm)');

// 6. Test 9x9 (81-cell) validation & rejection of 10x10 / invalid structures
const validGrid9x9 = Array.from({ length: 9 }, () => Array(9).fill(0));
const validConf9x9 = Array.from({ length: 9 }, () => Array(9).fill(100));
const validCheck = validateScanStructure({
  hLines: lines,
  vLines: lines,
  recognizedGrid: validGrid9x9,
  confidenceGrid: validConf9x9,
  fieldValues: { participantName: 'Deepak S', registerNumber: '01' },
});
assert.equal(validCheck.valid, true);
assert.equal(validCheck.rows, 9);
assert.equal(validCheck.cols, 9);
assert.equal(validCheck.totalCells, 81);

// 11 boundaries (= 10x10 cells) must fail validation
const invalid10x10 = validateScanStructure({
  hLines: Array.from({ length: 11 }, (_, k) => k * 70),
  vLines: lines,
  recognizedGrid: validGrid9x9,
  confidenceGrid: validConf9x9,
});
assert.equal(invalid10x10.valid, false);

// Printed label in fieldValues must fail validation
const invalidLabel = validateScanStructure({
  hLines: lines,
  vLines: lines,
  recognizedGrid: validGrid9x9,
  confidenceGrid: validConf9x9,
  fieldValues: { participantName: 'Register No.' },
});
assert.equal(invalidLabel.valid, false);

console.log('✓ Region A/B separation and strict 9×9 (81-cell) validation verified');

// 7. Test offline ONNX Digit CNN (mnist-12.onnx) on synthetic handwritten-style digits (1, 4, 7)
const modelBytes = fs.readFileSync(new URL('../public/models/mnist-12.onnx', import.meta.url));
const cnnCanvas = makeMockCanvas(720, 720, (x, y) => {
  // Cell (0,0): [0..80, 0..80] -> digit '1' (slightly tilted vertical stroke, ~6px pen width)
  const cx1 = 40 + (y - 40) * 0.08;
  if (x >= cx1 - 3 && x <= cx1 + 3 && y >= 18 && y <= 62) return 20;
  // Cell (0,1): [80..160, 0..80] -> digit '7' (top bar + diagonal down-left, ~6px pen width)
  if (y >= 19 && y <= 25 && x >= 100 && x <= 140) return 20;
  const diagX = 136 - (y - 22) * 0.55;
  if (y >= 22 && y <= 60 && x >= diagX - 3 && x <= diagX + 3) return 20;
  return 250;
});

const t0 = Date.now();
const cell1 = prepareCellTensor28x28(cnnCanvas, lines[0], lines[0], lines[1], lines[1]);
assert.equal(cell1.status, 'digit');
const pred1 = await classifyDigitCNN(cell1.tensor, modelBytes);
assert.equal(pred1.digit, 1, `Expected CNN to classify '1', got ${pred1.digit} (${pred1.confidence}%)`);

const cell7 = prepareCellTensor28x28(cnnCanvas, lines[1], lines[0], lines[2], lines[1]);
assert.equal(cell7.status, 'digit');
const pred7 = await classifyDigitCNN(cell7.tensor, modelBytes);
assert.equal(pred7.digit, 7, `Expected CNN to classify '7', got ${pred7.digit} (${pred7.confidence}%)`);
const cnnMs = Date.now() - t0;

// 8. Test offline participant roster suggestion (must NOT silently overwrite OCR values)
const fVals = { participantName: 'Deepk S', registerNumber: '01', college: 'SECE', department: 'IT' };
const fStat = {
  participantName: { needsReview: true },
  registerNumber: { needsReview: false },
  college: { needsReview: false },
  department: { needsReview: false },
};
const rosterRes = matchParticipantRoster(fVals, fStat, [
  { registerNumber: '01', name: 'Deepak S', college: 'SECE', department: 'IT' },
]);
assert.equal(rosterRes.matched, true);
assert.equal(rosterRes.participant.name, 'Deepak S');
assert.equal(fVals.participantName, 'Deepk S', 'Original OCR result must not be silently overwritten');

// 9. Test gridCorners-based affine transform for tilted sheet
const tiltedTf = computeA4Transform({
  width: 1000,
  height: 1400,
  paperDetected: false,
  gridCorners: [
    { x: 0.16, y: 0.30 },
    { x: 0.85, y: 0.32 },
    { x: 0.83, y: 0.79 },
    { x: 0.14, y: 0.77 },
  ],
});
const namePt = tiltedTf.mmToPoint(52.5, 50.8);
assert.ok(namePt.x > 200 && namePt.x < 350);
assert.ok(namePt.y > 200 && namePt.y < 300);

// 10. Regression: SECE (college) & IT (department) must NOT be filtered or dropped as empty
assert.equal(isPrintedLabelOrTemplateText('SECE', PARTICIPANT_FIELD_SCHEMAS), false);
assert.equal(
  sanitizeAndValidateFieldValue('SECE', PARTICIPANT_FIELD_SCHEMAS[2], 0.95, 55, PARTICIPANT_FIELD_SCHEMAS).value,
  'SECE'
);
assert.equal(
  sanitizeAndValidateFieldValue('IT', PARTICIPANT_FIELD_SCHEMAS[3], 92, 55, PARTICIPANT_FIELD_SCHEMAS).value,
  'IT'
);

// Small 2-letter "IT" inside wide department box (42.5..120.5mm = ~390x52px) must not be skipped
const deptCanvas = makeMockCanvas(1050, 1485, (x, y) => {
  // Draw small 'IT' (~24 dark pixels) inside department box (x~230..250, y~360..375)
  if ((x >= 230 && x <= 231 && y >= 360 && y <= 372) || (x >= 242 && x <= 243 && y >= 360 && y <= 372)) {
    return 20;
  }
  return 250;
});
const deptBox = prepareFieldBoxGrayscaleForVision(deptCanvas, PARTICIPANT_FIELD_SCHEMAS[3].valueBoxMm, tf);
assert.equal(deptBox.empty, false, 'Short "IT" inside wide department box must not be treated as empty');

// 11. Indian 10-digit Mobile Number OCR validation & backward compatibility
const mobSchema = PARTICIPANT_FIELD_SCHEMAS.find((f) => f.key === 'mobileNumber');
assert.ok(mobSchema, 'mobileNumber schema must exist');
assert.equal(isPrintedLabelOrTemplateText('Mobile No.:', PARTICIPANT_FIELD_SCHEMAS), true);
assert.equal(sanitizeAndValidateFieldValue('9876543210', mobSchema, 92, 55, PARTICIPANT_FIELD_SCHEMAS).value, '9876543210');
assert.equal(sanitizeAndValidateFieldValue('+91 98765-43210', mobSchema, 90, 55, PARTICIPANT_FIELD_SCHEMAS).value, '9876543210');
const badMob1 = sanitizeAndValidateFieldValue('1234567890', mobSchema, 95, 55, PARTICIPANT_FIELD_SCHEMAS);
assert.equal(badMob1.value, '');
assert.equal(badMob1.needsReview, true);
const badMob2 = sanitizeAndValidateFieldValue('98765', mobSchema, 95, 55, PARTICIPANT_FIELD_SCHEMAS);
assert.equal(badMob2.value, '');
assert.equal(badMob2.needsReview, true);

console.log(`✓ In-browser ONNX Digit CNN (1 & 7 in ${cnnMs}ms) and offline roster fuzzy match verified`);
