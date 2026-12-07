import ts from 'typescript';
import {
  createModuleEffectRecorder,
  createProjectModuleCache,
  type CompilerModuleProject,
  type CompilerProjectHandle,
  type CompilerTypeProjects,
  type ModuleInput,
  type ProjectModuleResolver,
  type ProjectTypeObservation,
  projectOwner,
} from './project-module-cache.ts';
import {
  authoredPropsField,
  type ProjectPropsMemberReader,
  type PropsTypeField,
  type PropsTypeModuleResolver,
  type PropsTypeResolution,
} from './semantic-core/props-type.ts';
import {
  isAbsoluteModulePath,
  isTypeScriptSourcePath,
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
  configuration: ProjectConfiguration | undefined;
  readonly entries: Map<string, string>;
  readonly overlays: Map<string, string>;
  current?: ProjectRevision;
  /** Previous Program handed to `ts.createProgram({ oldProgram })` for structural reuse. */
  lastProgram?: ts.Program;
  /** The configuration the previous Program was built from; reuse is only sound when unchanged. */
  lastConfiguration?: ProjectConfiguration | undefined;
}

interface ProjectRevision {
  readonly program: ts.Program;
  readonly edges: ReadonlyMap<string, ReadonlyMap<string, Dependency>>;
  readonly resolved: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly dependencies: ReadonlySet<string>;
  readonly ambient: readonly Dependency[];
  readonly declarationCandidate: (file: string) => boolean;
}

export type {
  CompilerModuleProject,
  CompilerProjectHandle,
  CompilerTypeProjects,
  ModuleInput,
  ProjectModuleResolver,
  ProjectTypeObservation,
};
export { projectOwner };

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

interface ProjectConfiguration {
  readonly file: string;
  readonly parsed: ts.ParsedCommandLine | undefined;
  readonly files: ReadonlySet<string>;
  readonly dependencies: ReadonlyMap<string, Dependency>;
}

function readProjectConfiguration(file: string): ProjectConfiguration {
  const dependencies = new Map<string, Dependency>();
  function readFile(path: string): string | undefined {
    const source = ts.sys.readFile(path);
    dependencies.set(canonicalPath(path), { file: path, missing: source === undefined });
    return source;
  }
  const candidate = ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    {
      ...ts.sys,
      readFile,
      fileExists(path) {
        const exists = ts.sys.fileExists(path);
        const normalized = toPosixModulePath(path);
        if (normalized.endsWith('.json') && !normalized.includes(NODE_MODULES)) {
          dependencies.set(canonicalPath(path), { file: path, missing: !exists });
        }
        return exists;
      },
      onUnRecoverableConfigFileDiagnostic() {},
    },
  );
  const parsed =
    candidate?.errors.some((error) => error.code !== 18003) === true ? undefined : candidate;
  return { file, parsed, files: new Set(parsed?.fileNames.map(canonicalPath)), dependencies };
}

function inWildcardDirectories(parsed: ts.ParsedCommandLine | undefined, file: string): boolean {
  return Object.entries(parsed?.wildcardDirectories ?? {}).some(([path, flags]) => {
    const directory = canonicalPath(path);
    return flags === ts.WatchDirectoryFlags.Recursive
      ? file.startsWith(directory.endsWith('/') ? directory : directory + '/')
      : moduleFileDirectory(file) === directory;
  });
}

