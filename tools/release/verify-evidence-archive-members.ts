/**
 * Untrusted-archive handling: the report/runner types, the archive bounds, the constrained tar listing parser and validator (absolute paths, `..`, links, devices, sizes, counts), and the size-capped archive download.
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import type { JfbRecompute } from './verify-evidence-archive-measurements.ts';

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface VerifyReport {
  archive: string;
  sha256: string;
  bytes: number;
  members: number;
  manifestEntries: number;
  checks: Check[];
  failures: string[];
  summary: JfbRecompute | null;
}

interface RunnerResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** A command runner injected by tests; the default spawns a real process. */
export type Runner = (
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
) => Promise<RunnerResult>;
export const defaultRunner: Runner = async (cmd, args, options = {}) =>
  await new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd: options.cwd, env: options.env ?? process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code: code ?? -1, stdout, stderr }));
  });

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
}

// ── Untrusted archive admission ────────────────────────────────────────────
//
// The archive comes from a URL or a download directory, so it is untrusted
// input. The pinned digest is checked first, but a verification path must not
// turn "the bytes hash to the pinned digest" into "the bytes are safe to
// unpack": the tracked README is also just a file, and an archive whose digest
// is accepted from `--url` has no trusted anchor at all. Both the transfer and
// the member list are therefore bounded independently of the digest check.

/** Caps applied to the downloaded archive and to every archive member. */
export interface EvidenceLimits {
  /** Largest accepted download, declared or streamed. */
  maxDownloadBytes: number;
  /** Largest accepted member count. */
  maxMembers: number;
  /** Largest accepted single expanded member. */
  maxMemberBytes: number;
  /** Largest accepted expanded total across all members. */
  maxExpandedBytes: number;
}

/**
 * Defaults sized for the alpha15 package (223,543 bytes compressed, 1,048
 * members, 5,071,290 expanded bytes) with two orders of magnitude of headroom,
 * still small enough that a hostile member list cannot exhaust the machine.
 */
export const EVIDENCE_LIMITS: EvidenceLimits = {
  maxDownloadBytes: 64 * 1024 * 1024,
  maxMembers: 10_000,
  maxMemberBytes: 64 * 1024 * 1024,
  maxExpandedBytes: 256 * 1024 * 1024,
};

/** Download attempts for transport errors and 5xx (the old `curl --retry 2`). */
const FETCH_ATTEMPTS = 3;

/** Tar member kinds the listing parser can name; only file/directory pass. */
export type ArchiveMemberKind =
  | 'file'
  | 'directory'
  | 'symlink'
  | 'hardlink'
  | 'char-device'
  | 'block-device'
  | 'fifo'
  | 'socket'
  | 'unknown';

/** One member as printed by `tar -tv` (regular listing rows only). */
export interface ArchiveMember {
  name: string;
  kind: ArchiveMemberKind;
  size: number;
}

const MEMBER_KINDS: Record<string, ArchiveMemberKind> = {
  '-': 'file',
  d: 'directory',
  l: 'symlink',
  h: 'hardlink',
  c: 'char-device',
  b: 'block-device',
  p: 'fifo',
  s: 'socket',
};

/**
 * A `tar -tv` row. Handles both listing dialects the verifier can meet:
 * GNU tar (`-rw-r--r-- owner/group 5 2026-10-19 16:47 name`) and bsdtar
 * (`-rw-r--r-- 0 owner group 5 Oct 19 15:03 name`, with a year for old
 * members). The name is whatever follows the date, so spaces inside a member
 * name survive; the size column is the token immediately before the date.
 * A device row prints its major/minor pair (`0,0`) where a file prints bytes;
 * the pair is normalised to 0 (the member kind is refused before the size
 * rules apply).
 */
const VERBOSE_MEMBER_ROW =
  /^([-dlhcbps])(?:\S{9})\s+(?:\d+\s+)?.*?\s(\d+(?:,\s*\d+)?)\s+(?:\d{4}-\d{2}-\d{2} \d{2}:\d{2}|[A-Z][a-z]{2}\s+\d{1,2}\s+(?:\d{1,2}:\d{2}|\d{4}))\s(.+)$/;

