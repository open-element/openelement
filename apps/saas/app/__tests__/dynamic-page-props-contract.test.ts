/**
 * S2-06 — the SaaS dynamic page props schema is mechanically reconciled.
 *
 * Every dynamic page declares its props three times, and two of those copies
 * stay by design:
 * - the page component's props parameter is an inline object type literal: the
 *   page TEST SEAM (`compile-page.ts`) compiles route modules through the
 *   project-less public `compileServerComponentIfAdmitted` entry, which admits
 *   only an inline object-literal annotation (a type alias fails closed there
 *   with OEC9032). The project-backed build lane resolves an imported alias, so
 *   this copy is retained for the test seam — NOT because the build requires
 *   it; the reconciliation below is what keeps it honest;
 * - the route logic's projector (`*PageProps`) produces the runtime object the
 *   compiled page renders from;
 * - a page-route island sidecar may carry a `properties` table (client delivery
 *   defaults) that must be a subset of the page's props.
 *
 * The audit finding was that nothing reconciled those copies. The route logic
 * now owns the schema as an exported `*PageProps` type alias that the projector
 * is annotated with, and this guard reconciles all three copies mechanically:
 *
 * - the component's inline props members (names AND authored types, AST of the
 *   route module) must equal the route logic's `*PageProps` alias members;
 * - the projector's actual output keys (executed with an empty request scope)
 *   must equal those member names;
 * - every sidecar `properties` key must be a page prop the projector produces;
 * - every projector must be annotated with its `*PageProps` alias, so the
 *   runtime object cannot silently grow a key the schema does not name;
 * - the reconciled page inventory must equal the route tree's actual dynamic
 *   pages, so a newly added dynamic page cannot escape the reconciliation.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import ts from 'typescript';
import * as adminLogic from '../route-logic/admin.ts';
import * as authCallbackLogic from '../route-logic/auth-callback.ts';
import * as checkoutLogic from '../route-logic/checkout.ts';
import * as loginLogic from '../route-logic/login.ts';
import * as magicLinkLogic from '../route-logic/magic-link.ts';
import * as notesLogic from '../route-logic/notes.ts';
import * as recoverLogic from '../route-logic/recover.ts';
import * as resetPasswordLogic from '../route-logic/reset-password.ts';
import * as signupLogic from '../route-logic/signup.ts';
import * as uploadLogic from '../route-logic/upload.ts';
import * as workspaceRecordsLogic from '../route-logic/workspace-records.ts';
import * as workspacesLogic from '../route-logic/workspaces.ts';

const APP = new URL('../', import.meta.url);
const ROUTES = new URL('routes/', APP);
const LOGIC = new URL('route-logic/', APP);
const ROUTES_DIR = fileURLToPath(ROUTES);

/** Every route module that declares the request-time (dynamic) render intent. */
function dynamicRouteFiles(): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(ROUTES_DIR, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tsx')) continue;
    const absolute = join(entry.parentPath, entry.name);
    if (entry.parentPath.split(/[\\/]/u).includes('__tests__')) continue;
    if (!readFileSync(absolute, 'utf8').includes("renderIntent: { mode: 'dynamic' }")) continue;
    files.push(relative(ROUTES_DIR, absolute).replaceAll(sep, '/'));
  }
  return files.sort();
}

interface PageContract {
  readonly route: string;
  readonly logic: string;
  readonly component: string;
  readonly propsType: string;
  readonly projector: string;
  readonly module: Record<string, unknown>;
}

