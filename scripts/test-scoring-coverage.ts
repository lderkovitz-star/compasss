/**
 * Checks that every dimension a sitting could have moved gets a final score,
 * including the ones the candidate never picked an option for.
 *
 * The pack format lets an option list only the traits it touches ("score three
 * or four traits per option, not all of them"). A candidate who never chooses
 * an option that mentions a trait still had the chance to move it, so the trait
 * must be scored - at the bottom of its range - rather than left out. Leaving
 * it out gives two candidates on the same invite different sets of
 * dimensions, which breaks side-by-side comparison and cohort ranking.
 *
 * Runs against the database in DATABASE_URL, creates its own small pack and
 * two sittings, and removes everything it created.
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/test-scoring-coverage.ts
 */
import { prisma } from '../src/lib/db';
import { parsePackJson, writePack } from '../src/lib/pack-import';
import { computeAndStoreScoreSnapshot, computeFinalScores } from '../src/lib/scoring';

const CODE = 'TEST_SCORING_COVERAGE';
let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
}

async function sitting(packageId: string, pick: 'A' | 'B') {
  const session = await prisma.assessmentSession.create({ data: { packageId } });
  const scenarios = await prisma.scenario.findMany({
    where: { packageId, deletedAt: null },
    orderBy: { sequenceOrder: 'asc' },
    include: { options: true },
  });
  for (const sc of scenarios) {
    const option = sc.options.find((o) => o.optionCode === pick)!;
    await computeAndStoreScoreSnapshot(session.id, sc.id, option.id, 4000);
  }
  await computeFinalScores(session.id);
  const finals = await prisma.finalScore.findMany({ where: { sessionId: session.id }, include: { dimension: true } });
  return { id: session.id, scores: new Map(finals.map((f) => [f.dimension.code, f])) };
}

async function main() {
  const parsed = parsePackJson({
    package: { name: 'Scoring coverage test', code: CODE },
    dimensions: [
      { code: 'TEST_CORE', name: 'Test core', category: 'Test' },
      { code: 'TEST_SPARSE', name: 'Test sparse', category: 'Test' },
    ],
    scenarios: [1, 2, 3].map((n) => ({
      sequenceOrder: n,
      externalRef: `test-coverage-${n}`,
      narrativeText: `Test scenario ${n}: a short situation used only to check how scoring covers each trait.`,
      options: [
        { label: 'A', text: 'Option A', scores: { TEST_CORE: 5, TEST_SPARSE: 6 } },
        { label: 'B', text: 'Option B', scores: { TEST_CORE: 3 } },
        { label: 'C', text: 'Option C', scores: { TEST_CORE: -2 } },
      ],
    })),
  });
  if (!parsed.pack) throw new Error('test pack did not parse: ' + JSON.stringify(parsed.issues));
  const written = await writePack(prisma, parsed.pack);
  const packageId = written.packageId;
  const created: string[] = [];
  try {
    // Picks B every time: never chooses an option that mentions TEST_SPARSE.
    const b = await sitting(packageId, 'B');
    created.push(b.id);
    // Picks A every time.
    const a = await sitting(packageId, 'A');
    created.push(a.id);

    const coreB = b.scores.get('TEST_CORE');
    check('TEST_CORE is scored for the B candidate', !!coreB);
    check('TEST_CORE normalises against the reachable range', coreB?.finalScore === 71, `raw ${coreB?.rawScore}, range ${coreB?.minScore}..${coreB?.maxScore}, score ${coreB?.finalScore}`);

    const sparseB = b.scores.get('TEST_SPARSE');
    check('TEST_SPARSE is scored for the B candidate, who never picked it', !!sparseB, sparseB ? '' : 'no final score row');
    check('...at the bottom of its range (0)', sparseB?.finalScore === 0 && sparseB?.exercised === true, sparseB ? `score ${sparseB.finalScore}, exercised ${sparseB.exercised}, scenarios ${sparseB.scenariosScored}` : '');

    const sparseA = a.scores.get('TEST_SPARSE');
    check('TEST_SPARSE is 100 for the A candidate', sparseA?.finalScore === 100, `score ${sparseA?.finalScore}`);
    check('Both candidates are scored on the same dimensions', Array.from(a.scores.keys()).sort().join() === Array.from(b.scores.keys()).sort().join(), `A: ${Array.from(a.scores.keys()).sort().join(', ')} | B: ${Array.from(b.scores.keys()).sort().join(', ')}`);
  } finally {
    await prisma.assessmentSession.deleteMany({ where: { id: { in: created } } });
    await prisma.scenarioPackage.deleteMany({ where: { id: packageId } });
    await prisma.dimension.deleteMany({ where: { code: { in: ['TEST_CORE', 'TEST_SPARSE'] }, optionScores: { none: {} } } });
    await prisma.$disconnect();
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
