import type { SpeculationRulesOptions } from '@openelement/protocol/ssg';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

interface SpeculationRoute {
  path: string;
  type: string;
}

/** Build explicit or route-derived Speculation Rules JSON. */
export function buildSpeculationRulesJson(
  options: SpeculationRulesOptions,
  routes?: SpeculationRoute[],
): string {
  const exclude = [...(options.exclude ?? [])];
  // A document predicate accepts one operator. href_matches accepts an array.
  function predicate(pattern: string | string[]) {
    const match = { href_matches: pattern };
    return exclude.length ? { and: [match, { not: { href_matches: exclude } }] } : match;
  }

  const rules: Record<string, unknown[]> = {};
  if (options.prerender?.length || options.prefetch?.length) {
    if (options.prerender?.length) {
      rules.prerender = options.prerender.map((pattern) => ({
        where: predicate(pattern),
        ...(options.eagerness && options.eagerness !== 'moderate'
          ? { eagerness: options.eagerness }
          : {}),
      }));
    }
    if (options.prefetch?.length) {
      rules.prefetch = options.prefetch.map((pattern) => ({
        where: predicate(pattern),
      }));
    }
    return quoteGeneratedJavaScriptValue(rules);
  }

  if (!routes?.length) return '';
  const staticPaths = routes
    .filter((route) => route.type === 'page' && !route.path.includes(':'))
    // Treat static paths as literals before adding URLPattern operators.
    .map((route) => route.path.replace(/[+*?(){}\\]/g, '\\$&'));
  if (!staticPaths.length) return '';

  const prerender: unknown[] = [];
  const top: string[] = [];
  const nested: string[] = [];
  for (const route of routes) {
    if (route.type === 'api') exclude.push(route.path, `${route.path}/*`);
  }
  for (const path of staticPaths) {
    if (path === '/') {
      // List rules cannot express a user exclusion. Match home links instead.
      prerender.push(
        options.exclude?.length
          ? { where: predicate('/'), eagerness: 'moderate' }
          : { source: 'list', urls: ['/'], eagerness: 'moderate' },
      );
    } else if (path.split('/').filter(Boolean).length === 1) {
      top.push(`${path}{/}?`);
    } else {
      // Match both the page and its sub-paths (#798).
      nested.push(`${path}{/*}?`);
    }
  }
  if (top.length) prerender.push({ where: predicate(top), eagerness: 'conservative' });
  if (prerender.length) rules.prerender = prerender;
  if (nested.length) rules.prefetch = [{ where: predicate(nested) }];
  return quoteGeneratedJavaScriptValue(rules);
}
