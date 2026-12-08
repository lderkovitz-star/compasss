import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { decisionClock, speedPoints, type DecisionClock } from './decision-clock';

/**
 * Server-side only scoring engine.
 * NEVER import this from any client component or API route that the candidate can access during a test.
 *
 * Deterministic Rubric:
 *   - Decisiveness      (0-100): How soon each answer came once the scenario could be read
 *                                (lib/decision-clock.ts), and how rarely the candidate went back to
 *                                an option picked earlier
 *   - Risk Tolerance    (0-100): Risk level of chosen options under time pressure
 *   - ResourcePreservation (0-100): Conservative vs aggressive option tradeoffs
 *
 * Same inputs → exact same scores every time.
 */

export interface DecisionEvent {
  optionId: string;
  event: 'hover' | 'click' | 'revisit';
  timestampMs: number;
}

export interface TraitScores {
  decisiveness: number;
  riskTolerance: number;
  resourcePreservation: number;
}

/**
 * Deterministic 3-trait rubric.
 * Called once all responses are collected for a session.
 */
export function computeDeterministicTraits(
  responses: Array<{
    timeSpentMs: number;
    /** The scenario's hidden clock: its reading time plus its decision window. */
    clock: DecisionClock;
    decisionPath: DecisionEvent[] | null;
    optionWeightScore?: number; // raw dimension weight (positive = high risk, negative = conservative)
  }>
): TraitScores {
  if (responses.length === 0) {
    return { decisiveness: 50, riskTolerance: 50, resourcePreservation: 50 };
  }

  // ── DECISIVENESS ─────────────────────────────────────────────────────────────
  // Speed (up to 60): how much of the scenario's decision window was left when the
  // answer came. The window starts after the time needed to read the scenario at a
  // careful pace, so reading a long scenario costs nothing (lib/decision-clock.ts).
  // An answer faster than the text can be read earns no speed points; from there
  // the points rise evenly, up to the full amount at 400 words a minute.
  // Stability (up to 40): 10 off for each return to an option picked earlier.
  let totalDecisivenessPoints = 0;
  for (const r of responses) {
    const switchCount = (r.decisionPath || []).filter(e => e.event === 'revisit').length;
    const speedScore = speedPoints(r.timeSpentMs, r.clock); // max 60 points from speed
    const stabilityScore = Math.max(0, 40 - switchCount * 10); // max 40 from stability
    totalDecisivenessPoints += speedScore + stabilityScore;
  }
  const decisiveness = Math.min(100, Math.round(totalDecisivenessPoints / responses.length));

  // ── RISK TOLERANCE ────────────────────────────────────────────────────────────
  // High weight score options = high risk tolerance
  // Calculated from positive dimension weight scores
  const riskScores = responses.map(r => {
    const w = r.optionWeightScore ?? 0;
    // Normalize raw weight to 0-100: assume max possible weight per option is 100, min is -100
    return Math.min(100, Math.max(0, (w + 100) / 2));
  });
  const riskTolerance = Math.round(
    riskScores.reduce((a, b) => a + b, 0) / riskScores.length
  );

  // ── RESOURCE PRESERVATION ─────────────────────────────────────────────────────
  // Inverted risk: more conservative (lower weight score) = higher resource preservation
  const resourcePreservation = Math.min(100, Math.max(0, 100 - riskTolerance));

  return { decisiveness, riskTolerance, resourcePreservation };
}

/** Server timing and telemetry stored with an answer (see lib/telemetry.ts). */
export type AnswerRecord = {
  startedAt?: Date;
  clientEventId?: string | null;
  serverElapsedMs?: number | null;
  hiddenMs?: number | null;
  tabSwitches?: number | null;
  telemetry?: Prisma.InputJsonValue;
};

