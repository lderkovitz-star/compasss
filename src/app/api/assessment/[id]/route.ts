import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { computeFinalScores, DecisionEvent } from '@/lib/scoring';
import { resolveScenarioOrder, loadScenariosInOrder } from '@/lib/session-scenarios';
import { cleanClientTiming, markScenarioServed, recordAnswer } from '@/lib/telemetry';
import { getGlobalSettings } from '@/lib/settings';
import { recordRegistryEntry } from '@/lib/talent-registry';
import { queueEmail } from '@/lib/email';
import { dispatchCompletionWebhook } from '@/lib/webhook';
import { enqueueAiEvaluation } from '@/lib/queue';

/**
 * What a candidate reads when their sitting has no scenarios: its pack had
 * none left when the sitting began. Said plainly, with who can fix it, instead
 * of "No scenarios found for this package".
 */
function noScenariosMessage(kind: string): string {
  return kind === 'PRACTICE'
    ? 'This practice run has no scenarios, so it cannot continue. Please start a new one from the practice page.'
    : 'This assessment has no scenarios yet, so it cannot continue. Please contact the company that invited you.';
}

// GET — fetch current blind scenario (no scores, no dimension data)
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionId = params.id;

  try {
    const session = await prisma.assessmentSession.findUnique({
      where: { id: sessionId },
      include: { package: true },
    });

    if (!session) {
      return NextResponse.json({ error: 'Session not found.' }, { status: 404 });
    }

    if (session.status === 'COMPLETED') {
      // A practice run has no employer and no evaluator - the person who took
      // it is the one who wanted the result, so they see it.
      return NextResponse.json(
        {
          redirect:
            session.kind === 'PRACTICE'
              ? `/practice/results/${sessionId}`
              : `/assessment/complete?session=${sessionId}`,
        },
        { status: 200 }
      );
    }

    // Fixed on first use and read back afterwards, so editing the pack does
    // not change what a candidate part-way through is served. Trashed
    // scenarios are excluded when the list is first chosen - that filter was
    // missing, so they were being served to live candidates.
    const order = await resolveScenarioOrder(session);
    const scenarios = await loadScenariosInOrder(order);

    if (scenarios.length === 0) {
      return NextResponse.json({ error: noScenariosMessage(session.kind), unavailable: true }, { status: 409 });
    }

    // Get already answered scenario IDs
    const answeredResponses = await prisma.response.findMany({
      where: { sessionId },
      select: { scenarioId: true },
    });
    const answeredIds = new Set(answeredResponses.map(r => r.scenarioId));

    // Find next unanswered scenario
    const nextScenario = scenarios.find(s => !answeredIds.has(s.id));

    if (!nextScenario) {
      // All answered — finalize
      await computeFinalScores(sessionId);
      if (session.kind !== 'PRACTICE') {
        // Deduplicated against the POST path, so a sitting is queued once.
        await enqueueAiEvaluation(sessionId, req.nextUrl.origin);
      }
      return NextResponse.json(
        { redirect: `/assessment/complete?session=${sessionId}` },
        { status: 200 }
      );
    }

    const settings = await getGlobalSettings();

    // The decision clock starts here, on the server, the first time this
    // scenario is served. A reload does not restart it.
    await markScenarioServed(sessionId, nextScenario.id);

    // ⚠️ BLIND UI RULE: return ONLY narrative text, the question, options, timer, total count — NO scores, NO dimensions
    return NextResponse.json({
      id: nextScenario.id,
      sequenceOrder: nextScenario.sequenceOrder,
      narrativeText: nextScenario.narrativeText,
      // The question the options answer, shown just above them. The AI
      // evaluation already quotes it as what the candidate was asked.
      decisionPoint: nextScenario.decisionPoint?.trim() || null,
      timeLimitSec: nextScenario.timeLimitSec,
      totalScenarios: scenarios.length,
      // Backdrop for swappable visual layer (scenario-level override, package-level, or platform default)
      backdropImageUrl: nextScenario.backdropImageUrl ?? session.package.backdropImageUrl ?? (settings as any).defaultBackdropUrl ?? null,
      options: nextScenario.options.map(o => ({
        id: o.id,
        optionCode: o.optionCode,
        optionText: o.optionText,
        // ⛔ NO weight scores, NO dimension data, NO scoring metadata
      })),
      platformSettings: {
        antiCheat: settings.antiCheat,
        blindUiMode: settings.blindUiMode,
      },
    });
  } catch (err) {
    console.error('[assessment GET]', err);
    return NextResponse.json({ error: 'Failed to load scenario.' }, { status: 500 });
  }
}

