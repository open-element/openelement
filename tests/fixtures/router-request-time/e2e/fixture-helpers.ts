import { existsSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';

export const PORT = Number(process.env.REQUEST_TIME_E2E_PORT ?? 4180);
export const BASE = `http://127.0.0.1:${PORT}`;
export const FIXTURE_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DIST_PUBLIC = path.join(FIXTURE_ROOT, 'dist-public');
export const DIST_CLIENT = path.join(FIXTURE_ROOT, 'dist', 'client');

export interface ClientManifestEntry {
  file: string;
  name?: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
  assets?: string[];
}

export type ClientManifest = Record<string, ClientManifestEntry>;

export function readClientManifest(): ClientManifest {
  return JSON.parse(
    readFileSync(path.join(DIST_CLIENT, '.vite', 'manifest.json'), 'utf8'),
  ) as ClientManifest;
}

export function islandEntry(tag: string): ClientManifestEntry & { file: string } {
  const entry = Object.values(readClientManifest()).find(
    (candidate) => candidate.isEntry === true && candidate.name === tag,
  );
  if (!entry) throw new Error(`Missing client island entry: ${tag}`);
  return entry;
}

export function islandClientPath(tag: string): string {
  return `/client/${islandEntry(tag).file}`;
}

export function readPublic(relative: string): string {
  return readFileSync(path.join(DIST_PUBLIC, relative), 'utf8');
}

export function publicFileExists(relative: string): boolean {
  return existsSync(path.join(DIST_PUBLIC, relative));
}

export interface PostFormOptions {
  origin?: string | null;
  headers?: Record<string, string>;
  maxRedirects?: number;
}

export function postForm(
  request: APIRequestContext,
  pathname: string,
  form: Record<string, string>,
  options: PostFormOptions = {},
): Promise<APIResponse> {
  const headers: Record<string, string> = {
    ...(options.origin === null ? {} : { origin: options.origin ?? BASE }),
    ...(options.headers ?? {}),
  };
  return request.post(pathname, {
    form,
    headers,
    ...(options.maxRedirects !== undefined ? { maxRedirects: options.maxRedirects } : {}),
  });
}

export function cspNonce(header: string | undefined): string | null {
  if (!header) return null;
  return /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(header)?.[1] ?? null;
}

export async function waitForTagsDefined(
  page: Page,
  tags: readonly string[],
  timeout = 10_000,
): Promise<void> {
  await page.waitForFunction(
    (names: string[]) => names.every((name) => customElements.get(name) !== undefined),
    [...tags],
    { timeout },
  );
}

export interface RawHttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  chunks: string[];
}

export function rawHttpGet(pathname: string): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: PORT, path: pathname, method: 'GET' },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            chunks: chunks.map((chunk) => chunk.toString('utf8')),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}
