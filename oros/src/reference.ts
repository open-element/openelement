import { escapeHtml as text, trustedHtml } from '@openelement/element/html';
import * as view from './renderer/reference-view.js';

interface Link {
  label: string;
  href: string;
}

export interface ApiExport {
  name: string;
  anchor: string;
  signature?: string;
  summary?: string;
  preview?: string;
  link?: Link;
  tags?: string;
  source?: { path: string; line: number };
  options?: readonly { name: string; type: string; required: boolean; description?: string }[];
}

export interface ApiPackage {
  id: string;
  name: string;
  subpaths: readonly { label: string; exports: readonly ApiExport[] }[];
}

interface ReferenceOptions {
  lang?: string;
  sourceLang?: string;
  requiredLabel?: string;
  optionalLabel?: string;
  sourceLabel?: string;
  optionsLabel?: string;
  unit?: string;
  regionLabel?: string;
  rootLabel?: string;
  fullReference?: (entry: string) => string;
  inline?: (text: string) => readonly (string | Link)[];
  /** Optional controls stay hidden until the host enhances the list. */
  controls?: {
    hintId: string;
    browse: string;
    more: string;
    top: string;
    hint: string;
    buttonClass?: string;
    hintClass?: string;
  };
}

export interface Diagnostic {
  code: string;
  message: string;
  messageLabel?: string;
  messageLang?: string;
  sourceLabel?: { lang: string; label: string };
  family?: string;
  nextStep: string;
  guide?: Link;
  checkId?: string;
  declaration?: Link & { code?: boolean };
  details?: {
    label: string;
    variants: string;
    lang?: string;
    locationsLabel: string;
    locations: readonly { path: string; line: number }[];
  };
}

interface DiagnosticOptions {
  heading?: { id: string; title: string; help: string };
  nextStepLabel?: string;
  checks?: { id: string; title: string };
  back?: Link;
}

function anchors() {
  const ids = new Set<string>();
  return (id: string) => {
    if (typeof id !== 'string' || !/^[\p{L}\p{N}_.:-]+$/u.test(id) || ids.has(id))
      throw Error(`Oros: invalid or duplicate reference anchor #${id}`);
    ids.add(id);
    return id;
  };
}

function checkedUrl(href: string) {
  if (
    typeof href !== 'string' ||
    !href ||
    !['http:', 'https:'].includes(new URL(href, 'https://example.org').protocol)
  )
    throw Error(`Oros: unsupported reference URL ${href}`);
  return href;
}

function link({ href, label, code }: Link & { code?: boolean }) {
  return view.ReferenceLink({ href: checkedUrl(href), label, code, classes: 'underline' });
}

function optionLine(
  options: NonNullable<ApiExport['options']>,
  {
    requiredLabel = 'required',
    optionalLabel = 'optional',
    lang: pageLang,
    sourceLang,
  }: ReferenceOptions,
) {
  return options
    .map(({ name, type, required, description = '' }) => {
      const marker = text(required ? requiredLabel : optionalLabel);
      const note =
        sourceLang && sourceLang !== pageLang
          ? view.OptionNote({ lang: sourceLang, description })
          : text(description);
      return `${text(name)}${required ? '' : '?'}: ${text(type)} (${marker})${description ? ' — ' + note : ''}`;
    })
    .join('; ');
}

