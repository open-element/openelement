/**
 * Fail-closed validation for the `openElement({ ... })` options surface.
 *
 * The accepted key sets and value shapes live in `config-schema.ts`; this
 * module is the one validator that reads them. It throws
 * {@linkcode OpenElementError} with `CONFIG_UNKNOWN_KEY` / `CONFIG_INVALID`, so
 * a malformed option never reaches the resolver as a silently-ignored key.
 * It imports no host APIs.
 */

import type { OpenElementError } from '@openelement/protocol/errors';
import { buildError } from './error-codes.ts';
import {
  OPEN_ELEMENT_BUILD_KEYS,
  OPEN_ELEMENT_BUDGETS_KEYS,
  OPEN_ELEMENT_CSP_KEYS,
  OPEN_ELEMENT_CRITICAL_ASSETS_KEYS,
  OPEN_ELEMENT_CSRF_KEYS,
  OPEN_ELEMENT_DIRS_KEYS,
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_HEAD_SCRIPT_KEYS,
  OPEN_ELEMENT_HEAD_STRING_KEYS,
  OPEN_ELEMENT_HTML_KEYS,
  OPEN_ELEMENT_I18N_KEYS,
  OPEN_ELEMENT_ISLAND_KEYS,
  OPEN_ELEMENT_LAYOUT_KEYS,
  OPEN_ELEMENT_MIDDLEWARE_KEYS,
  OPEN_ELEMENT_OPTION_KEYS,
  OPEN_ELEMENT_SPECULATION_KEYS,
  OPEN_ELEMENT_SSG_KEYS,
  OPEN_ELEMENT_STYLES_KEYS,
  OPEN_ELEMENT_TAILWIND_KEYS,
} from '../config-schema.ts';

export function configError(message: string, code: string): OpenElementError {
  return buildError(code, `[openElement] ${message}`);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownKeyError(
  key: string,
  owner: string,
  accepted: readonly string[],
): OpenElementError {
  return configError(
    `Unknown ${owner} key "${key}" in openElement() options (OEC config schema). ` +
      `Accepted keys: ${accepted.join(
        ', ',
      )}. Remove the key or move the option to a supported one.`,
    'CONFIG_UNKNOWN_KEY',
  );
}

function typeError(key: string, expected: string, actual: unknown): OpenElementError {
  const seen = actual === null ? 'null' : Array.isArray(actual) ? 'array' : typeof actual;
  return configError(
    `openElement() option "${key}" must be ${expected}; got ${seen}.`,
    'CONFIG_INVALID',
  );
}

function assertKnownKeys(
  value: Record<string, unknown>,
  owner: string,
  accepted: readonly string[],
): void {
  for (const key of Object.keys(value)) {
    if (!accepted.includes(key)) throw unknownKeyError(key, owner, accepted);
  }
}

function assertStringKey(key: string, value: unknown): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw typeError(key, 'a non-empty string', value);
  }
}

function assertBooleanKey(key: string, value: unknown): void {
  if (typeof value !== 'boolean') throw typeError(key, 'a boolean', value);
}

function assertStringArray(key: string, value: unknown): void {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw typeError(key, 'an array of strings', value);
  }
}

function assertFiniteNumber(key: string, value: unknown): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw typeError(key, 'a finite number', value);
  }
}

/**
 * Validate the `openElement({ ... })` options object. Throws
 * {@linkcode OpenElementError} with `CONFIG_UNKNOWN_KEY` / `CONFIG_INVALID`;
 * returns nothing, so validation can never be skipped by ignoring a return
 * value.
 */
