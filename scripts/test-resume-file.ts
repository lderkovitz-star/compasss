/**
 * Checks src/lib/resume-file.ts: which stored types count as a resume, and how
 * the CV route serves a stored file. Whatever type a stored row has, the route
 * answers with a PDF to open in the tab, a DOCX to download, or plain bytes to
 * download, never a type a browser would render as a page.
 *
 *   npx ts-node --compiler-options '{"module":"commonjs"}' scripts/test-resume-file.ts
 */
import { RESUME_CONTENT_TYPES, isSupportedResume, resumeServedAs } from '../src/lib/resume-file';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const BYTES = 'application/octet-stream';

let failures = 0;
const check = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures++;
};

console.log('What the upload accepts');
check('exactly PDF and DOCX', JSON.stringify(RESUME_CONTENT_TYPES) === JSON.stringify([PDF, DOCX]), RESUME_CONTENT_TYPES.join(', '));
check('a PDF', isSupportedResume(PDF));
check('a DOCX', isSupportedResume(DOCX));
check('case and parameters do not matter', isSupportedResume('Application/PDF; charset=binary'));
for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/javascript', BYTES, '']) {
  check(`not ${type || 'an empty type'}`, !isSupportedResume(type));
}

console.log('\nHow a stored file is served');
const served: Array<[string | null, string, 'inline' | 'attachment']> = [
  [PDF, PDF, 'inline'],
  ['application/pdf; charset=binary', PDF, 'inline'],
  ['APPLICATION/PDF', PDF, 'inline'],
  [DOCX, DOCX, 'attachment'],
  ['text/html', BYTES, 'attachment'],
  ['text/html; charset=utf-8', BYTES, 'attachment'],
  ['image/svg+xml', BYTES, 'attachment'],
  ['application/xhtml+xml', BYTES, 'attachment'],
  ['text/xml', BYTES, 'attachment'],
  ['application/javascript', BYTES, 'attachment'],
  ['', BYTES, 'attachment'],
  [null, BYTES, 'attachment'],
];
for (const [stored, type, disposition] of served) {
  const r = resumeServedAs(stored);
  const ok = r.contentType === type && r.disposition === disposition;
  check(
    `stored as ${stored === null ? 'nothing' : JSON.stringify(stored)}: ${type}, ${disposition}`,
    ok,
    ok ? '' : `got ${r.contentType}, ${r.disposition}`
  );
}
check(
  'every accepted type is served as itself',
  RESUME_CONTENT_TYPES.every((t) => resumeServedAs(t).contentType === t)
);

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
