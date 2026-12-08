/**
 * Checks src/lib/decision-clock.ts, the hidden clock behind Decisiveness:
 * - what counts as the text the candidate reads
 * - speed points at the edges of the reading time and the decision window
 * - no speed points for an answer faster than the text can be read, rising
 *   evenly from there to the full points at 400 words a minute
 * - the trait average
 * - the Excel's Decision Pace label, which says "Skimmed" where the reading
 *   pace costs speed points
 * - the AI's timing line
 * - which sittings' Decisiveness came from the old clock
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/test-decision-clock.ts
 */
import fs from 'fs';
import path from 'path';
import {
  READING_WPM,
  TOO_FAST_WPM,
  FULL_SPEED_WPM,
  tooFastToHaveRead,
  skimmed,
  countWords,
  servedWords,
  decisionClock,
  speedPoints,
  decidingSec,
  decisionPaceLabel,
  describeTiming,
  PACE_LABELS,
  READING_CLOCK_SCORING_VERSION,
  decisivenessOnOldClock,
} from '../src/lib/decision-clock';
import { computeDeterministicTraits } from '../src/lib/scoring';

let failures = 0;
const check = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures++;
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
// A scenario the candidate reads as exactly n words, with the given decision time.
const scenario = (n: number, timeLimitSec = 90) => ({
  narrativeText: words(n),
  decisionPoint: null,
  options: [] as { optionText: string }[],
  timeLimitSec,
});

console.log('\nWhat the candidate reads');
check('words split on any whitespace, ends trimmed', countWords('  One  two\nthree\tfour ') === 4);
check('empty and missing text count 0', countWords('') === 0 && countWords(null) === 0 && countWords(undefined) === 0);
check(
  'served words = story + decision point + every option text',
  servedWords({ narrativeText: 'a b c', decisionPoint: 'd e', options: [{ optionText: 'f' }, { optionText: 'g h i j' }] }) === 10
);

// The served count the hidden-clock test sittings measured from the database
// (story + decision point + option texts) for every scenario in the client pack.
const SERVED: Record<string, number> = {
  'CW-001': 259, 'CW-002': 371, 'CW-003': 379, 'CW-004': 333, 'CW-005': 376, 'CW-006': 424,
  'CW-007': 346, 'CW-008': 402, 'CW-009': 347, 'CW-010': 382, 'CW-011': 400, 'CW-012': 383,
  'CW-013': 400, 'CW-014': 372, 'CW-015': 383, 'CW-016': 432, 'CW-017': 418, 'CW-018': 273,
  'CW-019': 212, 'CW-020': 282, 'CW-021': 255, 'CW-022': 290, 'CW-023': 271, 'CW-024': 259,
  'CW-025': 264, 'CW-026': 278, 'CW-027': 254, 'CW-028': 288, 'CW-029': 354, 'CW-030': 295,
  'CW-031': 290, 'CW-032': 297, 'CW-033': 302, 'CW-034': 280, 'CW-035': 310, 'CW-036': 322,
  'CW-037': 276, 'CW-038': 297, 'CW-039': 296, 'CW-040': 372, 'CW-041': 352, 'CW-042': 294,
  'CW-043': 334, 'CW-044': 203, 'CW-045': 260, 'CW-046': 248, 'CW-047': 240, 'CW-048': 199,
  'CW-049': 191, 'CW-050': 166,
};
type PackScenario = {
  externalRef: string;
  title?: string;
  narrativeText: string;
  decisionPoint?: string | null;
  timeLimitSec?: number;
  options: { title?: string; text: string }[];
};
const pack = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'prisma', 'packs', 'cabin-in-the-woods.json'), 'utf8')
) as { scenarios: PackScenario[] };
const mismatched = pack.scenarios.filter(
  (s) =>
    servedWords({
      narrativeText: s.narrativeText,
      decisionPoint: s.decisionPoint ?? null,
      options: s.options.map((o) => ({ optionText: o.text })),
    }) !== SERVED[s.externalRef]
);
check(
  `client pack: all ${pack.scenarios.length} scenarios count the same words the sittings were served`,
  pack.scenarios.length === 50 && mismatched.length === 0,
  mismatched.map((s) => s.externalRef).join(', ') || '50 of 50'
);
const withTitles = pack.scenarios.filter(
  (s) =>
    countWords(s.title) + s.options.reduce((n, o) => n + countWords(o.title), 0) > 0
).length;
check('titles are not counted: the pack has titles, yet the counts above match', withTitles > 0, `${withTitles} scenarios have titles`);
const packReading = pack.scenarios.map((s) =>
  decisionClock({
    narrativeText: s.narrativeText,
    decisionPoint: s.decisionPoint ?? null,
    options: s.options.map((o) => ({ optionText: o.text })),
    timeLimitSec: s.timeLimitSec ?? 90,
  })
);
const readings = packReading.map((c) => c.readingSec).sort((a, b) => a - b);
check(
  `client pack at ${READING_WPM} words a minute: reading takes 49.8 s to 129.6 s, every decision window 90 s`,
  near(readings[0], 49.8) && near(readings[readings.length - 1], 129.6) && packReading.every((c) => c.windowSec === 90),
  `${readings[0].toFixed(1)}-${readings[readings.length - 1].toFixed(1)} s`
);

