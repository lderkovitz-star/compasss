/**
 * What deleting a candidate did with their CV file, carried from the candidate
 * page to the list in the query string. Kept apart from DeletedNotice: the list
 * page is a server component and cannot call a function from a client module.
 */
export type DeleteOutcome = {
  /** CV files the candidate had. 0 is the usual case: most never upload one. */
  files: number;
  removed: boolean;
  /** Where each file left behind is, without its name. */
  left: string[];
};

export function readDeleteOutcome(
  params: Record<string, string | string[] | undefined> | undefined
): DeleteOutcome | null {
  if (!params || params.deleted !== '1') return null;
  const files = Math.max(0, Number.parseInt(String(params.files ?? '0'), 10) || 0);
  // Only an explicit answer is reported. Without one the notice says the
  // candidate was deleted and nothing about files, rather than claiming a file
  // left storage when nobody said it did.
  if (files === 0 || (params.removed !== '1' && params.removed !== '0')) {
    return { files: 0, removed: true, left: [] };
  }
  const removed = params.removed === '1';
  const left = removed ? [] : ([] as string[]).concat(params.left ?? []).slice(0, 20);
  return { files, removed, left };
}