/**
 * Parse a `tar -tv` listing into members. A row that does not match the known
 * dialects is an explicit failure: silently skipping a row would let an
 * unparsed member through to extraction.
 */
export function parseTarVerboseListing(listing: string): ArchiveMember[] {
  const members: ArchiveMember[] = [];
  for (const line of listing.split('\n')) {
    if (line.trim().length === 0) continue;
    const match = VERBOSE_MEMBER_ROW.exec(line);
    if (!match) {
      throw new Error(
        `archive listing row is not a recognised tar -tv entry: ${JSON.stringify(line.slice(0, 200))}`,
      );
    }
    const kind = MEMBER_KINDS[match[1]!];
    const size = match[2]!.includes(',') ? 0 : Number(match[2]);
    if (!kind || !Number.isSafeInteger(size) || size < 0) {
      throw new Error(`archive listing row has an unusable type/size: ${JSON.stringify(line)}`);
    }
    // A symlink or hardlink row carries the target after " -> " / " link to ";
    // the member name is the part before it (the type is refused anyway).
    const rawName = match[3]!;
    const name =
      kind === 'symlink'
        ? rawName.replace(/ -> .*$/, '')
        : kind === 'hardlink'
          ? rawName.replace(/ link to .*$/, '')
          : rawName;
    members.push({ name, kind, size });
  }
  return members;
}

/** Why a member name is unsafe to extract, or null when it is a plain path. */
export function unsafeMemberName(name: string): string | null {
  if (name.length === 0) return 'has an empty name';
  if (name.includes('\0')) return 'contains a NUL byte';
  if (name.startsWith('/')) return 'is an absolute path';
  if (name.startsWith('\\')) return 'is an absolute path';
  if (/^[A-Za-z]:[\\/]/.test(name)) return 'is an absolute Windows path';
  if (name.split(/[\\/]/).includes('..')) return 'escapes the extraction root via ".."';
  return null;
}

export interface ValidatedMembers {
  members: ArchiveMember[];
  expandedBytes: number;
}

/**
 * Resolve a `SHA256SUMS` entry against the unpacked root. The manifest is
 * archive content too: an entry that leaves the unpack root would make the
 * verifier hash a file it never admitted, so the same name rules apply.
 */
