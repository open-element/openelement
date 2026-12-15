import { escapeHtml as text, escapeAttr as attr } from '@openelement/element/html';

function anchors() {
  const ids = new Set();
  return (id) => {
    if (typeof id !== 'string' || !/^[\p{L}\p{N}_.:-]+$/u.test(id) || ids.has(id))
      throw Error(`Oros: invalid or duplicate reference anchor #${id}`);
    ids.add(id);
    return id;
  };
}

function link({ href, label, code }, classes = '') {
  if (
    typeof href !== 'string' ||
    !href ||
    !['http:', 'https:'].includes(new URL(href, 'https://example.org').protocol)
  )
    throw Error(`Oros: unsupported reference URL ${href}`);
  const title = code ? `<code>${text(label)}</code>` : text(label);
  return `<a${classes ? ` class="${classes}"` : ''} href="${attr(href)}">${title}</a>`;
}

const lang = (language) => (language ? ` lang="${attr(language)}"` : '');

function optionLine(
  options,
  { requiredLabel = 'required', optionalLabel = 'optional', lang: pageLang, sourceLang },
) {
  return options
    .map(({ name, type, required, description }) => {
      const marker = text(required ? requiredLabel : optionalLabel);
      const note =
        sourceLang && sourceLang !== pageLang
          ? `<span${lang(sourceLang)}>${text(description)}</span>`
          : text(description);
      return `${text(name)}${required ? '' : '?'}: ${text(type)} (${marker})${description ? ' — ' + note : ''}`;
    })
    .join('; ');
}

function controlsFor(id, controls) {
  if (!controls) return ['', ''];
  const { browse, more, top, hint, buttonClass, hintClass } = controls;
  const button = `type="button" aria-controls="${id}-exports"`;
  return [
    `<button ${button} class="ref-browse ${attr(buttonClass)}" data-ref-browse aria-describedby="${id}-title" aria-pressed="false" hidden>${text(browse)}</button>`,
    `<div class="border-t border-border bg-muted" data-ref-controls hidden>` +
      `<button ${button} class="${attr(buttonClass)} font-semibold" data-ref-continue data-ref-more="${attr(more)}" data-ref-top="${attr(top)}">${text(more)}</button>` +
      `<p class="${attr(hintClass)}"><span>${text(hint)}</span><span data-ref-position></span></p></div>`,
  ];
}

export function renderApiReference(packages, config = {}) {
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
  const summary = (value) =>
    inline
      ? inline(value)
          .map((part) => (typeof part === 'string' ? text(part) : link(part, 'underline')))
          .join('')
      : text(value);
  // Each re-export keeps its own searchable row and fragment, with one copy of identical notes.
  const documented = new Map();
  function row(pkg, entry, { anchor: id, preview, link: extra, tags, ...declaration }) {
    const { name, signature, source, options = [], summary: notes } = declaration;
    const brief = preview ?? notes;
    const location = source
      ? `<span class="ref-source">${text(source.path)}:${text(String(source.line))}</span>`
      : '';
    const hasNotes = notes && brief !== notes;
    let details = location;
    if (hasNotes || options.length) {
      const key = JSON.stringify(declaration);
      const first = documented.get(key);
      if (first) {
        const label = fullReference(
          first.pkg === pkg ? first.entry : `${first.pkg} · ${first.entry}`,
        );
        details = `<a class="ref-detail-toggle inline-flex items-center underline" href="#${first.id}" data-pagefind-ignore>${text(label)}</a>`;
      } else {
        documented.set(key, { id, pkg, entry: entry === 'root' ? rootLabel : entry });
        details =
          `<details class="ref-detail"><summary class="ref-detail-toggle" data-pagefind-ignore>${text(hasNotes ? sourceLabel : optionsLabel)}</summary>` +
          (hasNotes
            ? `<p class="ref-summary"${lang(config.sourceLang)}>${summary(notes)}</p>`
            : '') +
          (options.length ? `<p class="ref-options">${optionLine(options, config)}</p>` : '') +
          location +
          '</details>';
      }
    }
    return (
      `<li class="ref-row" id="${anchor(id)}" tabindex="-1"><div><span class="ref-name">${text(name)}</span>` +
      (tags ? `<span class="ref-tags">${text(tags)}</span>` : '') +
      `</div><span class="ref-container">${text(pkg)} · ${text(entry)}</span>` +
      (brief || extra
        ? `<p class="ref-summary">${summary(brief ?? '')}${extra ? ' ' + link(extra, 'underline') : ''}</p>`
        : '') +
      (signature && signature !== name
        ? `<pre class="ref-sig" tabindex="-1"><code>${text(signature)}</code></pre>`
        : '') +
      details +
      '</li>'
    );
  }
  return packages
    .map((pkg) => {
      const id = `ref-${pkg.id}`;
      const title = anchor(`${id}-title`);
      const list = anchor(`${id}-exports`);
      const rows = pkg.subpaths.flatMap(({ label, exports }) =>
        exports.map((item) => row(pkg.name, label, item)),
      );
      const [browse, footer] = controlsFor(id, controls);
      return (
        `<section class="ref-group" aria-labelledby="${title}" data-ref-package="${attr(pkg.name)}">` +
        `<div class="ref-group-head"><h3 class="ref-group-title" id="${title}">${text(pkg.name).replace('/', '/<wbr>')}</h3>` +
        `<span class="ref-group-count">${rows.length} ${text(unit)}</span></div>${browse}` +
        `<div id="${list}" class="ref-group-scroll" role="region" tabindex="0" aria-label="${attr(pkg.name)} — ${attr(regionLabel)}"${controls ? ` aria-describedby="${attr(controls.hintId)}"` : ''}>` +
        `<ul role="list" class="ref-list">${rows.join('')}</ul></div>${footer}</section>`
      );
    })
    .join('');
}