console.log('\nThe clock for one scenario');
const c300 = decisionClock(scenario(300));
check('300 words: 90 s to read at 200 a minute, + 90 s window = 180 s allowed', c300.words === 300 && near(c300.readingSec, 90) && c300.windowSec === 90 && near(c300.allowanceSec, 180));
check('a decision time of 0 or less still gives a 1 s window', decisionClock(scenario(10, 0)).windowSec === 1 && decisionClock(scenario(10, -5)).windowSec === 1);

console.log('\nSpeed points (60 at most)');
const pts = (ms: number, c = c300) => speedPoints(ms, c);
check('no recorded time keeps the full 60, as before', pts(0) === 60 && pts(-1000) === 60);
check('an answer within the reading time, at 400 words a minute or slower, earns the full 60', pts(45000) === 60 && pts(60000) === 60 && pts(89999) === 60);
check('an answer exactly at the end of the reading time earns 60', pts(90000) === 60);
check('halfway through the decision window: 30', near(pts(135000), 30));
check('at reading time + window: 0', pts(180000) === 0);
check('later than that: still 0, never negative', pts(181000) === 0 && pts(600000) === 0);
check('one second into the window costs 60/90 of a point', near(pts(91000), 60 - 60 / 90));
const short = decisionClock(scenario(166));
const long = decisionClock(scenario(432));
check(
  'the same 10 s spent deciding earns the same points on the shortest and the longest scenario',
  near(pts(short.readingSec * 1000 + 10000, short), pts(long.readingSec * 1000 + 10000, long)) &&
    near(pts(long.readingSec * 1000 + 10000, long), 60 * (80 / 90)),
  `${pts(short.readingSec * 1000 + 10000, short).toFixed(3)} vs ${pts(long.readingSec * 1000 + 10000, long).toFixed(3)}`
);
check('seconds beyond the reading time: 0 within it, then the excess', decidingSec(60000, c300) === 0 && near(decidingSec(125500, c300), 35.5));

