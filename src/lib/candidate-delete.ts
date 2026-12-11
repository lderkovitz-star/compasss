import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { removeStoredFiles } from '@/lib/stored-files';

/** An invite whose candidate was deleted. An employer's withdrawal is REVOKED. */
export const CANDIDATE_DELETED = 'CANDIDATE_DELETED';

export type CandidateDeleteResult =
  | { found: false }
  | {
      found: true;
      invitesClosed: number;
      emailsRemoved: number;
      files: number;
      filesRemoved: boolean;
      /** Where each file that could not be removed is, without its name. */
      filesLeft: string[];
    };

/**
 * Deletes a candidate, and what still pointed at them.
 *
 * Deleting the user row cascades to their sittings, answers, scores, CV rows
 * and registry entry. Three things outlived it:
 *
 * - The invite. The delete set its session_id to null, and that was the only
 *   thing stopping the link from being used again: the start route found no
 *   sitting, re-created the candidate from the invite and began a new one. It
 *   also kept the candidate's name and email, and kept counting as a used seat,
 *   since only a revoke or an unopened link lapsing releases one.
 * - Queued emails to the candidate. The invite email holds their name, their
 *   address and the working link, and nothing sends the queue yet.
 * - The CV file in storage.
 *
 * The invite rows stay, as the record of a seat that was used, but they are
 * revoked, marked CANDIDATE_DELETED and lose the name and email. That happens
 * in one transaction with the delete. The files go last: their URLs are read
 * before the delete, whose cascade removes the rows that hold them, and the
 * files are removed only once the delete has committed. A file that cannot be
 * removed then is reported rather than undoing the delete: logged, and returned
 * for the admin screen, by where it is without its name (shortStoragePath), so
 * it can be found and removed by hand.
 */
export async function deleteCandidate(userId: string): Promise<CandidateDeleteResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, clientAccountId: true, sessions: { select: { id: true } } },
  });
  if (!user) return { found: false };

  const sessionIds = user.sessions.map((s) => s.id);
  const sameAddress = { equals: user.email.trim(), mode: Prisma.QueryMode.insensitive };

  // A candidate record belongs to one employer (the start route looks people
  // up within the inviting account), so only that account's invites are
  // theirs: the ones their sittings came from, and any not yet opened for the
  // same address, which would otherwise re-create them when opened.
  const theirInvites: Prisma.AssessmentInviteWhereInput = {
    clientAccountId: user.clientAccountId,
    OR: [{ sessionId: { in: sessionIds } }, { candidateEmail: sameAddress }],
  };
  const toThem: Prisma.EmailLogWhereInput = {
    clientAccountId: user.clientAccountId,
    toAddress: sameAddress,
  };

  const documents = await prisma.resumeDocument.findMany({
    where: { OR: [{ userId }, { sessionId: { in: sessionIds } }] },
    select: { blobUrl: true },
  });
  const urls = Array.from(new Set(documents.map((d) => d.blobUrl).filter(Boolean)));

  const [, closed, removed] = await prisma.$transaction([
    // Revoked first, keeping the date of any earlier withdrawal.
    prisma.assessmentInvite.updateMany({
      where: { ...theirInvites, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.assessmentInvite.updateMany({
      where: theirInvites,
      data: { status: CANDIDATE_DELETED, candidateName: '', candidateEmail: '' },
    }),
    // Not sent yet, so there is nothing to keep a record of.
    prisma.emailLog.deleteMany({ where: { ...toThem, status: { not: 'SENT' } } }),
    // Sent ones stay as a record that something went out, without the person.
    prisma.emailLog.updateMany({
      where: { ...toThem, status: 'SENT' },
      data: { toAddress: '', payload: Prisma.DbNull },
    }),
    prisma.user.delete({ where: { id: userId } }),
  ]);

  const removal = await removeStoredFiles(urls);
  if (!removal.filesRemoved) {
    // Never the full path: a stored file's name is built from the uploaded
    // one, which can carry the candidate's name.
    console.error(
      `[candidate delete] ${removal.files} CV file(s) could not be removed (${removal.error}): ${removal.filesLeft.join(', ')}`
    );
  }

  return {
    found: true,
    invitesClosed: closed.count,
    emailsRemoved: removed.count,
    files: removal.files,
    filesRemoved: removal.filesRemoved,
    filesLeft: removal.filesLeft,
  };
}
