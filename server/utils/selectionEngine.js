/**
 * THIRAN 2027 – Pure Eligibility, Cutoff-Tie Selection, Winner Selection & Round 3 Tie Resolution Engine.
 *
 * Rules:
 * 1. Only participants with isEligible !== false are eligible for selection.
 * 2. Round 2 / Stage cutoffs use targetCount as minimum target: every eligible participant
 *    with score >= cutoffScore (the score at position targetCount) is included.
 * 3. Winner selection identifies clear, unaffected winner positions vs tied groups
 *    whose rank range affects the configured winnerTarget positions.
 * 4. Only participants involved in a tie affecting configured winner positions qualify for Round 3.
 * 5. If Round 3 scores remain tied, automatic finalization stops and requires explicit manual admin decision.
 */

function deduplicateByRegister(evaluations = [], participantsByReg = new Map()) {
  const bestByReg = new Map();
  let ineligibleExcludedCount = 0;

  for (const ev of evaluations) {
    const reg = String(ev.registerNumber || '').trim().toUpperCase();
    if (!reg) continue;
    const participant = participantsByReg.get(reg);
    if (participant && participant.isEligible === false) {
      ineligibleExcludedCount++;
      continue;
    }
    const existing = bestByReg.get(reg);
    if (!existing || Number(ev.score) > Number(existing.score)) {
      bestByReg.set(reg, {
        ...ev,
        registerNumber: reg,
        score: Number(ev.score || 0),
        participant: participant || null,
      });
    }
  }

  const entries = Array.from(bestByReg.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.registerNumber).localeCompare(String(b.registerNumber));
  });

  return { entries, ineligibleExcludedCount };
}

function selectWithCutoffTie(evaluations = [], participants = [], targetCount) {
  const target = Math.max(1, Math.floor(Number(targetCount) || 1));
  const participantsByReg = new Map(
    participants.map((p) => [String(p.registerNumber || '').trim().toUpperCase(), p])
  );

  const { entries, ineligibleExcludedCount } = deduplicateByRegister(evaluations, participantsByReg);

  if (entries.length === 0) {
    return {
      targetCount: target,
      actualSelectedCount: 0,
      cutoffScore: null,
      tieCount: 0,
      qualifiedThroughTieCount: 0,
      ineligibleExcludedCount,
      selected: [],
      excluded: [],
    };
  }

  const effectiveIdx = Math.min(target - 1, entries.length - 1);
  const cutoffScore = entries[effectiveIdx].score;

  // Check if cutoff score extends beyond target position
  const cutoffGroup = entries.filter((e) => e.score === cutoffScore);
  const hasTieAtCutoff = entries.length > target && entries[target].score === cutoffScore;

  const selected = [];
  const excluded = [];

  for (const entry of entries) {
    if (entry.score > cutoffScore) {
      selected.push({
        ...entry,
        selectionReason: 'Merit Cutoff',
        qualifiedViaTie: false,
      });
    } else if (entry.score === cutoffScore) {
      selected.push({
        ...entry,
        selectionReason: hasTieAtCutoff ? 'Tie at Cutoff' : 'Merit Cutoff',
        qualifiedViaTie: hasTieAtCutoff,
      });
    } else {
      excluded.push(entry);
    }
  }

  const qualifiedThroughTieCount = hasTieAtCutoff ? cutoffGroup.length : 0;
  const tieCount = hasTieAtCutoff ? cutoffGroup.length : 0;

  return {
    targetCount: target,
    actualSelectedCount: selected.length,
    cutoffScore,
    tieCount,
    qualifiedThroughTieCount,
    ineligibleExcludedCount,
    selected,
    excluded,
  };
}

