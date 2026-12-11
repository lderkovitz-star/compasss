import { prisma } from './db';
import { removeStoredFiles, type FileRemoval } from './stored-files';

export type PurgeResult = { deleted: number; kept: number } & FileRemoval;

/**
 * Deletes practice runs past their retention date, with their CV files.
 *
 * Practice sittings are created with a `purgeAfter` date, and telling someone
 * their run is deleted after 30 days means something has to delete it. This
 * is that something.
 *
 * Responses, score snapshots and final scores all cascade from the sitting, so
 * removing it removes everything about it in the database. A run that opted
 * into the talent registry is kept: the person asked for it to be, and the
 * registry entry cascades from the sitting too, so deleting it would silently
 * withdraw them.
 *
 * The CV file lives in storage, outside the database, so it is removed
 * separately and first: once the rows are deleted nothing points at it, which
 * is how a purged run's CV used to outlive it. A file that can't be removed
 * doesn't keep the run - the person was told it is deleted after 30 days - so
 * the run goes either way, and the result says where the file is, without its
 * name, so it can be removed by hand.
 */
export async function purgeExpiredPracticeRuns(): Promise<PurgeResult> {
  const now = new Date();

  const expired = await prisma.assessmentSession.findMany({
    where: {
      kind: 'PRACTICE',
      purgeAfter: { lt: now },
    },
    select: { id: true, registryOptIn: true },
  });

  const toDelete = expired.filter((s) => !s.registryOptIn).map((s) => s.id);
  const kept = expired.length - toDelete.length;

  if (toDelete.length === 0) return { deleted: 0, kept, files: 0, filesRemoved: true, filesLeft: [] };

  const documents = await prisma.resumeDocument.findMany({
    where: { sessionId: { in: toDelete } },
    select: { blobUrl: true },
  });
  const removal = await removeStoredFiles(documents.map((d) => d.blobUrl));

  await prisma.resumeDocument.deleteMany({ where: { sessionId: { in: toDelete } } });
  const result = await prisma.assessmentSession.deleteMany({
    where: { id: { in: toDelete } },
  });

  return { deleted: result.count, kept, ...removal };
}

/** The purge's one-line report, for the deploy log and `npm run db:purge-expired`. */
export function describePurge(r: PurgeResult): string {
  if (!r.deleted && !r.kept && !r.files) return 'Purge: nothing has expired.';
  const kept = `kept ${r.kept} that joined the registry.`;
  if (!r.deleted && !r.files) return `Purge: nothing to delete; ${kept}`;
  const runs = `${r.deleted} expired practice run(s)`;
  if (!r.files) return `Purge: deleted ${runs}; ${kept}`;
  if (r.filesRemoved) return `Purge: deleted ${runs} and ${r.files} CV file(s); ${kept}`;
  return (
    `Purge: deleted ${runs}, but ${r.files} CV file(s) could not be removed from storage` +
    `${r.error ? ` (${r.error})` : ''} and need removing by hand: ${r.filesLeft.join(', ')}; ${kept}`
  );
}
