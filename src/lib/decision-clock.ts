/**
 * The hidden decision clock.
 *
 * Candidates never see a timer. Each scenario allows the time needed to read
 * what the candidate is shown at a careful pace (READING_WPM), plus a decision
 * window: the scenario's own time setting (timeLimitSec, 90 s in the client
 * pack). Decisiveness speed points measure how much of that window is left when
 * the answer comes:
 *
 *   speed points = 60 × clamp((reading time + window − time taken) ÷ window, 0, 1)
 *
 * An answer that comes within the reading time earns the full 60, and the points
 * reach 0 at reading time + window. Reading a long scenario carefully therefore
 * costs nothing. Before this, every scenario had the same fixed limit, so the
 * time spent reading counted as slow deciding.
 *
 * One exception: an answer that comes faster than the text can be read
 * (TOO_FAST_WPM) earns no speed points. It is not a fast decision, because the
 * candidate cannot have read what they decided on. Without this, a candidate who
 * answers everything in seconds without reading would score the highest
 * Decisiveness. From that line the points rise evenly with the time taken, and
 * the rule above applies in full from FULL_SPEED_WPM. A hard cut would let a
 * fraction of a second either side of the line decide all 60 points.
 *
 * Pure functions only, with no database or server imports. The scoring engine,
 * the AI prompt, the report pages and the Excel export (built in the browser)
 * all apply the same rule from here.
 */

/** A careful reading pace, in words a minute. */
export const READING_WPM = 200;

/** Faster than anyone reads with understanding: an answer this quick earns no speed points. */
export const TOO_FAST_WPM = 600;

/**
 * A fast but real reading pace. An answer at this pace or slower can earn the
 * full speed points; between TOO_FAST_WPM and this, the points rise evenly.
 */
export const FULL_SPEED_WPM = 400;

/** The most speed points one answer can earn. Decisiveness adds up to 40 more for stability. */
export const MAX_SPEED_POINTS = 60;

/**
 * The first session scoringVersion whose Decisiveness comes from this clock.
 * Sittings scored earlier keep the Decisiveness the old fixed limit gave them,
 * which can't be compared with scores from this clock.
 */
export const READING_CLOCK_SCORING_VERSION = 3;

/** True when a sitting's Decisiveness came from the old fixed clock. */
export function decisivenessOnOldClock(scoringVersion: number | null | undefined): boolean {
  return (scoringVersion ?? 1) < READING_CLOCK_SCORING_VERSION;
}

/** What the candidate is shown for a scenario: the story, the question and each option's text. */
export interface ClockScenarioText {
  narrativeText: string | null;
  decisionPoint: string | null;
  options: ReadonlyArray<{ optionText: string | null }>;
}

export interface DecisionClock {
  /** Words the candidate is shown for this scenario. */
  words: number;
  /** Seconds to read them at READING_WPM. */
  readingSec: number;
  /** The decision window in seconds: the scenario's time setting. */
  windowSec: number;
  /** readingSec + windowSec: an answer this late earns no speed points. */
  allowanceSec: number;
}

