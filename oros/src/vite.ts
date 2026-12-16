import { resolve, sep } from 'node:path';

import type { Plugin } from 'vite';

/** Run on the host Vite server, including when Router owns serving and HMR. */
export function watchContent(paths: string[], build: () => Promise<void>): Plugin {
  const roots = paths.map((path) => resolve(path));
  return {
    name: 'oros:content',
    apply: 'serve',
    configureServer(server) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let pending = Promise.resolve();
      const changed = (_: string, file: string) => {
        const path = resolve(file);
        if (!roots.some((root) => path === root || path.startsWith(root + sep))) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          pending = pending.then(build).then(
            () => server.ws.send({ type: 'full-reload' }),
            (error) => {
              server.config.logger.error(error.message);
              server.ws.send({
                type: 'error',
                err: { message: error.message, stack: error.stack },
              });
            },
          );
        }, 80);
      };
      server.watcher.add(roots).on('all', changed);
      server.httpServer?.once('close', () => {
        server.watcher.off('all', changed);
        clearTimeout(timer);
      });
    },
  };
}
