/**
 * Round-trips a pack's trait weights through a spreadsheet, so trait mappings
 * can be written by people who never touch JSON.
 *
 *   template <pack.json> <out.csv>
 *     One row per option, one column per trait, filled with today's weights.
 *
 *   apply <pack.json> <mapping.csv> <out.json>
 *     Writes a copy of the pack with the sheet's weights, checks it the way the
 *     uploader does, and prints the trait coverage it gives. A filled cell sets
 *     that trait's weight on that option; an empty cell means the option does
 *     not touch the trait. Rows match on external_ref and option_label. A title
 *     typed in option_title for an option that has none (the client pack's
 *     CW-050) is taken too; a changed title on an option that already has one is
 *     listed, not applied, so a spreadsheet's curly quotes cannot rewrite it. Weights
 *     stay on the pack's own scale: for the client pack, whole numbers from -10
 *     to 10, as in the client's original schema.
 *
 * The result can be uploaded in Master Admin (Scenarios > Import), or replace
 * prisma/packs/cabin-in-the-woods.json so every deploy installs it.
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/pack-mapping.ts template prisma/packs/cabin-in-the-woods.json mapping.csv
 */
import { readFileSync, writeFileSync } from 'fs';
import { parseCsvRows, parsePackJson } from '../src/lib/pack-import';
import { printCoverage } from './pack-coverage';

type RawOption = { label: string; title?: string | null; text: string; scores: Record<string, number> };
type RawScenario = { sequenceOrder: number; externalRef?: string | null; title?: string | null; options: RawOption[] };
type RawPack = { package: unknown; dimensions: { code: string; name: string }[]; scenarios: RawScenario[] };

const FIXED = ['sequence', 'external_ref', 'scenario_title', 'option_label', 'option_title', 'option_text'];

function csvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function traitCodes(pack: RawPack): string[] {
  const codes = pack.dimensions.map((d) => d.code);
  for (const s of pack.scenarios) for (const o of s.options) for (const c of Object.keys(o.scores)) if (!codes.includes(c)) codes.push(c);
  return codes;
}

function template(packFile: string, outFile: string) {
  const pack = JSON.parse(readFileSync(packFile, 'utf8')) as RawPack;
  const codes = traitCodes(pack);
  const lines = [[...FIXED, ...codes].join(',')];
  for (const s of [...pack.scenarios].sort((a, b) => a.sequenceOrder - b.sequenceOrder)) {
    for (const o of s.options) {
      lines.push(
        [s.sequenceOrder, s.externalRef ?? '', s.title ?? '', o.label, o.title ?? '', o.text, ...codes.map((c) => (c in o.scores ? o.scores[c] : ''))]
          .map(csvCell)
          .join(',')
      );
    }
  }
  writeFileSync(outFile, lines.join('\n') + '\n');
  console.log(`Wrote ${lines.length - 1} option rows and ${codes.length} trait columns to ${outFile}.`);
}

