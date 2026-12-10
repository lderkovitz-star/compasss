/**
 * How large a CV may be.
 *
 * Uploads pass through our own server, and the platform refuses a request
 * body over 4.5 MB before the handler runs - so a file above that fails with
 * nothing we can say about it. The limit is set below that ceiling, and every
 * file picker states it, so a candidate is told before they choose rather
 * than after they wait.
 *
 * Its own module so the browser and the upload route can share one number
 * without the route pulling in the browser's upload code.
 *
 * Real CVs are far below this: a text PDF is usually well under 1 MB, and it
 * takes scanned pages or embedded images to approach the limit at all.
 */
export const RESUME_MAX_BYTES = 4 * 1024 * 1024;

/** The same limit in MB, for the text next to every file picker. */
export const RESUME_MAX_MB = RESUME_MAX_BYTES / 1024 / 1024;

/**
 * What to tell someone whose file is too large.
 *
 * A file a little over the limit rounds to the limit itself, and "that file is
 * 4.0 MB, the limit is 4 MB" reads like a contradiction. So a size that
 * rounds to the limit is described rather than printed.
 */
export function resumeTooLargeMessage(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  const shown = mb.toFixed(1);
  if (Number(shown) <= RESUME_MAX_MB) {
    return `That file is just over the ${RESUME_MAX_MB} MB limit.`;
  }
  return `That file is ${shown} MB. The limit is ${RESUME_MAX_MB} MB.`;
}
