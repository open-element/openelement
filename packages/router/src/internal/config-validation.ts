/**
 * `openelement.config.ts` fail-closed schema validation (extracted from
 * config-schema.ts).
 *
 * The accepted key sets and value shapes live in `config-schema.ts`; this
 * module is the one validator that reads them. It
 * throws {@linkcode OpenElementError} with `CONFIG_UNKNOWN_KEY` /
 * `CONFIG_INVALID`, so a malformed config never reaches the loader as a
 * silently-ignored key. It imports no host APIs.
 */

import { OpenElementError } from '@openelement/element/authoring';
import type { OpenElementUserConfig } from '../config.ts';
import {
  OPEN_ELEMENT_BUILD_KEYS,
  OPEN_ELEMENT_CONFIG_FILE,
  OPEN_ELEMENT_CONFIG_KEYS,
  OPEN_ELEMENT_DIRS_KEYS,
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_HEAD_SCRIPT_KEYS,
  OPEN_ELEMENT_HEAD_STRING_KEYS,
  OPEN_ELEMENT_I18N_KEYS,
  OPEN_ELEMENT_LAYOUT_KEYS,
  OPEN_ELEMENT_MIDDLEWARE_KEYS,
  OPEN_ELEMENT_STYLES_KEYS,
  OPEN_ELEMENT_TAILWIND_KEYS,
  OPEN_ELEMENT_UNOCSS_KEYS,
} from '../config-schema.ts';

