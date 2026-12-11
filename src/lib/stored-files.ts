// Relative imports only: the practice purge reaches this from prisma/prepare-db.ts
// and scripts/purge-expired.ts, which run under ts-node without the "@/" alias.
import { getStorage } from './storage';
import type { StorageAdapter } from './storage/types';
import { shortStoragePath } from './storage/short-path';

export type FileRemoval = {
  /** How many distinct files there were to remove. 0 is the usual case: most candidates never upload a CV. */
  files: number;
  filesRemoved: boolean;
  /** Where each file left behind is, without its name (see shortStoragePath). */
  filesLeft: string[];
  /** Why removal failed, with any file URL in it shortened the same way. */
  error?: string;
};

/**
 * Removes stored files and reports what happened instead of throwing.
 *
 * Callers delete the rows that point at these files either way, so a failure
 * here would otherwise leave a file nobody can find. The report keeps where
 * each one is, without the part of its name that can carry the candidate's
 * name, so it can be removed by hand.
 *
 * `storage` is for tests; the app uses the configured adapter.
 */
export async function removeStoredFiles(
  urls: Array<string | null | undefined>,
  storage?: Pick<StorageAdapter, 'remove'>
): Promise<FileRemoval> {
  const unique = Array.from(new Set(urls.filter((u): u is string => Boolean(u))));
  if (unique.length === 0) return { files: 0, filesRemoved: true, filesLeft: [] };

  try {
    await (storage ?? (await getStorage())).remove(unique);
    return { files: unique.length, filesRemoved: true, filesLeft: [] };
  } catch (err) {
    return {
      files: unique.length,
      filesRemoved: false,
      filesLeft: unique.map(shortStoragePath),
      error: withoutFileNames(err, unique),
    };
  }
}

/** The error's message, with any of these URLs or their paths shortened. */
function withoutFileNames(err: unknown, urls: string[]): string {
  let message = err instanceof Error ? err.message : String(err);
  for (const url of urls) {
    const short = shortStoragePath(url);
    const forms = [url];
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {
      // Not a URL: treat it as a pathname.
    }
    let decoded = pathname;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      // Not valid percent-encoding: the raw form is all there is.
    }
    for (const p of [pathname, decoded]) {
      forms.push(p, p.replace(/^\//, ''));
      // The file's own name, with and without its extension: the form a
      // storage error is most likely to quote.
      const base = p.slice(p.lastIndexOf('/') + 1);
      forms.push(base);
      const dot = base.lastIndexOf('.');
      if (dot > 0) forms.push(base.slice(0, dot));
    }
    for (const form of forms.filter((f) => f.length > 1).sort((a, b) => b.length - a.length)) {
      message = message.split(form).join(short);
    }
  }
  return message;
}
