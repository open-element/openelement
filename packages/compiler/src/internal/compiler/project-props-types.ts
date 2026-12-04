import ts from 'typescript';
import { authoredPropsType } from './semantic-core/parse-module.ts';
import {
  authoredPropsField,
  type ProjectPropsMemberReader,
  type PropsTypeField,
  type PropsTypeModuleResolver,
  type PropsTypeResolution,
} from './semantic-core/props-type.ts';
import {
  isAbsoluteModulePath,
  moduleFileDirectory,
  toPosixModulePath,
} from './vite-module-path.ts';

const INFERRED_OPTIONS: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.Preserve,
  allowJs: true,
  noEmit: true,
  strict: true,
  types: [],
};
const NODE_MODULES = '/node_modules/';

interface Dependency {
  readonly file: string;
  readonly missing: boolean;
  readonly module?: string;
}

interface ProjectInput {
  readonly root: string;
  readonly config: string | undefined;
  readonly entries: Map<string, string>;
  readonly overlays: Map<string, string>;
  current?: ProjectRevision;
}

interface ProjectRevision {
  readonly program: ts.Program;
  readonly configurations: ReadonlySet<string>;
  readonly edges: ReadonlyMap<string, ReadonlyMap<string, Dependency>>;
  readonly resolved: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly dependencies: ReadonlySet<string>;
}

interface ModuleInput {
  readonly source: string;
  readonly id: string;
  readonly file: string;
  readonly root?: string;
  readonly toModuleId: (file: string) => string;
  readonly watch?: (file: string) => void;
  readonly watchProbe?: (file: string, missing: boolean) => void;
}

function canonicalPath(file: string): string {
  const path = toPosixModulePath(file);
  return ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();
}

/** Vite observes mutable workspace links at their physical target, outside node_modules. */
function linkedWorkspacePath(path: string): string | undefined {
  const parent = moduleFileDirectory(path);
  const real = ts.sys.realpath?.(parent);
  if (real === undefined) return undefined;
  const physical = toPosixModulePath(real);
  if (physical === parent || physical.includes(NODE_MODULES)) return undefined;
  const name = path.slice(path.lastIndexOf('/') + 1);
  return physical.endsWith('/') ? physical + name : physical + '/' + name;
}

function configuredProject(input: ProjectInput, configurations: Set<string>) {
  if (input.config === undefined) {
    return ts.parseJsonConfigFileContent({}, ts.sys, input.root, INFERRED_OPTIONS);
  }
  const parsed = ts.getParsedCommandLineOfConfigFile(
    input.config,
    {},
    {
      ...ts.sys,
      readFile(file) {
        const source = ts.sys.readFile(file);
        if (source !== undefined) configurations.add(file);
        return source;
      },
      onUnRecoverableConfigFileDiagnostic() {},
    },
  );
  return parsed?.errors.some((error) => error.code !== 18003) === true ? undefined : parsed;
}

