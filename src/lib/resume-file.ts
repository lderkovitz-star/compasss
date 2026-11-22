/**
 * Which files are accepted as a resume.
 *
 * Resumes are stored, never read: the landing page promises "stored, not
 * parsed", and the client chose to keep that promise rather than change it.
 * So this only checks the file type. Nothing takes text out of the document,
 * and no evaluation, ranking, comparison or registry search sees its contents.
 * The employer opens the file itself from the candidate's report.
 */
export function isSupportedResume(contentType: string, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    contentType === 'application/pdf' ||
    contentType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.docx')
  );
}
