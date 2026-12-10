/**
 * Checks the server-routed CV upload: the size limit the browser enforces and
 * the route repeats, the magic-byte check that stops the browser's claimed
 * type being taken on trust, and the folder each kind of caller may write to.
 *
 * Who may upload is decided by src/lib/upload-auth.ts against the database, so
 * that part is exercised against a real invite rather than here. What is here
 * is everything that holds without one.
 *
 *   npx tsx scripts/test-resume-upload.ts
 */
import { RESUME_MAX_BYTES, RESUME_MAX_MB } from '../src/lib/resume-limits';
import { resumeFileProblem, uploadTimeLimitMs } from '../src/lib/upload-resume';
import { bytesMatchResumeType, isSupportedResume } from '../src/lib/resume-file';
import { prefixForScope } from '../src/lib/storage/types';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

let failures = 0;
const check = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures++;
};

/** A File of a given size and type, without allocating the bytes. */
const file = (name: string, type: string, size: number): File => {
  const f = new File([new Uint8Array(0)], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

const bytes = (...head: number[]) => new Uint8Array(head);
const PDF_HEAD = bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37); // "%PDF-1.7"
const ZIP_HEAD = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00); // a docx
const HTML_HEAD = bytes(0x3c, 0x21, 0x44, 0x4f, 0x43, 0x54, 0x59, 0x50); // "<!DOCTYP"

/**
 * The folder rule, in the order identifyUploader applies it: an invite token
 * first, then the page's claim to be a practice run, then a portal or admin
 * session, then open intake. identifyUploader itself needs a database, so the
 * rule is restated here and has to stay in step with it.
 */
type Credentials = {
  /** A valid invite token's account. A dead token never reaches here. */
  invite?: string;
  /** A signed-in employer's account. */
  portal?: string;
  admin?: boolean;
};

function folderFor(who: Credentials, intent: 'practice' | null): string {
  if (who.invite) return prefixForScope({ kind: 'tenant', clientAccountId: who.invite });
  if (intent === 'practice') return prefixForScope({ kind: 'practice' });
  if (who.portal) return prefixForScope({ kind: 'tenant', clientAccountId: who.portal });
  if (who.admin) return prefixForScope({ kind: 'admin' });
  return prefixForScope({ kind: 'intake' });
}

console.log('The size limit');
check(
  'the limit sits below the platform ceiling that rejects a body before the route runs',
  RESUME_MAX_BYTES < 4.5 * 1024 * 1024,
  `${RESUME_MAX_MB} MB`
);
check('a 1 MB CV is fine', resumeFileProblem(file('cv.pdf', PDF, 1024 * 1024)) === null);
check('a file on the limit is fine', resumeFileProblem(file('cv.pdf', PDF, RESUME_MAX_BYTES)) === null);
check(
  'a file over the limit is refused, and the message says the limit',
  (resumeFileProblem(file('cv.pdf', PDF, RESUME_MAX_BYTES + 1)) ?? '').includes(`${RESUME_MAX_MB} MB`),
  resumeFileProblem(file('cv.pdf', PDF, RESUME_MAX_BYTES + 1)) ?? ''
);
check(
  'a file just over the limit is not described as being exactly the limit',
  !/\b4\.0 MB\. The limit/.test(resumeFileProblem(file('cv.pdf', PDF, RESUME_MAX_BYTES + 1)) ?? ''),
  resumeFileProblem(file('cv.pdf', PDF, RESUME_MAX_BYTES + 1)) ?? ''
);
check(
  'a clearly larger file still has its size printed',
  (resumeFileProblem(file('cv.pdf', PDF, 9 * 1024 * 1024)) ?? '').includes('9.0 MB'),
  resumeFileProblem(file('cv.pdf', PDF, 9 * 1024 * 1024)) ?? ''
);
check('an empty file is refused', resumeFileProblem(file('cv.pdf', PDF, 0)) === 'That file is empty.');

console.log('\nWhich files are offered at all');
check('a PDF is allowed', resumeFileProblem(file('cv.pdf', PDF, 1000)) === null);
check('a DOCX is allowed', resumeFileProblem(file('cv.docx', DOCX, 1000)) === null);
check(
  'a .pdf named file with no type from the browser is still allowed',
  resumeFileProblem(file('cv.pdf', '', 1000)) === null
);
check(
  'anything else is refused',
  resumeFileProblem(file('cv.exe', 'application/x-msdownload', 1000)) === 'Please choose a PDF or DOCX file.'
);

