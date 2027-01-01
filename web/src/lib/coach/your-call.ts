/**
 * "Your Call First" on Proof: the coach guesses the pro's move before it is shown.
 * The coach gets one guess, so d-Rift's single #1 guess is the fair comparison; Top-5 is five guesses.
 */
export interface YourCallTurn {
  seq: number;
  actualChampion: string;
  aiTop5: Array<{ champion: string }>;
}

/** Guess per turn `seq`. `null` = skipped, which never counts. */
export type YourCallAnswers = Readonly<Record<number, string | null>>;

export interface YourCallScore {
  answered: number;
  you: number;
  aiTop1: number;
  aiTop5: number;
}

/** The first answer for a turn stands, so stepping back cannot score a turn twice. */
export function recordYourCall(
  answers: YourCallAnswers,
  seq: number,
  guess: string | null
): YourCallAnswers {
  return seq in answers ? answers : { ...answers, [seq]: guess };
}

export function scoreYourCalls(turns: readonly YourCallTurn[], answers: YourCallAnswers): YourCallScore {
  const score: YourCallScore = { answered: 0, you: 0, aiTop1: 0, aiTop5: 0 };
  for (const turn of turns) {
    const guess = answers[turn.seq];
    if (!guess) continue;
    score.answered += 1;
    if (guess === turn.actualChampion) score.you += 1;
    if (turn.aiTop5[0]?.champion === turn.actualChampion) score.aiTop1 += 1;
    if (turn.aiTop5.slice(0, 5).some((c) => c.champion === turn.actualChampion)) score.aiTop5 += 1;
  }
  return score;
}

/** Champions still legal at `turnIndex`: everything not already used in this game or burned earlier in the series. */
export function legalYourCallChampions(
  allChampions: readonly string[],
  turns: readonly YourCallTurn[],
  turnIndex: number,
  burned: ReadonlySet<string>
): string[] {
  const used = new Set(turns.slice(0, turnIndex).map((t) => t.actualChampion));
  return allChampions.filter((c) => !used.has(c) && !burned.has(c));
}