function apply(packFile: string, csvFile: string, outFile: string) {
  const pack = JSON.parse(readFileSync(packFile, 'utf8')) as RawPack;
  const rows = parseCsvRows(readFileSync(csvFile, 'utf8')).filter((r) => r.some((c) => c.trim() !== ''));
  const header = rows[0].map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  for (const name of ['sequence', 'external_ref', 'option_label']) {
    if (col(name) < 0) throw new Error(`The sheet has no "${name}" column.`);
  }
  const declared = new Set(pack.dimensions.map((d) => d.code));
  const traitCols = header
    .map((h, i) => ({ code: h.toUpperCase(), i }))
    .filter(({ code, i }) => i >= FIXED.length && code !== '');
  const unknown = traitCols.filter((t) => !declared.has(t.code)).map((t) => t.code);
  if (unknown.length) {
    throw new Error(`Trait columns not declared in the pack's "dimensions": ${unknown.join(', ')}. Declare them first, or fix the spelling.`);
  }

  // A sheet keeps to the scale the pack already uses. A weight outside it is
  // almost always a typo, and it is not harmless: scores are normalised against
  // the range a scenario's options can reach, so one stray 15 would shift that
  // trait for every candidate who sees the scenario.
  const existing = pack.scenarios.flatMap((s) => s.options.flatMap((o) => Object.values(o.scores)));
  const low = existing.length ? Math.min(...existing) : -Infinity;
  const high = existing.length ? Math.max(...existing) : Infinity;
  const wholeOnly = existing.length > 0 && existing.every(Number.isInteger);
  const scale = `${wholeOnly ? 'whole numbers' : 'numbers'} from ${low} to ${high}`;

  const problems: string[] = [];
  let changed = 0;
  const seen = new Set<string>();
  const titlesSet: string[] = [];
  const titlesSkipped: string[] = [];
  const titleCol = col('option_title');
  for (let n = 1; n < rows.length; n++) {
    const r = rows[n];
    const line = n + 1;
    const ref = (r[col('external_ref')] ?? '').trim();
    const seq = Number(r[col('sequence')]);
    const label = (r[col('option_label')] ?? '').trim().toUpperCase();
    const scenario = pack.scenarios.find((s) => (ref ? s.externalRef === ref : s.sequenceOrder === seq));
    const option = scenario?.options.find((o) => o.label.toUpperCase() === label);
    if (!scenario || !option) {
      problems.push(`line ${line}: no scenario/option for ${ref || `sequence ${seq}`} / ${label}`);
      continue;
    }
    const key = `${scenario.sequenceOrder}/${label}`;
    if (seen.has(key)) problems.push(`line ${line}: ${key} appears twice`);
    seen.add(key);
    const title = titleCol >= 0 ? (r[titleCol] ?? '').trim() : '';
    const where = `${scenario.externalRef ?? `sequence ${scenario.sequenceOrder}`}/${label}`;
    if (title && !(option.title ?? '').trim()) {
      option.title = title;
      titlesSet.push(`${where} "${title}"`);
    } else if (title && title !== (option.title ?? '').trim()) {
      titlesSkipped.push(`${where}: sheet "${title}", pack "${option.title}"`);
    }
    for (const { code, i } of traitCols) {
      const cell = (r[i] ?? '').trim();
      const before = code in option.scores ? option.scores[code] : undefined;
      if (cell === '') {
        if (before !== undefined) {
          delete option.scores[code];
          changed++;
        }
        continue;
      }
      const value = Number(cell);
      if (!Number.isFinite(value)) {
        problems.push(`line ${line}: ${code} is "${cell}", not a number`);
        continue;
      }
      if (value < low || value > high || (wholeOnly && !Number.isInteger(value))) {
        problems.push(`line ${line}: ${code} is ${cell}; this pack's weights are ${scale}`);
        continue;
      }
      if (before !== value) {
        option.scores[code] = value;
        changed++;
      }
    }
  }
  const missing = pack.scenarios.flatMap((s) => s.options.filter((o) => !seen.has(`${s.sequenceOrder}/${o.label.toUpperCase()}`)).map((o) => `${s.sequenceOrder}/${o.label}`));
  if (titlesSet.length) console.log(`option titles added: ${titlesSet.join('; ')}`);
  if (titlesSkipped.length) console.log(`note: option titles that differ from the pack (not applied): ${titlesSkipped.slice(0, 8).join('; ')}${titlesSkipped.length > 8 ? ` and ${titlesSkipped.length - 8} more` : ''}`);
  if (missing.length) console.log(`note: options with no row in the sheet (left unchanged): ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ` and ${missing.length - 12} more` : ''}`);

  const parsed = parsePackJson(pack);
  const errors = parsed.issues.filter((i) => i.severity === 'error');
  for (const e of errors) problems.push(`pack check: ${e.path}: ${e.message}`);
  for (const w of parsed.issues.filter((i) => i.severity === 'warning').slice(0, 10)) console.log(`warning: ${w.path}: ${w.message}`);

  if (problems.length) {
    console.log(problems.map((p) => `problem: ${p}`).join('\n'));
  }
  if (errors.length || !parsed.pack) {
    console.log('\nNot written: the pack would be refused on upload.');
    process.exit(1);
  }
  if (problems.length) {
    console.log('\nNot written: fix the problems above in the sheet and run it again.');
    process.exit(1);
  }
  writeFileSync(outFile, JSON.stringify(pack, null, 2) + '\n');
  console.log(`Wrote ${outFile}: ${changed} weight(s) changed, ${titlesSet.length} option title(s) added.\n`);
  printCoverage(parsed.pack);
}

const [cmd, a, b, c] = process.argv.slice(2);
if (cmd === 'template' && a && b) template(a, b);
else if (cmd === 'apply' && a && b && c) apply(a, b, c);
else {
  console.error('Usage: pack-mapping.ts template <pack.json> <out.csv> | apply <pack.json> <mapping.csv> <out.json>');
  process.exit(1);
}
