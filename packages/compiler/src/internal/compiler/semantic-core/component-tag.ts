/**
 * ADR-0207 §5 — deterministic short tags for in-app live components.
 *
 * A zero-sidecar live component's tag is derived from its module name:
 * kebab-case, with the canonical `oe-` prefix only when the kebab form has no
 * hyphen (or does not start with a letter). Already-hyphenated names keep the
 * collision-free short form (`my-counter.tsx` → `my-counter`; `counter.tsx` →
 * `oe-counter`).
 *
 * Cross-directory collisions fail closed: two files deriving the same tag are
 * reported with `code`, `loc`, `reason` and `fix` naming both files instead of
 * silently overwriting the earlier registration.
 */
import ts from 'typescript';
import { diagnosticAt, type CompilerDiagnostic } from './diagnostics/index.ts';
import { emptySpan } from './scope-resolution-contract.ts';

/** Stable diagnostic code for deterministic tag collisions. */
export const COMPONENT_TAG_DIAGNOSTIC = {
  TAG_COLLISION: 'OEC9056',
} as const;

/** Strip a source extension, query and hash from a module path. */
function moduleStem(filePath: string): string {
  const clean = filePath.split(/[?#]/, 1)[0]!.replace(/\\/g, '/');
  const base = clean.slice(clean.lastIndexOf('/') + 1);
  return base.replace(/\.(?:tsx?|jsx?|mjs|mdx)$/i, '');
}

function trimHyphens(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 45) start += 1;
  while (end > start && value.charCodeAt(end - 1) === 45) end -= 1;
  return value.slice(start, end);
}

/**
 * Convert an arbitrary module/component name into a valid custom-element tag.
 * Pure and deterministic: no filesystem, no environment, no registry.
 */
export function kebabCaseComponentName(name: string): string {
  const stem = moduleStem(name);
  const hyphenated = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .toLowerCase();
  return trimHyphens(hyphenated);
}

/**
 * Derive the deterministic short tag for one in-app live component module.
 *
 * Examples: `my-counter.tsx` → `my-counter`, `Counter.tsx` → `oe-counter`,
 * `app/components/counter.tsx` → `oe-counter`, `123-card.tsx` → `oe-123-card`.
 */
export function deriveDeterministicTag(filePathOrName: string): string {
  const cleanPath = filePathOrName.split(/[?#]/, 1)[0]!.replace(/\\/g, '/');
  let stem = moduleStem(cleanPath);
  // `foo/index.tsx` is the directory's component; use the directory name so
  // `foo/index.tsx` does not collide globally as `oe-index`.
  if (stem.toLowerCase() === 'index') {
    const segments = cleanPath.split('/').filter(Boolean);
    const parent = segments.length >= 2 ? segments[segments.length - 2] : '';
    if (parent !== '') stem = parent;
  }
  let kebab = kebabCaseComponentName(stem);
  if (kebab === '') kebab = 'component';
  if (!/^[a-z]/.test(kebab)) return `oe-${kebab}`;
  return kebab.includes('-') ? kebab : `oe-${kebab}`;
}

/** Public alias for {@link deriveDeterministicTag}. */
export function deriveComponentTag(filePathOrName: string): string {
  return deriveDeterministicTag(filePathOrName);
}

/** Legacy path-derived tag (kept for the Beta 4 sidecar compatibility window). */
export function legacyPathTagName(filePath: string): string {
  if (!filePath) return '';
  const withoutPrefix = filePath.replace(/^(\.\/|\/)/, '');
  const withoutExt = withoutPrefix.replace(/\.(?:tsx?|jsx?|mjs|mdx)$/i, '');
  const tagName = trimHyphens(withoutExt.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (!tagName) return '';
  const startsWithLetter = /^[a-z]/.test(tagName);
  const withPrefix = startsWithLetter ? tagName : `el-${tagName}`;
  return withPrefix.includes('-') ? withPrefix : `${withPrefix}-page`;
}

/** One file claiming a deterministic tag. */
export interface TagClaim {
  readonly tag: string;
  /** The module file path as authored / project-relative. */
  readonly file: string;
  /** Optional authored location (defaults to file line 1 column 1). */
  readonly loc?: { readonly file: string; readonly line: number; readonly column: number };
}

export interface TagCollision {
  readonly tag: string;
  readonly first: TagClaim;
  readonly second: TagClaim;
}

/** Find every pair of files claiming one deterministic tag. */
export function findTagCollisions(claims: readonly TagClaim[]): TagCollision[] {
  const byTag = new Map<string, TagClaim>();
  const collisions: TagCollision[] = [];
  for (const claim of claims) {
    const existing = byTag.get(claim.tag);
    if (existing !== undefined && existing.file !== claim.file) {
      collisions.push({ tag: claim.tag, first: existing, second: claim });
      continue;
    }
    if (existing === undefined) byTag.set(claim.tag, claim);
  }
  return collisions;
}

/** Build the structured `openelement.diagnostics/1` diagnostic for one collision. */
export function tagCollisionDiagnostic(
  collision: TagCollision,
  sourceFile?: ts.SourceFile,
): CompilerDiagnostic {
  const { tag, first, second } = collision;
  const reason =
    `deterministic tag "${tag}" is claimed by both "${first.file}" and "${second.file}" ` +
    '(in-app live components derive short tags from their module names, so two files in ' +
    'different directories can collide)';
  const fix =
    `rename one module file so it derives a distinct tag, or declare an explicit ` +
    `openElement.tag / defineElement({ tag }) for one component (collision between ` +
    `"${first.file}" and "${second.file}")`;
  const loc = second.loc ?? { file: second.file, line: 1, column: 1 };
  const message = `${reason}; fix: ${fix}`;
  if (sourceFile !== undefined) {
    const base = diagnosticAt(
      sourceFile,
      sourceFile,
      COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION,
      message,
    );
    return {
      ...base,
      code: COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION,
      file: loc.file,
      line: loc.line,
      character: loc.column,
      reason,
      fix,
      loc,
    };
  }
  const span = emptySpan(loc.file);
  return {
    code: COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION,
    severity: 'error',
    message,
    file: loc.file,
    line: loc.line,
    character: loc.column,
    start: span.start,
    end: span.end,
    reason,
    fix,
    loc,
  };
}