console.log(`\nFaster than the text can be read (${TOO_FAST_WPM} words a minute), full points again from ${FULL_SPEED_WPM}`);
check('300 words: under 30 s is too fast to have read', tooFastToHaveRead(29999, c300) && tooFastToHaveRead(1, c300));
check('300 words: 30 s or more is not', !tooFastToHaveRead(30000, c300) && !tooFastToHaveRead(45000, c300));
check('no recorded time is never too fast', !tooFastToHaveRead(0, c300) && !tooFastToHaveRead(-5, c300));
check('a too-fast answer earns no speed points', pts(1) === 0 && pts(15000) === 0 && pts(29999) === 0);
check('at the line itself (30 s for 300 words): still 0', pts(30000) === 0);
check('halfway to the 400-words pace (37.5 s): 30', near(pts(37500), 30), pts(37500).toFixed(3));
check('at 400 words a minute (45 s): the full 60', pts(45000) === 60);
check(
  '432 words: 43.0 s earns 0 and 43.4 s under 1 point (a hard cut gave 0 and 60)',
  pts(43000, long) === 0 && pts(43400, long) > 0 && pts(43400, long) < 1,
  `${pts(43000, long).toFixed(2)} and ${pts(43400, long).toFixed(2)}`
);
let neverFalls = true;
for (let ms = 0, prev = -1; ms <= 90000; ms += 100) {
  if (ms > 0 && pts(ms) < prev) neverFalls = false;
  if (ms > 0) prev = pts(ms);
}
check('up to the end of the reading time, a slower answer never earns fewer points', neverFalls);
check('no recorded time still keeps the full 60', pts(0) === 60);
const fastest = packReading.map((c) => (c.words / TOO_FAST_WPM) * 60).sort((a, b) => a - b);
check(
  'client pack: too fast means under 16.6 s (shortest scenario) to 43.2 s (longest)',
  near(fastest[0], 16.6) && near(fastest[fastest.length - 1], 43.2),
  `${fastest[0].toFixed(1)}-${fastest[fastest.length - 1].toFixed(1)} s`
);
check(
  'a reader at 300 words a minute who decides at once is never caught, and earns the full 60',
  packReading.every((c) => !tooFastToHaveRead((c.words / 300) * 60 * 1000, c) && speedPoints((c.words / 300) * 60 * 1000, c) === 60)
);

console.log('\nDecisiveness (speed + stability, averaged)');
const traits = computeDeterministicTraits([
  // 60 speed + 40 stability
  { timeSpentMs: 60000, clock: c300, decisionPath: [], optionWeightScore: 0 },
  // 30 speed + 30 stability (one revisit)
  {
    timeSpentMs: 135000,
    clock: c300,
    decisionPath: [
      { optionId: 'a', event: 'click', timestampMs: 1 },
      { optionId: 'a', event: 'revisit', timestampMs: 2 },
    ],
    optionWeightScore: 0,
  },
  // 0 speed + 40 stability
  { timeSpentMs: 200000, clock: c300, decisionPath: null, optionWeightScore: 0 },
]);
check('(100 + 60 + 40) / 3 rounds to 67', traits.decisiveness === 67, String(traits.decisiveness));
check(
  'a careful reader of a long scenario loses nothing for reading: answer at reading time + 0 s',
  computeDeterministicTraits([{ timeSpentMs: long.readingSec * 1000, clock: long, decisionPath: [] }]).decisiveness === 100
);
check(
  'answering everything in 15 s without reading: no speed points, Decisiveness = stability only (40)',
  computeDeterministicTraits([
    { timeSpentMs: 15000, clock: c300, decisionPath: [] },
    { timeSpentMs: 15000, clock: long, decisionPath: [] },
    { timeSpentMs: 15000, clock: short, decisionPath: [] },
  ]).decisiveness === 40
);
check(
  'the other two traits are unchanged by the clock',
  traits.riskTolerance === 50 && traits.resourcePreservation === 50
);

