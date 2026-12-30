function resolveQuestionIdInput(expectedRound, rawInput) {
  const raw = String(rawInput ?? '').trim().toUpperCase();
  if (!raw) {
    return { ok: false, error: 'Question ID or paper serial number is required.' };
  }

  // Serial number (e.g. 1, 2, 200, 005)
  if (/^\d{1,3}$/.test(raw)) {
    const num = parseInt(raw, 10);
    if (num < 1) {
      return { ok: false, error: 'Paper serial number must be 1 or greater.' };
    }
    return {
      ok: true,
      questionId: `THIRAN-R${expectedRound}-${String(num).padStart(3, '0')}`,
      paperNumber: num,
    };
  }

  // Full Question ID (e.g. THIRAN-R1-001)
  const match = raw.match(/^THIRAN-R([123])-(\d{3})$/);
  if (!match) {
    return { ok: false, error: `Invalid Question ID "${raw}". Expected THIRAN-R${expectedRound}-XXX or a paper number.` };
  }

  const foundRound = Number(match[1]);
  if (foundRound !== Number(expectedRound)) {
    return {
      ok: false,
      error: `Wrong round: ${raw} belongs to Round ${foundRound}, not Round ${expectedRound}.`,
    };
  }

  return {
    ok: true,
    questionId: raw,
    paperNumber: parseInt(match[2], 10),
  };
}

function extractPaperNumber(questionId) {
  const m = String(questionId || '').match(/^THIRAN-R[123]-(\d{3})$/i);
  return m ? parseInt(m[1], 10) : null;
}

module.exports = {
  resolveQuestionIdInput,
  extractPaperNumber,
};