export function countWords(text: string | null | undefined): number {
  return (text ?? '').trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Words in what the candidate is shown. GET /api/assessment/[id] serves the
 * narrative, the decision point and each option's text. Scenario and option
 * titles are never shown, so they are not counted.
 */
export function servedWords(s: ClockScenarioText): number {
  return (
    countWords(s.narrativeText) +
    countWords(s.decisionPoint) +
    s.options.reduce((n, o) => n + countWords(o.optionText), 0)
  );
}

/** The clock for one scenario, from what it shows and its time setting. */
export function decisionClock(s: ClockScenarioText & { timeLimitSec: number }): DecisionClock {
  const words = servedWords(s);
  const readingSec = (words / READING_WPM) * 60;
  const windowSec = Math.max(1, s.timeLimitSec);
  return { words, readingSec, windowSec, allowanceSec: readingSec + windowSec };
}

/**
 * Whether an answer came faster than the scenario's text can be read at
 * TOO_FAST_WPM. An answer with no recorded time is never too fast.
 */
export function tooFastToHaveRead(timeSpentMs: number, clock: DecisionClock): boolean {
  return timeSpentMs > 0 && timeSpentMs / 1000 < (clock.words / TOO_FAST_WPM) * 60;
}

/**
 * Speed points for one answer (0-60). An answer with no recorded time keeps
 * the full points, as it did before the clock changed. An answer faster than
 * the text can be read gets none, and the points rise evenly from there to
 * the FULL_SPEED_WPM pace.
 */
export function speedPoints(timeSpentMs: number, clock: DecisionClock): number {
  if (!(timeSpentMs > 0)) return MAX_SPEED_POINTS;
  const seconds = timeSpentMs / 1000;
  const tooFastSec = (clock.words / TOO_FAST_WPM) * 60;
  const fullSpeedSec = (clock.words / FULL_SPEED_WPM) * 60;
  // 0 at the too-fast line, 1 at the full-speed pace. A scenario with no words has no line.
  const readShare = fullSpeedSec > tooFastSec ? (seconds - tooFastSec) / (fullSpeedSec - tooFastSec) : 1;
  const windowShare = (clock.allowanceSec - seconds) / clock.windowSec;
  return MAX_SPEED_POINTS * Math.min(1, Math.max(0, Math.min(readShare, windowShare)));
}

/** Seconds taken beyond the scenario's reading time: 0 when the answer came within it. */
export function decidingSec(timeSpentMs: number, clock: DecisionClock): number {
  return Math.max(0, timeSpentMs / 1000 - clock.readingSec);
}

/**
 * Whether an answer came between the too-fast line and the FULL_SPEED_WPM
 * pace: the text could have been read, but faster than a careful read, so the
 * answer earns only part of the speed points.
 */
export function skimmed(timeSpentMs: number, clock: DecisionClock): boolean {
  return (
    timeSpentMs > 0 &&
    !tooFastToHaveRead(timeSpentMs, clock) &&
    timeSpentMs / 1000 < (clock.words / FULL_SPEED_WPM) * 60
  );
}

export const PACE_LABELS = {
  fast: 'Fast / Decisive (<20s)',
  standard: 'Standard Pace (20-60s)',
  deliberate: 'Deliberate (>60s)',
  tooFast: 'Too fast to have read',
  skimmed: 'Skimmed',
} as const;

/**
 * The Excel's "Decision Pace" for one answer. It uses the same 20 s and 60 s
 * bands as before, now counted beyond the scenario's reading time. "—" when no
 * time was recorded, "Too fast to have read" for an answer that came faster
 * than the text can be read (no speed points), and "Skimmed" from there to the
 * FULL_SPEED_WPM pace (part of the speed points). So within the reading time,
 * "Fast / Decisive" means the full speed points.
 */
export function decisionPaceLabel(timeSpentMs: number, clock: DecisionClock | null): string {
  if (!(timeSpentMs > 0) || !clock) return '—';
  if (tooFastToHaveRead(timeSpentMs, clock)) return PACE_LABELS.tooFast;
  if (skimmed(timeSpentMs, clock)) return PACE_LABELS.skimmed;
  const seconds = Math.round(decidingSec(timeSpentMs, clock));
  return seconds < 20 ? PACE_LABELS.fast : seconds <= 60 ? PACE_LABELS.standard : PACE_LABELS.deliberate;
}

/**
 * The AI's view of one answer's timing, e.g. "Took 84.0s of 179s allowed
 * (about 89s to read + 90s to decide)". If the answer came faster than the
 * text can be read, it adds ", faster than the text can be read".
 */
export function describeTiming(timeSpentMs: number, clock: DecisionClock): string {
  const seconds = (timeSpentMs / 1000).toFixed(1);
  const tooFast = tooFastToHaveRead(timeSpentMs, clock) ? ', faster than the text can be read' : '';
  return `Took ${seconds}s of ${Math.round(clock.allowanceSec)}s allowed (about ${Math.round(clock.readingSec)}s to read + ${Math.round(clock.windowSec)}s to decide)${tooFast}`;
}