export function assertValidOpenElementOptions(value: unknown): void {
  if (!isPlainObject(value)) {
    throw configError(
      `openElement() options must be an object; got ${
        value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value
      }.`,
      'CONFIG_INVALID',
    );
  }
  assertKnownKeys(value, 'top-level', OPEN_ELEMENT_OPTION_KEYS);

  const {
    renderer,
    dirs,
    routesDir,
    islandsDir,
    componentsDir,
    layout,
    layouts,
    packageIslands,
    head,
    styles,
    i18n,
    viewTransition,
    tailwind,
    speculation,
    build,
    middleware,
    csrf,
    ssg,
    adapters,
    criticalAssets,
    island,
    ssr,
    budgets,
    ledger,
    html,
  } = value;

  // 'lit' stays a recognized value so a retired config gets an explicit
  // migration error instead of silently selecting the native renderer
  // (ADR-0152, 2026-11-08 owner ruling). No adapter or migration period exists.
  if (renderer === 'lit') {
    throw configError(
      `openElement() option "renderer" value 'lit' is retired: the ` +
        'first-party Lit renderer was removed because a Web Component host cannot ' +
        'carry the full-stack rendering scope. Use the compiled native renderer ' +
        "(omit 'renderer'). No compatibility adapter is provided.",
      'CONFIG_INVALID',
    );
  }
  if (renderer !== undefined && renderer !== 'native') {
    throw typeError('renderer', `'native'`, renderer);
  }

  if (dirs !== undefined) {
    if (!isPlainObject(dirs)) throw typeError('dirs', 'an object', dirs);
    assertKnownKeys(dirs, 'dirs', OPEN_ELEMENT_DIRS_KEYS);
    for (const key of OPEN_ELEMENT_DIRS_KEYS) {
      if (dirs[key] !== undefined) assertStringKey(`dirs.${key}`, dirs[key]);
    }
  }
  if (routesDir !== undefined) assertStringKey('routesDir', routesDir);
  if (islandsDir !== undefined) assertStringKey('islandsDir', islandsDir);
  if (componentsDir !== undefined) assertStringKey('componentsDir', componentsDir);

  if (layout !== undefined && layout !== false && layout !== 'default') {
    if (!isPlainObject(layout)) {
      throw typeError('layout', "false, 'default', or an object", layout);
    }
    assertKnownKeys(layout, 'layout', OPEN_ELEMENT_LAYOUT_KEYS);
    assertStringKey('layout.import', layout.import);
    if (layout.props !== undefined && !isPlainObject(layout.props)) {
      throw typeError('layout.props', 'an object', layout.props);
    }
    if (layout.tagName !== undefined) assertStringKey('layout.tagName', layout.tagName);
  }

  if (layouts !== undefined) {
    if (!isPlainObject(layouts)) throw typeError('layouts', 'an object', layouts);
    for (const [name, entry] of Object.entries(layouts)) {
      if (entry === undefined || entry === false || entry === 'default') continue;
      if (!isPlainObject(entry)) {
        throw typeError(`layouts.${name}`, "false, 'default', or an object", entry);
      }
      assertKnownKeys(entry, `layouts.${name}`, ['tagName', 'import', 'props']);
      assertStringKey(`layouts.${name}.tagName`, entry.tagName);
      assertStringKey(`layouts.${name}.import`, entry.import);
      if (entry.props !== undefined && !isPlainObject(entry.props)) {
        throw typeError(`layouts.${name}.props`, 'an object', entry.props);
      }
    }
  }

  if (packageIslands !== undefined) {
    if (
      packageIslands !== 'auto' &&
      packageIslands !== 'manual' &&
      !Array.isArray(packageIslands)
    ) {
      throw typeError('packageIslands', `'auto', 'manual', or an array of strings`, packageIslands);
    }
    if (Array.isArray(packageIslands)) assertStringArray('packageIslands', packageIslands);
  }

  if (head !== undefined) {
    if (!isPlainObject(head)) throw typeError('head', 'an object', head);
    assertKnownKeys(head, 'head', OPEN_ELEMENT_HEAD_KEYS);
    for (const key of OPEN_ELEMENT_HEAD_STRING_KEYS) {
      const entry = head[key];
      if (entry !== undefined) assertStringKey(`head.${key}`, entry);
    }
    if (head.stylesheets !== undefined) {
      assertStringArray('head.stylesheets', head.stylesheets);
    }
    if (head.scripts !== undefined) {
      if (!Array.isArray(head.scripts)) {
        throw typeError('head.scripts', 'an array of script descriptors', head.scripts);
      }
      for (const [index, script] of head.scripts.entries()) {
        if (!isPlainObject(script)) {
          throw typeError(`head.scripts[${index}]`, 'an object', script);
        }
        assertKnownKeys(script, `head.scripts[${index}]`, OPEN_ELEMENT_HEAD_SCRIPT_KEYS);
        assertStringKey(`head.scripts[${index}].src`, script.src);
        if (script.defer !== undefined) {
          assertBooleanKey(`head.scripts[${index}].defer`, script.defer);
        }
        if (script.crossOrigin !== undefined) {
          if (script.crossOrigin !== 'anonymous' && script.crossOrigin !== 'use-credentials') {
            throw typeError(
              `head.scripts[${index}].crossOrigin`,
              `"anonymous" or "use-credentials"`,
              script.crossOrigin,
            );
          }
        }
        if (script.integrity !== undefined) {
          assertStringKey(`head.scripts[${index}].integrity`, script.integrity);
        }
        if (script.injectsIslands !== undefined) {
          assertBooleanKey(`head.scripts[${index}].injectsIslands`, script.injectsIslands);
        }
      }
    }
  }

  if (styles !== undefined) {
    if (!isPlainObject(styles)) throw typeError('styles', 'an object', styles);
    assertKnownKeys(styles, 'styles', OPEN_ELEMENT_STYLES_KEYS);
    if (styles.tokens !== undefined) assertStringKey('styles.tokens', styles.tokens);
  }

  if (i18n !== undefined) {
    if (!isPlainObject(i18n)) throw typeError('i18n', 'an object', i18n);
    assertKnownKeys(i18n, 'i18n', OPEN_ELEMENT_I18N_KEYS);
    assertStringArray('i18n.locales', i18n.locales);
    if (i18n.defaultLocale !== undefined) {
      assertStringKey('i18n.defaultLocale', i18n.defaultLocale);
    }
  }

  if (viewTransition !== undefined) assertBooleanKey('viewTransition', viewTransition);
  if (speculation !== undefined) {
    if (typeof speculation !== 'boolean' && speculation !== 'headers') {
      if (!isPlainObject(speculation)) {
        throw typeError('speculation', 'a boolean, "headers", or an object', speculation);
      }
      assertKnownKeys(speculation, 'speculation', OPEN_ELEMENT_SPECULATION_KEYS);
      for (const key of ['prerender', 'prefetch', 'exclude']) {
        if (speculation[key] !== undefined)
          assertStringArray(`speculation.${key}`, speculation[key]);
      }
      if (speculation.eagerness !== undefined) {
        const allowed = ['immediate', 'moderate', 'conservative'];
        if (typeof speculation.eagerness !== 'string' || !allowed.includes(speculation.eagerness)) {
          throw typeError('speculation.eagerness', allowed.join(' | '), speculation.eagerness);
        }
      }
    }
  }
  if (tailwind !== undefined && typeof tailwind !== 'boolean') {
    if (!isPlainObject(tailwind)) throw typeError('tailwind', 'a boolean or an object', tailwind);
    assertKnownKeys(tailwind, 'tailwind', OPEN_ELEMENT_TAILWIND_KEYS);
    if (tailwind.theme !== undefined) assertStringArray('tailwind.theme', tailwind.theme);
  }

  if (build !== undefined) {
    if (!isPlainObject(build)) throw typeError('build', 'an object', build);
    assertKnownKeys(build, 'build', OPEN_ELEMENT_BUILD_KEYS);
    if (build.outDir !== undefined) assertStringKey('build.outDir', build.outDir);
    const { manifestBudget } = build;
    if (manifestBudget !== undefined) {
      if (!isPlainObject(manifestBudget)) {
        throw typeError('build.manifestBudget', 'an object of numbers', manifestBudget);
      }
      for (const [key, entry] of Object.entries(manifestBudget)) {
        assertFiniteNumber(`build.manifestBudget.${key}`, entry);
      }
    }
  }

  if (middleware !== undefined) {
    if (!isPlainObject(middleware)) throw typeError('middleware', 'an object', middleware);
    assertKnownKeys(middleware, 'middleware', OPEN_ELEMENT_MIDDLEWARE_KEYS);
    if (middleware.cors !== undefined) assertBooleanKey('middleware.cors', middleware.cors);
    if (middleware.corsOrigin !== undefined) {
      const { corsOrigin } = middleware;
      const ok =
        typeof corsOrigin === 'string' ||
        (Array.isArray(corsOrigin) && corsOrigin.every((origin) => typeof origin === 'string'));
      if (!ok) {
        throw typeError('middleware.corsOrigin', 'a string or an array of strings', corsOrigin);
      }
    }
    if (middleware.corsOriginModule !== undefined) {
      assertStringKey('middleware.corsOriginModule', middleware.corsOriginModule);
    }
    for (const key of ['requestId', 'logger', 'securityHeaders']) {
      if (middleware[key] !== undefined) assertBooleanKey(`middleware.${key}`, middleware[key]);
    }
    if (middleware.csp !== undefined) {
      if (!isPlainObject(middleware.csp)) {
        throw typeError('middleware.csp', 'an object', middleware.csp);
      }
      assertKnownKeys(middleware.csp, 'middleware.csp', OPEN_ELEMENT_CSP_KEYS);
      if (middleware.csp.policy !== undefined) {
        if (typeof middleware.csp.policy !== 'string') {
          throw typeError('middleware.csp.policy', 'a string', middleware.csp.policy);
        }
      }
      for (const key of ['nonce', 'reportOnly']) {
        if (middleware.csp[key] !== undefined) {
          assertBooleanKey(`middleware.csp.${key}`, middleware.csp[key]);
        }
      }
    }
    if (middleware.use !== undefined) assertStringArray('middleware.use', middleware.use);
  }

  if (csrf !== undefined && csrf !== false) {
    if (!isPlainObject(csrf)) throw typeError('csrf', 'false or an object', csrf);
    assertKnownKeys(csrf, 'csrf', OPEN_ELEMENT_CSRF_KEYS);
    if (csrf.allowedOrigins !== undefined) {
      assertStringArray('csrf.allowedOrigins', csrf.allowedOrigins);
    }
  }

  if (ssg !== undefined) {
    if (!isPlainObject(ssg)) throw typeError('ssg', 'an object', ssg);
    assertKnownKeys(ssg, 'ssg', OPEN_ELEMENT_SSG_KEYS);
    if (ssg.dynamicRouteFailure !== undefined) {
      if (ssg.dynamicRouteFailure !== 'fail' && ssg.dynamicRouteFailure !== 'warn') {
        throw typeError('ssg.dynamicRouteFailure', '"fail" or "warn"', ssg.dynamicRouteFailure);
      }
    }
  }

  if (adapters !== undefined && !Array.isArray(adapters)) {
    throw typeError('adapters', 'an array', adapters);
  }
  if (criticalAssets !== undefined) {
    if (!isPlainObject(criticalAssets)) {
      throw typeError('criticalAssets', 'an object', criticalAssets);
    }
    assertKnownKeys(criticalAssets, 'criticalAssets', OPEN_ELEMENT_CRITICAL_ASSETS_KEYS);
  }
  if (island !== undefined) {
    if (!isPlainObject(island)) throw typeError('island', 'an object', island);
    assertKnownKeys(island, 'island', OPEN_ELEMENT_ISLAND_KEYS);
    if (island.upgradeStrategy !== undefined && typeof island.upgradeStrategy !== 'string') {
      throw typeError(
        'island.upgradeStrategy',
        'a hydration strategy string',
        island.upgradeStrategy,
      );
    }
  }
  if (ssr !== undefined) {
    if (!isPlainObject(ssr)) throw typeError('ssr', 'an object', ssr);
    assertKnownKeys(ssr, 'ssr', ['noExternal']);
    if (ssr.noExternal !== undefined) {
      if (
        !Array.isArray(ssr.noExternal) ||
        ssr.noExternal.some((entry) => typeof entry !== 'string' && !(entry instanceof RegExp))
      ) {
        throw typeError('ssr.noExternal', 'an array of strings or RegExp', ssr.noExternal);
      }
    }
  }
  if (budgets !== undefined) {
    if (!isPlainObject(budgets)) throw typeError('budgets', 'an object', budgets);
    assertKnownKeys(budgets, 'budgets', OPEN_ELEMENT_BUDGETS_KEYS);
    for (const key of OPEN_ELEMENT_BUDGETS_KEYS) {
      if (budgets[key] !== undefined) assertFiniteNumber(`budgets.${key}`, budgets[key]);
    }
  }
  if (ledger !== undefined) {
    if (typeof ledger !== 'boolean') assertStringKey('ledger', ledger);
  }
  if (html !== undefined) {
    if (!isPlainObject(html)) throw typeError('html', 'an object', html);
    assertKnownKeys(html, 'html', OPEN_ELEMENT_HTML_KEYS);
    if (html.lang !== undefined) assertStringKey('html.lang', html.lang);
    if (html.title !== undefined) assertStringKey('html.title', html.title);
  }
}
