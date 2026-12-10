import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { identifyUploader } from '@/lib/upload-auth';
import { bytesMatchResumeType, isSupportedResume } from '@/lib/resume-file';
import { getStorage, describeBlobToken, StorageConfigError } from '@/lib/storage';
import { RESUME_MAX_BYTES, resumeTooLargeMessage } from '@/lib/resume-limits';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Takes a candidate's CV and stores it.
 *
 * The file comes to us and we hand it to storage, rather than the browser
 * uploading to storage directly. The direct route was faster and had no size
 * ceiling worth worrying about, but the storage provider's edge sometimes
 * answers a browser with a bot challenge, and the client library retries a
 * challenge ten times before giving up - which is how a blocked upload became
 * a two-minute wait. Our own domain is never challenged, so this route cannot
 * fail that way.
 *
 * The cost is the platform's 4.5 MB limit on what may reach a function, which
 * is why uploads are capped below it and every file picker says so. A file
 * over the platform's limit is rejected before this code runs, so the limit
 * has to be stated up front rather than explained afterwards.
 *
 * The file is stored and never read: no text is taken out of it, so nothing
 * downstream - evaluation, ranking, comparison, registry search - can see what
 * a CV says. The employer opens the file itself from the candidate's report.
 */

export async function POST(req: NextRequest) {
  try {
    const storage = await getStorage();

    // The SDK's own complaint about a bad token says nothing about which way
    // it is bad, so say it here while we still can.
    if (storage.provider === 'VERCEL_BLOB') {
      const tokenProblem = describeBlobToken();
      if (tokenProblem) {
        console.error('[uploads resume]', tokenProblem);
        return NextResponse.json({ error: tokenProblem }, { status: 503 });
      }
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json(
        { error: 'That upload could not be read. Please try attaching the file again.' },
        { status: 400 }
      );
    }

    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });
    }

    const rawToken = form.get('inviteToken');
    const inviteToken = typeof rawToken === 'string' && rawToken.length > 0 ? rawToken : null;

    // Only consulted if no credential matches, and only ever chooses between
    // the two folders that belong to no tenant. Anything else is ignored.
    const intent = form.get('intent') === 'practice' ? 'practice' : null;

    // Who they are decides the folder. Done before anything is stored, so an
    // unauthorised upload never reaches the store at all.
    const caller = await identifyUploader(inviteToken, intent);
    if (!caller) {
      return NextResponse.json(
        { error: 'This upload link is no longer valid. Ask for a new invitation.' },
        { status: 401 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'That file is empty.' }, { status: 400 });
    }
    if (file.size > RESUME_MAX_BYTES) {
      return NextResponse.json({ error: resumeTooLargeMessage(file.size) }, { status: 413 });
    }

    const contentType = file.type || 'application/octet-stream';
    if (!isSupportedResume(contentType)) {
      return NextResponse.json({ error: 'A resume must be a PDF or DOCX file.' }, { status: 400 });
    }

    // The declared type is the browser's word for it. We have the bytes, so
    // check them rather than take it.
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (!bytesMatchResumeType(head, contentType)) {
      return NextResponse.json(
        { error: 'That file does not look like a PDF or DOCX. Please re-save it and try again.' },
        { status: 400 }
      );
    }

    const stored = await storage.write({
      prefix: caller.prefix,
      fileName: safeName(file.name, contentType),
      contentType,
      body: file,
    });

    const document = await prisma.resumeDocument.create({
      data: {
        clientAccountId: caller.clientAccountId,
        blobUrl: stored.url,
        pathname: stored.pathname,
        fileName: file.name.slice(0, 255) || 'resume',
        contentType: stored.contentType,
        byteSize: stored.byteSize,
        // Stored only, by design: SKIPPED means "not read", not "could not be read".
        parsedText: null,
        parseStatus: 'SKIPPED',
        parseError: null,
        parsedAt: null,
      },
      select: { id: true },
    });

    return NextResponse.json({ ok: true, documentId: document.id, blobUrl: stored.url });
  } catch (error) {
    if (error instanceof StorageConfigError) {
      // Nothing the candidate did; say what is actually wrong.
      console.error('[uploads resume] storage misconfigured:', error.message);
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('[uploads resume]', error);
    return NextResponse.json({ error: 'The upload could not be stored.' }, { status: 500 });
  }
}

/**
 * A stored name built from the candidate's, keeping only characters that are
 * safe in a path. The original name is kept on the row and shown in reports;
 * this one only decides what the object is called in storage.
 *
 * The extension comes from the type, which has been checked against the bytes,
 * rather than from the name, which a candidate could have typed anything into.
 */
function safeName(fileName: string, contentType: string): string {
  const ext = contentType.includes('wordprocessingml') ? 'docx' : 'pdf';
  const base =
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .toLowerCase() || 'resume';
  return `${base}.${ext}`;
}