function computeWinnerSelection(round2Evaluations = [], participants = [], winnerTarget = 3) {
  const target = Math.max(1, Math.floor(Number(winnerTarget) || 3));
  const participantsByReg = new Map(
    participants.map((p) => [String(p.registerNumber || '').trim().toUpperCase(), p])
  );

  // Only eligible participants who were not excluded (and if Round 2 selection exists, qualifiedForRound2 or evaluated in R2)
  const { entries, ineligibleExcludedCount } = deduplicateByRegister(round2Evaluations, participantsByReg);

  // Group entries by score preserving descending order
  const groups = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.score === entry.score) {
      last.items.push(entry);
    } else {
      groups.push({ score: entry.score, items: [entry] });
    }
  }

  const confirmedWinners = [];
  const round3Participants = [];
  const notSelected = [];
  let requiresManualDecision = false;
  let posCursor = 1;

  for (const group of groups) {
    const startPos = posCursor;
    const endPos = posCursor + group.items.length - 1;
    posCursor = endPos + 1;

    if (startPos > target) {
      for (const item of group.items) {
        notSelected.push({
          ...item,
          winnerStatus: 'none',
          finalWinnerRank: null,
          qualifiedForRound3: false,
          winnerSelectionReason: '',
        });
      }
      continue;
    }

    // Single participant with clear, unaffected rank <= target
    if (group.items.length === 1) {
      const item = group.items[0];
      confirmedWinners.push({
        ...item,
        winnerStatus: 'confirmed',
        finalWinnerRank: startPos,
        qualifiedForRound3: false,
        round3TieReason: '',
        winnerSelectionReason: `Clear Winner Position #${startPos}`,
      });
      continue;
    }

    // Multiple participants tied affecting winner positions [startPos .. min(endPos, target)]
    const affectedEnd = Math.min(endPos, target);
    const posLabel = startPos === affectedEnd ? `#${startPos}` : `#${startPos}–#${affectedEnd}`;
    const tieReason = `Tie affecting winner position(s) ${posLabel} (Round 2 score: ${group.score})`;

    // Check if Round 3 scores or manual decisions already exist for this tied group
    const allHaveManualRank = group.items.every(
      (it) => it.participant && it.participant.manualWinnerRank != null
    );
    const allHaveRound3Score = group.items.every(
      (it) => it.participant && it.participant.round3Score != null
    );

    if (allHaveManualRank) {
      const resolved = [...group.items].sort(
        (a, b) => Number(a.participant.manualWinnerRank) - Number(b.participant.manualWinnerRank)
      );
      resolved.forEach((item, idx) => {
        const rank = startPos + idx;
        if (rank <= target) {
          confirmedWinners.push({
            ...item,
            winnerStatus: 'confirmed',
            finalWinnerRank: rank,
            qualifiedForRound3: true,
            round3TieReason: tieReason,
            winnerSelectionReason: `Resolved by Manual Admin Decision (#${rank})`,
          });
        } else {
          notSelected.push({
            ...item,
            winnerStatus: 'none',
            finalWinnerRank: null,
            qualifiedForRound3: true,
            round3TieReason: tieReason,
            winnerSelectionReason: 'Eliminated after Manual Tie Decision',
          });
        }
      });
      continue;
    }

    if (allHaveRound3Score) {
      const byR3 = [...group.items].sort(
        (a, b) => Number(b.participant.round3Score) - Number(a.participant.round3Score)
      );
      // Check if any Round 3 scores are still tied within this group
      let r3StillTied = false;
      for (let i = 1; i < byR3.length; i++) {
        if (Number(byR3[i].participant.round3Score) === Number(byR3[i - 1].participant.round3Score)) {
          r3StillTied = true;
          break;
        }
      }

      if (r3StillTied) {
        requiresManualDecision = true;
        for (const item of byR3) {
          round3Participants.push({
            ...item,
            winnerStatus: 'manual_decision_required',
            finalWinnerRank: null,
            qualifiedForRound3: true,
            round3TieReason: tieReason,
            winnerSelectionReason: `Round 3 still tied (R3 score: ${item.participant.round3Score}) — Manual Admin Decision Required`,
          });
        }
      } else {
        byR3.forEach((item, idx) => {
          const rank = startPos + idx;
          if (rank <= target) {
            confirmedWinners.push({
              ...item,
              winnerStatus: 'confirmed',
              finalWinnerRank: rank,
              qualifiedForRound3: true,
              round3TieReason: tieReason,
              winnerSelectionReason: `Resolved via Round 3 (R3 score: ${item.participant.round3Score}, Rank #${rank})`,
            });
          } else {
            notSelected.push({
              ...item,
              winnerStatus: 'none',
              finalWinnerRank: null,
              qualifiedForRound3: true,
              round3TieReason: tieReason,
              winnerSelectionReason: `Eliminated in Round 3 (R3 score: ${item.participant.round3Score})`,
            });
          }
        });
      }
      continue;
    }

    // Awaiting Round 3 tie resolution
    for (const item of group.items) {
      round3Participants.push({
        ...item,
        winnerStatus: 'tie_round3',
        finalWinnerRank: null,
        qualifiedForRound3: true,
        round3TieReason: tieReason,
        winnerSelectionReason: tieReason,
      });
    }
  }

  confirmedWinners.sort((a, b) => (a.finalWinnerRank || 999) - (b.finalWinnerRank || 999));

  return {
    winnerTarget: target,
    confirmedWinnersCount: confirmedWinners.length,
    round3Count: round3Participants.length,
    tieCount: round3Participants.length,
    requiresManualDecision,
    ineligibleExcludedCount,
    confirmedWinners,
    round3Participants,
    notSelected,
  };
}

module.exports = {
  selectWithCutoffTie,
  computeWinnerSelection,
};