const PAGES: readonly PageContract[] = [
  {
    route: 'admin.tsx',
    logic: 'admin.ts',
    component: 'AdminPage',
    propsType: 'AdminPageProps',
    projector: 'adminPageProps',
    module: adminLogic,
  },
  {
    route: 'auth/callback.tsx',
    logic: 'auth-callback.ts',
    component: 'AuthCallbackPage',
    propsType: 'AuthCallbackPageProps',
    projector: 'callbackPageProps',
    module: authCallbackLogic,
  },
  {
    route: 'checkout.tsx',
    logic: 'checkout.ts',
    component: 'CheckoutPage',
    propsType: 'CheckoutPageProps',
    projector: 'checkoutPageProps',
    module: checkoutLogic,
  },
  {
    route: 'login.tsx',
    logic: 'login.ts',
    component: 'LoginPage',
    propsType: 'LoginPageProps',
    projector: 'loginPageProps',
    module: loginLogic,
  },
  {
    route: 'magic-link.tsx',
    logic: 'magic-link.ts',
    component: 'MagicLinkPage',
    propsType: 'MagicLinkPageProps',
    projector: 'magicLinkPageProps',
    module: magicLinkLogic,
  },
  {
    route: 'notes.tsx',
    logic: 'notes.ts',
    component: 'NotesPage',
    propsType: 'NotesPageProps',
    projector: 'notesPageProps',
    module: notesLogic,
  },
  {
    route: 'recover.tsx',
    logic: 'recover.ts',
    component: 'RecoverPage',
    propsType: 'RecoverPageProps',
    projector: 'recoverPageProps',
    module: recoverLogic,
  },
  {
    route: 'reset-password.tsx',
    logic: 'reset-password.ts',
    component: 'ResetPasswordPage',
    propsType: 'ResetPasswordPageProps',
    projector: 'resetPasswordPageProps',
    module: resetPasswordLogic,
  },
  {
    route: 'signup.tsx',
    logic: 'signup.ts',
    component: 'SignupPage',
    propsType: 'SignupPageProps',
    projector: 'signupPageProps',
    module: signupLogic,
  },
  {
    route: 'upload.tsx',
    logic: 'upload.ts',
    component: 'UploadPage',
    propsType: 'UploadPageProps',
    projector: 'uploadPageProps',
    module: uploadLogic,
  },
  {
    route: 'workspace-records.tsx',
    logic: 'workspace-records.ts',
    component: 'WorkspaceRecordsPage',
    propsType: 'WorkspaceRecordsPageProps',
    projector: 'workspaceRecordsPageProps',
    module: workspaceRecordsLogic,
  },
  {
    route: 'workspaces.tsx',
    logic: 'workspaces.ts',
    component: 'WorkspacesPage',
    propsType: 'WorkspacesPageProps',
    projector: 'workspacesPageProps',
    module: workspacesLogic,
  },
];

/** The request scope every projector receives when no loader data exists. */
const EMPTY_SCOPE = {
  data: undefined,
  actionData: undefined,
  params: {},
  route: { path: '/' },
  meta: {},
};