function buildRevision(input: ProjectInput): ProjectRevision | undefined {
  const configurations = new Set<string>();
  const parsed = configuredProject(input, configurations);
  if (parsed === undefined) return undefined;
  const rootNames = new Map(parsed.fileNames.map((name) => [canonicalPath(name), name]));
  // A solution config does not establish which referenced options own an
  // arbitrary generated file. Its own explicitly included files still belong to it.
  if (
    parsed.projectReferences?.length &&
    [...input.entries.keys()].some((key) => !rootNames.has(key))
  ) {
    return undefined;
  }
  for (const [key, file] of input.entries) rootNames.set(key, file);
  const host = ts.createCompilerHost(parsed.options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => input.overlays.get(canonicalPath(file)) ?? readFile(file);
  host.fileExists = (file) => input.overlays.has(canonicalPath(file)) || fileExists(file);
  host.getSourceFile = (file, options, onError) => {
    try {
      const text = host.readFile(file);
      return text === undefined ? undefined : ts.createSourceFile(file, text, options, true);
    } catch (error) {
      onError?.(String(error));
      return undefined;
    }
  };
  const edges = new Map<string, Map<string, Dependency>>();
  const resolvedModules = new Map<string, Map<string, string>>();
  const dependencies = new Set([...configurations].map(canonicalPath));
  host.resolveModuleNameLiterals = (literals, from, redirected, options, sourceFile) => {
    const owner = canonicalPath(from);
    const imports = edges.get(owner) ?? new Map<string, Dependency>();
    edges.set(owner, imports);
    const resolvedImports = resolvedModules.get(owner) ?? new Map<string, string>();
    resolvedModules.set(owner, resolvedImports);
    function record(file: string, missing: boolean, module?: string): void {
      const key = canonicalPath(file);
      imports.set(key, { file, missing, module });
      dependencies.add(key);
    }
    return literals.map((literal) => {
      const relative = /^\.\.?\//u.test(literal.text);
      // TypeScript also tries local files for configured paths/baseUrl imports.
      // Preserve those candidate probes without watching its npm search path.
      const projectLookup =
        relative || options.paths !== undefined || options.baseUrl !== undefined;
      const packageProbes = new Map<string, boolean>();
      const resolutionHost: ts.ModuleResolutionHost = {
        ...host,
        // Let TypeScript report local probes beneath directories not created yet.
        ...(projectLookup ? { directoryExists: undefined } : {}),
        fileExists(file) {
          const exists = host.fileExists(file);
          const normalized = toPosixModulePath(file);
          if (
            normalized.endsWith('/package.json') ||
            (!exists && /\.(?:[cm]?ts|tsx)$/u.test(file))
          ) {
            if (!relative && normalized.includes(NODE_MODULES))
              packageProbes.set(normalized, !exists);
            else if (projectLookup) record(file, !exists);
          }
          return exists;
        },
      };
      const result = ts.resolveModuleName(
        literal.text,
        from,
        options,
        resolutionHost,
        undefined,
        redirected,
        ts.getModeForUsageLocation(sourceFile, literal, options),
      );
      const resolved = result.resolvedModule;
      if (resolved !== undefined) {
        resolvedImports.set(literal.text, resolved.resolvedFileName);
        const original = toPosixModulePath(resolved.resolvedFileName);
        if (!resolved.isExternalLibraryImport) record(resolved.resolvedFileName, false);
        else {
          const physical = original.includes(NODE_MODULES)
            ? linkedWorkspacePath(original)
            : original;
          if (physical !== undefined) {
            record(physical, false, resolved.resolvedFileName);
            for (const [probe, missing] of packageProbes) {
              const candidate = linkedWorkspacePath(probe);
              if (candidate === undefined) continue;
              const directory = canonicalPath(moduleFileDirectory(candidate));
              if (
                canonicalPath(physical).startsWith(
                  directory.endsWith('/') ? directory : directory + '/',
                )
              ) {
                record(candidate, missing);
              }
            }
          }
        }
      }
      return result;
    });
  };
  const program = ts.createProgram({
    rootNames: [...rootNames.values()],
    options: parsed.options,
    host,
    projectReferences: parsed.projectReferences,
  });
  for (const source of program.getSourceFiles()) dependencies.add(canonicalPath(source.fileName));
  return { program, configurations, edges, resolved: resolvedModules, dependencies };
}

/** Match a compiler node to the exact original node in the Program's source. */
function matchingProjectNode(source: ts.SourceFile, authored: ts.Node): ts.Node | undefined {
  const start = authored.getStart();
  const end = authored.end;
  const matches = (node: ts.Node) =>
    node.kind === authored.kind && node.end === end && node.getStart(source) === start;
  function find(node: ts.Node): ts.Node | undefined {
    if (node.pos > start || node.end < end) return undefined;
    if (matches(node)) return node;
    if (ts.isParameter(node) && node.type === undefined) {
      const jsdocType = authoredPropsType(node);
      if (jsdocType !== undefined && matches(jsdocType)) return jsdocType;
    }
    return ts.forEachChild(node, find);
  }
  return find(source);
}

function checkerMembers(checker: ts.TypeChecker, annotation: ts.TypeNode): PropsTypeResolution {
  const type = checker.getTypeFromTypeNode(annotation);
  const parts = type.isIntersection() ? type.types : [type];
  if (
    parts.some((part) => (part.flags & ts.TypeFlags.Object) === 0) ||
    checker.getIndexInfosOfType(type).length > 0 ||
    type.getCallSignatures().length > 0 ||
    type.getConstructSignatures().length > 0
  ) {
    return { reason: 'the project could not prove a finite object props shape', node: annotation };
  }
  const fields: PropsTypeField[] = [];
  for (const symbol of checker.getPropertiesOfType(type)) {
    const declarations = symbol.declarations ?? [];
    const member = symbol.valueDeclaration ?? declarations[0];
    if (new Set(declarations.map((node) => node.parent)).size !== declarations.length) {
      return {
        reason: 'the project found duplicate props entries for "' + symbol.getName() + '"',
        node: member ?? annotation,
      };
    }
    const anchor = member ?? annotation;
    const authored =
      member !== undefined && ts.isTypeElement(member)
        ? authoredPropsField(member)
        : {
            node: anchor,
            nameNode: anchor,
            kind:
              member === undefined && (symbol.flags & ts.SymbolFlags.Property) !== 0
                ? ('property' as const)
                : ('unsupported' as const),
          };
    fields.push({
      ...authored,
      name:
        String(symbol.getEscapedName()).startsWith('__@') || authored.kind === 'unsupported'
          ? null
          : symbol.getName(),
      optional: (symbol.flags & ts.SymbolFlags.Optional) !== 0,
      effectiveType: checker.getTypeOfSymbolAtLocation(symbol, annotation),
    });
  }
  return { fields };
}

/** A single owner retains immutable TypeScript revisions for its configured projects. */
export function createCompilerTypeProjects() {
  const projects = new Map<string, ProjectInput>();

  function revision(input: ModuleInput, file: string): ProjectRevision | undefined {
    const config = ts.findConfigFile(moduleFileDirectory(file), ts.sys.fileExists);
    const root =
      config === undefined
        ? (input.root ?? moduleFileDirectory(file))
        : moduleFileDirectory(config);
    const key = canonicalPath(config ?? root);
    let project = projects.get(key);
    if (project === undefined) {
      project = { config, root, entries: new Map(), overlays: new Map() };
      projects.set(key, project);
    }
    const fileKey = canonicalPath(file);
    project.entries.set(fileKey, file);
    const overlay = ts.sys.readFile(file) === input.source ? undefined : input.source;
    if (project.overlays.get(fileKey) !== overlay) {
      if (overlay === undefined) project.overlays.delete(fileKey);
      else project.overlays.set(fileKey, overlay);
      project.current = undefined;
    }
    if (project.current?.program.getSourceFile(file)?.text !== input.source) {
      project.current = buildRevision(project);
    }
    return project.current;
  }

  function observe(input: ModuleInput, current: ProjectRevision, file: string): void {
    const seen = new Set([canonicalPath(file)]);
    const pending = [file];
    for (const configuration of current.configurations) input.watch?.(configuration);
    for (const owner of pending) {
      for (const [key, dependency] of current.edges.get(canonicalPath(owner)) ?? []) {
        if (seen.has(key)) continue;
        seen.add(key);
        input.watchProbe?.(dependency.file, dependency.missing);
        if (!dependency.missing) {
          input.watch?.(dependency.file);
          pending.push(dependency.module ?? dependency.file);
        }
      }
    }
  }

  return {
    invalidate(file: string) {
      const key = canonicalPath(file);
      for (const project of projects.values()) {
        project.overlays.delete(key);
        if (project.current?.dependencies.has(key)) project.current = undefined;
      }
    },
    forModule(input: ModuleInput) {
      const file = toPosixModulePath(input.file.split('?', 1)[0]!);
      const sources = new Map<string, string>();
      let current: ProjectRevision | undefined;
      let prepared = false;
      function withProjectNode<T>(
        authored: ts.Node,
        read: (node: ts.Node, checker: ts.TypeChecker, program: ts.Program) => T,
      ): T | undefined {
        const source = authored.getSourceFile();
        if (source.fileName !== input.id || source.text !== input.source) return undefined;
        if (!prepared) {
          prepared = true;
          current = isAbsoluteModulePath(file) ? revision(input, file) : undefined;
          if (current !== undefined) observe(input, current, file);
        }
        const program = current?.program;
        const actual = program?.getSourceFile(file);
        if (actual === undefined || actual.text !== source.text) return undefined;
        const node = matchingProjectNode(actual, authored);
        return node === undefined ? undefined : read(node, program!.getTypeChecker(), program!);
      }
      const projectMembers: ProjectPropsMemberReader = (_source, annotation) => {
        const result = withProjectNode(annotation, (node, checker) =>
          ts.isTypeNode(node) ? checkerMembers(checker, node) : undefined,
        );
        if (result === undefined) {
          return {
            reason: 'the props annotation could not be matched to the TypeScript project source',
            node: annotation,
          };
        }
        for (const node of 'fields' in result
          ? result.fields.map((field) => field.node)
          : [result.node]) {
          if (node === undefined) continue;
          const declaration = node.getSourceFile();
          sources.set(input.toModuleId(declaration.fileName), declaration.text);
        }
        return result;
      };
      // Precise legacy refusals may inspect the declaration that this same
      // Program resolved. The syntax diagnostic never performs resolution.
      const resolveTypeModule: PropsTypeModuleResolver = (source, specifier) => {
        const from = source.fileName === input.id ? file : source.fileName;
        const target = current?.resolved.get(canonicalPath(from))?.get(specifier.text);
        const result = target === undefined ? undefined : current?.program.getSourceFile(target);
        if (result !== undefined) sources.set(input.toModuleId(result.fileName), result.text);
        return result;
      };
      return {
        resolve: Object.assign(resolveTypeModule, {
          projectMembers,
          withProjectNode,
          toModuleId: input.toModuleId,
        }),
        source: (id: string) => sources.get(id),
      };
    },
  };
}

const projectOwner = Symbol('openElement compiler project owner');

/** Compiler plugin instances in the same host build can share a project owner. */
export function createCompilerProjectHandle() {
  let owner: ReturnType<typeof createCompilerTypeProjects> | undefined;
  const get = () => (owner ??= createCompilerTypeProjects());
  return {
    get,
    reset() {
      owner = undefined;
    },
    invalidate(file: string) {
      owner?.invalidate(file);
    },
    capability: {
      [projectOwner]: get,
      adoptProjectFrom(other: unknown): boolean {
        if (typeof other !== 'object' || other === null || !(projectOwner in other)) return false;
        const getOther = other[projectOwner];
        if (typeof getOther !== 'function') return false;
        const source = getOther();
        if (owner !== undefined && owner !== source) return false;
        owner = source;
        return true;
      },
    },
  };
}
