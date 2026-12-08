import { decisivenessOnOldClock } from '@/lib/decision-clock';

/**
 * Reports produced before the scoring rewrite divided every dimension by a
 * fixed 500 - five scenarios at a maximum weight of 100. Scores since are
 * normalised against the range each dimension could actually reach in that
 * session, so the two sets of numbers are not comparable. Old reports are left
 * exactly as they were rather than silently restated; this says which model
 * produced the figures on screen.
 *
 * Version 3 changed one trait only: Decisiveness speed now counts from each
 * scenario's reading time (lib/decision-clock.ts). The reports show dimension
 * scores, not Decisiveness, so they need no notice for it. The Coordinator,
 * which lists Decisiveness side by side, passes `decisiveness` to mark scores
 * from the old clock.
 */

export const OLD_CLOCK_NOTE =
  "Decisiveness scored before the clock counted each scenario's reading time. Compare it only with other old-clock scores.";

export function OldClockBadge() {
  return (
    <span
      className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap"
      title={OLD_CLOCK_NOTE}
    >
      Old clock
    </span>
  );
}

export default function ScoringVersionNotice({
  version,
  decisiveness = false,
}: {
  version: number | null;
  /** Mark a Decisiveness score from the old clock, instead of the report-wide scoring model. */
  decisiveness?: boolean;
}) {
  if (decisiveness) return decisivenessOnOldClock(version) ? <OldClockBadge /> : null;
  if ((version ?? 1) >= 2) return null;
  return (
    <span
      className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
      title="Scored before the normalisation rewrite. These figures use the old fixed divisor and cannot be compared with newer reports."
    >
      Scoring model v1 (legacy)
    </span>
  );
}
