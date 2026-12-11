/**
 * A stored CV's location without the part that can carry the candidate's name.
 *
 * Every CV path the app has written is `<folder>/<Date.now()>-<middle>.<ext>`,
 * stored with addRandomSuffix, so the store puts `-<suffix>` before the
 * extension. The middle is the uploaded file's name, or in the first versions
 * the name the candidate typed, so it is replaced with `*`. The folder, the
 * timestamp and the suffix are enough to find the object in the store, and
 * carry nothing of the person:
 *
 *   tenants/<account>/resumes/1733839200000-*-Ab12Cd34.pdf
 *
 * Two things the first versions did make this stricter than splitting on
 * dashes and slashes:
 * - The extension came from the uploaded file's name, unfiltered, so a file
 *   with no dot in its name stored that whole name as the extension. Only pdf
 *   and docx are kept.
 * - The typed name only had its spaces replaced, so a "/" in it added a folder
 *   level. The folder is therefore matched against the folders the app writes
 *   to, rather than taken up to the last slash.
 */
const FOLDER =
  /(?:^|\/)(tenants\/[^/]+\/resumes|practice\/resumes|admin\/resumes|intake\/resumes|resumes)\/(.+)$/;

export function shortStoragePath(urlOrPathname: string): string {
  let path = urlOrPathname;
  try {
    path = new URL(urlOrPathname).pathname;
  } catch {
    // Already a pathname.
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not valid percent-encoding: match it as it is.
  }

  const match = FOLDER.exec(path);
  if (!match) return '(not a CV path)';
  const [, folder, file] = match;

  const dot = file.lastIndexOf('.');
  const stem = dot > -1 ? file.slice(0, dot) : file;
  const ext = dot > -1 ? file.slice(dot + 1) : '';

  const time = /^(\d+)-/.exec(stem)?.[1];
  const dash = stem.lastIndexOf('-');
  const suffix = dash > -1 ? stem.slice(dash + 1) : '';

  return (
    `${folder}/` +
    (time ? `${time}-` : '') +
    '*' +
    (/^[A-Za-z0-9]+$/.test(suffix) && suffix !== time ? `-${suffix}` : '') +
    (/^(pdf|docx)$/i.test(ext) ? `.${ext}` : '')
  );
}