function parse(file: URL): ts.SourceFile {
  return ts.createSourceFile(
    file.pathname,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function nameOf(member: ts.PropertySignature | ts.PropertyAssignment): string {
  return member.name.getText().replace(/^['"]|['"]$/gu, '');
}

/** Property name → whitespace-normalized authored type text. */
function memberTypes(
  members: ts.NodeArray<ts.TypeElement> | ts.NodeArray<ts.ObjectLiteralElementLike>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const member of members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) continue;
    out.set(nameOf(member), member.type.getText().replace(/\s+/gu, ' ').trim());
  }
  return out;
}

/** The inline props type literal of the route module's page component. */
function componentPropsMembers(routeSource: ts.SourceFile, component: string): Map<string, string> {
  let found: Map<string, string> | undefined;
  const visit = (node: ts.Node): void => {
    if (
      found === undefined &&
      ts.isFunctionDeclaration(node) &&
      node.name?.text === component &&
      node.parameters.length > 0
    ) {
      const type = node.parameters[0]?.type;
      if (type !== undefined && ts.isTypeLiteralNode(type)) found = memberTypes(type.members);
    }
    ts.forEachChild(node, visit);
  };
  visit(routeSource);
  if (found === undefined) {
    throw new Error(
      `${component} has no inline object-literal props annotation in its route module: the ` +
        'page TEST SEAM (compile-page.ts) compiles through the project-less public ' +
        'compileServerComponentIfAdmitted entry, which admits only the inline form — the ' +
        'project-backed build lane also accepts an imported alias, so write the literal here ' +
        '(or move compile-page.ts onto a project-backed entry first)',
    );
  }
  return found;
}

/** The route logic's exported `*PageProps` type alias members. */
function propsTypeMembers(logicSource: ts.SourceFile, typeName: string): Map<string, string> {
  let found: Map<string, string> | undefined;
  for (const statement of logicSource.statements) {
    if (!ts.isTypeAliasDeclaration(statement) || statement.name.text !== typeName) continue;
    if (ts.isTypeLiteralNode(statement.type)) found = memberTypes(statement.type.members);
  }
  if (found === undefined) throw new Error(`missing exported type alias ${typeName}`);
  return found;
}

/** The page-route island sidecar's `properties` keys, or null when absent. */
function sidecarPropertyKeys(routeSource: ts.SourceFile): string[] | null {
  let keys: string[] | null = null;
  const visit = (node: ts.Node): void => {
    if (
      keys === null &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineIslandConfig'
    ) {
      const config = node.arguments[0];
      if (config !== undefined && ts.isObjectLiteralExpression(config)) {
        for (const property of config.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            property.name.getText() === 'properties' &&
            ts.isObjectLiteralExpression(property.initializer)
          ) {
            keys = property.initializer.properties
              .filter((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry))
              .map(nameOf)
              .sort();
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(routeSource);
  return keys;
}

/** The projector's declared return type text, e.g. `NotesPageProps`. */
function projectorReturnType(logicSource: ts.SourceFile, projector: string): string | undefined {
  let found: string | undefined;
  const visit = (node: ts.Node): void => {
    if (
      found === undefined &&
      ts.isFunctionDeclaration(node) &&
      node.name?.text === projector &&
      node.type !== undefined
    ) {
      found = node.type.getText(logicSource);
    }
    ts.forEachChild(node, visit);
  };
  visit(logicSource);
  return found;
}

test('every dynamic route declares the same props members in all three copies', () => {
  const violations: string[] = [];
  for (const page of PAGES) {
    const routeSource = parse(new URL(page.route, ROUTES));
    const logicSource = parse(new URL(page.logic, LOGIC));
    // The page must be dynamic: a static page's props are a build-time input,
    // not a request-scoped contract.
    if (!routeSource.getFullText().includes("renderIntent: { mode: 'dynamic' }")) {
      violations.push(`${page.route}: not a dynamic page`);
      continue;
    }
    const componentMembers = componentPropsMembers(routeSource, page.component);
    const typeMembers = propsTypeMembers(logicSource, page.propsType);
    const componentKeys = [...componentMembers.keys()].sort();
    const typeKeys = [...typeMembers.keys()].sort();
    const projector = page.module[page.projector] as
      | ((context: typeof EMPTY_SCOPE) => Record<string, unknown>)
      | undefined;
    if (typeof projector !== 'function') {
      violations.push(`${page.logic}: projector ${page.projector} is not exported`);
      continue;
    }
    const outputKeys = Object.keys(projector(EMPTY_SCOPE)).sort();
    const where = `${page.route} <-> ${page.logic}`;
    if (JSON.stringify(componentKeys) !== JSON.stringify(outputKeys)) {
      violations.push(
        `${where}: component props ${componentKeys.join(',')} != projector ${outputKeys.join(',')}`,
      );
    }
    if (JSON.stringify(typeKeys) !== JSON.stringify(outputKeys)) {
      violations.push(
        `${where}: schema ${typeKeys.join(',')} != projector ${outputKeys.join(',')}`,
      );
    }
    // The inline grammar copy must agree on each member's authored TYPE, not
    // only its name: a component typed `number` over a projector returning
    // `string` renders a coerced value with no key drift to notice.
    for (const [name, type] of componentMembers) {
      const schemaType = typeMembers.get(name);
      if (schemaType !== type) {
        violations.push(
          `${where}: ${name} is ${type} on the component, ${schemaType ?? 'missing'} in the schema`,
        );
      }
    }
    // The schema owner is the projector's annotation: without it the runtime
    // object could grow a key no type names.
    const annotation = projectorReturnType(logicSource, page.projector);
    if (annotation !== page.propsType) {
      violations.push(
        `${page.logic}: ${page.projector} returns ${annotation ?? 'nothing'}, expected ${page.propsType}`,
      );
    }
    // A page-route sidecar's client property table must be a subset of the page
    // props: a property the projector never produces would hydrate as undefined.
    for (const key of sidecarPropertyKeys(routeSource) ?? []) {
      if (!componentKeys.includes(key)) {
        violations.push(`${page.route}: sidecar property ${key} is not a page prop`);
      }
    }
  }
  expect(violations).toEqual([]);
});

test('the page-route sidecars stay a client subset, never a schema copy', () => {
  // The sidecar is authored on page routes for the route tag/root facts; its
  // property table, when present, is the client-delivery subset reconciled
  // above, so a sidecar key always names a real page prop.
  for (const page of PAGES) {
    const source = parse(new URL(page.route, ROUTES));
    const sidecarKeys = sidecarPropertyKeys(source);
    if (sidecarKeys === null) continue;
    const componentKeys = [...componentPropsMembers(source, page.component).keys()];
    expect(
      sidecarKeys.every((key) => componentKeys.includes(key)),
      page.route,
    ).toEqual(true);
  }
});

test('the reconciled page inventory equals the route tree’s dynamic pages', () => {
  // The contract list above is hand-maintained per page (component/projector
  // names cannot be derived), so it is reconciled against the actual route
  // tree: a newly added dynamic page that nobody registered reds here instead
  // of silently escaping the three-way reconciliation.
  expect(dynamicRouteFiles()).toEqual(PAGES.map((page) => page.route).sort());
});
