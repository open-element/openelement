/**
 * Shared harness for packed-artifact consumer qualification of Framework Mode
 * applications (Beta.2.2, #1339 §11): prove that the pack:dry-run tarballs —
 * not the workspace source — support the complete notes-app flow on the
 * compiled native renderer. The harness (tools/release/consumer-packaged-native.ts)
 * supplies a PackedAppLegSpec (app sources, probes, dev-feedback edits); this
 * module used to own the shared process/server/temp-project lifecycle, the
 * cell framework, the HTTP and form probes, the dev-feedback session and the
 * Playwright continuation probes in one file; those responsibilities now live
 * in cohesive siblings behind this stable entry:
 *
 *   - consumer-packaged-process.ts — subprocess runner, consumers' runners,
 *     ephemeral-port reservation, hermetic-resolution check;
 *   - consumer-packaged-server.ts — the lifecycle server + dev-session page
 *     polling/edits/port-release assertions;
 *   - consumer-packaged-cells.ts — the named verification-cell framework;
 *   - consumer-packaged-probes.ts — the generated Playwright probe scripts;
 *   - consumer-packaged-browser-phases.ts — leg spec, HTTP/form probes,
 *     browser-continuation classification, dev warmup;
 *   - consumer-packaged-session.ts — dev-feedback and start-server sessions;
 *   - consumer-packaged-tarballs.ts — tarball freshness and consumer project
 *     generators;
 *   - consumer-packaged-leg.ts — the complete qualification runner.
 *
 * The boundary cell delegates to the
 * artifact readers once staging and the build have produced their inputs.
 *
 * The observational rule for packaging defects: qualify the PACKED artifact,
 * never the workspace source. The harness stages a scratch consumer OUTSIDE
 * the repository (so the workspace auto-alias in workspace-alias.ts cannot
 * substitute workspace source), installs the tarballs hermetically through an
 * explicit package.json (file: deps + pinned externals) plus a
 * pnpm-workspace.yaml overriding every packed @openelement/* spec back to its
 * own file: tarball (consumerPnpmOverridesYaml), materializes a
 * minimal notes app modeled on tests/fixtures/router-native-framework/ using
 * only published specifiers, and then runs the verification cells:
 *
 *   install                hermetic npm install of the tarballs + the pnpm
 *                          overrides that keep every pnpm resolution path on
 *                          the same tarballs
 *   types                  the consumer's own `check` script (tsc) against
 *                          the packed .d.ts
 *   dev                    public dev command (the package.json `dev` script =
 *                          vite dev over the packed router plugin): live SSR
 *                          probes for
 *                          /, /notes, detail, both 404 channels, form 422/303,
 *                          browser continuation, source-edit feedback (page
 *                          component AND route module edits must reach the
 *                          served document; SSR re-render + full reload is the
 *                          promised feedback path, no component HMR claimed),
 *                          a broken edit must surface as a 500 (never as
 *                          stale success), stop frees the port, restart works
 *   build                  packed cli/build emits dist/server/index.js + SSG
 *   start                  cli/start serves /, /notes, /notes/<seed>, 404
 *   form-422               POST /notes/new missing title -> 422
 *   form-303               POST /notes/new valid -> 303 + Location
 *   browser-continuation   chromium+firefox+webkit: island activates
 *                          without a full reload (the compiled kernel claims
 *                          the DSD). Each browser is an individually reported
 *                          PASS/FAIL unit; any single browser failure fails
 *                          the cell.
 *   boundary               dist/client asset scan + @openelement/router .d.ts
 *                          declaration-graph walk (no compiler/router-vite/
 *                          node:/workspace: edges, every edge resolves)
 *
 * Boundary notes: a rollup generateBundle module-id check (as in
 * consumer-packaged-element.ts) cannot be injected here — the packed
 * cli/build owns the island client build with configFile:false
 * (packages/router/src/cli/build-client.ts), so the consumer
 * vite.config plugin list never applies to the browser bundle. The
 * sanctioned alternative is a scan of the emitted dist/client assets: no
 * asset path or surviving import specifier may match the boundary pattern.
 * (A content substring scan would false-positive: the bundled compiled
 * kernel legitimately carries diagnostic strings naming the compiler, and
 * the client entry bundles the router's browser runtimes by design.)
 *
 * Playwright note: the browser cell runs as a child process on a generated
 * probe script (matching the invocation of consumer-packaged-element and the
 * fixture e2e tasks); the parent harness owns the server lifecycle. Probe
 * children run on the plain node host — browser automation needs no special
 * host permissions.
 *
 * Every cell prints a PASS/FAIL line so the #1339 §11 support matrix can be
 * filled from the log; any FAIL fails the harness run.
 */

export {
  type ProcessRunResult,
  type ProcessRunOptions,
  assertConsumerDoesNotResolveIntoRepository,
  reservePort,
  runConsumer,
  runConsumerOrThrow,
  runProcess,
} from './consumer-packaged-process.ts';
export { type ConsumerServerExercise, exerciseServer } from './consumer-packaged-server.ts';
export {
  PACKED_APP_CELL_NAMES,
  type PackedAppCellName,
  type PackedAppOutcome,
  type PackedAppRenderer,
} from './consumer-packaged-cells.ts';
export {
  type BrowserProbeContext,
  type PackedAppLegSpec,
  type PackedAppProbe,
  classifyBrowserProbeFailure,
} from './consumer-packaged-browser-phases.ts';
export {
  assertPackedTarballsFresh,
  consumerPnpmOverridesYaml,
} from './consumer-packaged-tarballs.ts';
export { qualifyPackedAppLeg } from './consumer-packaged-leg.ts';

export {
  DECLARATION_LEAK_PATTERN,
  declarationTypeEdges,
  walkPackedDeclarations,
  type PackedDeclarationWalk,
} from './consumer-packaged-graphs.ts';
export {
  assertAuthoredSourceMap,
  decodeSourceMapMappings,
  type AuthoredSourceMapEvidence,
  type DecodedSourceMapSegment,
} from './consumer-packaged-source-maps.ts';
