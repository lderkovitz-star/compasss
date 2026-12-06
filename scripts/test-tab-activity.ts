/**
 * Checks src/lib/tab-activity.ts: the tab-activity line the admin report, the
 * employer report and their exports show, and the per-answer note in the Excel.
 * It also compares the helper with the admin report's earlier inline code on
 * random sittings, so moving it changed no wording.
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/test-tab-activity.ts
 */
import {
  summarizeTabActivity,
  answerTabNote,
  TAB_ACTIVITY_NOT_RECORDED,
  type TabActivityAnswer,
} from '../src/lib/tab-activity';

let failures = 0;
const check = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures++;
};
const a = (tabSwitches: number | null, hiddenMs: number | null, serverElapsedMs: number | null = 30000): TabActivityAnswer => ({
  serverElapsedMs,
  tabSwitches,
  hiddenMs,
});

console.log('The sitting line');
const stayed = summarizeTabActivity([a(0, 0), a(0, 0), a(null, null)]);
check('no switches: stayed on the tab', stayed.summary === 'Stayed on the assessment tab throughout.', stayed.summary);
check('no switches: counts', stayed.switches === 0 && stayed.awaySeconds === 0 && stayed.scenariosLeft === 0 && stayed.tracked === 3);

const once = summarizeTabActivity([a(1, 4200), a(0, 0), a(0, 0)]);
check('one switch: "1 time", singular', once.summary === 'Left the assessment tab 1 time (4s away) during 1 of 3 scenarios.', once.summary);

const twice = summarizeTabActivity([a(0, 0), a(1, 9050), a(0, 0), a(1, 14100), a(0, 0)]);
check('two switches in two scenarios: "2 times"', twice.summary === 'Left the assessment tab 2 times (23s away) during 2 of 5 scenarios.', twice.summary);

const sameScenario = summarizeTabActivity([a(3, 2000), a(0, 0)]);
check('three switches in one scenario', sameScenario.summary === 'Left the assessment tab 3 times (2s away) during 1 of 2 scenarios.', sameScenario.summary);

console.log('\nRounding the time away');
check('the total is rounded, not each answer (400 + 400 ms = 1s)', summarizeTabActivity([a(1, 400), a(1, 400)]).awaySeconds === 1);
check('499 ms rounds down to 0s', summarizeTabActivity([a(1, 499)]).summary === 'Left the assessment tab 1 time (0s away) during 1 of 1 scenarios.');
check('1500 ms rounds up to 2s', summarizeTabActivity([a(1, 1500)]).awaySeconds === 2);
check('a missing hidden time counts as 0', summarizeTabActivity([a(2, null)]).summary === 'Left the assessment tab 2 times (0s away) during 1 of 1 scenarios.');

console.log('\nSittings from before tracking began');
check('nothing tracked: says it was not recorded', summarizeTabActivity([a(0, 0, null), a(2, 5000, null)]).summary === TAB_ACTIVITY_NOT_RECORDED);
check('no answers at all: not recorded', summarizeTabActivity([]).summary === TAB_ACTIVITY_NOT_RECORDED);
const mixed = summarizeTabActivity([a(2, 6000, null), a(1, 3000), a(0, 0)]);
check('untracked answers are left out of the counts', mixed.summary === 'Left the assessment tab 1 time (3s away) during 1 of 2 scenarios.', mixed.summary);
check('the not-recorded wording is unchanged', TAB_ACTIVITY_NOT_RECORDED === 'Tab activity was not recorded for this sitting (taken before tracking began).');

console.log('\nThe per-answer note (Excel "Left Tab" column)');
check('left twice', answerTabNote(a(2, 23400)) === '2× · 23s away', answerTabNote(a(2, 23400)));
check('stayed', answerTabNote(a(0, 0)) === 'No');
check('no switch count recorded', answerTabNote(a(null, null)) === 'No');
check('from before tracking', answerTabNote(a(1, 5000, null)) === 'Not recorded');

console.log('\nSame words as the admin report had before the move');
// The admin report's inline code before this change, kept here as the reference.
function before(responses: TabActivityAnswer[]): string {
  const tracked = responses.filter((r) => r.serverElapsedMs !== null);
  const tabSwitchTotal = tracked.reduce((n, r) => n + (r.tabSwitches ?? 0), 0);
  const awaySeconds = Math.round(tracked.reduce((n, r) => n + (r.hiddenMs ?? 0), 0) / 1000);
  const scenariosLeft = tracked.filter((r) => (r.tabSwitches ?? 0) > 0).length;
  return tracked.length === 0
    ? 'Tab activity was not recorded for this sitting (taken before tracking began).'
    : tabSwitchTotal === 0
      ? 'Stayed on the assessment tab throughout.'
      : `Left the assessment tab ${tabSwitchTotal} time${tabSwitchTotal === 1 ? '' : 's'} (${awaySeconds}s away) during ${scenariosLeft} of ${tracked.length} scenarios.`;
}
let seed = 20261206;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let differ = 0;
let firstDiff = '';
for (let i = 0; i < 2000; i++) {
  const n = Math.floor(rand() * 12);
  const sitting: TabActivityAnswer[] = [];
  for (let k = 0; k < n; k++) {
    const untracked = rand() < 0.15;
    const switches = rand() < 0.6 ? 0 : rand() < 0.1 ? null : Math.floor(rand() * 4);
    const hidden = switches ? Math.floor(rand() * 40000) : rand() < 0.1 ? null : 0;
    sitting.push(a(switches, hidden, untracked ? null : Math.floor(rand() * 90000)));
  }
  const want = before(sitting);
  const got = summarizeTabActivity(sitting).summary;
  if (want !== got) {
    differ++;
    if (!firstDiff) firstDiff = `${JSON.stringify(sitting)}: "${want}" vs "${got}"`;
  }
}
check('2,000 random sittings give the same line', differ === 0, differ ? `${differ} differ, e.g. ${firstDiff}` : '');

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
