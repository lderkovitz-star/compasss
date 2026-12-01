/**
 * Shows how well a scenario pack measures each of its traits, at each sitting
 * length an employer can choose.
 *
 * A scenario "moves" a trait when its options differ on it - the same rule the
 * scoring step uses (an option that leaves a trait out counts as zero). A
 * shorter sitting runs the first N scenarios in sequence order, so coverage is
 * counted over the front of the pack. Reports mark a trait drawn from fewer
 * than three scenarios as thin.
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/pack-coverage.ts [pack.json]
 */
import { readFileSync } from 'fs';
import { parsePackJson, type ParsedPack } from '../src/lib/pack-import';

const LENGTHS = [5, 10, 25, 50];
const THIN_BELOW = 3;

export type Coverage = {
  code: string;
  name: string;
  /** Sequence numbers of the scenarios that can move this trait. */
  movedBy: number[];
  /** For each sitting length, how many of its scenarios can move the trait. */
  byLength: Record<number, number>;
};

export function coverage(pack: ParsedPack): Coverage[] {
  const scenarios = [...pack.scenarios].sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  const names = new Map(pack.dimensions.map((d) => [d.code, d.name]));
  const codes = new Set<string>(pack.dimensions.map((d) => d.code));
  for (const s of scenarios) for (const o of s.options) for (const c of Object.keys(o.scores)) codes.add(c);

  return Array.from(codes).map((code) => {
    const movedBy: number[] = [];
    scenarios.forEach((s) => {
      const weights = s.options.filter((o) => code in o.scores).map((o) => o.scores[code]);
      if (!weights.length) return;
      const contributions = weights.length < s.options.length ? [...weights, 0] : weights;
      if (Math.max(...contributions) !== Math.min(...contributions)) movedBy.push(s.sequenceOrder);
    });
    const byLength: Record<number, number> = {};
    for (const n of LENGTHS) {
      const front = new Set(scenarios.slice(0, n).map((s) => s.sequenceOrder));
      byLength[n] = movedBy.filter((seq) => front.has(seq)).length;
    }
    return { code, name: names.get(code) ?? code, movedBy, byLength };
  });
}

export function printCoverage(pack: ParsedPack) {
  const rows = coverage(pack).sort((a, b) => b.movedBy.length - a.movedBy.length || a.name.localeCompare(b.name));
  const total = pack.scenarios.length;
  console.log(`${pack.package.name} (${pack.package.code}): ${total} scenarios, ${rows.length} traits\n`);
  const head = ['Trait'.padEnd(24), 'Scenarios', ...LENGTHS.map((n) => `first ${n}`.padStart(9))].join('  ');
  console.log(head);
  for (const r of rows) {
    const cells = LENGTHS.map((n) => {
      const v = r.byLength[n];
      const mark = v === 0 ? '-' : v < THIN_BELOW ? `${v} thin` : String(v);
      return mark.padStart(9);
    });
    const where = r.movedBy.length <= 4 ? ` (${r.movedBy.join(', ') || 'none'})` : '';
    console.log([r.name.padEnd(24), String(r.movedBy.length).padStart(9), ...cells].join('  ') + where);
  }
  console.log('');
  for (const n of LENGTHS.filter((n) => n <= total || n === LENGTHS[LENGTHS.length - 1])) {
    const measured = rows.filter((r) => r.byLength[n] >= THIN_BELOW).length;
    console.log(`A ${n}-scenario sitting measures ${measured} of ${rows.length} traits (${THIN_BELOW}+ scenarios each).`);
  }
}

if (require.main === module) {
  const file = process.argv[2] ?? 'prisma/packs/cabin-in-the-woods.json';
  const parsed = parsePackJson(JSON.parse(readFileSync(file, 'utf8')));
  const errors = parsed.issues.filter((i) => i.severity === 'error');
  if (!parsed.pack || errors.length) {
    console.error('The pack does not parse:', JSON.stringify(errors.slice(0, 5)));
    process.exit(1);
  }
  printCoverage(parsed.pack);
}