export function renderApiReference(
  packages: readonly ApiPackage[],
  config: ReferenceOptions = {},
): string {
  const {
    inline,
    controls,
    unit = 'exports',
    regionLabel = 'export list',
    rootLabel = 'root export',
    sourceLabel = 'Source notes',
    optionsLabel = 'Options and source location',
    fullReference = (entry) => `Full reference (${entry})`,
  } = config;
  const anchor = anchors();
  const summary = (value: string) =>
    inline
      ? inline(value)
          .map((part) => (typeof part === 'string' ? text(part) : link(part)))
          .join('')
      : text(value);
  // Each re-export keeps its own searchable row and fragment, with one copy of identical notes.
  const documented = new Map<string, { id: string; pkg: string; entry: string }>();
  function row(
    pkg: string,
    entry: string,
    { anchor: id, preview, link: extra, tags, ...declaration }: ApiExport,
  ) {
    const { name, signature, source, options = [], summary: notes } = declaration;
    const brief = preview ?? notes;
    const hasNotes = notes && brief !== notes;
    const key = hasNotes || options.length ? JSON.stringify(declaration) : undefined;
    const first = key ? documented.get(key) : undefined;
    if (key && !first)
      documented.set(key, { id, pkg, entry: entry === 'root' ? rootLabel : entry });
    return view.ExportRow({
      id: anchor(id),
      name,
      tags,
      container: pkg + ' · ' + entry,
      summary:
        brief || extra
          ? trustedHtml(summary(brief ?? '') + (extra ? ' ' + link(extra) : ''))
          : undefined,
      signature: signature !== name ? signature : undefined,
      reference: first && '#' + first.id,
      referenceLabel:
        first && fullReference(first.pkg === pkg ? first.entry : first.pkg + ' · ' + first.entry),
      detail: key && (hasNotes ? sourceLabel : optionsLabel),
      sourceLang: config.sourceLang,
      notes: !first && hasNotes ? trustedHtml(summary(notes)) : undefined,
      options: !first && options.length ? trustedHtml(optionLine(options, config)) : undefined,
      location: source && source.path + ':' + source.line,
    });
  }
  return packages
    .map((pkg) => {
      const id = `ref-${pkg.id}`;
      const title = anchor(`${id}-title`);
      const list = anchor(`${id}-exports`);
      const rows = pkg.subpaths.flatMap(({ label, exports }) =>
        exports.map((item) => row(pkg.name, label, item)),
      );
      const split = pkg.name.indexOf('/') + 1;
      return view.PackageGroup({
        ...controls,
        name: pkg.name,
        title,
        list,
        prefix: split ? pkg.name.slice(0, split) : pkg.name,
        suffix: split ? pkg.name.slice(split) : '',
        count: rows.length + ' ' + unit,
        region: pkg.name + ' — ' + regionLabel,
        enabled: Boolean(controls),
        browseClass: 'ref-browse ' + (controls?.buttonClass ?? ''),
        moreClass: (controls?.buttonClass ?? '') + ' font-semibold',
        rows: trustedHtml(rows.join('')),
      });
    })
    .join('');
}

export function renderDiagnostics(
  records: readonly Diagnostic[],
  { heading, nextStepLabel = 'What to check', checks, back }: DiagnosticOptions = {},
): string {
  const anchor = anchors();
  const shared = new Map<string, { guide: Link; nextStep: string }>();
  const intro = heading
    ? [
        view.DiagnosticTitle({ id: anchor(heading.id), title: heading.title }),
        view.DiagnosticHelp(heading),
      ].join('')
    : '';
  const rows = records
    .map((record) => {
      const { code, checkId, guide, nextStep, declaration, details, sourceLabel } = record;
      if (checkId) {
        const first = shared.get(checkId);
        if (
          !guide ||
          (first &&
            (first.nextStep !== nextStep ||
              first.guide.label !== guide.label ||
              first.guide.href !== guide.href))
        )
          throw Error(`Oros: missing or conflicting guidance for #${checkId}`);
        shared.set(checkId, { guide, nextStep });
      }
      return view.DiagnosticRow({
        ...record,
        code: anchor(code),
        href: '#' + code,
        sourceLang: sourceLabel?.lang,
        sourceLabel: sourceLabel?.label,
        message:
          sourceLabel && record.message && !record.messageLabel
            ? ' ' + record.message
            : record.message,
        check: checkId && '#' + checkId,
        guideLabel: guide?.label,
        guideHref: guide && checkedUrl(guide.href),
        nextStepLabel,
        detail: details?.label,
        lang: details?.lang,
        variants: details?.variants,
        locationsLabel: details?.locationsLabel,
        sites:
          details &&
          Array.from(
            Map.groupBy(details.locations, (site) => site.path),
            ([path, lines]) => path + ':' + lines.map((site) => site.line).join(', '),
          ).join('\n'),
        declarationLabel: declaration?.label,
        declarationHref: declaration && checkedUrl(declaration.href),
        declarationCode: declaration?.code,
      });
    })
    .join('');
  const footer = back
    ? view.DiagnosticBack({ href: checkedUrl(back.href), label: back.label })
    : '';
  if (!shared.size) return intro + rows + footer;
  return (
    intro +
    rows +
    footer +
    view.DiagnosticChecks({
      id: anchor(checks?.id ?? 'common-checks'),
      title: checks?.title ?? 'Common checks',
      items: Array.from(shared, ([key, { guide, nextStep }]) => ({
        id: anchor(key),
        label: guide.label,
        nextStep,
        href: checkedUrl(guide.href),
      })),
    })
  );
}