console.log('\nExcel "Decision Pace" (counted beyond the reading time)');
const pace = (ms: number, c: typeof c300 | null = c300) => decisionPaceLabel(ms, c);
check('no recorded time, or no scenario: —', pace(0) === '—' && pace(95000, null) === '—');
check('faster than the text can be read: "Too fast to have read"', pace(29999) === 'Too fast to have read' && pace(1) === PACE_LABELS.tooFast);
check('300 words, from 30 s (the line) to under 45 s (400 a minute): "Skimmed"', pace(30000) === 'Skimmed' && pace(37500) === PACE_LABELS.skimmed && pace(44999) === PACE_LABELS.skimmed);
check('from 45 s on: Fast / Decisive again', pace(45000) === PACE_LABELS.fast);
check(
  'skimmed: only between the line and 400 a minute, never for no recorded time',
  skimmed(30000, c300) && skimmed(44999, c300) && !skimmed(29999, c300) && !skimmed(45000, c300) && !skimmed(0, c300) && !skimmed(-5, c300)
);
check(
  '432 words (the review\'s example): 43.4 s, under 1 of 60 points, is "Skimmed", not Fast / Decisive',
  pace(43400, long) === PACE_LABELS.skimmed && pts(43400, long) < 1,
  `${pace(43400, long)}, ${pts(43400, long).toFixed(2)} points`
);
check('432 words: still "Skimmed" at 64.7 s, Fast / Decisive at 64.9 s (64.8 s is 400 a minute)', pace(64700, long) === PACE_LABELS.skimmed && pace(64900, long) === PACE_LABELS.fast);
// Within the reading time the label must match the points: Fast / Decisive only
// with the full 60, Skimmed with fewer, Too fast with none. Every 0.1 s, every
// scenario in the client pack plus the two above.
let labelled = 0;
let wrongLabels = 0;
const labelExamples: string[] = [];
for (const c of [...packReading, long, c300]) {
  for (let ms = 100; ms + 50 < c.readingSec * 1000; ms += 100) {
    const p = speedPoints(ms, c);
    const l = decisionPaceLabel(ms, c);
    const ok =
      l === PACE_LABELS.fast ? p === 60 : l === PACE_LABELS.skimmed ? p < 60 : l === PACE_LABELS.tooFast ? p === 0 : false;
    labelled++;
    if (ok) continue;
    wrongLabels++;
    if (labelExamples.length < 3) labelExamples.push(`${c.words} words, ${ms} ms: "${l}" with ${p.toFixed(2)} points`);
  }
}
check(
  'within the reading time, Fast / Decisive always means the full 60 and fewer points never get it',
  wrongLabels === 0 && labelled > 10000,
  wrongLabels ? `${wrongLabels} of ${labelled}: ${labelExamples.join('; ')}` : `${labelled} answers checked`
);
check('within the reading time: Fast / Decisive', pace(60000) === PACE_LABELS.fast);
check('19.4 s beyond the reading time: Fast / Decisive', pace(109400) === PACE_LABELS.fast);
check('19.5 s rounds to 20: Standard Pace', pace(109500) === PACE_LABELS.standard);
check('60.4 s rounds to 60: Standard Pace', pace(150400) === PACE_LABELS.standard);
check('60.5 s rounds to 61: Deliberate', pace(150500) === PACE_LABELS.deliberate);
check(
  'the labels keep their names',
  PACE_LABELS.fast === 'Fast / Decisive (<20s)' && PACE_LABELS.standard === 'Standard Pace (20-60s)' && PACE_LABELS.deliberate === 'Deliberate (>60s)' &&
    PACE_LABELS.tooFast === 'Too fast to have read'
);
check(
  'a 108 s answer on a 432-word scenario is Fast (it was Deliberate on raw time)',
  pace(108000, long) === PACE_LABELS.fast
);

console.log('\nThe AI\'s timing line');
const line = describeTiming(84000, c300);
check('time taken against the allowance, with its two parts', line === 'Took 84.0s of 180s allowed (about 90s to read + 90s to decide)', line);
const realistic = describeTiming(84000, decisionClock(scenario(296)));
check('a typical 296-word scenario', realistic === 'Took 84.0s of 179s allowed (about 89s to read + 90s to decide)', realistic);
const skim = describeTiming(15000, c300);
check('an answer faster than the text can be read says so', skim === 'Took 15.0s of 180s allowed (about 90s to read + 90s to decide), faster than the text can be read', skim);

console.log('\nWhich sittings\' Decisiveness came from the old clock');
check(
  'scoring versions 1 and 2, and none recorded, are the old clock',
  decisivenessOnOldClock(1) && decisivenessOnOldClock(2) && decisivenessOnOldClock(null) && decisivenessOnOldClock(undefined)
);
check('version 3 and later are the reading-time clock', !decisivenessOnOldClock(3) && !decisivenessOnOldClock(4));
const scoringSource = fs.readFileSync(path.join(__dirname, '../src/lib/scoring.ts'), 'utf8');
check(
  `finished sittings are stamped with the clock's version (${READING_CLOCK_SCORING_VERSION})`,
  scoringSource.includes(`scoringVersion: ${READING_CLOCK_SCORING_VERSION},`)
);

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
if (failures) process.exitCode = 1;
