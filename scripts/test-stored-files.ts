/**
 * Checks how a CV file is removed and reported when its candidate or practice
 * run is deleted: the short path that says where a file left behind is without
 * the part that can carry the candidate's name, for every path shape the app
 * has written; the removal report; the purge's log line; and what the admin
 * list reads back after a delete.
 *
 * The purge and the delete themselves run against the database, so they are
 * exercised on a local copy rather than here.
 *
 *   npx tsx scripts/test-stored-files.ts
 */
import { shortStoragePath } from '../src/lib/storage/short-path';
import { removeStoredFiles } from '../src/lib/stored-files';
import { describePurge } from '../src/lib/retention';
import { readDeleteOutcome } from '../src/app/admin/candidates/delete-outcome';

let failures = 0;
const check = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!pass) failures++;
};
const same = (label: string, got: unknown, want: unknown) =>
  check(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`);

const STORE = 'https://abc123store.public.blob.vercel-storage.com';
const SUFFIX = 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op';
/** Words that must never appear in a short path built from the paths below. */
const NAMES = ['john', 'smith', 'jane', 'doe', 'jones', 'brien', 'morgan', 'ellis'];
const noName = (s: string) => !NAMES.some((n) => s.toLowerCase().includes(n));

console.log('\nWhere a file is, without its name: every path shape the app has written');
const shapes: Array<[string, string, string]> = [
  [
    'current upload route (#28), tenant folder',
    `${STORE}/tenants/acc_1/resumes/1733839200000-john-smith-cv-${SUFFIX}.pdf`,
    `tenants/acc_1/resumes/1733839200000-*-${SUFFIX}.pdf`,
  ],
  [
    'practice folder, docx',
    `${STORE}/practice/resumes/1733839200000-morgan-ellis-resume-${SUFFIX}.docx`,
    `practice/resumes/1733839200000-*-${SUFFIX}.docx`,
  ],
  ['intake folder', `${STORE}/intake/resumes/1733839200000-resume-${SUFFIX}.pdf`, `intake/resumes/1733839200000-*-${SUFFIX}.pdf`],
  ['admin folder', `${STORE}/admin/resumes/1733839200000-jane-doe-${SUFFIX}.pdf`, `admin/resumes/1733839200000-*-${SUFFIX}.pdf`],
  [
    'assess/start era: the invite\'s candidate name in the middle',
    `${STORE}/tenants/acc_2/resumes/1731000000000-jane-o-brien-${SUFFIX}.pdf`,
    `tenants/acc_2/resumes/1731000000000-*-${SUFFIX}.pdf`,
  ],
  [
    'first versions: extension taken from the uploaded name keeps its case',
    `${STORE}/resumes/1730000000000-jane-doe-${SUFFIX}.PDF`,
    `resumes/1730000000000-*-${SUFFIX}.PDF`,
  ],
  [
    'first versions: an uploaded name with no dot became the extension, which is dropped',
    `${STORE}/resumes/1730000000000-jane-doe-${SUFFIX}.Jane%20Doe%20CV`,
    `resumes/1730000000000-*-${SUFFIX}`,
  ],
  [
    'first version: a "/" in the typed name added a folder level',
    `${STORE}/resumes/1730000000000-smith/jones-${SUFFIX}.pdf`,
    `resumes/1730000000000-*-${SUFFIX}.pdf`,
  ],
  [
    'first version: dots in the typed name',
    `${STORE}/resumes/1730000000000-j.r.-smith-${SUFFIX}.pdf`,
    `resumes/1730000000000-*-${SUFFIX}.pdf`,
  ],
  [
    'the local storage stand-in\'s URLs',
    'http://localhost:5600/f/tenants/acc_1/resumes/1733839200000-john-smith-0a1b2c3d4e5f.pdf',
    'tenants/acc_1/resumes/1733839200000-*-0a1b2c3d4e5f.pdf',
  ],
  ['a bare pathname', `tenants/acc_1/resumes/1733839200000-john-${SUFFIX}.pdf`, `tenants/acc_1/resumes/1733839200000-*-${SUFFIX}.pdf`],
];
for (const [label, input, want] of shapes) {
  const got = shortStoragePath(input);
  check(label, got === want && noName(got), got);
}
same('something that is not a CV path says so, rather than guessing', shortStoragePath(`${STORE}/media/logo-${SUFFIX}.png`), '(not a CV path)');

console.log('\nRemoving the files');
const calls: string[][] = [];
const working = { remove: async (urls: string[]) => void calls.push(urls) };
const a = `${STORE}/tenants/acc_1/resumes/1733839200000-john-smith-${SUFFIX}.pdf`;
const b = `${STORE}/practice/resumes/1733839200001-jane-doe-${SUFFIX}.pdf`;

(async () => {
  same('nothing to remove: zero files', await removeStoredFiles([null, undefined, ''], working), {
    files: 0,
    filesRemoved: true,
    filesLeft: [],
  });
  check('nothing to remove: storage is not called', calls.length === 0, `called ${calls.length} time(s)`);

  same('the same file twice is one file', await removeStoredFiles([a, a], working), { files: 1, filesRemoved: true, filesLeft: [] });
  same('storage is asked once, for that one file', calls, [[a]]);

  const failing = {
    remove: async (urls: string[]) => {
      throw new Error(`Vercel Blob: could not delete ${urls[0]} (or ${new URL(urls[1]).pathname.slice(1)})`);
    },
  };
  const failed = await removeStoredFiles([a, b], failing);
  same('a refusal is reported, not thrown: both files left', [failed.files, failed.filesRemoved], [2, false]);
  same('each file left is given by its short path', failed.filesLeft, [shortStoragePath(a), shortStoragePath(b)]);
  check(
    'the error keeps its reason, with the file URLs and paths in it shortened',
    !!failed.error && failed.error.startsWith('Vercel Blob: could not delete') && noName(failed.error),
    failed.error
  );

  // The forms a storage error is most likely to quote: the file's own name,
  // with and without its extension (Shahid's review of #29), and a first-version
  // name whose "extension" was the uploaded name with spaces in it.
  const firstVersion = `${STORE}/resumes/1730000000000-jane-doe-${SUFFIX}.Jane%20Doe%20CV`;
  const quoting = (make: (u: string) => string) => ({
    remove: async (urls: string[]) => {
      throw new Error(make(urls[0]));
    },
  });
  const base = (u: string) => decodeURIComponent(new URL(u).pathname).split('/').pop() as string;
  const errorForms: Array<[string, string, (u: string) => string]> = [
    ['the error quotes only the file name', a, (u) => `Failed to delete ${base(u)}`],
    ['the error quotes the file name without its extension', a, (u) => `blob ${base(u).replace(/\.[^.]+$/, '')} not found`],
    ['the error quotes the encoded file name', a, (u) => `Failed to delete ${new URL(u).pathname.split('/').pop()}`],
    ['first version: the error quotes the decoded name with its odd extension', firstVersion, (u) => `Failed to delete ${base(u)}`],
  ];
  for (const [label, url, make] of errorForms) {
    const r = await removeStoredFiles([url], quoting(make));
    check(label, !!r.error && noName(r.error) && r.error.includes(shortStoragePath(url)), r.error);
  }

  const thrower = { remove: async () => { throw 'plain string'; } };
  same('an error that is not an Error still reports', (await removeStoredFiles([a], thrower)).error, 'plain string');

  console.log('\nThe purge\'s log line');
  same('nothing expired', describePurge({ deleted: 0, kept: 0, files: 0, filesRemoved: true, filesLeft: [] }), 'Purge: nothing has expired.');
  same(
    'runs without CVs: no word about files',
    describePurge({ deleted: 3, kept: 1, files: 0, filesRemoved: true, filesLeft: [] }),
    'Purge: deleted 3 expired practice run(s); kept 1 that joined the registry.'
  );
  same(
    'everything expired joined the registry: nothing to delete',
    describePurge({ deleted: 0, kept: 2, files: 0, filesRemoved: true, filesLeft: [] }),
    'Purge: nothing to delete; kept 2 that joined the registry.'
  );
  same(
    'runs with CVs removed',
    describePurge({ deleted: 3, kept: 0, files: 2, filesRemoved: true, filesLeft: [] }),
    'Purge: deleted 3 expired practice run(s) and 2 CV file(s); kept 0 that joined the registry.'
  );
  const leftLine = describePurge({ deleted: 2, kept: 0, ...failed });
  check(
    'files left: the line says so, with where each one is and no name',
    leftLine.includes('2 CV file(s) could not be removed') &&
      leftLine.includes(shortStoragePath(a)) &&
      leftLine.includes(shortStoragePath(b)) &&
      noName(leftLine),
    leftLine
  );

  console.log('\nWhat the admin list reads back after a delete');
  same('no delete: no notice', readDeleteOutcome({}), null);
  same('a candidate without a CV: deleted, nothing about files', readDeleteOutcome({ deleted: '1' }), { files: 0, removed: true, left: [] });
  same('their CV removed', readDeleteOutcome({ deleted: '1', files: '1', removed: '1' }), { files: 1, removed: true, left: [] });
  same(
    'a file count with no answer about it: says nothing about files, rather than claiming it went',
    readDeleteOutcome({ deleted: '1', files: '1' }),
    { files: 0, removed: true, left: [] }
  );
  same('removed, with stray paths: the paths are ignored', readDeleteOutcome({ deleted: '1', files: '1', removed: '1', left: 'x' })?.left, []);
  same(
    'their CV left behind, with where it is',
    readDeleteOutcome({ deleted: '1', files: '1', removed: '0', left: 'tenants/a/resumes/1-*-X.pdf' }),
    { files: 1, removed: false, left: ['tenants/a/resumes/1-*-X.pdf'] }
  );
  same('two left', readDeleteOutcome({ deleted: '1', files: '2', removed: '0', left: ['p/1', 'p/2'] })?.left, ['p/1', 'p/2']);
  same('"removed=0" with no files is not a failure', readDeleteOutcome({ deleted: '1', removed: '0' })?.removed, true);
  same('a mangled count reads as none', readDeleteOutcome({ deleted: '1', files: 'abc' })?.files, 0);

  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
})();
