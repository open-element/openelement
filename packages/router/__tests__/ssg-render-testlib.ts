/** Mock SSR app and filesystem probes shared by SSG consumers. */
import { stat } from 'node:fs/promises';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import type { SsrBundle } from '../src/vite/internal/ssg/index.ts';

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function createMockBundle(overrides: Partial<SsrBundle> = {}): SsrBundle {
  const app = createWinterCgApp();
  // Mock dispatcher must serve every static routeInfo path: SSG discovers
  // from routeInfo and renders through the real dispatcher (Beta.2.1), so a
  // routeInfo path missing from the app is a real 404, not a silent skip.
  // Pages dispatch through a wildcard middleware — the unified-dispatcher
  // shape the generated entry ships (fn-form mounts would suppress their
  // path from prerender discovery by design).
  const pages: Record<string, () => Response> = {
    '/': () => new Response('ok'),
    '/about': () => new Response('about ok'),
  };
  app.use('*', (request, next) => {
    const respond = pages[new URL(request.url).pathname];
    return respond ? respond() : next();
  });
  return {
    default: app,
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      { path: '/about', tagName: 'about-page', isDynamic: false, paramNames: [] },
    ],
    ...overrides,
  };
}
