import React from 'react';

/**
 * Reusable 9x9 Sudoku Grid
 * - puzzle: 9x9 initial clues (0 = blank)
 * - values: 9x9 current values (optional, defaults to puzzle)
 * - confidenceGrid: 9x9 confidence percentages (optional)
 * - lowConfidenceThreshold: number (default 70)
 * - cellStatusGrid: 9x9 ('correct' | 'incorrect' | 'missing') optional
 * - editable: boolean
 * - onChangeCell: (row, col, val) => void
 */
export default function SudokuGrid({
  puzzle,
  values,
  confidenceGrid,
  lowConfidenceThreshold = 70,
  cellStatusGrid,
  editable = false,
  onChangeCell,
  selectedCell = null,
  onSelectCell,
  compact = false,
}) {
  const grid = values || puzzle;
  if (!grid || grid.length !== 9) return null;

  const sizeClass = compact
    ? 'w-6 h-6 min-[375px]:w-7 min-[375px]:h-7 text-[11px] sm:text-xs'
    : 'w-[27px] h-[27px] min-[360px]:w-8 min-[360px]:h-8 min-[412px]:w-9 min-[412px]:h-9 sm:w-10 sm:h-10 text-xs min-[360px]:text-sm sm:text-base';

  return (
    <div className="inline-block max-w-full border-2 border-slate-800 dark:border-slate-300 rounded-lg overflow-hidden bg-white dark:bg-slate-900 select-none shadow-sm">
      {grid.map((row, r) => (
        <div key={r} className="flex">
          {row.map((val, c) => {
            const isGiven = puzzle && puzzle[r] && puzzle[r][c] !== 0;
            const conf = confidenceGrid?.[r]?.[c];
            const isLowConf =
              !isGiven && conf !== undefined && conf < lowConfidenceThreshold;
            const status = cellStatusGrid?.[r]?.[c];

            const borderRight =
              c === 8
                ? ''
                : (c + 1) % 3 === 0
                  ? 'border-r-2 border-r-slate-800 dark:border-r-slate-300'
                  : 'border-r border-r-slate-200 dark:border-r-slate-700';

            const borderBottom =
              r === 8
                ? ''
                : (r + 1) % 3 === 0
                  ? 'border-b-2 border-b-slate-800 dark:border-b-slate-300'
                  : 'border-b border-b-slate-200 dark:border-b-slate-700';

            let bgClass = isGiven
              ? 'bg-slate-100 dark:bg-slate-800/90 font-bold text-slate-900 dark:text-white'
              : 'bg-white dark:bg-slate-900 font-medium text-blue-600 dark:text-cyan-400';

            if (isLowConf) {
              bgClass =
                'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-semibold ring-1 ring-inset ring-amber-400';
            }

            if (status === 'uncertain') {
              bgClass =
                'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-semibold ring-1 ring-inset ring-amber-400';
            } else if (status === 'correct' && !isGiven) {
              bgClass = 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 font-semibold';
            } else if (status === 'incorrect') {
              bgClass = 'bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 font-semibold';
            } else if (status === 'unanswered') {
              bgClass = 'bg-slate-200/70 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500';
            }

            const isSelected = selectedCell && selectedCell.r === r && selectedCell.c === c;
            return (
              <div
                key={`${r}-${c}`}
                onClick={() => !isGiven && onSelectCell?.(r, c)}
                title={
                  isLowConf
                    ? `Row ${r + 1}, Col ${c + 1} — Low OCR Confidence (${conf}%)`
                    : `Row ${r + 1}, Col ${c + 1}`
                }
                className={`${sizeClass} flex items-center justify-center ${borderRight} ${borderBottom} ${bgClass} ${
                  isSelected ? 'ring-2 ring-inset ring-blue-600 dark:ring-cyan-400' : ''
                } transition-colors`}
              >
                {editable && !isGiven ? (
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={val === 0 ? '' : String(val)}
                    onFocus={() => onSelectCell?.(r, c)}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^1-9]/g, '');
                      const num = raw === '' ? 0 : parseInt(raw, 10);
                      onChangeCell?.(r, c, num);
                    }}
                    className="w-full h-full text-center bg-transparent focus:outline-none focus:bg-blue-50 dark:focus:bg-blue-900/30"
                  />
                ) : (
                  <span>{val === 0 ? '' : val}</span>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