function detail({ label, variants, lang: language, locationsLabel, locations }) {
  const sites = Array.from(
    Map.groupBy(locations, (site) => site.path),
    ([path, lines]) => `${path}:${lines.map((site) => site.line).join(', ')}`,
  ).join('\n');
  return (
    `<details><summary>${text(label)}</summary><p${lang(language)}>${text(variants)}</p>` +
    `<dl><dt>${text(locationsLabel)}</dt><dd>${text(sites)}</dd></dl></details>`
  );
}

function meaning({ message, messageLabel, messageLang, sourceLabel }) {
  const label = sourceLabel ? `<b${lang(sourceLabel.lang)}>${text(sourceLabel.label)}</b> ` : '';
  return messageLabel
    ? `<dl><dt>${text(messageLabel)}</dt><dd${lang(messageLang)}>${text(message)}</dd></dl>`
    : message
      ? `<p${lang(messageLang)}>${label}${text(message)}</p>`
      : '';
}

export function renderDiagnostics(
  records,
  { heading, nextStepLabel = 'What to check', checks, back } = {},
) {
  const anchor = anchors();
  const shared = new Map();
  const intro = heading
    ? `<h2 id="${anchor(heading.id)}" class="m-0 text-2xl font-bold">${text(heading.title)}</h2>` +
      `<p class="mt-2 mb-4 max-w-[68ch] text-sm text-muted-foreground">${text(heading.help)}</p>`
    : '';
  function recovery({ checkId, guide, nextStep }) {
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
    return checkId
      ? link({ href: '#' + checkId, label: guide.label })
      : `<dl><dt>${text(nextStepLabel)}</dt><dd><p>${text(nextStep)}</p>${guide ? link(guide) : ''}</dd></dl>`;
  }
  const rows = records
    .map((record) => {
      const { code, family, details, declaration } = record;
      return (
        `<article tabindex="-1" id="${anchor(code)}"><h3>${link({ href: '#' + code, label: code })}</h3>` +
        (family === undefined ? '' : `<p class="error-family">${text(family)}</p>`) +
        meaning(record) +
        recovery(record) +
        (details ? detail(details) : '') +
        (declaration ? link(declaration) : '') +
        '</article>'
      );
    })
    .join('');
  const classes = 'text-primary underline underline-offset-4';
  const footer = back ? `<p class="mt-4 text-sm">${link(back, classes)}</p>` : '';
  if (!shared.size) return intro + rows + footer;
  const id = anchor(checks?.id ?? 'common-checks');
  const items = Array.from(
    shared,
    ([key, { guide, nextStep }]) =>
      `<div id="${anchor(key)}" tabindex="-1" class="mt-4 scroll-mt-[calc(var(--nav-height)+1rem)]">` +
      `<dt class="font-semibold">${text(guide.label)}</dt>` +
      `<dd class="max-w-[68ch] text-muted-foreground"><p>${text(nextStep)}</p>${link(guide, classes)}</dd></div>`,
  );
  return (
    intro +
    rows +
    footer +
    `<section aria-labelledby="${id}" class="mt-8">` +
    `<h3 id="${id}" class="text-xl font-bold">${text(checks?.title ?? 'Common checks')}</h3>` +
    `<dl class="text-sm">${items.join('')}</dl></section>`
  );
}
