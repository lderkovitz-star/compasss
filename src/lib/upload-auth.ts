import { prisma } from '@/lib/db';
import { getCurrentAdmin } from '@/lib/auth';
import { getClientSession } from '@/lib/portal-auth';
import { hashInviteToken, isWellFormedInviteToken } from '@/lib/invite-token';
import { getStorage } from '@/lib/storage';

/**
 * Who is uploading a CV, and where their file may land.
 *
 * This used to be written out twice - once to hand the browser an upload
 * token, once to register what the browser said it had uploaded. Two copies of
 * an authorisation rule is one copy too many, so it lives here and the upload
 * route is the only caller.
 *
 * The folder always comes from the storage adapter's own prefixFor, derived
 * from who the caller turned out to be. Nothing the browser sends can name a
 * folder: that is exactly the field an attacker would set, and it is why a
 * candidate cannot drop a file into another tenant's space.
 */

export type UploadCaller = {
  kind: 'invite' | 'portal' | 'admin' | 'intake' | 'practice';
  /** The folder this caller may write to. */
  prefix: string;
  /** The tenant the file belongs to, or null for admin and open intake. */
  clientAccountId: string | null;
  /** The invitation this upload belongs to, when there is one. */
  inviteId: string | null;
};

/**
 * What the page says it is doing, where no credential can tell us.
 *
 * A practice run has no token and no session of its own - the sitting does not
 * exist yet when the CV is uploaded - so the page is the only thing that
 * knows. This is the browser's word for it, and all it can ever do is send a
 * file to the one folder that belongs to no tenant and is purged on a
 * deadline. It cannot reach a tenant's folder, name an account, or attach a
 * file to anyone's sitting, so it is safe to honour over a portal or admin
 * session. An invite token still wins over it.
 */
export type UploadIntent = 'practice' | null;

/**
 * Resolves the caller from their own credentials.
 *
 * Order matters: an invite token identifies an anonymous candidate holding a
 * link we issued, and is checked first because that is the only credential
 * such a candidate has. A token that is malformed, revoked, expired or
 * belongs to a closed account is refused outright rather than quietly falling
 * through to open intake, which would otherwise upgrade a dead link into an
 * anonymous upload.
 */
export async function identifyUploader(
  inviteToken: string | null,
  intent: UploadIntent = null
): Promise<UploadCaller | null> {
  const storage = await getStorage();

  if (inviteToken) {
    if (!isWellFormedInviteToken(inviteToken)) return null;
    const invite = await prisma.assessmentInvite.findUnique({
      where: { tokenHash: hashInviteToken(inviteToken) },
      select: {
        id: true,
        clientAccountId: true,
        expiresAt: true,
        revokedAt: true,
        clientAccount: { select: { status: true, deletedAt: true } },
      },
    });
    if (
      !invite ||
      invite.revokedAt ||
      invite.expiresAt <= new Date() ||
      invite.clientAccount.deletedAt ||
      invite.clientAccount.status !== 'ACTIVE'
    ) {
      return null;
    }
    return {
      kind: 'invite',
      prefix: storage.prefixFor({ kind: 'tenant', clientAccountId: invite.clientAccountId }),
      clientAccountId: invite.clientAccountId,
      inviteId: invite.id,
    };
  }

  // Ahead of the portal and admin sessions, deliberately. A practice run
  // taken by someone who happens to be signed in is still a practice run: its
  // sitting carries no account, so a CV filed under their tenant could not be
  // attached to it and nothing would ever purge it. This claim can only move a
  // file out of a tenant's folder and never into one, so honouring it costs no
  // isolation. The invite token still wins, because an invited candidate's CV
  // belongs to their tenant's sitting and must not be purged with practice.
  if (intent === 'practice') {
    return {
      kind: 'practice',
      prefix: storage.prefixFor({ kind: 'practice' }),
      clientAccountId: null,
      inviteId: null,
    };
  }

  const portal = await getClientSession();
  if (portal) {
    return {
      kind: 'portal',
      prefix: storage.prefixFor({ kind: 'tenant', clientAccountId: portal.clientAccountId }),
      clientAccountId: portal.clientAccountId,
      inviteId: null,
    };
  }

  const admin = await getCurrentAdmin();
  if (admin) {
    return {
      kind: 'admin',
      prefix: storage.prefixFor({ kind: 'admin' }),
      clientAccountId: null,
      inviteId: null,
    };
  }

  // Nobody we can name, and no claim to a practice run: open intake. Anyone
  // may upload, and the file is kept out of every tenant's folder. These files
  // carry no clientAccountId, which is what keeps them out of tenant-scoped
  // reads. Unlike practice, open intake is not purged on a deadline.
  return {
    kind: 'intake',
    prefix: storage.prefixFor({ kind: 'intake' }),
    clientAccountId: null,
    inviteId: null,
  };
}
