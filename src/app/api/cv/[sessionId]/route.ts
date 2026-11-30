import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getCurrentAdmin } from '@/lib/auth';
import { getClientSession } from '@/lib/portal-auth';
import { getStorage } from '@/lib/storage';
import { resumeServedAs } from '@/lib/resume-file';

export const dynamic = 'force-dynamic';

/**
 * The CV attached to one sitting, for the people allowed to read it.
 *
 * CVs are stored, never read: nothing takes text out of them, so the file is
 * the only form a CV exists in, and this is how an employer opens it from the
 * candidate's report. It is served through here rather than by linking the
 * storage URL, so every open is checked:
 *
 * - the employer whose ledger the sitting belongs to (the same tenant filter
 *   the report uses, so another employer's sitting simply does not match);
 * - or a signed-in Master Admin.
 *
 * Anyone else gets a 401 or 404, never a sign that the file exists.
 */
export async function GET(_req: NextRequest, { params }: { params: { sessionId: string } }) {
  const admin = await getCurrentAdmin();
  const employer = admin ? null : await getClientSession();
  if (!admin && !employer) {
    return NextResponse.json({ error: 'Sign in to open this file.' }, { status: 401 });
  }

  const session = await prisma.assessmentSession.findFirst({
    where: admin
      ? { id: params.sessionId }
      : { id: params.sessionId, clientAccountId: employer!.clientAccountId, kind: 'OFFICIAL' },
    select: { resumeDocument: { select: { blobUrl: true, fileName: true, contentType: true } } },
  });
  const document = session?.resumeDocument;
  if (!document) {
    return NextResponse.json({ error: 'No CV is attached to this assessment.' }, { status: 404 });
  }

  let bytes: ArrayBuffer;
  try {
    bytes = await (await getStorage()).read(document.blobUrl);
  } catch (err) {
    console.error('[cv] could not fetch the stored file:', err);
    return NextResponse.json({ error: 'The file could not be fetched from storage.' }, { status: 502 });
  }

  // Never the stored type as it stands: a PDF opens in the tab, a DOCX
  // downloads, and anything else downloads as plain bytes (see resumeServedAs).
  const served = resumeServedAs(document.contentType);
  // An ASCII fallback plus the exact name, so a name with accents survives.
  const ascii = document.fileName.replace(/[^\x20-\x7E]+/g, '_').replace(/["\\]/g, '_');
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      'Content-Type': served.contentType,
      'Content-Disposition': `${served.disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(document.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