export async function computeAndStoreScoreSnapshot(
  sessionId: string,
  scenarioId: string,
  optionId: string,
  timeSpentMs: number,
  decisionPath?: DecisionEvent[],
  record: AnswerRecord = {},
  // Pass a transaction client to store the answer and its scores atomically.
  db: Prisma.TransactionClient = prisma
) {
  // Store the response with decision path telemetry
  await db.response.create({
    data: {
      sessionId,
      scenarioId,
      optionId,
      timeSpentMs,
      startedAt: record.startedAt ?? new Date(Date.now() - timeSpentMs),
      decisionPath: decisionPath ? (decisionPath as any) : undefined,
      clientEventId: record.clientEventId ?? undefined,
      serverElapsedMs: record.serverElapsedMs ?? undefined,
      hiddenMs: record.hiddenMs ?? undefined,
      tabSwitches: record.tabSwitches ?? undefined,
      telemetry: record.telemetry ?? undefined,
    },
  });

  // Get all dimension scores for chosen option
  const optionScores = await db.optionScore.findMany({
    where: { optionId },
    include: { dimension: true },
  });

  // Get current cumulative scores for this session
  const existingSnapshots = await db.scoreSnapshot.findMany({
    where: { sessionId },
    orderBy: { createdAt: 'desc' },
  });

  // Build a map of latest cumulative per dimension
  const cumulMap: Record<string, number> = {};
  for (const snap of existingSnapshots) {
    if (!cumulMap[snap.dimensionId]) {
      cumulMap[snap.dimensionId] = snap.cumulativeScore;
    }
  }

  // Create new snapshots
  for (const os of optionScores) {
    const prev = cumulMap[os.dimensionId] ?? 0;
    await db.scoreSnapshot.create({
      data: {
        sessionId,
        scenarioId,
        dimensionId: os.dimensionId,
        cumulativeScore: prev + os.weightScore,
      },
    });
  }
}

type DimensionRange = {
  min: number;
  max: number;
  /** How many of the answered scenarios could move this dimension at all. */
  scenarios: number;
};

/**
 * The score range each dimension could have reached across the scenarios this
 * candidate actually answered.
 *
 * Per scenario we take the best and worst contribution available for that
 * dimension. An option that does not mention a dimension contributes zero, so
 * zero counts as a possible contribution whenever some option in the scenario
 * leaves it out. Negative weights are kept rather than clamped - they are how a
 * pack penalises a choice, and treating them as zero would quietly inflate
 * every score.
 */
export async function computeScoringBasis(
  sessionId: string
): Promise<Record<string, DimensionRange>> {
  const responses = await prisma.response.findMany({
    where: { sessionId },
    select: { scenarioId: true },
  });
  const scenarioIds = Array.from(new Set(responses.map((r) => r.scenarioId)));
  if (scenarioIds.length === 0) return {};

  const scenarios = await prisma.scenario.findMany({
    where: { id: { in: scenarioIds } },
    select: {
      id: true,
      options: { select: { scores: { select: { dimensionId: true, weightScore: true } } } },
    },
  });

  const basis: Record<string, DimensionRange> = {};

  for (const scenario of scenarios) {
    const perDimension: Record<string, number[]> = {};
    for (const option of scenario.options) {
      for (const score of option.scores) {
        (perDimension[score.dimensionId] ??= []).push(score.weightScore);
      }
    }

    for (const [dimensionId, weights] of Object.entries(perDimension)) {
      const contributions =
        weights.length < scenario.options.length ? [...weights, 0] : [...weights];
      const best = Math.max(...contributions);
      const worst = Math.min(...contributions);
      basis[dimensionId] ??= { min: 0, max: 0, scenarios: 0 };
      basis[dimensionId].max += best;
      basis[dimensionId].min += worst;
      // A scenario where every option scores the dimension the same cannot
      // distinguish anything, so it is not counted as evidence.
      if (best !== worst) basis[dimensionId].scenarios += 1;
    }
  }

  return basis;
}

