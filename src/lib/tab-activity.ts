/**
 * Tab activity for the reports: how often a candidate left the assessment tab
 * during a sitting, and for how long.
 *
 * Each answer stores how many times the tab was hidden while that scenario was
 * open and for how long (see lib/telemetry.ts). Answers from before server-side
 * timing have no record (serverElapsedMs is null), so they are left out, and a
 * sitting with none says so rather than implying a clean run.
 *
 * Pure, so the admin report, the employer report and their exports all show the
 * same words, and scripts/test-tab-activity.ts can check them.
 */

export type TabActivityAnswer = {
  serverElapsedMs: number | null;
  tabSwitches: number | null;
  hiddenMs: number | null;
};

export type TabActivity = {
  /** Answers with a timing record. */
  tracked: number;
  /** Times the candidate left the assessment tab, across those answers. */
  switches: number;
  /** Time away from the tab, in whole seconds. */
  awaySeconds: number;
  /** Answers during which the candidate left the tab at least once. */
  scenariosLeft: number;
  /** The line the reports show. */
  summary: string;
};

export const TAB_ACTIVITY_NOT_RECORDED =
  'Tab activity was not recorded for this sitting (taken before tracking began).';

export function summarizeTabActivity(answers: TabActivityAnswer[]): TabActivity {
  const tracked = answers.filter((r) => r.serverElapsedMs !== null);
  const switches = tracked.reduce((n, r) => n + (r.tabSwitches ?? 0), 0);
  const awaySeconds = Math.round(tracked.reduce((n, r) => n + (r.hiddenMs ?? 0), 0) / 1000);
  const scenariosLeft = tracked.filter((r) => (r.tabSwitches ?? 0) > 0).length;
  const summary =
    tracked.length === 0
      ? TAB_ACTIVITY_NOT_RECORDED
      : switches === 0
        ? 'Stayed on the assessment tab throughout.'
        : `Left the assessment tab ${switches} time${switches === 1 ? '' : 's'} (${awaySeconds}s away) during ${scenariosLeft} of ${tracked.length} scenarios.`;
  return { tracked: tracked.length, switches, awaySeconds, scenariosLeft, summary };
}

/** One answer's tab activity, for a per-scenario column: "2× · 23s away", "No", or "Not recorded". */
export function answerTabNote(answer: TabActivityAnswer): string {
  if (answer.serverElapsedMs === null) return 'Not recorded';
  if (!answer.tabSwitches) return 'No';
  return `${answer.tabSwitches}× · ${Math.round((answer.hiddenMs ?? 0) / 1000)}s away`;
}
