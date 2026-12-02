import { upload } from '@vercel/blob/client';

/**
 * Uploads a resume from the browser straight to blob storage, then registers
 * it with us.
 *
 * The file never passes through our own API, which is what removes Vercel's
 * 4.5 MB request body limit - the limit that produced the bare "Failed to
 * fetch" a candidate saw with no way to tell what went wrong.
 *
 * The path is proposed here and checked server-side against what this caller
 * is actually entitled to write. The file is only stored: nothing reads its
 * text, so there is no "could not read your file" outcome to report.
 */

export type ResumeUpload = {
  blobUrl: string;
  documentId: string;
};

export const RESUME_MAX_BYTES = 25 * 1024 * 1024;
/** The same limit in MB, for the text next to every file picker. */
export const RESUME_MAX_MB = RESUME_MAX_BYTES / 1024 / 1024;

/**
 * How long an upload may take before it counts as stuck: 30 seconds, plus one
 * second for every 50 KB, so a slow connection still gets a big file through.
 *
 * A time limit rather than progress tracking, on purpose. Asking the blob
 * client for progress switches it to a streamed upload, which needs HTTP/2
 * all the way and fails behind proxies that downgrade to HTTP/1.1. The plain
 * upload used here works everywhere it worked before.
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
  if (file.size > RESUME_MAX_BYTES) {
    return `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${RESUME_MAX_MB} MB.`;
  }
  if (file.size === 0) return 'That file is empty.';
  return null;
}

function safeName(fileName: string): string {
  const ext = fileName.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf';
  const base =
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .toLowerCase() || 'resume';
  return `${base}.${ext}`;
}

export async function uploadResume(
  file: File,
  options: { prefix: string; inviteToken?: string | null } = { prefix: 'intake/resumes' }
): Promise<ResumeUpload> {
  const problem = resumeFileProblem(file);
  if (problem) throw new Error(problem);

  // One limit over the whole upload: the token request, the transfer and the
  // confirmation. Before this, a stalled request left "Uploading your resume…"
  // on screen for good, with nothing for the candidate to do.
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
    // Whatever the storage library said ("Failed to retrieve the client
    // token" and the like) means nothing to a candidate.
    console.error('[resume upload]', err);
    throw new ResumeUploadError('failed', 'Your CV could not be uploaded.');
  } finally {
    clearTimeout(timer);
  }
}

async function send(
  file: File,
  options: { prefix: string; inviteToken?: string | null },
  signal: AbortSignal
): Promise<ResumeUpload> {
  const clientPayload = options.inviteToken
    ? JSON.stringify({ inviteToken: options.inviteToken })
    : undefined;

  const blob = await upload(`${options.prefix}/${Date.now()}-${safeName(file.name)}`, file, {
    access: 'public',
    handleUploadUrl: '/api/uploads/grant',
    contentType: file.type || 'application/pdf',
    clientPayload,
    abortSignal: signal,
  });

  const res = await fetch('/api/uploads/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      blobUrl: blob.url,
      fileName: file.name,
      inviteToken: options.inviteToken ?? undefined,
    }),
    signal,
  });

  const data = await res.json().catch(() => ({}));
  // The confirm step's refusals are written for the person uploading.
  if (!res.ok) throw new ResumeUploadError('failed', data.error ?? 'The upload could not be saved.');

  return { blobUrl: data.blobUrl, documentId: data.documentId };
}