function configError(message: string, code: string): OpenElementError {
  return new OpenElementError(`[openElement] ${message}`, {
    code,
    severity: 'error',
    phase: 'build',
    recoverable: false,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownKeyError(
  key: string,
  owner: string,
  accepted: readonly string[],
): OpenElementError {
  return configError(
    `Unknown ${owner} key "${key}" in ${OPEN_ELEMENT_CONFIG_FILE} (OEC config schema). ` +
      `Accepted keys: ${accepted.join(
        ', ',
      )}. Remove the key or move the option to a supported one.`,
    'CONFIG_UNKNOWN_KEY',
  );
}

function typeError(key: string, expected: string, actual: unknown): OpenElementError {
  const seen = actual === null ? 'null' : Array.isArray(actual) ? 'array' : typeof actual;
  return configError(
    `${OPEN_ELEMENT_CONFIG_FILE} key "${key}" must be ${expected}; got ${seen}.`,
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

/**
 * Validate one config-file export. Throws {@linkcode OpenElementError} with
 * `CONFIG_UNKNOWN_KEY` / `CONFIG_INVALID`; returns nothing, so validation can
 * never be skipped by ignoring a return value.
 */
export function assertValidUserConfig(value: unknown): asserts value is OpenElementUserConfig {
  if (!isPlainObject(value)) {
    throw configError(
      `${OPEN_ELEMENT_CONFIG_FILE} must default-export a config object ` +
        `(use defineConfig({ ... }) from '@openelement/router'); got ${
          value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value
        }.`,
      'CONFIG_INVALID',
    );
  }
  assertKnownKeys(value, 'top-level', OPEN_ELEMENT_CONFIG_KEYS);

  const {
    renderer,
    dirs,
    layout,
    packageIslands,
    head,
    styles,
    i18n,
    viewTransition,
    tailwind,
    unocss,
    speculation,
    build,
    middleware,
  } = value;
  // 'lit' stays a recognized value so a retired config gets an explicit
  // migration error instead of silently selecting the native renderer
  // (ADR-0152, 2026-11-08 owner ruling). No adapter or migration period exists.
  if (renderer === 'lit') {
    throw configError(
      `${OPEN_ELEMENT_CONFIG_FILE} key "renderer" value 'lit' is retired: the ` +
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

  if (layout !== undefined && layout !== false) {
    if (!isPlainObject(layout)) throw typeError('layout', 'false or an object', layout);
    assertKnownKeys(layout, 'layout', OPEN_ELEMENT_LAYOUT_KEYS);
    assertStringKey('layout.import', layout.import);
    if (layout.props !== undefined && !isPlainObject(layout.props)) {
      throw typeError('layout.props', 'an object', layout.props);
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
          assertStringKey(`head.scripts[${index}].crossOrigin`, script.crossOrigin);
        }
        if (script.integrity !== undefined) {
          assertStringKey(`head.scripts[${index}].integrity`, script.integrity);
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
    assertStringKey('i18n.defaultLocale', i18n.defaultLocale);
  }

  // `viewTransition` and `speculation` widen from boolean to object with the
  // feature that needs it; accepting an object today would let a config that
  // no build reads pass validation.
  if (viewTransition !== undefined) assertBooleanKey('viewTransition', viewTransition);
  if (speculation !== undefined) assertBooleanKey('speculation', speculation);
  if (tailwind !== undefined && tailwind !== true) {
    if (!isPlainObject(tailwind)) {
      throw typeError('tailwind', 'true or an object', tailwind);
    }
    assertKnownKeys(tailwind, 'tailwind', OPEN_ELEMENT_TAILWIND_KEYS);
    const theme = (tailwind as { theme?: unknown }).theme;
    if (theme !== undefined) assertStringArray('tailwind.theme', theme);
  }

  if (unocss !== undefined && unocss !== true) {
    if (!isPlainObject(unocss)) {
      throw typeError('unocss', 'true or an object', unocss);
    }
    assertKnownKeys(unocss, 'unocss', OPEN_ELEMENT_UNOCSS_KEYS);
    const theme = (unocss as { theme?: unknown }).theme;
    if (theme !== undefined) assertStringArray('unocss.theme', theme);
    const config = (unocss as { config?: unknown }).config;
    if (config !== undefined) assertStringKey('unocss.config', config);
  }

  if (build !== undefined) {
    if (!isPlainObject(build)) throw typeError('build', 'an object', build);
    assertKnownKeys(build, 'build', OPEN_ELEMENT_BUILD_KEYS);
    const { manifestBudget } = build;
    if (manifestBudget !== undefined) {
      if (!isPlainObject(manifestBudget)) {
        throw typeError('build.manifestBudget', 'an object of numbers', manifestBudget);
      }
      for (const [key, entry] of Object.entries(manifestBudget)) {
        if (typeof entry !== 'number' || !Number.isFinite(entry)) {
          throw typeError(`build.manifestBudget.${key}`, 'a finite number', entry);
        }
      }
    }
  }

  if (middleware !== undefined) {
    if (!isPlainObject(middleware)) throw typeError('middleware', 'an object', middleware);
    assertKnownKeys(middleware, 'middleware', OPEN_ELEMENT_MIDDLEWARE_KEYS);
    const { corsOrigin } = middleware;
    if (corsOrigin !== undefined) {
      const ok =
        typeof corsOrigin === 'string' ||
        (Array.isArray(corsOrigin) && corsOrigin.every((origin) => typeof origin === 'string'));
      if (!ok) {
        throw typeError('middleware.corsOrigin', 'a string or an array of strings', corsOrigin);
      }
    }
  }
}

/**
 * The framework-options conflict (P6): a non-empty config file and inline
 * options cannot both define framework behavior — that is exactly the
 * "framework options have two homes" state the config file exists to remove.
 */
export function frameworkOptionsConflict(): OpenElementError {
  return configError(
    `Framework options have two homes: ${OPEN_ELEMENT_CONFIG_FILE} exists and carries options, ` +
      `and openElement(...) received inline framework options. Keep ONE home — move every ` +
      `framework option into ${OPEN_ELEMENT_CONFIG_FILE} and call openElement() with no ` +
      `arguments, or delete the file and keep them inline. Silent merging is rejected by design.`,
    'CONFIG_CONFLICT',
  );
}
