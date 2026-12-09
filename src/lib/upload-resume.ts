import { RESUME_MAX_BYTES, RESUME_MAX_MB, resumeTooLargeMessage } from '@/lib/resume-limits';

/**
 * Uploads a resume to our own server, which stores it and registers it.
 *
 * It used to go from the browser straight to blob storage, to escape the
 * platform's 4.5 MB limit on a request body. That worked until the storage
 * provider's edge started answering some browsers with a bot challenge: the
 * client library retries a challenge ten times before giving up, so a blocked
 * candidate waited about two minutes and then got nothing. The block came and
 * went, so there was no way to tell a candidate it would not happen to them.
 *
 * Our own domain is not challenged, so this route cannot fail that way. The
 * price is the platform's limit, which is why files are capped below it and
 * every file picker says so before a candidate chooses one.
 *
 * Where the file lands is decided by the server from the caller's own
 * credentials. The browser does not propose a folder: that is exactly the
 * field an attacker would set.
 */

/**
 * `inviteToken` names the candidate; `practice` says this is a practice run,
 * which has no credential at all because the sitting does not exist yet. The
 * server only reads `practice` once nothing has identified the caller, and it
 * chooses between two folders that belong to no tenant.
 */
export type ResumeUploadOptions = {
  inviteToken?: string | null;
  practice?: boolean;
};

export type ResumeUpload = {
  blobUrl: string;
  documentId: string;
};

export { RESUME_MAX_BYTES, RESUME_MAX_MB };

/**
 * How long an upload may take before it counts as stuck: 30 seconds, plus one
 * second for every 50 KB, so a slow connection still gets a large file through.
 *
 * A time limit rather than progress tracking, on purpose: it is one rule that
 * covers a stalled connection, a hung request and a server that never answers,
 * and it leaves the candidate with something to do either way.
 */
export function uploadTimeLimitMs(bytes: number): number {
  return 30_000 + Math.ceil(bytes / (50 * 1024)) * 1000;
}

/**
 * The upload did not finish. The CV is optional, so every page that uploads
 * one offers "try again" or "start without it" instead of a dead end.
 */
export class ResumeUploadError extends Error {
  readonly reason: 'timeout' | 'failed';

  constructor(reason: 'timeout' | 'failed', message: string) {
    super(message);
    // Keeps instanceof working when this is compiled down to ES5.
    Object.setPrototypeOf(this, ResumeUploadError.prototype);
    this.name = 'ResumeUploadError';
    this.reason = reason;
  }
}

export function resumeFileProblem(file: File): string | null {
  const lower = file.name.toLowerCase();
  const allowed =
    file.type === 'application/pdf' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.docx');

  if (!allowed) return 'Please choose a PDF or DOCX file.';
  if (file.size > RESUME_MAX_BYTES) return resumeTooLargeMessage(file.size);
  if (file.size === 0) return 'That file is empty.';
  return null;
}

export async function uploadResume(
  file: File,
  options: ResumeUploadOptions = {}
): Promise<ResumeUpload> {
  const problem = resumeFileProblem(file);
  if (problem) throw new Error(problem);

  // One limit over the whole upload. Before this, a stalled request left
  // "Uploading your resume…" on screen for good, with nothing to do about it.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ResumeUploadError('timeout', 'Your CV upload stopped responding.'));
    }, uploadTimeLimitMs(file.size));
  });

  try {
    return await Promise.race([send(file, options, controller.signal), expired]);
  } catch (err) {
    if (err instanceof ResumeUploadError) throw err;
    // A network-level failure says nothing a candidate can act on.
    console.error('[resume upload]', err);
    throw new ResumeUploadError('failed', 'Your CV could not be uploaded.');
  } finally {
    clearTimeout(timer);
  }
}

async function send(
  file: File,
  options: ResumeUploadOptions,
  signal: AbortSignal
): Promise<ResumeUpload> {
  const form = new FormData();
  form.append('file', file);
  if (options.inviteToken) form.append('inviteToken', options.inviteToken);
  if (options.practice) form.append('intent', 'practice');

  const res = await fetch('/api/uploads/resume', { method: 'POST', body: form, signal });

  // A body over the platform's limit is refused by the platform itself, before
  // the route runs, so there is no message of ours to read off it.
  if (res.status === 413) {
    throw new ResumeUploadError(
      'failed',
      `That file is too large to upload. The limit is ${RESUME_MAX_MB} MB.`
    );
  }

  const data = await res.json().catch(() => ({}));
  // The route's refusals are written for the person uploading.
  if (!res.ok) throw new ResumeUploadError('failed', data.error ?? 'The upload could not be saved.');

  return { blobUrl: data.blobUrl, documentId: data.documentId };
}
