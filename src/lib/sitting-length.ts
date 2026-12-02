/**
 * A time estimate for a sitting, shown on the invite page.
 *
 * Test candidates answering at a human pace took 22 to 36 minutes for 25
 * scenarios: about 1 to 1.5 minutes each. Both ends are rounded to 5 minutes so
 * the figure reads as an estimate, not a limit.
 */
export function estimatedMinutes(scenarios: number): { low: number; high: number } {
  const toFive = (minutes: number) => Math.max(5, Math.round(minutes / 5) * 5);
  const low = toFive(scenarios);
  const high = Math.max(low + 5, toFive(scenarios * 1.5));
  return { low, high };
}
