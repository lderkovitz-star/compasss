/**
 * Which files are accepted as a resume, and how a stored one is served back.
 *
 * Resumes are stored, never read: the landing page promises "stored, not
 * parsed", and the client chose to keep that promise rather than change it.
 * So this only checks the file type. Nothing takes text out of the document,
 * and no evaluation, ranking, comparison or registry search sees its contents.
 * The employer opens the file itself from the candidate's report.
 */

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * The only types a resume is stored as. The upload token allows only these,
 * the upload is registered only as one of these, and these are the only types
 * the file is ever served back as.
 */
export const RESUME_CONTENT_TYPES = [PDF, DOCX];

/** "Application/PDF; charset=binary" -> "application/pdf". */
function baseType(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Whether storage recorded the upload as a PDF or a DOCX. The type decides,
 * not the file name: the name comes from the browser, and the type is what the
 * file would be served as.
 */
export function isSupportedResume(contentType: string): boolean {
  return RESUME_CONTENT_TYPES.includes(baseType(contentType));
}

/**
 * The type and disposition a stored resume is served with. They are chosen
 * from the two known types, never copied from the stored row: a PDF opens in
 * the browser's PDF viewer, a DOCX downloads, and anything else downloads as
 * plain bytes. So no stored value can make a browser render a page from this
 * site, where its scripts would run with the viewer's session.
 */
export function resumeServedAs(contentType: string | null | undefined): {
  contentType: string;
  disposition: 'inline' | 'attachment';
} {
  const type = baseType(contentType);
  if (type === PDF) return { contentType: PDF, disposition: 'inline' };
  if (type === DOCX) return { contentType: DOCX, disposition: 'attachment' };
  return { contentType: 'application/octet-stream', disposition: 'attachment' };
}
