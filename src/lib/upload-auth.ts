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
  kind: 'invite' | 'portal' | 'admin' | 'intake';
  /** The folder this caller may write to. */
  prefix: string;
  /** The tenant the file belongs to, or null for admin and open intake. */
  clientAccountId: string | null;
  /** The invitation this upload belongs to, when there is one. */
  inviteId: string | null;
};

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
export async function identifyUploader(inviteToken: string | null): Promise<UploadCaller | null> {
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

  // Open intake and the practice run: anyone may upload, kept out of every
  // tenant's folder. Their files carry no clientAccountId, which is what keeps
  // them out of tenant-scoped reads.
  return {
    kind: 'intake',
    prefix: storage.prefixFor({ kind: 'intake' }),
    clientAccountId: null,
    inviteId: null,
  };
}