console.log('\nThe bytes have to match the type the browser claimed');
check('a real PDF passes as a PDF', bytesMatchResumeType(PDF_HEAD, PDF));
check('a real DOCX passes as a DOCX', bytesMatchResumeType(ZIP_HEAD, DOCX));
check('an HTML file claiming to be a PDF is caught', !bytesMatchResumeType(HTML_HEAD, PDF));
check('an HTML file claiming to be a DOCX is caught', !bytesMatchResumeType(HTML_HEAD, DOCX));
check('a PDF claiming to be a DOCX is caught', !bytesMatchResumeType(PDF_HEAD, DOCX));
check('a DOCX claiming to be a PDF is caught', !bytesMatchResumeType(ZIP_HEAD, PDF));
check('a type we never store is caught whatever the bytes', !bytesMatchResumeType(PDF_HEAD, 'text/html'));
check('an empty file cannot pass the check', !bytesMatchResumeType(bytes(), PDF) && !bytesMatchResumeType(bytes(), DOCX));
check(
  'the two checks agree on what is storable',
  isSupportedResume(PDF) && isSupportedResume(DOCX) && !isSupportedResume('text/html')
);

console.log('\nWhere each caller may write');
const tenantA = prefixForScope({ kind: 'tenant', clientAccountId: 'aaa' });
const tenantB = prefixForScope({ kind: 'tenant', clientAccountId: 'bbb' });
check('a tenant writes under its own id', tenantA === 'tenants/aaa/resumes', tenantA);
check('two tenants never share a folder', tenantA !== tenantB);
check(
  'one tenant’s folder is not inside another’s',
  !tenantA.startsWith(`${tenantB}/`) && !tenantB.startsWith(`${tenantA}/`)
);
check('open intake is kept out of every tenant folder', prefixForScope({ kind: 'intake' }) === 'intake/resumes');
check('admin is kept out of every tenant folder', prefixForScope({ kind: 'admin' }) === 'admin/resumes');
check('a practice run has its own folder', prefixForScope({ kind: 'practice' }) === 'practice/resumes');
check(
  'a practice run is not filed with open intake',
  prefixForScope({ kind: 'practice' }) !== prefixForScope({ kind: 'intake' })
);
check(
  'no folder can be reached from another by walking up',
  [
    tenantA,
    tenantB,
    prefixForScope({ kind: 'intake' }),
    prefixForScope({ kind: 'practice' }),
    prefixForScope({ kind: 'admin' }),
  ].every((p) => !p.includes('..'))
);

console.log('\nWhat the page is allowed to ask for');
check('a practice run asks for the practice folder', folderFor({}, 'practice') === 'practice/resumes');
check('open intake asks for nothing and gets intake', folderFor({}, null) === 'intake/resumes');
check(
  'a made-up intent is ignored rather than honoured',
  folderFor({}, 'tenants/aaa/resumes' as 'practice') === 'intake/resumes'
);
check(
  'an invited candidate goes to their tenant whatever the page claims',
  folderFor({ invite: 'aaa' }, 'practice') === 'tenants/aaa/resumes'
);
check(
  'a signed-in employer taking a practice run is not filed under their tenant',
  folderFor({ portal: 'aaa' }, 'practice') === 'practice/resumes'
);
check(
  'an admin taking a practice run is not filed under admin',
  folderFor({ admin: true }, 'practice') === 'practice/resumes'
);
check(
  'a signed-in employer not taking practice still gets their tenant',
  folderFor({ portal: 'aaa' }, null) === 'tenants/aaa/resumes'
);
check(
  'an admin not taking practice still gets the admin folder',
  folderFor({ admin: true }, null) === 'admin/resumes'
);
check(
  'the claim can only ever move a file out of a tenant folder, never into one',
  (['aaa', 'bbb'] as const).every(
    (id) =>
      !folderFor({ portal: id }, 'practice').startsWith('tenants/') &&
      !folderFor({ admin: true }, 'practice').startsWith('tenants/')
  )
);

console.log('\nHow long an upload is given');
check('a small file still gets 30 seconds at least', uploadTimeLimitMs(1) >= 30_000);
check(
  'a file at the limit gets well over a minute on a slow line',
  uploadTimeLimitMs(RESUME_MAX_BYTES) > 100_000,
  `${Math.round(uploadTimeLimitMs(RESUME_MAX_BYTES) / 1000)}s`
);
check(
  'a larger file is always given at least as long as a smaller one',
  uploadTimeLimitMs(2_000_000) >= uploadTimeLimitMs(1_000_000)
);

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