export async function computeFinalScores(sessionId: string) {
  // Get all snapshots for this session, latest per dimension
  const snapshots = await prisma.scoreSnapshot.findMany({
    where: { sessionId },
    orderBy: { createdAt: 'desc' },
  });

  const latestPerDim: Record<string, number> = {};
  for (const s of snapshots) {
    if (!(s.dimensionId in latestPerDim)) {
      latestPerDim[s.dimensionId] = s.cumulativeScore;
    }
  }

  // Normalise each dimension against what was actually achievable in this
  // session, rather than the old `/500` constant - which assumed exactly five
  // scenarios at a maximum weight of 100. Above five scenarios every dimension
  // saturated at 100; below five, every score was deflated; and a pack authored
  // on a different scale (the client's runs -10..+10) came out meaningless.
  const basis = await computeScoringBasis(sessionId);

  // Score every dimension the answered scenarios could move, not only the ones
  // the candidate's chosen options mention. An option lists just the traits it
  // touches, so a candidate who never picks an option naming a trait still had
  // the chance to move it: their raw total is zero, which places them within
  // the range rather than leaving the trait off their report. Without this,
  // two candidates on the same invite could be scored on different dimensions.
  const dimensionIds = Array.from(new Set([...Object.keys(basis), ...Object.keys(latestPerDim)]));

  for (const dimensionId of dimensionIds) {
    const raw = latestPerDim[dimensionId] ?? 0;
    const range = basis[dimensionId];
    // A dimension no served option could move has no meaningful score. Record
    // it as unexercised instead of reporting a misleading zero.
    const exercised = Boolean(range) && range.max > range.min;
    const normalized = exercised
      ? Math.max(0, Math.min(100, Math.round(((raw - range.min) / (range.max - range.min)) * 100)))
      : 0;

    const data = {
      finalScore: normalized,
      // Left null until cohort percentiles are computed; the previous value was
      // just the score again, which is not a percentile.
      percentileRank: null,
      rawScore: raw,
      maxScore: range?.max ?? null,
      minScore: range?.min ?? null,
      scenariosScored: range?.scenarios ?? 0,
      exercised,
      // Dimension scoring is unchanged since v2. The session's own version
      // moved to 3 when Decisiveness started counting from the reading time.
      scoringVersion: 2,
    };

    await prisma.finalScore.upsert({
      where: { sessionId_dimensionId: { sessionId, dimensionId } } as never,
      update: data,
      create: { sessionId, dimensionId, ...data },
    });
  }

  // Compute deterministic 3-trait scores from all responses in this session
  const responses = await prisma.response.findMany({
    where: { sessionId },
    include: {
      // What the candidate was shown, for the scenario's reading time
      // (lib/decision-clock.ts), and its decision window.
      scenario: {
        select: {
          timeLimitSec: true,
          narrativeText: true,
          decisionPoint: true,
          options: { select: { optionText: true } },
        },
      },
      option: {
        include: {
          scores: { select: { weightScore: true } },
        },
      },
    },
  });

  const traitInputs = responses.map(r => ({
    timeSpentMs: r.timeSpentMs,
    clock: decisionClock({
      narrativeText: r.scenario?.narrativeText ?? '',
      decisionPoint: r.scenario?.decisionPoint ?? null,
      options: r.scenario?.options ?? [],
      timeLimitSec: r.scenario?.timeLimitSec ?? 60,
    }),
    decisionPath: (r.decisionPath as DecisionEvent[] | null),
    optionWeightScore: r.option?.scores.reduce((sum, s) => sum + s.weightScore, 0) ?? 0,
  }));

  const traitScores = computeDeterministicTraits(traitInputs);

  // Mark session completed with trait scores
  await prisma.assessmentSession.update({
    where: { id: sessionId },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      traitScores: traitScores as any,
      // Marks which scoring produced this report. v1 numbers came from the
      // fixed /500 divisor and are not comparable with v2. v3: Decisiveness
      // speed counts from each scenario's reading time (lib/decision-clock.ts);
      // the dimension scores are v2's, so their finalScore rows still say 2.
      scoringVersion: 3,
      // The ranges these scores were normalised against, kept so a later edit
      // to option weights cannot silently restate a finished report.
      scoringBasis: basis as any,
    },
  });
}
