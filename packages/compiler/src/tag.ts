import type { CompilerDiagnostic } from '@openelement/protocol/errors';
export interface TagClaim {
  readonly tag: string;
  readonly file: string;
}
function trimHyphens(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 45) start++;
  while (end > start && value.charCodeAt(end - 1) === 45) end--;
  return value.slice(start, end);
}
export function kebabCaseComponentName(name: string): string {
  const out: string[] = [];
  let previousHyphen = false;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    const prev = i > 0 ? name.charCodeAt(i - 1) : 0;
    const next = i + 1 < name.length ? name.charCodeAt(i + 1) : 0;
    if (code >= 65 && code <= 90) {
      const boundary =
        out.length > 0 &&
        !previousHyphen &&
        ((prev >= 97 && prev <= 122) ||
          (prev >= 48 && prev <= 57) ||
          (prev >= 65 && prev <= 90 && next >= 97 && next <= 122));
      if (boundary) {
        out.push('-');
        previousHyphen = true;
      }
      out.push(String.fromCharCode(code + 32));
      previousHyphen = false;
    } else if (code === 45 || code === 95 || code === 32 || code === 46) {
      if (!previousHyphen && out.length > 0) {
        out.push('-');
        previousHyphen = true;
      }
    } else if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
      out.push(name[i] ?? '');
      previousHyphen = false;
    }
  }
  return trimHyphens(out.join(''));
}
function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return fileName;
  const ext = fileName.slice(dot).toLowerCase();
  return ext === '.tsx' || ext === '.jsx' || ext === '.ts' || ext === '.js'
    ? fileName.slice(0, dot)
    : fileName;
}
export function deriveComponentTag(filePathOrName: string): string {
  const segments = filePathOrName.replace(/\\/g, '/').split('/').filter(Boolean);
  let base = stripExtension(segments[segments.length - 1] ?? '');
  if (base.toLowerCase() === 'index' && segments.length >= 2)
    base = segments[segments.length - 2] ?? base;
  const kebab = trimHyphens(kebabCaseComponentName(base)) || 'component';
  const first = kebab.charCodeAt(0);
  const valid = first >= 97 && first <= 122 && kebab.includes('-');
  return valid ? kebab : `oe-${kebab}`;
}
export function detectTagCollisions(claims: readonly TagClaim[]): CompilerDiagnostic[] {
  const firstByTag = new Map<string, TagClaim>();
  const diagnostics: CompilerDiagnostic[] = [];
  for (const claim of claims) {
    const existing = firstByTag.get(claim.tag);
    if (!existing) {
      firstByTag.set(claim.tag, claim);
      continue;
    }
    diagnostics.push({
      code: 'OEC9056',
      message: `Custom element tag "${claim.tag}" is claimed by both "${existing.file}" and "${claim.file}".`,
      severity: 'error',
      loc: { file: claim.file, line: 1, column: 1 },
      reason:
        'Two modules derive or declare the same custom-element tag, so registration order would be nondeterministic.',
      fix: 'Rename one component or set an explicit distinct tag override.',
    });
  }
  return diagnostics;
}
