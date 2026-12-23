import { Worker, parentPort, workerData } from 'node:worker_threads';
import { relative } from 'pathe';
import { resolveBuildOutputPath, writeBuildOutputFile } from './build-output-path.ts';
import { isReservedPublicPath } from './publish-manifest.ts';
import { SSG_PRERENDER_ENV_KEY } from './server-runtime/response-channel.ts';
import { classifyPageArtifact, dispatchPageRender, pageArtifactPath } from './ssg/page-artifact.ts';
import { staticFileCandidates, importRequestTimeServer } from './static-serve.ts';
import { dispatchHttpApp } from '../../internal/http-app-dispatch.ts';

/** Only explicitly public HTML can lose its HTTP headers and become a static file. */
export async function prerenderHttpPages(
  out: string,
  paths: readonly string[],
  files: Set<string>,
): Promise<void> {
  const targets = new Map<string, string>();
  const occupied = new Set(Array.from(files, (name) => name.toLowerCase()));
  for (const path of paths) {
    if (path !== '/' && !/^\/(?:[\p{L}\p{N}_~-]+\/)*[\p{L}\p{N}_~-]+\/?$/u.test(path))
      throw new Error('Expected a clean absolute prerender path: ' + path);
    const clean = path.replace(/\/$/, '') || '/';
    const name = relative(
      out,
      pageArtifactPath(path.endsWith('/') ? path : path + '/', out, 'text/html'),
    );
    if (
      isReservedPublicPath(name) ||
      staticFileCandidates(clean).some((candidate) => occupied.has(candidate.toLowerCase()))
    )
      throw new Error('Reserved or conflicting prerender path: ' + path);
    occupied.add(name.toLowerCase());
    targets.set(path, name);
  }

  // A server can register custom elements at import time. Give each build
  // a fresh registry and module cache, shared by all pages in that build.
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: 'open:http-prerender', out, targets },
    execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
  });
  try {
    await new Promise<void>((resolve, reject) => {
      worker.on('message', (message) => {
        if (message?.kind === 'open:http-rendered') resolve();
        if (message?.kind === 'open:http-failed') reject(message.error);
      });
      worker.once('error', reject);
      worker.once('exit', (code) =>
        reject(new Error('HTTP prerender exited before completion (' + code + ')')),
      );
    });
    for (const name of targets.values()) files.add(name);
  } finally {
    await worker.terminate();
  }
}

async function render(out: string, targets: Map<string, string>) {
  const app = await importRequestTimeServer(resolveBuildOutputPath(out, 'server/index.js'));
  if (!app.default) throw new Error('Missing HTTP prerender handler');
  for (const [path, name] of targets) {
    const req = new Request('http://localhost' + path, { headers: { accept: 'text/html' } });
    const clean = new URL(req.url).pathname.replace(/\/$/, '');
    if (app.isRequestTimePath?.(clean || '/') || (clean && app.isRequestTimePath?.(clean + '/')))
      throw new Error('Cannot prerender request-time path: ' + path);
    const response = await dispatchHttpApp(app.default, req, {
      env: { [SSG_PRERENDER_ENV_KEY]: true },
    });
    const artifact = dispatchPageRender({ kind: 'runtime', response });
    if (
      classifyPageArtifact(artifact).kind !== 'page' ||
      !/^text\/html(?:\s*;\s*charset=utf-8)?$/i.test(artifact.contentType) ||
      response.headers.get('cache-control')?.toLowerCase() !== 'public' ||
      Array.from(response.headers.keys()).some(
        (key) => key !== 'content-type' && key !== 'cache-control',
      )
    ) {
      void response.body?.cancel().catch(() => {});
      throw new Error(
        'Cannot prerender ' +
          path +
          ': expected 200 HTML with Cache-Control: public and no other headers',
      );
    }
    writeBuildOutputFile(out, name, new Uint8Array(await response.arrayBuffer()));
  }
}

if (parentPort && workerData?.kind === 'open:http-prerender') {
  const port = parentPort;
  render(workerData.out, workerData.targets).then(
    () => port.postMessage({ kind: 'open:http-rendered' }),
    (error) => port.postMessage({ kind: 'open:http-failed', error }),
  );
}
