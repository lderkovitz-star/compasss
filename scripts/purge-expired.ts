/**
 * Deletes practice runs past their retention date, with their CV files.
 *
 *   npm run db:purge-expired
 *
 * Also runs from prepare-db on each deploy, so a regularly deployed instance
 * needs no scheduler.
 */
import { prisma } from '../src/lib/db';
import { describePurge, purgeExpiredPracticeRuns } from '../src/lib/retention';

async function main() {
  const result = await purgeExpiredPracticeRuns();
  // A file left behind goes to stderr: the run was deleted, but someone has to
  // remove the file by hand.
  (result.filesRemoved ? console.log : console.warn)(describePurge(result));
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