// POST — submit answer with telemetry (purely server-side scoring, never exposes scores back)
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const sessionId = params.id;

  try {
    // An unreadable body is the sender's mistake, not a server failure: 400,
    // so the page does not treat it as worth retrying.
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'The request body must be JSON.' }, { status: 400 });
    }
    const { optionId, timeSpentMs, decisionPath, eventId, timing } = body as {
      optionId: string;
      // Sent by pages from before server-side timing; used only when this
      // scenario has no server start time.
      timeSpentMs?: number;
      decisionPath?: DecisionEvent[];
      // One id per answer; a retry of the same answer repeats it.
      eventId?: string;
      // The page's own performance.now() measurements, kept to cross-check.
      timing?: unknown;
    };

    if (!optionId) {
      return NextResponse.json({ error: 'optionId is required.' }, { status: 400 });
    }

    // Verify session exists and is in progress
    const session = await prisma.assessmentSession.findUnique({
      where: { id: sessionId },
      include: { user: true, package: true }
    });
    if (!session) return NextResponse.json({ error: 'Session not found.' }, { status: 404 });
    if (session.status === 'COMPLETED') return NextResponse.json({ completed: true });

    // The option must belong to a scenario in this sitting's frozen list. The
    // package also holds other versions of its scenarios - earlier ones kept
    // for reports, newer ones for later candidates - and an answer to one of
    // those does not belong to this sitting.
    const order = await resolveScenarioOrder(session);
    const option = await prisma.scenarioOption.findUnique({
      where: { id: optionId },
      include: { scenario: true },
    });
    if (!option || option.scenario.packageId !== session.packageId || !order.includes(option.scenarioId)) {
      return NextResponse.json({ error: 'Invalid option for this session.' }, { status: 400 });
    }

    // A sitting with no scenarios has nothing to answer. Without this, an
    // option from a trashed scenario of the same pack was accepted, and the
    // sitting was marked complete and scored on a scenario never shown.
    if ((await resolveScenarioOrder(session)).length === 0) {
      return NextResponse.json({ error: noScenariosMessage(session.kind), unavailable: true }, { status: 409 });
    }

    // Stored once, timed by the server, scored server-side (scores are never
    // returned to the client). A second copy of the same answer - a retry, a
    // second tab - waits for the first and is then recognised, so it can no
    // longer be stored twice or move progress twice.
    const outcome = await recordAnswer({
      sessionId,
      scenarioId: option.scenarioId,
      optionId,
      clientEventId: typeof eventId === 'string' && eventId.length > 0 && eventId.length <= 64 ? eventId : null,
      client: cleanClientTiming(timing),
      legacyTimeSpentMs: typeof timeSpentMs === 'number' ? timeSpentMs : null,
      decisionPath,
    });

    if (outcome.duplicate) {
      // Quietly accepted so the page moves on, but nothing is stored again.
      return NextResponse.json({ success: true, duplicateIgnored: true });
    }

    // Was that the last one? Counted from the same frozen list the GET side
    // serves, or the two can disagree - and if this side thinks there are
    // more, the candidate is asked for answers that never arrive and the
    // sitting never completes.
    const totalScenarios = order.length;
    const answeredCount = await prisma.response.count({ where: { sessionId } });

    if (answeredCount >= totalScenarios) {
      await computeFinalScores(sessionId);

      if (session.kind === 'PRACTICE') {
        // Nobody is waiting on a practice result, so there is nothing to
        // notify about. If the person asked to join the registry, that entry
        // is the one thing their run leaves behind.
        if (session.registryOptIn) {
          await recordRegistryEntry(sessionId);
        }
      } else {
        await prisma.notification.create({
          data: {
            title: 'Assessment Completed',
            message: `${session.user?.name || 'A candidate'} has completed the ${session.package?.name || 'Assessment'} simulation.`,
            linkUrl: session.clientAccountId ? `/employer/reports/${sessionId}` : `/admin/reports/${sessionId}`,
            clientAccountId: session.clientAccountId,
            audience: session.clientAccountId ? 'CLIENT' : 'PLATFORM',
          }
        });

        // The platform-wide registry covers real sittings across every tenant.
        await recordRegistryEntry(sessionId);

        // Tell the employer their report is ready. Queued rather than sent for
        // as long as the sending domain is unverified; the in-app notification
        // above is what they actually see meanwhile.
        if (session.clientAccountId) {
          const account = await prisma.clientAccount.findUnique({
            where: { id: session.clientAccountId },
            select: { name: true, contactEmail: true },
          });
          if (account?.contactEmail) {
            await queueEmail({
              template: 'REPORT_READY',
              to: account.contactEmail,
              clientAccountId: session.clientAccountId,
              data: {
                candidateName: session.user?.name ?? 'A candidate',
                companyName: account.name,
                roleTitle: session.user?.targetRole ?? '',
                url: `/employer/reports/${sessionId}`,
              },
            });
          }

          // Machine-readable twin of the notification above, for an
          // evaluator's own dashboard. Awaited so a serverless function does
          // not exit before the call goes out, but it cannot fail the
          // request: dispatchCompletionWebhook never throws, and the
          // in-app notification has already been written either way.
          await dispatchCompletionWebhook(session.clientAccountId, {
            event: 'assessment.completed',
            sessionId,
            candidateName: session.user?.name ?? null,
            candidateEmail: session.user?.email ?? null,
            packageName: session.package?.name ?? null,
            roleTitle: session.user?.targetRole ?? null,
            completedAt: new Date().toISOString(),
            reportUrl: `${req.nextUrl.origin}/employer/reports/${sessionId}`,
          });
        }

        // Hand the AI evaluation to the queue and answer the candidate now.
        // QStash runs it in the background, one at a time, with retries.
        await enqueueAiEvaluation(sessionId, req.nextUrl.origin);
      }

      return NextResponse.json({
        completed: true,
        redirect:
          session.kind === 'PRACTICE'
            ? `/practice/results/${sessionId}`
            : `/assessment/complete?session=${sessionId}`,
      });
    }

    // ⚠️ BLIND UI RULE: Return only progress, never scores
    return NextResponse.json({
      completed: false,
      answeredCount,
      totalScenarios,
    });
  } catch (err) {
    console.error('[assessment POST]', err);
    return NextResponse.json({ error: 'Failed to submit answer.' }, { status: 500 });
  }
}
