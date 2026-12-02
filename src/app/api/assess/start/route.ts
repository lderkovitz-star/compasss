import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { hashInviteToken, isWellFormedInviteToken } from '@/lib/invite-token';
import { getConsentPolicy, recordConsent } from '@/lib/consent';
import { packHasLiveScenarios } from '@/lib/package-availability';
import { CANDIDATE_DELETED } from '@/lib/candidate-delete';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Begins an invited candidate's assessment.
 *
 * The candidate supplies only a resume. Their name, email, the employer and
 * the job context all come from the invite, so none of it can be tampered
 * with from the browser.
 */
export async function POST(req: NextRequest) {
  try {
    // The resume is uploaded straight to storage by the browser and
    // registered through /api/uploads/confirm, so only its id arrives here.
    // Nothing large passes through this handler any more.
    const body = await req.json().catch(() => null);
    const token = body && typeof body === 'object' ? body.token : null;
    const resumeDocumentId =
      body && typeof body.resumeDocumentId === 'string' ? body.resumeDocumentId : null;
    const consentAccepted = body && body.consentAccepted === true;

    if (!isWellFormedInviteToken(token)) {
      return NextResponse.json({ error: 'This invitation link is not valid.' }, { status: 400 });
    }

    const invite = await prisma.assessmentInvite.findUnique({
      where: { tokenHash: hashInviteToken(token) },
      select: {
        id: true,
        clientAccountId: true,
        packageId: true,
        jobContextId: true,
        candidateName: true,
        candidateEmail: true,
        targetRole: true,
        sessionDepth: true,
        status: true,
        expiresAt: true,
        revokedAt: true,
        consumedAt: true,
        sessionId: true,
        clientAccount: { select: { name: true, status: true, deletedAt: true } },
      },
    });

    if (!invite || invite.clientAccount.deletedAt || invite.clientAccount.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'This invitation link is not valid.' }, { status: 404 });
    }
    // Revoked too, but by a candidate delete, not by the employer.
    if (invite.status === CANDIDATE_DELETED) {
      return NextResponse.json({ error: 'This invitation is no longer valid.' }, { status: 410 });
    }
    if (invite.revokedAt) {
      return NextResponse.json({ error: 'This invitation has been withdrawn.' }, { status: 410 });
    }
    if (invite.expiresAt < new Date()) {
      return NextResponse.json({ error: 'This invitation has expired.' }, { status: 410 });
    }
    // Already started: send them back to the same session rather than making a
    // second one. Refreshing the page mid-assessment should not lose progress.
    // This sits above the consent gate on purpose - consent was taken when the
    // sitting began, and a refresh should not ask for it twice.
    if (invite.sessionId) {
      return NextResponse.json({ sessionId: invite.sessionId });
    }

    // Used once already, and the sitting it started is gone: the candidate was
    // deleted. Starting again would re-create them from this invite, so a used
    // link stays used whatever removed its sitting.
    if (invite.consumedAt) {
      return NextResponse.json({ error: 'This invitation has already been used.' }, { status: 410 });
    }

    // A pack with nothing in it - empty from the start, or emptied while the
    // link was out - would leave the candidate stuck straight after consent.
    // Refused before anything is written, so the link still works if the
    // employer fixes the pack before it expires.
    if (!(await packHasLiveScenarios(invite.packageId))) {
      return NextResponse.json(
        {
          error: `This assessment isn't ready yet. Please contact ${invite.clientAccount.name}, who sent you this link.`,
          unavailable: true,
        },
        { status: 409 }
      );
    }

    // Checked after the invitation is validated, so a bad link is reported as
    // a bad link, and before the candidate record is touched, so declining
    // writes nothing at all.
    const policy = await getConsentPolicy();
    if (policy.required && !consentAccepted) {
      return NextResponse.json(
        { error: 'Please confirm the consent statement to continue.' },
        { status: 400 }
      );
    }

    // The candidate record belongs to the inviting employer. The same person
    // may be a candidate at two employers, so look them up within the tenant.
    let user = await prisma.user.findFirst({
      where: { email: invite.candidateEmail, clientAccountId: invite.clientAccountId },
      select: { id: true },
    });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: invite.candidateEmail,
          name: invite.candidateName,
          targetRole: invite.targetRole,
          clientAccountId: invite.clientAccountId,
        },
        select: { id: true },
      });
    }

    // Attach the document the candidate uploaded, if any. It is looked up by
    // id within this tenant, so an id from another account behaves like one
    // that does not exist. Only the file is kept: CVs are never read.
    let resumeFileUrl: string | null = null;

    if (resumeDocumentId) {
      const document = await prisma.resumeDocument.findFirst({
        where: { id: resumeDocumentId, clientAccountId: invite.clientAccountId },
        select: { id: true, blobUrl: true },
      });
      if (document) {
        resumeFileUrl = document.blobUrl;
      }
    }

    if (resumeFileUrl) {
      await prisma.user.update({
        where: { id: user.id },
        // resumeText is cleared: text read from an earlier upload, before CVs
        // stopped being read, must not outlive the file it came from.
        data: { resumeFileUrl, resumeUploadedAt: new Date(), resumeText: null },
      });
    }

    const session = await prisma.assessmentSession.create({
      data: {
        userId: user.id,
        packageId: invite.packageId,
        clientAccountId: invite.clientAccountId,
        jobContextId: invite.jobContextId,
        kind: 'OFFICIAL',
        status: 'IN_PROGRESS',
        sessionDepth: invite.sessionDepth,
        currentScenarioIdx: 0,
      },
      select: { id: true },
    });

    if (consentAccepted) {
      await recordConsent({
        sessionId: session.id,
        userId: user.id,
        clientAccountId: invite.clientAccountId,
        policy,
        headers: req.headers,
      });
    }

    await prisma.assessmentInvite.update({
      where: { id: invite.id },
      data: { status: 'STARTED', consumedAt: new Date(), sessionId: session.id },
    });

    // Tie the uploaded document to this sitting so the evaluation can find it.
    if (resumeDocumentId && resumeFileUrl) {
      await prisma.resumeDocument.update({
        where: { id: resumeDocumentId },
        data: { sessionId: session.id, userId: user.id },
      });
    }

    await prisma.auditLog.create({
      data: {
        clientAccountId: invite.clientAccountId,
        actorType: 'CANDIDATE',
        action: 'invite.start',
        targetType: 'AssessmentSession',
        targetId: session.id,
      },
    });

    return NextResponse.json({ sessionId: session.id }, { status: 201 });
  } catch (error) {
    console.error('[assess start]', error);
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 });
  }
}
