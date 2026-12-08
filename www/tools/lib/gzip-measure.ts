/**
 * ONE gzip measurement rule for the Site's build-output byte figures
 * (audit S5-M03).
 *
 * The documented figure command is `gzip -9 -c "$file"` (the command recorded
 * with the figures in `www/app/data/home-measurements.ts` and the architecture
 * table). Passing the FILE (not stdin) writes the original filename into the
 * gzip header, so a document's figure and an in-process
 * `node:zlib.gzipSync(bytes, { level: 9 })` byte count of the same content are
 * NOT the same number: the zlib count has no filename header. Both are real
 * measurements; they are different measurements. Every Site checker that
 * compares or reports the documented figures must go through this module so
 * the doc figure, the doc-figure gate and the site-budget report stay on the
 * same rule. A checker that needs a different measurement must
 * document it as such instead of borrowing this one.
 */
import { spawnCommand } from '../../../tools/repo/node-command.ts';
import { DOC_FIGURE_GZIP_ARGS } from '../../app/data/home-measurements.ts';

/**
 * gzip byte count of one file exactly as the documented command measures it:
 * `gzip -9 -c <file>` (filename in the header). Throws when the gzip launcher
 * fails; a failed measurement is never reported as 0 bytes.
 */
export async function gzip9FileBytes(file: string): Promise<number> {
  const result = await spawnCommand('gzip', {
    args: [...DOC_FIGURE_GZIP_ARGS, file],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'null',
  });
  if (result.code !== 0) {
    throw new Error(`gzip ${DOC_FIGURE_GZIP_ARGS.join(' ')} failed for ${file}`);
  }
  return result.stdout.length;
}
