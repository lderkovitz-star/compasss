import { prisma } from '@/lib/db';
import { hashInviteToken, isWellFormedInviteToken } from '@/lib/invite-token';
import { getPublicSettings } from '@/lib/settings';
import { getConsentPolicy } from '@/lib/consent';
import { packHasLiveScenarios, scenariosPerSitting } from '@/lib/package-availability';
import AssessInviteClient from './AssessInviteClient';
import { CANDIDATE_DELETED } from '@/lib/candidate-delete';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-screen bg-[#0B1220] text-[#F3F5FA] flex items-center justify-center px-4">
      <div className="max-w-md text-center">
        <h1 className="text-lg font-bold text-white">{title}</h1>
        <p className="text-[14px] text-[#97A2BE] mt-2">{body}</p>
      </div>
    </main>
  );
}

export default async function AssessPage({
  searchParams,
}: {
  searchParams: { token?: string };
}) {
  const token = searchParams.token;
  const [settings, consent] = await Promise.all([getPublicSettings(), getConsentPolicy()]);

  if (!isWellFormedInviteToken(token)) {
    return (
      <Notice
        title="This invitation link is not valid"
        body="Check that you copied the whole link you were sent, or ask the company that invited you for a new one."
      />
    );
  }

  const invite = await prisma.assessmentInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    select: {
      candidateName: true,
      targetRole: true,
      clientAccountId: true,
      status: true,
      expiresAt: true,
      revokedAt: true,
      consumedAt: true,
      sessionId: true,
      clientAccount: { select: { name: true, status: true, deletedAt: true } },
      packageId: true,
      sessionDepth: true,
      package: { select: { name: true } },
    },
  });

  if (!invite || invite.clientAccount.deletedAt || invite.clientAccount.status !== 'ACTIVE') {
    return (
      <Notice
        title="This invitation link is not valid"
        body="Check that you copied the whole link you were sent, or ask the company that invited you for a new one."
      />
    );
  }
  // The candidate it was sent to has been deleted. "Withdrawn" would suggest
  // the employer had acted, and the start route refuses it either way.
  if (invite.status === CANDIDATE_DELETED || (invite.consumedAt && !invite.sessionId)) {
    return (
      <Notice
        title="This invitation is no longer valid"
        body="The details it was sent with have been deleted. If you need a new link, ask the company that invited you."
      />
    );
  }
  if (invite.revokedAt) {
    return (
      <Notice
        title="This invitation has been withdrawn"
        body="Please contact the company that invited you if you believe this is a mistake."
      />
    );
  }
  if (invite.expiresAt < new Date()) {
    return (
      <Notice
        title="This invitation has expired"
        body="Ask the company that invited you to send a new link."
      />
    );
  }
  // Nothing to sit: say so before asking for consent, not after. A sitting
  // already under way goes on to the assessment page, which explains it there.
  if (!invite.sessionId && !(await packHasLiveScenarios(invite.packageId))) {
    return (
      <Notice
        title="This assessment isn't ready yet"
        body={`${invite.clientAccount.name} hasn't finished setting it up. Please contact them; this link stays valid until it expires.`}
      />
    );
  }

  // Stated up front so the candidate can set the time aside. A sitting already
  // under way keeps its own frozen list, and the page says so instead.
  const scenarioCount = invite.sessionId
    ? null
    : await scenariosPerSitting(invite.packageId, invite.sessionDepth);

  return (
    <AssessInviteClient
      token={token}
      companyName={invite.clientAccount.name}
      candidateName={invite.candidateName}
      roleName={invite.targetRole}
      packageName={invite.package?.name ?? null}
      scenarioCount={scenarioCount}
      platformName={settings.platformName}
      resuming={Boolean(invite.sessionId)}
      uploadPrefix={`tenants/${invite.clientAccountId}/resumes`}
      consentStatement={consent.statement}
      consentVersion={consent.version}
      consentRequired={consent.required}
    />
  );
}