export function manifestEntryPath(unpackRoot: string, entryPath: string): string {
  const relative = entryPath.replace(/^\.\//, '');
  const unsafe = unsafeMemberName(relative);
  if (unsafe) {
    throw new Error(`SHA256SUMS entry ${JSON.stringify(entryPath)} ${unsafe}`);
  }
  return join(unpackRoot, relative);
}

/**
 * Refuse an archive member list that is unsafe to extract or too large.
 * Throws with the offending member named — a verification run that cannot
 * bound the unpack is a failure, not a skipped check.
 */
export function validateArchiveMembers(
  members: readonly ArchiveMember[],
  limits: EvidenceLimits = EVIDENCE_LIMITS,
): ValidatedMembers {
  if (members.length === 0) {
    throw new Error('archive contains no members — nothing can be verified');
  }
  if (members.length > limits.maxMembers) {
    throw new Error(
      `archive has ${members.length} members; the accepted maximum is ${limits.maxMembers}`,
    );
  }
  let expandedBytes = 0;
  for (const member of members) {
    const badName = unsafeMemberName(member.name);
    if (badName) {
      throw new Error(`archive member ${JSON.stringify(member.name)} ${badName}`);
    }
    if (member.kind !== 'file' && member.kind !== 'directory') {
      throw new Error(
        `archive member ${JSON.stringify(member.name)} is a ${member.kind}; only regular files and directories are accepted`,
      );
    }
    if (member.size > limits.maxMemberBytes) {
      throw new Error(
        `archive member ${JSON.stringify(member.name)} expands to ${member.size} bytes; the accepted maximum is ${limits.maxMemberBytes}`,
      );
    }
    expandedBytes += member.size;
    if (expandedBytes > limits.maxExpandedBytes) {
      throw new Error(
        `archive expands to more than ${limits.maxExpandedBytes} bytes (member ${JSON.stringify(member.name)} crosses the limit)`,
      );
    }
  }
  return { members: [...members], expandedBytes };
}

/** List the archive's members via `tar -tv` (LC_ALL=C keeps the date format). */
export async function readArchiveMembers(
  archivePath: string,
  run: Runner = defaultRunner,
): Promise<ArchiveMember[]> {
  const listing = await run('tar', ['-tvf', archivePath], {
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
  });
  if (listing.code !== 0) {
    throw new Error(`tar -tvf failed (${listing.code}): ${listing.stderr.trim()}`);
  }
  return parseTarVerboseListing(listing.stdout);
}

/**
 * Validate a declared Content-Length before any byte is written. A missing
 * header is allowed (the stream cap still applies); a malformed one is not.
 */
export function checkContentLength(header: string | null, maxBytes: number): number | null {
  if (header === null || header.trim().length === 0) return null;
  const value = header.trim();
  if (!/^\d+$/.test(value)) {
    throw new Error(`download refused: invalid Content-Length ${JSON.stringify(header)}`);
  }
  const declared = Number(value);
  if (!Number.isSafeInteger(declared)) {
    throw new Error(`download refused: unusable Content-Length ${JSON.stringify(header)}`);
  }
  if (declared > maxBytes) {
    throw new Error(
      `download refused: declared Content-Length ${declared} exceeds the ${maxBytes} byte limit`,
    );
  }
  return declared;
}

/** The subset of `fetch` the verifier needs; injectable so tests stay offline. */
export type FetchLike = (input: string) => Promise<Response>;

/**
 * Download `url` to `target` under a hard byte cap. The cap is enforced twice:
 * against the declared Content-Length (fail before any byte is written) and
 * against every streamed chunk (a chunked or lying response cannot exceed it).
 * The partial file is removed on every failure path.
 */
export async function downloadArchive(
  url: string,
  target: string,
  limits: EvidenceLimits = EVIDENCE_LIMITS,
  fetchImpl: FetchLike = fetch,
): Promise<{ bytes: number }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`download refused: not a valid URL: ${url}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`download refused: ${parsed.protocol} is not an http(s) URL (${url})`);
  }
  let response: Response | null = null;
  let lastError = '';
  // Same retry budget the previous curl invocation carried (`--retry 2`):
  // transport errors and 5xx are retried, a <=4xx answer is final.
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt += 1) {
    try {
      const candidate = await fetchImpl(url);
      if (candidate.status >= 500) {
        lastError = `HTTP ${candidate.status}${candidate.statusText ? ` ${candidate.statusText}` : ''}`;
        continue;
      }
      response = candidate;
      break;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  if (!response) {
    throw new Error(`fetch failed for ${url}: ${lastError || 'no response'}`);
  }
  if (!response.ok) {
    throw new Error(
      `fetch failed for ${url}: HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`,
    );
  }
  const declared = checkContentLength(
    response.headers.get('content-length'),
    limits.maxDownloadBytes,
  );
  if (!response.body) {
    throw new Error(`fetch failed for ${url}: the response carries no body`);
  }
  await mkdir(dirname(target), { recursive: true });
  const handle = await open(target, 'w');
  let bytes = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > limits.maxDownloadBytes) {
        throw new Error(
          `download refused: streamed bytes exceed the ${limits.maxDownloadBytes} byte limit`,
        );
      }
      await handle.write(buffer);
    }
  } catch (error) {
    await handle.close();
    await rm(target, { force: true });
    throw new Error(
      `fetch failed for ${url}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  await handle.close();
  if (declared !== null && bytes !== declared) {
    await rm(target, { force: true });
    throw new Error(
      `fetch failed for ${url}: streamed ${bytes} bytes but Content-Length declared ${declared}`,
    );
  }
  return { bytes };
}
