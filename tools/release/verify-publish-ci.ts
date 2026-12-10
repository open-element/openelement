/** Read-only CI authorization for an explicit release operation. */
import { appendFileSync } from 'node:fs';
import { collectCiEvidence } from './evidence-bind-collect.ts';
import { createGhSource } from './evidence-bind-source.ts';

if (import.meta.main) {
  const { REPOSITORY, CANDIDATE_SHA, GITHUB_OUTPUT } = process.env;
  if (
    !REPOSITORY ||
    !/^[\w.-]+\/[\w.-]+$/u.test(REPOSITORY) ||
    !CANDIDATE_SHA ||
    !/^[a-f0-9]{40}$/u.test(CANDIDATE_SHA) ||
    !GITHUB_OUTPUT
  ) {
    throw new Error('publish CI guard requires a repository, exact candidate SHA and output path');
  }

  const { qualificationRun, ci, refusals, skips, notes } = await collectCiEvidence(
    createGhSource(REPOSITORY),
    CANDIDATE_SHA,
    true,
    true,
  );
  for (const note of notes) console.log(`::notice::${note}`);
  if (refusals.length || skips.length || !qualificationRun) {
    for (const failure of [...refusals, ...skips]) console.error(failure);
    console.error(
      '::error::missing CI evidence for publish (successful exact-SHA main push plus Full qualification required)',
    );
    process.exit(1);
  }
  appendFileSync(GITHUB_OUTPUT, `run_id=${qualificationRun.id}\n`);
  console.log(
    `Full CI run ${qualificationRun.id} and main push ${ci.mainPush?.runId ?? qualificationRun.id} verified for ${CANDIDATE_SHA}`,
  );
}
