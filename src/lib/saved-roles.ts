import { prisma } from '@/lib/db';

export type SavedRole = { id: string; title: string };

/**
 * One entry per role title, newest first.
 *
 * Every invite made from a pasted description stores its own job context, so
 * typing the same role for three candidates put that title in the list three
 * times. The newest context of each title is the one offered, because it holds
 * the latest description pasted for that role. Older ones stay attached to the
 * invites and sittings that used them.
 */
export function oneEntryPerTitle<T extends { title: string }>(rowsNewestFirst: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rowsNewestFirst) {
    const key = row.title.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/** The saved roles an account can pick from: each title once, newest first. */
export async function listSavedRoles(clientAccountId: string, limit = 100): Promise<SavedRole[]> {
  const rows = await prisma.jobContext.findMany({
    where: { clientAccountId, isArchived: false },
    orderBy: { createdAt: 'desc' },
    select: { id: true, title: true },
    // Enough rows to find `limit` distinct titles in any realistic account.
    take: 2000,
  });
  return oneEntryPerTitle(rows).slice(0, limit);
}
