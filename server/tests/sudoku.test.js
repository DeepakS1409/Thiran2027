const assert = require('assert');
const { generatePuzzle, validatePuzzle, countSolutions } = require('../utils/sudoku');

console.log('Running THIRAN Sudoku Generator & Validator Tests...');

// Test Round 1 (Easy)
const r1Hashes = new Set();
for (let i = 0; i < 10; i++) {
  const { puzzle, solution, clueCount, hash, difficulty } = generatePuzzle(1);
  assert.strictEqual(difficulty, 'Easy');
  assert.ok(clueCount >= 36 && clueCount <= 46, `Expected Easy clueCount ~38-44, got ${clueCount}`);
  const check = validatePuzzle(puzzle, solution);
  assert.strictEqual(check.valid, true, `Round 1 puzzle ${i} invalid: ${check.reason}`);
  assert.strictEqual(countSolutions(puzzle, 2), 1, 'Puzzle must have exactly 1 solution');
  assert.ok(!r1Hashes.has(hash), 'Duplicate Round 1 puzzle generated');
  r1Hashes.add(hash);
}
console.log('✓ Round 1 (Easy) 10 puzzles generated, validated, unique solutions verified.');

// Test Round 2 (Medium)
const r2Hashes = new Set();
for (let i = 0; i < 10; i++) {
  const { puzzle, solution, clueCount, hash, difficulty } = generatePuzzle(2);
  assert.strictEqual(difficulty, 'Medium');
  assert.ok(clueCount >= 26 && clueCount <= 36, `Expected Medium clueCount ~28-34, got ${clueCount}`);
  const check = validatePuzzle(puzzle, solution);
  assert.strictEqual(check.valid, true, `Round 2 puzzle ${i} invalid: ${check.reason}`);
  assert.strictEqual(countSolutions(puzzle, 2), 1, 'Puzzle must have exactly 1 solution');
  assert.ok(!r2Hashes.has(hash), 'Duplicate Round 2 puzzle generated');
  r2Hashes.add(hash);
}
console.log('✓ Round 2 (Medium) 10 puzzles generated, validated, unique solutions verified.');

// Test invalid puzzle rejection
const sample = generatePuzzle(1);
const brokenPuzzle = sample.puzzle.map((r) => [...r]);
// Remove many clues so multiple solutions exist
for (let r = 0; r < 6; r++) {
  for (let c = 0; c < 9; c++) brokenPuzzle[r][c] = 0;
}
const invalidCheck = validatePuzzle(brokenPuzzle, sample.solution);
assert.strictEqual(invalidCheck.valid, false, 'Under-constrained puzzle should fail validation');
console.log('✓ Invalid/ambiguous puzzle rejection verified.');
console.log('All Sudoku engine tests passed!');