function contributesAmbientTypes(source: ts.SourceFile): boolean {
  return (
    !ts.isExternalModule(source) ||
    source.statements.some(
      (statement) =>
        ts.isModuleDeclaration(statement) &&
        ((statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0 ||
          ts.isStringLiteral(statement.name)),
    )
  );
}

function watchDependency(input: ModuleInput, dependency: Dependency): void {
  input.observe?.file(dependency.file, dependency.missing);
  if (!dependency.missing) input.watch?.(dependency.file);
}

function buildRevision(input: ProjectInput): ProjectRevision {
  const parsed =
    input.configuration?.parsed ??
    ts.parseJsonConfigFileContent({}, ts.sys, input.root, INFERRED_OPTIONS);
  const rootNames = new Map(parsed.fileNames.map((name) => [canonicalPath(name), name]));
  for (const [key, file] of input.entries) rootNames.set(key, file);
  const host = ts.createCompilerHost(parsed.options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => input.overlays.get(canonicalPath(file)) ?? readFile(file);
  host.fileExists = (file) => input.overlays.has(canonicalPath(file)) || fileExists(file);
  let setExternalModuleIndicator: ts.CreateSourceFileOptions['setExternalModuleIndicator'];
  host.getSourceFile = (file, options, onError) => {
    if (typeof options !== 'number' && rootNames.has(canonicalPath(file))) {
      setExternalModuleIndicator ??= options.setExternalModuleIndicator;
    }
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
  const dependencies = new Set(input.configuration?.dependencies.keys());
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
  // A one-file edit rebuilds the Program; handing TypeScript the previous one
  // lets it reuse every unchanged SourceFile and its symbols instead of scanning
  // and binding the whole graph again. Only sound while the configuration is
  // the same one the previous Program was created from.
  const oldProgram =
    input.lastConfiguration === input.configuration ? input.lastProgram : undefined;
  const program = ts.createProgram({
    rootNames: [...rootNames.values()],
    options: parsed.options,
    host,
    projectReferences: parsed.projectReferences,
    oldProgram,
  });
  input.lastProgram = program;
  input.lastConfiguration = input.configuration;
  const ambient: Dependency[] = [];
  for (const source of program.getSourceFiles()) {
    const path = canonicalPath(source.fileName);
    dependencies.add(path);
    if (
      !path.includes(NODE_MODULES) &&
      !program.isSourceFileDefaultLibrary(source) &&
      contributesAmbientTypes(source)
    ) {
      ambient.push({ file: source.fileName, missing: false });
    }
  }
  const declarationCandidate = (file: string) => {
    const path = canonicalPath(file);
    if (
      path.includes(NODE_MODULES) ||
      !isTypeScriptSourcePath(path) ||
      (!rootNames.has(path) && !inWildcardDirectories(parsed, path))
    ) {
      return false;
    }
    const text = ts.sys.readFile(file);
    if (text === undefined) return false;
    // Reuse TypeScript's configured module detection for a candidate the
    // previous Program could not see, without creating another Program.
    const source = ts.createSourceFile(file, text, {
      languageVersion: parsed.options.target ?? ts.ScriptTarget.Latest,
      impliedNodeFormat: ts.getImpliedNodeFormatForFile(file, undefined, ts.sys, parsed.options),
      setExternalModuleIndicator,
    });
    return contributesAmbientTypes(source);
  };
  return { program, edges, resolved: resolvedModules, dependencies, ambient, declarationCandidate };
}

/** Match a compiler node to the exact original node in the Program's source. */
function matchingProjectNode(source: ts.SourceFile, authored: ts.Node): ts.Node | undefined {
  const start = authored.getStart();
  const end = authored.end;
  const docOwner = ts.findAncestor(authored, ts.isJSDoc)?.parent;
  const matches = (node: ts.Node) =>
    node.kind === authored.kind && node.end === end && node.getStart(source) === start;
  function find(node: ts.Node): ts.Node | undefined {
    if (node.pos > start || node.end < end) return undefined;
    if (matches(node)) return node;
    // JSDoc sits on the enclosing declaration, outside the parameter's span.
    // Walk only the original attachment on the matching declaration.
    if (docOwner?.kind === node.kind && docOwner.pos === node.pos && docOwner.end === node.end) {
      for (const doc of ts.getJSDocCommentsAndTags(node)) {
        if (!ts.isJSDoc(doc) || doc.parent !== node) continue;
        const match = find(doc);
        if (match !== undefined) return match;
      }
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
export function createCompilerTypeProjects(): CompilerTypeProjects {
  const projects = new Map<string, ProjectInput>();
  const configurations = new Map<string, ProjectConfiguration>();
  const moduleCache = createProjectModuleCache();

  function configurationFor(
    path: string,
    module: ModuleInput,
    file: string,
  ): ProjectConfiguration | undefined {
    const entry = canonicalPath(file);
    const seen = new Set<string>();
    const candidates: ProjectConfiguration[] = [];
    let incomplete = false;
    function read(config: string): ProjectConfiguration {
      const key = canonicalPath(config);
      let data = configurations.get(key);
      if (data === undefined) {
        data = readProjectConfiguration(config);
        configurations.set(key, data);
      }
      for (const dependency of data.dependencies.values()) watchDependency(module, dependency);
      return data;
    }
    const nearest = read(path);
    if (nearest.parsed === undefined) return undefined;
    if (nearest.files.has(entry) || !nearest.parsed.projectReferences?.length) return nearest;
    function visit(config: string): void {
      const key = canonicalPath(config);
      if (seen.has(key)) return;
      seen.add(key);
      const data = read(config);
      if (data.parsed === undefined) incomplete = true;
      else if (data.files.has(entry)) candidates.push(data);
      else
        for (const reference of data.parsed.projectReferences ?? []) {
          visit(ts.resolveProjectReferencePath(reference));
        }
    }
    seen.add(canonicalPath(path));
    for (const reference of nearest.parsed.projectReferences)
      visit(ts.resolveProjectReferencePath(reference));
    // A solution describes a graph, not another set of options for its files.
    // Only a unique owning project proves which configuration applies.
    return !incomplete && candidates.length === 1 ? candidates[0] : undefined;
  }

  function revision(input: ModuleInput, file: string): ProjectRevision | undefined {
    const path = ts.findConfigFile(moduleFileDirectory(file), ts.sys.fileExists);
    const configuration = path === undefined ? undefined : configurationFor(path, input, file);
    if (path !== undefined && configuration === undefined) return undefined;
    const root =
      configuration === undefined
        ? (input.root ?? moduleFileDirectory(file))
        : moduleFileDirectory(configuration.file);
    const key = canonicalPath(configuration?.file ?? root);
    let project = projects.get(key);
    if (project === undefined) {
      project = { configuration, root, entries: new Map(), overlays: new Map() };
      projects.set(key, project);
    } else if (project.configuration !== configuration) {
      project.configuration = configuration;
      project.current = undefined;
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
    // Global declarations can contribute through project membership without an
    // import edge from the component. Follow their real module edges as well.
    input.observe?.declarationScope(current.declarationCandidate);
    for (const dependency of current.ambient) {
      const key = canonicalPath(dependency.file);
      if (seen.has(key)) continue;
      seen.add(key);
      watchDependency(input, dependency);
      pending.push(dependency.file);
    }
    for (const owner of pending) {
      for (const [key, dependency] of current.edges.get(canonicalPath(owner)) ?? []) {
        if (seen.has(key)) continue;
        seen.add(key);
        watchDependency(input, dependency);
        if (!dependency.missing) pending.push(dependency.module ?? dependency.file);
      }
    }
  }

  return {
    analyzeModuleForGraph: moduleCache.analyzeModuleForGraph,
    invalidate(file: string, event: 'create' | 'delete' | 'update' = 'update') {
      // A single edited file invalidates the type-dependent layers, not the
      // parsed ASTs: the frontend IR embeds resolved props facts and must be
      // rebuilt, but re-parsing every module in the graph was pure waste.
      moduleCache.invalidateTypeDependent();
      const key = canonicalPath(file);
      for (const [id, configuration] of configurations) {
        const membershipChanged =
          event !== 'update' &&
          /\.(?:[cm]?ts|tsx|jsx?)$/u.test(key) &&
          inWildcardDirectories(configuration.parsed, key);
        if (membershipChanged || configuration.dependencies.has(key)) configurations.delete(id);
      }
      for (const project of projects.values()) {
        project.overlays.delete(key);
        if (project.current?.dependencies.has(key) || project.current?.declarationCandidate(key)) {
          project.current = undefined;
        }
      }
    },
    forModule(input: ModuleInput) {
      const file = toPosixModulePath(input.file.split('?', 1)[0]!);
      const sources = new Map<string, string>();
      const slot = moduleCache.slot(canonicalPath(file), input.id, input.source);
      const recorder = createModuleEffectRecorder(input, sources);
      const recordedInput: ModuleInput = { ...input, observe: recorder.observe };
      let current: ProjectRevision | undefined;
      let prepared = false;
      function withProjectNode<T>(
        authored: ts.Node,
        read: (node: ts.Node, checker: ts.TypeChecker, program: ts.Program) => T,
      ): T | undefined {
        const source = authored.getSourceFile();
        if (source.fileName !== input.id || source.text !== input.source) return undefined;
        recorder.markProjectUsed();
        if (!prepared) {
          prepared = true;
          current = isAbsoluteModulePath(file) ? revision(recordedInput, file) : undefined;
          if (current !== undefined) observe(recordedInput, current, file);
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
          recorder.recordDeclaration(declaration.fileName, declaration.text);
        }
        return result;
      };
      // Precise legacy refusals may inspect the declaration that this same
      // Program resolved. The syntax diagnostic never performs resolution.
      const resolveTypeModule: PropsTypeModuleResolver = (source, specifier) => {
        const from = source.fileName === input.id ? file : source.fileName;
        const target = current?.resolved.get(canonicalPath(from))?.get(specifier.text);
        const result = target === undefined ? undefined : current?.program.getSourceFile(target);
        if (result !== undefined) {
          recorder.markProjectUsed();
          recorder.recordDeclaration(result.fileName, result.text);
        }
        return result;
      };
      return {
        resolve: Object.assign(resolveTypeModule, {
          projectMembers,
          withProjectNode,
          toModuleId: input.toModuleId,
        }),
        source: (id: string) => sources.get(id),
        parsed: () => slot.parsed(),
        frontend: (admitDefault, compile) =>
          slot.frontend(
            admitDefault,
            (parsed) => recorder.run(() => compile(parsed)),
            recorder.replay,
          ),
        componentAnalysis: (analyze) =>
          slot.componentAnalysis(() => recorder.run(analyze), recorder.replay),
      };
    },
  };
}

/** Compiler plugin instances in the same host build can share a project owner. */
export function createCompilerProjectHandle(): CompilerProjectHandle {
  let owner: CompilerTypeProjects | undefined;
  const get = () => (owner ??= createCompilerTypeProjects());
  return {
    get,
    reset() {
      owner = undefined;
    },
    invalidate(file: string, event?: 'create' | 'delete' | 'update') {
      owner?.invalidate(file, event);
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
