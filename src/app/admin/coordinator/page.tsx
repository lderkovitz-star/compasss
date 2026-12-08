import { prisma } from '@/lib/db';
import { withoutDemoSessions } from '@/lib/demo-data';
import CoordinatorClient from './CoordinatorClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function getCoordinatorData() {
  const sessions = await prisma.assessmentSession.findMany({
    // Practice runs have no candidate record and belong to no employer, so
    // they do not belong in a ledger of people being considered for a role.
    // They are reviewed in the sandbox talent registry instead.
    where: { status: 'COMPLETED', kind: 'OFFICIAL', ...withoutDemoSessions() },
    orderBy: { completedAt: 'desc' },
    include: {
      user: {
        select: { id: true, name: true, email: true, targetRole: true },
      },
      package: {
        select: { name: true, code: true },
      },
      responses: {
        select: {
          timeSpentMs: true,
          submittedAt: true,
          decisionPath: true,
          option: {
            select: { optionCode: true, optionText: true },
          },
          scenario: {
            select: { sequenceOrder: true, narrativeText: true },
          },
        },
        orderBy: { submittedAt: 'asc' },
      },
    },
  });

  return sessions;
}

export default async function CoordinatorPage() {
  const sessions = await getCoordinatorData();

  // The `kind: OFFICIAL` filter above means every row here has a candidate,
  // but the relation is optional in the schema, so this narrows it rather than
  // asserting it - a practice run that somehow reached this list is dropped
  // instead of rendering as a blank candidate.
  const sessionData = sessions
    .filter((s): s is typeof s & { user: NonNullable<typeof s.user> } => s.user !== null)
    .map(s => {
    const traitScores = (s.traitScores as any) ?? null;
    const humanOverrides = (s.humanOverrides as any) ?? {};
    const aiEvaluation = (s.aiEvaluation as any) ?? null;

    const totalTimeMs = s.responses.reduce((sum, r) => sum + r.timeSpentMs, 0);
    const avgLatencyMs = s.responses.length > 0
      ? Math.round(totalTimeMs / s.responses.length)
      : 0;

    const totalSwitches = s.responses.reduce((sum, r) => {
      const path = (r.decisionPath as Array<{ event: string }> | null) ?? [];
      return sum + path.filter(e => e.event === 'revisit').length;
    }, 0);

    return {
      sessionId: s.id,
      candidate: s.user,
      package: s.package,
      completedAt: s.completedAt?.toISOString() ?? '',
      // Which scoring produced traitScores: below 3, Decisiveness came from the
      // old fixed clock and is marked as such.
      scoringVersion: s.scoringVersion,
      traitScores,
      humanOverrides,
      aiEvaluation,
      avgLatencyMs,
      totalSwitches,
      responseCount: s.responses.length,
      responses: s.responses.map(r => ({
        scenarioOrder: r.scenario?.sequenceOrder ?? 0,
        selectedOption: r.option?.optionCode ?? '',
        timeSpentMs: r.timeSpentMs,
        decisionPath: (r.decisionPath as any[]) ?? [],
      })),
    };
  });

  return (
    <main className="page-content flex-1 h-[calc(100vh-64px)] sm:h-[calc(100vh-72px)] flex flex-col min-h-0">
      <div className="mb-6 flex-shrink-0">
        <h1 className="text-2xl font-bold text-slate-900">Coordinator View</h1>
        <p className="text-sm text-slate-500 mt-1">
          Per-candidate scoring, latency, decision paths, and AI tiering. Human overrides available on all trait scores.
        </p>
      </div>
      <CoordinatorClient sessions={sessionData} />
    </main>
  );
}
