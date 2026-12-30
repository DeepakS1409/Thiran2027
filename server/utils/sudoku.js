const crypto = require('crypto');

/**
 * Check if placing `num` at (row, col) is valid according to Sudoku rules.
 */
function isSafe(board, row, col, num) {
  for (let i = 0; i < 9; i++) {
    if (board[row][i] === num) return false;
    if (board[i][col] === num) return false;
  }
  const boxRow = Math.floor(row / 3) * 3;
  const boxCol = Math.floor(col / 3) * 3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (board[boxRow + r][boxCol + c] === num) return false;
    }
  }
  return true;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function cloneBoard(board) {
  return board.map((row) => [...row]);
}

/**
 * Generates a complete, valid 9x9 Sudoku solution board.
 */
function generateFullBoard() {
  const board = Array.from({ length: 9 }, () => Array(9).fill(0));

  function fill(cellIndex) {
    if (cellIndex === 81) return true;
    const row = Math.floor(cellIndex / 9);
    const col = cellIndex % 9;
    const nums = shuffleArray([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const num of nums) {
      if (isSafe(board, row, col, num)) {
        board[row][col] = num;
        if (fill(cellIndex + 1)) return true;
        board[row][col] = 0;
      }
    }
    return false;
  }

  fill(0);
  return board;
}

/**
 * Counts solutions up to `limit` using Minimum Remaining Values (MRV) heuristic.
 * Returns 0 if unsolvable, 1 if unique, 2 if multiple solutions exist.
 */
function countSolutions(board, limit = 2) {
  const work = cloneBoard(board);
  let count = 0;

  function findBestCell() {
    let best = null;
    let minCandidates = 10;
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (work[r][c] === 0) {
          const candidates = [];
          for (let n = 1; n <= 9; n++) {
            if (isSafe(work, r, c, n)) candidates.push(n);
          }
          if (candidates.length === 0) return { r, c, candidates };
          if (candidates.length < minCandidates) {
            minCandidates = candidates.length;
            best = { r, c, candidates };
            if (minCandidates === 1) return best;
          }
        }
      }
    }
    return best;
  }

  function solve() {
    if (count >= limit) return;
    const next = findBestCell();
    if (!next) {
      count++;
      return;
    }
    if (next.candidates.length === 0) return;

    for (const num of next.candidates) {
      work[next.r][next.c] = num;
      solve();
      work[next.r][next.c] = 0;
      if (count >= limit) return;
    }
  }

  solve();
  return count;
}

/**
 * Generates a unique-solution Sudoku puzzle for the given round.
 * Round 1: Easy (38-44 clues)
 * Round 2: Medium (28-34 clues)
 */
function generatePuzzle(round = 1) {
  const solution = generateFullBoard();
  const puzzle = cloneBoard(solution);

  const minClues = round === 1 ? 38 : round === 2 ? 28 : 24;
  const maxClues = round === 1 ? 44 : round === 2 ? 34 : 30;
  const targetClues = minClues + Math.floor(Math.random() * (maxClues - minClues + 1));

  const positions = shuffleArray(Array.from({ length: 81 }, (_, i) => i));
  let clues = 81;

  for (const pos of positions) {
    if (clues <= targetClues) break;
    const r = Math.floor(pos / 9);
    const c = pos % 9;
    const backup = puzzle[r][c];
    puzzle[r][c] = 0;

    if (countSolutions(puzzle, 2) !== 1) {
      puzzle[r][c] = backup;
    } else {
      clues--;
    }
  }

  return {
    puzzle,
    solution,
    clueCount: clues,
    hash: hashPuzzle(puzzle),
    difficulty: round === 1 ? 'Easy' : round === 2 ? 'Medium' : 'Hard',
  };
}

/**
 * Validates a 9x9 Sudoku puzzle and its solution.
 */
function validatePuzzle(puzzle, solution) {
  if (!Array.isArray(puzzle) || puzzle.length !== 9) {
    return { valid: false, reason: 'Puzzle must be a 9x9 grid' };
  }
  if (!Array.isArray(solution) || solution.length !== 9) {
    return { valid: false, reason: 'Solution must be a 9x9 grid' };
  }

  let clueCount = 0;
  for (let r = 0; r < 9; r++) {
    if (!Array.isArray(puzzle[r]) || puzzle[r].length !== 9 || !Array.isArray(solution[r]) || solution[r].length !== 9) {
      return { valid: false, reason: `Row ${r + 1} must have 9 cells` };
    }
    for (let c = 0; c < 9; c++) {
      const pVal = puzzle[r][c];
      const sVal = solution[r][c];
      if (!Number.isInteger(pVal) || pVal < 0 || pVal > 9) {
        return { valid: false, reason: `Invalid puzzle cell value at (${r + 1},${c + 1})` };
      }
      if (!Number.isInteger(sVal) || sVal < 1 || sVal > 9) {
        return { valid: false, reason: `Invalid solution cell value at (${r + 1},${c + 1})` };
      }
      if (pVal !== 0) {
        clueCount++;
        if (pVal !== sVal) {
          return { valid: false, reason: `Clue mismatch with solution at (${r + 1},${c + 1})` };
        }
      }
    }
  }

  // Verify solution has no conflicts
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const val = solution[r][c];
      solution[r][c] = 0;
      const ok = isSafe(solution, r, c, val);
      solution[r][c] = val;
      if (!ok) {
        return { valid: false, reason: `Solution conflict at (${r + 1},${c + 1})` };
      }
    }
  }

  // Verify unique solution
  const solutions = countSolutions(puzzle, 2);
  if (solutions !== 1) {
    return { valid: false, reason: solutions === 0 ? 'Puzzle has no solution' : 'Puzzle has multiple solutions' };
  }

  return { valid: true, clueCount };
}

function hashPuzzle(puzzle) {
  const flat = puzzle.flat().join('');
  return crypto.createHash('sha256').update(flat).digest('hex');
}

module.exports = {
  generateFullBoard,
  countSolutions,
  generatePuzzle,
  validatePuzzle,
  hashPuzzle,
};
