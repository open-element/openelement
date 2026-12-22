---
status: active
topic: Beta1 scope and acceptance
summary: Application compatibility, progressive enhancement and the maintenance cost of direct and integrated solutions.
---

# Beta1 implementation and acceptance

Start with a quote that a user can read, edit and submit as HTML without
JavaScript. Enhance individual interactions without losing input or submitting
twice. Verify the same journey through upgrades, failures and rollback.

No package has a permanent claim on an implementation. This includes Router.
For each change, try the platform and established upstream tools first.
Compare a direct integration with the OE path on the same application.
Count application setup, shipped bytes, custom code, dependencies and ongoing
tests and release work. Keep a thin integration where it saves work. Where
upstream already meets the contract, remove duplicate work after checking
compatibility. Keep custom behavior only for a demonstrated gap and identify
what would allow its removal. Apply this to tooling and governance too.

Use Web standards and documented public APIs. Keep plugin integrations
at their boundaries. Experimental APIs require an optional path and a
tested fallback. Do not depend on private fields, deep imports outside
package exports, undocumented behavior or inferred output conventions.
Use public metadata and observable behavior in tests. Consolidate duplicate
checks and task lists while retaining distinct failure cases and release
evidence. Apply the same rules to the repository tools.

Keep existing Native, Lit and mixed applications working. Judge ISR, streaming
SSR and streaming islands by useful HTML delivery, cache isolation, cancellation
and safe interaction before and after upgrade. Preserve zero inline script
and style output. The cards below describe outcomes and regression coverage,
not a requirement to build a separate product for every capability.

Start at a23c1cec4ef49839a489455c1138b3e092f8af44. Keep the
[Alpha20 exit conditions](./alpha20-plan.md#exit-to-beta1) open until evidenced.
Every row below belongs to Beta1. Open means unresolved. A probe tests a hypothesis.
A local pass still needs verification on the combined candidate.

The [organization board](https://github.com/orgs/open-element/projects/7/views/1)
tracks the release. The [Beta1 board](https://github.com/orgs/open-element/projects/8/views/1)
tracks its 22 cards. A read-only check on 2026-12-20 found the release in
progress and all cards still marked to do. Use the IDs below to reconcile
local evidence. For FULL-01, FULL-02 and their references in B1-02 and
B1-03, the revised application scope below supersedes old toolkit wording.

## Provenance and status

**Status: not a frozen candidate and not a release acceptance.** This ledger is
the Beta 1 implementation record. The original integration candidate it records
is PR #1926 at `b548150741415d3e369aeae4c6729769e62bb45b` (one commit on base
`a23c1cec4ef49839a489455c1138b3e092f8af44`), recorded on 2026-12-22
(Asia/Shanghai). Review findings were addressed by follow-up commit(s) on this
branch (see `git log` and the PR head). The committed-head status below
documents `b54815074` as the review baseline; local verification of the
follow-up tree is recorded in the PR description, and hosted checks on the
current head remain the authority for merge and release qualification.

**Committed-head status at `b54815074` (observed 2026-12-22 16:47 CST,
GitHub Actions run `51012780975`):** required checks were **not green**.
`lint` and `pack` passed; `test` failed in
`packages/create/__tests__/starter-template.test.ts` (README exact-version pin),
`e2e` failed in `www/e2e/registry-lookup.spec.ts` (stale `speculation` type
assertion), and `CodeQL` reported 10 alerts (5 high, 4 medium, 1 note). The
heavy qualification jobs (`e2e-full`, `bfcache`, `node-serve-smoke`,
`packed-consumer-matrix`, `fresh-install`) were skipped. Locally,
`pnpm exec vp run --no-cache check` passed. A direct full non-browser run
reproduced the `create` failure; its 26 `www` missing-`www/dist` failures were
a run-order artifact (the root `test` script runs `site:build` first), and the
30 `www` test files / 234 tests passed after `site:build`. This is neither a
green candidate nor final acceptance; B1-03 remains open, and each section
names its own remaining limits.

**Toolchain and commands.** Node `v24.18.0`, pnpm `12.8.1`, Vite `8.1.7`;
browser evidence names Chromium `147.0.7727.15`, Firefox `148.0.2` and WebKit
`26.4` unless a section states otherwise. The canonical entry points are in
[the agent contract](../agent-contract.md): `pnpm exec vp run --no-cache check`,
`pnpm exec vp run --no-cache test:node` (run `pnpm exec vp run --no-cache
site:build` first when invoking `www` tests directly), `pnpm exec vp run
--no-cache site:build`, and the per-example `node --test` commands in each
example README. `node tools/repo/check-seams.ts` reported 235 seam rows at
`b54815074`; earlier checkpoints that mention 230 seam rows are historical.
Checkpoint sections name the relevant focused test files and package SHA-256
digests.

**Tree and checkpoint mapping.**

| Evidence | Identity | What it can establish |
| --- | --- | --- |
| Base | `a23c1cec4ef49839a489455c1138b3e092f8af44` (`origin/main`) | Parent commit; its `test` and `e2e` CI jobs were green on 2026-12-17 |
| Committed candidate | `b548150741415d3e369aeae4c6729769e62bb45b` (PR #1926) | The commit a reviewer can check out; head status above; local `check` pass; two deterministic regressions |
| Follow-up fixes | commit(s) after `b54815074` on this PR branch | Address the review findings; local check and tests are rerun (see PR description); read hosted checks on that head before treating it as a candidate |
| Historical checkpoint artifacts | Local uncommitted trees, including `3bb98dd7c3c517ae954dfb6830eb973f5478dea2` (not a commit object in this repository), with Alpha20 version labels and per-section package SHA-256 digests | Local implementation evidence only; it cannot be tied to a commit and does not qualify `b54815074` or any release |

Claims that name a commit are checkable from that commit. Claims in the
historical checkpoint sections that name only a local tree, local archives or
an uncommitted working-tree run are retained as local history and must be
re-run on the exact candidate SHA before being cited as merge or release
evidence. Hosted CI, a published upgrade or rollback, hosted response headers
and stream delivery, sustained memory, cloud application acceptance and
independent verification of a frozen candidate remain open.

## Applications and ownership

Use one quote and order workflow across published Alpha20, candidate Native,
Lit and mixed pages. Compare platform behavior with plain HTML and Fetch.
Use Astro with Lit as an external comparison for setup and delivery costs.
Track dependency trees, actual module loads, build work and browser output separately.
Use packed consumers outside the workspace with no source aliases.

| ID | Acceptance through the consumer interface |
| --- | --- |
| B1-00 | Recheck published framework and Oros pair, external journeys, manuals, installed website, localized RTL and canonical routes. Recount code against Alpha19 excluding new Oros, and report combined maintenance obligations and complexity separately. |
| B1-01 | Identify which platform, upstream or OE layer handles HTTP, routing, layouts, data, errors, assets and deployment. Check what Router still needs to coordinate. Preserve renderer ownership of serialization and DOM, Native compiler isolation, the seam registry and existing file classification. |
| FW-01 | Install HTTP and Lit FW without Element or OE Compiler. Run dev, build and start without loading either. Check Native configuration and cache reuse. |
| FW-02 | Serve complete Responses without wrapping. Render managed pages and layouts at ordinary URLs without a new template language. |
| FW-03 | Verify middleware, head, errors, redirects, separate cookies, HEAD, streams and cancellation on production Node and a real local Nitro build. Retest independent HTTP and Hono integration. |
| FW-04 | Use published Lit SSR, DSD and hydration with route entries. Check upgrade order, HMR recovery, no server leaks, optional Signals isolation and disposal. |
| FW-05 | Embed OE in Lit and Lit in Native. Exercise properties, slots, events, removal and history twice. One owner per DOM subtree, one effect per action, readable fallbacks. |
| FW-06 | Reproduce from public guides in a clean directory. Compare HTML, CSS and JS gzip, requests, SSR throughput, latency and memory under sustained load, cold builds and HMR recovery. |
| EL-01 | Build and pack a quantity selector and order editor without Router. Record versions, dependencies, exports and digest. |
| EL-02 | Consume compiled JS, types, styles and assets without OE compilation or Router. Identify shared runtime requirements. |
| EL-03 | Use the same digest in plain HTML, React, Vue, Lit and Native. Check initial and updated scalar and object properties, events and remount. |
| EL-04 | Embed the editor from a URL on another origin and nested path. Verify resource resolution, style isolation and failure recovery. |
| EL-05 | Check repeat registration, two versions, scoped registries and explicit fallback or conflict diagnostics. |
| EL-06 | Verify standard attributes, properties, slots, events, styling, focus and form participation. |
| EL-07 | Cross-check public declarations, component manifest, examples and offline manual from installed artifacts. |
| EL-08 | Repeat removal and remount. Verify subscriptions, observers, pending requests and listeners are disposed. |
| EL-09 | Measure one and many instances, multiple components, shared runtime reuse and incremental upgrade bytes. |
| EL-10 | Upgrade and roll back a component in an existing host. Preserve documented API, styles and event behavior. |
| FULL-01 | Supabase × Cloudflare × OE application trial. Check Workers build, session refresh, row policies and storage isolation. |
| FULL-02 | CloudBase × OE application trial. Verify target hosting, authentication, data permissions, file access and health checks. |
| B1-02 | Replay an edited Alpha20 application through upgrade and rollback. Record exact host, browser, platform and package support and gaps. |
| B1-03 | Freeze contracts only after independent combined review. Bind results to one candidate and artifact digests. Separate local, published and hosted evidence. |

Both cloud trials use provider tools directly. Exercise sign-in, SSR, two-user
order isolation, attachments, expiry, errors, preview and rollback from new and
edited projects. Keep provider configuration separate. No full-stack packages,
shared cloud SDK or mandatory cloud dependencies. Record unavailable credentials
or unauthorized deployments as unverified.

### B1-03 proposed API boundaries

These classifications guide the freeze review. Promotion still needs
independent consumer evidence and the applicable owner decision.

| Review category | Consumer contract |
| --- | --- |
| Stability candidates | Documented Router authoring, HTTP, Route Mode, document, Vite and host integrations. Documented Element authoring, signals, HTML and styles. Router and Create commands, including their aliases. Check each with its stated peers. |
| Tooling | Compiler analysis, Vite and package production, Protocol records, Element build utilities, Router CLI modules and generated server runtime. Review the host and artifact versions together. A source declaration snapshot alone cannot prove an installed integration. |
| Experimental | UI and its six component entries, Element lifecycle intrinsics and generated host capabilities. Keep their browser tests and upgrade matrix separate from a stable API promise. See [ADR-0190](../adr/ADR-0190-generated-component-capabilities.md). |
| Internal | Explicit `internal/` exports and generated SSR producers. Read the package manifest's `ssrHostExport` for delivery. Applications should use the documented component exports. |
| Retired | The former Router Lit subpaths and renderer option stay retired. Application-owned Lit uses the HTTP integration described in [ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md). |

Compare installed export maps with the source snapshot and the packed
`agent-docs.json`. Load Element CSS declarations through tsconfig `types`,
check styles as assets and invoke Create through its installed binaries.
For UI, compare the named constructors with the Custom Elements Manifest
and the SSR producers with the delivery manifest. Record any other missing
or extra names before signing off.

## Regression ledger

Run browser cases in Chromium, Firefox and WebKit. Delay scripts, click and type
before upgrade, then check node identity, focus, live input, FormData and a sibling
counter. Exercise reconnect, keyed list reorder and navigation. With JS disabled,
check reading and normal form submission. Preserve independent cases even when
fixes share a cause.

| ID | State | Reproduction and required outcome |
| --- | --- | --- |
| R01 | Local pass | SSR static and dynamic select value, option selected, single and multiple selection. Compare parsed options with claim, edit and reset without losing island events. |
| R02 | Local pass | SSR static and dynamic textarea value, empty, escaped and leading newline text. Match parsed default text, preserve typed value and update once. |
| R03 | Local pass | Compare direct tr and explicit tbody, including keyed rows. Claim browser-inserted groups and preserve row identity. |
| R04 | Local fix | Mount packed open-input with value abc. Trace onConnect versus control creation. Compare visible value, host and FormData on first mount, SSR, reset and reconnect. |
| R05 | Local pass | Destroy the socket after POST upload, return a stream after abort. Require cancellation once as for disconnect after first byte. Force GC before disconnect with only the signal retained. Preserve completed requests. See node-http-abort.test.ts and node-http-serve.test.ts. |
| R06 | Local fix | Cancel click in capture before open-button handles it. Suppress submit and reset. Check keyboard activation, validation, uncancelled single action and disabled controls. |
| R07 | Local fix | Toggle disabled fieldset around open-input. Compare native Tab, focus(), accessibility, editing, validation, submission and first legend exception. Restore without changing host preference. |
| R08 | Local diagnostic | Compile a div inside p. Diagnose parser reparenting at the authored location before activation. Keep valid phrasing children and R03 working. |
| R09 | Local fix | Compile linearGradient in SVG. Check supported casing, namespace, attributes, SSR and client updates. Diagnose unsupported syntax precisely. |
| R10 | Local pass | Exercise ABI describeCandidate with untracked files, nested repository entries and directory symlinks. Avoid EISDIR and outside traversal. Preserve deterministic overlay invalidation and offline diagnostics. |
| R11 | Local pass | Insert ordinary DSD via partial morph and compare initial load. Preserve delegatesFocus, upgrade, focus and interaction. |
| R12 | Local optimization | Rebuild event-only page alone and with list routes. Recheck historical 9686 versus 13666 gzip bytes. Attribute by request and module, remove avoidable costs and compare cold and warm navigation. |
| R13 | Keep the template path | Compare native DSD parsing with current insertion for nested roots, unsupported browsers and scoped registries. Adopt only with equivalent behavior and smaller maintenance cost. |
| R14 | Local pass | Compare direct event bindings against current emission. Measure bytes, pre-upgrade interaction, cancellation, listener count and cleanup. |
| R15 | Local optimization | Compare simpler text claim on empty, escaped, adjacent and changing text. Retain mismatch diagnostics and node identity. Measure generated and loaded bytes. |
| R16 | Local contract | Put two visible-strategy instances of one tag far apart. Trace module load, definition, upgrade and effects separately. Document tag scope and verify removed hosts and re-entry. |
| R17 | Local guard | Define before parsing, during parsing and after insertion. Verify single initialization, no lost interaction and correct reconnect. |
| R18 | Local pass | Split HTML across host, DSD template, children and closing tags. Delay script and response independently. Verify final DOM, upgrade timing and interruption cleanup. |

### Streaming SSR and Streaming Islands

Added to Beta1 on 2026-12-20. Track these as local acceptance items under
the existing board cards. R17 and R18 remain parser and interruption
regressions. Splitting a finished document or streaming a file alone cannot
qualify either item.

- **FW-03a Streaming SSR** (FW-02, FW-03, FW-06). Stream a managed page
  before slow data resolves. Verify early visible HTML against a buffered
  control, one head and status, HEAD, backpressure, cancellation, errors
  before and after commitment, and usable HTML without scripts. Compare
  dev and production, Node and Worker, first byte, paint, total time,
  gzip sizes, memory and runtime cost. Keep renderer ownership and the
  ordinary buffered path.
- **FW-04a Streaming Islands** (FW-04, FW-05, B1-02). Activate a complete
  island while a later island is still pending. Verify independent loading
  and failures in both orders, same-tag upgrade safety, DSD, Native and Lit
  interoperability, one activation per host, preserved typing, focus,
  selection and list identity, retry after truncation and no-JS links.
  Measure first successful interaction before EOF in three engines. Test
  delayed scripts and late data separately. Keep ordinary pages free of
  streaming-specific client code.

These are delivery and interaction requirements. A separate remote
component service is not required to exercise them.

### FW-03b incremental static regeneration

Track ISR under FW-03 with FW-04 and FW-06. Start with a public quote
page in the independently installed application. Keep caching opt-in
and storage owned by the host. Preserve ordinary SSR, static output and
the Router's independent distribution.

- Compare build output, cold generation, fresh hits, stale delivery,
  concurrent refresh and explicit invalidation. Publish complete versions
  atomically. A late refresh must never undo an invalidation.
- Stream a cold response before its tail is ready. Bound retained bytes
  and test cancellation, truncation, late failure and slow readers.
  The quote example can return a well-formed HTTP 200 fallback when the
  second supplier fails. Require application success before replacing a
  good snapshot. Define a maximum age for stale delivery.
- Separate public variants and deployments. Bypass shared reuse for
  credentials, private data and mutations. Verify cookies, conditional
  requests, HEAD, resource version compatibility and rollback.
- Exercise real navigation with scripts disabled, then Native and Lit
  interaction on cold and cached responses. Compare Node and Worker
  behavior including restart, storage failure and competing writers.

The [public quote experiment](../../examples/mixed-quote/README.md#regenerate-one-public-quote)
passed twelve ISR and five streaming tests with the installed Router.
Twelve stale readers shared one regeneration. The HTTP 200 fallback kept the good version.
Cancellation, oversize bodies and late writes after invalidation did not
publish. A local HTTP replay covered cold and fresh visits with scripts
on and off in Chromium, Firefox and WebKit (12 cases). Cold visits updated
the Native total before the Lit host arrived. Both totals responded on
hits with zero new renders. Native and Lit links navigated without JS.
WebKit locator clicks waited for EOF, so the replay used a mouse click
and observed the changed shadow text before the second host appeared.

This is an opt-in, single-process application check with Router `093c11ac`
and Compiler `78b6532d`. The cache accepts one anonymous URL and bounds
retained chunks at 16 KiB. A closing tag inside a comment reproduced a
false positive when the second supplier failed. The renderer now confirms
success per request and publication also requires EOF. A missing callback
skips publication. Thirteen request variants bypassed a warm snapshot
unchanged. The client and asset directories matched the previous build
byte for byte.
With `shareStreams` enabled on Node, three HTTP bursts of 24 cold readers
each triggered one render per burst. Eight disconnected and sixteen read
identical HTML each time. The old path started eleven renders for eleven
simultaneous misses. Tests also cover late joins, a paused reader,
upstream errors, private response headers and abort before headers.

A local Nitro Worker terminated two of three requests when sharing a
live stream across request contexts. The default now shares only completed
snapshots. In the temporary Worker harness all twelve cold requests
rendered separately and delivered prefixes in 20–27 ms on this replay. A fresh hit
needed no render. Twelve stale responses triggered one background render
via `req.waitUntil`. A final hit reused the result. This covers one local
isolate only.

The [two-build check](../../examples/mixed-quote/app/check-revisions.js)
covered independent snapshots at unit prices 10 and 17. Both builds had
the same manifest owner and five changed script paths. Altering one
candidate script failed the digest check. Restoring it passed. A local
Node HTTP replay switched builds on the first script request during a
stream. Removing old assets produced two 404s in each of Chromium,
Firefox and WebKit. Keeping both sets passed eight visits per engine,
including forward and reverse switches, cached Native and Lit interaction,
no-script navigation and a process restart on the same port. A restart
rendered once and the next visit reused that version with memory storage.

The [Node SQLite trial](../../examples/mixed-quote/README.md#persist-the-public-quote-on-node)
passed six storage tests alongside the seventeen ISR and streaming tests
on Node 24.18. Two processes started the same cold render. Only the first
completed publication advanced the revision. A purge during a later render
kept its row empty through EOF. A third process reused the next completed
1,081-byte version with zero renders. Lock tests covered read bypass,
cold and background write failures and explicit purge failure. A two-build
HTTP replay passed 18 visits across Chromium, Firefox and WebKit. All 12
post-restart visits reused the correct version with zero renders, including
no-script navigation. The in-memory Worker replay passed 26 requests.
SQLite checks are synchronous and local. They protect publication but
allow duplicate work. The default Worker still renders cold misses separately.

The optional [local Durable Object trial](../../examples/mixed-quote/README.md#coordinate-one-public-quote-on-local-workerd)
coordinated one public URL per release. Direct Wrangler bundling first
returned an HTTP 200 fallback because Lit lacked HTMLElement. The cache
refused publication. Loading Lit's server DOM shim restored both quotes.
With unit prices 10 and 17, each cold run rendered once for twelve
requests. The first reader cancelled and eleven finished, including a
late join. The first reader saw the complete first script at 57 and 36 ms
respectively, the late join at 86 and 64 ms from burst start. The runs
finished at 1641 and 1569 ms. The earlier independent Worker run used
a different arrival pattern. These timings do not isolate object overhead.

Twelve stale hits triggered one refresh. Four fresh process starts,
including rollback, reused the expected version without rendering.
Both entry scripts loaded and cookie, authorization and no-cache requests
bypassed the object. Separate SQLite records contained totals 20 and 34.
The default Nitro encoding checks and 26 Node tests still passed.
Hosted latency, last-reader cancellation through proxies, sustained
load and production rollout remain open.

A follow-up [stream isolation regression](../../examples/mixed-quote/app/check-isr.js)
reproduced three failures. A reader modified a Node Buffer and changed
the concurrent response, a late join and the next hit. A stream error
without a reason returned partial HTML as a success. Empty chunks filled
the replay buffer and a paused reader's queue without using the byte
budget. The example copies bytes, propagates errors and skips empty chunks.
All 15 ISR, five streaming and six SQLite tests passed on Node 24.18.
Three HTTP bursts each served 16 complete responses from one render
with eight cancellations. Local workerd passed the 26-request replay.

For a synthetic stream of 100,000 empty chunks and five payload bytes,
one reader consumed the body while the other paused. Before EOF, after
forced GC, the median increase in Node heap usage across three fresh
processes fell from 66,896,616 to 95,504 bytes. This measures queued
data in that scenario. The 16 KiB payload budget excludes object
overhead, and sustained process memory remains open.

A later Node 24.18 run used the installed production quote handler.
A private response previously detached the first reader from upstream
abort after headers. Two simultaneous Set-Cookie responses now have
independent producers. Aborting each rejected its pending read and
cancelled only its own source. A retry returning public-looking headers
could not publish. All 17 ISR, five streaming and six SQLite tests passed.

For the memory comparison both versions included the cancellation fix.
Each fresh process ran 48 rounds in about 73 seconds with forced GC at
each boundary. Invalidate once per round, start 24 readers, abort eight
after the prefix, verify both quotes for the other 16, then read 16 batches
of 16 hits. Each run served 12,288 identical hits with 48 renders, 768
complete cold reads and 384 cancellations. No request abort listeners
remained after the cold reads.

| Snapshot response | Final used heap B | Final RSS B |
| --- | ---: | ---: |
| Blob | 40,667,168 | 122,290,176 |
| Uint8Array with content type | 12,143,560 | 100,483,072 |

An isolated Response consumption loop also reproduced growth with Blob
and Blob slices. A separate in-memory SQLite run read a 1,081-byte UTF-8
quote 12,800 times with one render. Final post-GC heap fell from
36,861,064 to 7,168,016 bytes. Tests mutated a cached response without
altering subsequent hits. These in-process results do not measure remote
HTTP delivery, long-running service stability or Worker memory.

After the byte-array change the Wrangler 4.168.0 local replay passed
both price builds and rollback. Cold prefixes arrived in 65 and 21 ms.
Each burst finished eleven reads on one render. Four restarts reused
the corresponding SQLite snapshot with zero renders. Twelve stale
readers shared one refresh. Both scripts and private bypasses passed.

The [direct disconnect test](../../examples/mixed-quote/README.md#check-disconnects-on-a-direct-workerd-socket)
used a fresh SQLite directory on workerd 2026-11-23. Resetting the only
TCP connection after the prefix prevented reuse. A reset with another
reader present preserved that reader and the next hit. The same check
through Wrangler dev failed with render count one instead of two.
Cancelling a Fetch reader without forcing TCP reset also allowed reuse
on a direct connection. These tests observe publication and render counts,
not the instant supplier work stops. Proxy and hosted guarantees remain open.

### FW-03b cancellation during a burst

Immediately resolved reads could keep the host from handling a disconnect
through EOF. An independent client reset its TCP connection after the
prefix on Node 24.18.0 and 26.15.1. Across both versions and shared and
independent renders, all 12 runs read 65,536 more times and published the
abandoned result. Yielding after each 512 reads let all 12 runs cancel
the supplier once and render again on retry. This is a scheduling interval,
not a bound on disconnect latency.

The [ISR tests](../../examples/mixed-quote/app/check-isr.js) cover empty
and single-byte chunks, including a second reader that must finish and
keep its cache hit. A local workerd 2026-11-23 timer probe also interrupted
all four bursts. A proxy that keeps its own upstream connection open still
cannot signal the browser's departure this way.

### FW-03b response handoff and HTTP load

The [ISR regression](../../examples/mixed-quote/app/check-isr.js) reproduced
an abort after upstream headers arrived but before the first subscriber
acquired the body. The caller saw AbortError while the producer missed
cancel. The producer now takes the reader before resolving the response.
Across nine microtask offsets, public and private responses, and shared
and request-local renders, each combination ran 100 times. Missed cancels
fell from 1,200 of 3,600 to zero. Direct workerd TCP resets again discarded
the orphan and preserved a shared render with one surviving reader.

The installed Beta1 rehearsal app passed 18 ISR, five streaming and six
SQLite tests on Node 24.18.0 with and without exposed GC. Over loopback
HTTP, a separate client process drove 60 rounds through the packed Node
adapter. Each round used 24 cold requests, eight disconnects after the
prefix and 16 batches of 16 warm hits before invalidation. The server
observed 16,800 requests, 480 aborts and 60 renders. The 960 complete cold
responses and 15,360 hits matched the same two-quote HTML.

| Round | Server heap after forced GC (B) | RSS (B) |
| ---: | ---: | ---: |
| 10 | 13,102,368 | 102,973,440 |
| 30 | 13,178,712 | 96,387,072 |
| 60 | 13,200,672 | 97,206,272 |

This short run leaves longer service lifetimes, natural GC and hosted
proxy cancellation open.

### FW-03b cancellation while waiting for headers

The [public quote example](../../examples/mixed-quote/app/quote-snapshot.js)
keeps the upstream Request alive until the last reader leaves. On Node
24.18.0, a supplier holding only its signal lost cancellation after GC.
Across shared and independent renders, before headers and during the
body, the signal fired in 0 of 400 cases before the change and 400 of
400 afterwards. The [tests](../../examples/mixed-quote/app/check-isr.js)
also check the reason and independent cancellation of private retries.

One supplier held its headers while one reader stayed and others left.
Racing each cancellation against the same unresolved promise retained
the rejection reasons. The render now notifies its current readers.
Six batches of 2,000 departures retained every reason before the fix
and none afterwards, measured with weak references after forced GC.
The final heap samples before releasing headers were 13.30 and 7.32 MB.
Three fresh processes per version with natural GC ended 100,000
departures at 214.4–214.5 MB and 66.5–66.6 MB of used heap respectively.
These are endpoint samples, not retained sizes. One more run with
96 MiB V8 old space completed 500,000 departures and one surviving
response. Over the last 400,000 departures, RSS samples ranged from
197,902,336 to 197,918,720 B. This exercises in-process fan-out only.

The same local pack run supplied Router, Element, Compiler and Protocol
to separate app and author installs. The packaged Node HTTP adapter
also served 48 groups of 16 loopback connections per version, split
between stalled headers and stalled bodies. All 24 surviving readers
finished. With no survivor, cancellation reached 0 of 24 supplier
signals before and all 24 after. Body cancellation alone succeeded in
both builds. The direct workerd reset check passed with fresh storage.
The 20 ISR, five stream and six SQLite checks passed both normally and
with exposed GC. Hosted proxy behavior and long service lifetimes
remain open.

### FW-03b stale refresh and slow readers

In the [quote example](../../examples/mixed-quote/README.md#regenerate-one-public-quote),
cancelling a paused reader above the capture limit used to wait for the
next supplier read. The remaining readers now resume independently.
Invalidation also releases a stalled background refresh. An expired
request that joined the stream can finish, even after the new version
has published. The old render cannot replace it.

Node 24.18.0 passed 19 ISR, five stream and six SQLite tests with and
without exposed GC. Across 12 invalidation timings, public and private
headers and shared and independent renders, all 2,400 probes cancelled
the old producer once and retained the replacement. Four supplier failures
before and after headers preserved the error, stale HTML and retry.
Direct workerd
passed the TCP reset check and served 12 stale requests with one refresh
after restart.

Two fresh Node servers used the revised example and the same rehearsal
packages. Each round invalidated the snapshot after 24 cold requests
(eight disconnected after the prefix) and 1,024 hits. Server memory
samples followed invalidation without forced GC. The two runs partly
overlapped. The 64 MiB setting limits V8 old space, not process RSS.

| Old space setting | Rounds | Heap used (MiB) | Old space used (MiB) | RSS (MiB) |
| --- | --- | ---: | ---: | ---: |
| Default | 1–20 | 16.9–43.2 | 9.9–20.1 | 107.3–166.3 |
| Default | 41–60 | 17.2–66.8 | 12.7–18.0 | 198.9–199.9 |
| 64 MiB | 1–20 | 13.8–31.4 | 9.1–17.1 | 99.1–133.0 |
| 64 MiB | 41–60 | 13.6–33.4 | 9.3–18.5 | 144.1–154.3 |
| 64 MiB | 101–120 | 12.4–31.4 | 8.7–18.6 | 159.0–164.1 |

Across 93 s at default settings and 187 s with a smaller old space,
188,640 requests yielded 180 renders, 1,440 disconnects and 187,200
matching decoded HTML responses. The default server recorded 14 major
collections. RSS grew even as used heap fell between samples. Keep
long-duration memory and hosted delivery open.

### R05 and FW-06 Node disconnect lifetime

On Node 24.18.0 the handler can retain only `request.signal`. Collecting
the Request before disconnect broke abort forwarding both while waiting
for headers and after a streamed prefix. Body cancellation alone still
worked. The [Node bridge](../../packages/router/src/internal/node-http.ts)
keeps the Request through the close listener and clears its reference at
detach. The [socket regression](../../packages/router/__tests__/node-http-abort.test.ts)
collects before destroying each connection.

Three runs per installed Router used 24 pending and 24 streaming requests
each. Before the fix no signal aborted. With the fix all 144 signals
aborted and all 72 streams cancelled once. Holding the signals through
four more collections left zero Requests reachable via WeakRef. An
intermediate build without the explicit release kept all 144 alive.
Only Router changed across the six rehearsal archives. Its SHA-256 is
`818d73e3a1dddf3c2f28a3039ddbd026070c02aa59e314a6634169488595e530`.

Each fresh process below served the same 1,081 HTML bytes for 65,536
warm GETs. A separate client scheduled 16 requests every 3 ms. Sample
RSS after each 1,024 requests. Measure heap after one idle second and
two forced collections. The first three controls wrote the same bytes
directly with node:http after constructing a Request.

| Node 24.18 | GET/s | Maximum sampled RSS MiB | Heap after GC MiB |
| --- | ---: | ---: | ---: |
| Request alone | 5335 | 100.7 | 11.6 |
| Separate AbortController | 5334 | 95.8 | 11.6 |
| Request with external signal | 5334 | 240.2 | 11.9 |
| Router bridge with fixed Response bytes | 5334 | 257.0 | 12.4 |
| Router bridge with ISR hit | 5334 | 259.2 | 11.5 |

Passing the external signal to Request reproduced much of the RSS
increase without a Router or ISR on the request path. Preserve disconnect
propagation. These local samples cannot establish a retained leak, a
long-term plateau or the same behavior on another runtime.

### FW-03a and FW-04a external scripts

The current [streamed page](../../examples/mixed-quote/app/stream.js)
uses `script-src 'self'`. It replaces the two inline scripts from the
earlier replay below with one [external classic script](../../examples/mixed-quote/app/public/quote-stream.js)
(407 B, 265 B gzip). Serve it alongside both module entries. It follows
the first complete island and starts the selected module. A second
reference after a repeated section releases its pending hosts.
The first script pauses parsing while it loads. With `async` on the
first reference, WebKit waited for the second section before upgrade
on all three routes. Keep `async` on the trailing reference only.

The production replay checked six HTML responses for inline scripts,
event attributes, CSS and embedded asset URLs. On the three streamed
routes in Chromium, Firefox and WebKit, the first total changed to 30
before the second section appeared. Blocking the classic file, disabling
JavaScript and delaying the file by 1.9 seconds passed 27 further cases.
The first two used native links and the delayed case updated both
sections independently. The packed app passed dev and start, 30 Node
streaming, ISR and SQLite checks, and 12 local Worker encoding cases.
The Worker served the same classic script bytes. Hosted CSP remains open.

HTTP application builds default to external assets. A small SVG used
only by SSR initially had a URL but no public file. The HTTP build now
publishes emitted assets alongside the client output, reuses the same
SVG referenced by CSS and rejects public file conflicts. The [HTTP
build tests](../../packages/router/__tests__/http-app.test.ts) exercise
both client and server-only applications. This checkpoint uses rehearsal
Router SHA-256 `73884a348031fd88a636ba06c794b05ddd2879f0e6a4828324d51cae59c1fc53`.

The subsequent source regression covers the default asset directory,
`static/media` and the output root. Previously SSR still linked to
`/assets/` with a custom directory, and an empty directory made the CSS
asset pattern absolute. The two builds now share the directory. Both
server-only and shared asset collisions invalidate publication. Repeat
the packed checks on this revision before qualifying a candidate.

### FW-03a and FW-04a earlier streamed quote replay

The [mixed example](../../examples/mixed-quote/README.md#compare-streamed-quotes)
uses the existing managed page body and two renderer-owned hosts. The
server renders Lit only after a simulated 1.5 second wait. The installed
Node 24 app passed dev and production with Router `093c11ac`. A loopback
proxy buffered the same production HTML for comparison. First reads
returned 606 bytes at 16 ms streamed and 1081 bytes at 1533 ms buffered.

| Engine | Dev | Production | Buffered production |
| --- | ---: | ---: | ---: |
| Chromium | 112 ms | 147 ms | 1604 ms |
| Firefox | 458 ms | 415 ms | 1635 ms |
| WebKit | 77 ms | 58 ms | 1596 ms |

One local observation per cell, from navigation to checking the updated
total after a mouse click. Browser startup, scheduling and the synthetic
delay affect the numbers. No paint or throughput claim follows. All six
streamed clicks changed 20 to 30 while the document was loading and the
Lit host was absent. Holding the first module let Lit update first in
all three engines. Both fallback links navigated with scripts disabled.

WebKit fetched the async Native module early but defined the tag after
parsing. A classic script importing the build URL ran during parsing.
With a pending module, frame polling or locator clicks could time out in
WebKit. Timed polling and mouse input verified the actual state. The
[handler tests](../../examples/mixed-quote/app/check-stream.js) cover
separate chunks, abort, cancel, HEAD and a late error. A hosted CSP,
same-tag streaming, backpressure under load, interrupted streams with
live islands, Worker delivery and combined-candidate costs remain open.

#### FW-04a repeated Native hosts

The next build adds `/stream/2?repeat`. A loopback test split the production
response after the second opening tag and after its closing tag. Without
a guard all three engines created the second shadow root before the
template arrived. One inert template remained and clicking the second
button left its total at 20. The [streaming entry](../../examples/mixed-quote/app/stream-client.js)
defers connection per marked host and routes updates to the nearest editor.
The framework classes and the ordinary registration path do not acquire
a new attribute contract.

In Chromium, Firefox and WebKit the second host now had no premature
root, retained its server heading and responded independently. Disconnect
after either split and the first quote still changed from 30 to 40.
The interrupted second host stayed pending. Fresh navigation restored
both. A delayed first module also upgraded both complete hosts under a
local policy allowing only same-origin scripts and the two exact hashes.
Blocking both inline scripts or disabling JS left working fallback links.
These checks used the built markup with controlled delivery. The packaged
dev and production consumers also passed against the running app.

| Route | JS requests before / after | JS gzip before / after (B) | HTML gzip before / after (B) |
| --- | --- | --- | --- |
| Native | 2 / 2 | 18182 / 18190 | 384 / 382 |
| Lit | 2 / 2 | 7941 / 7941 | 382 / 382 |
| Mixed | 3 / 3 | 26894 / 26947 | 569 / 568 |
| Streamed Native and Lit | 4 / 4 | 26123 / 26325 | 521 / 519 |
| Two streamed Native quotes | new / 2 | new / 18384 | new / 490 |

Chromium cold contexts, gzip level 6 per response. The ordinary routes
did not fetch the streaming entry. Moving quantity updates to the shared
registration chunk changed the Native and mixed totals. A first comparison
loaded two production server builds in one process. The second Lit
registration failed on quote-lines and returned 500. Discard these samples.
Separate processes passed. See the later mixed quote rollback check for
the fix. The local CSP and interruption results do not cover hosted
policies, repeated Lit hosts or preservation of editable lists during
stream interruption.

#### FW-04a repeated Lit hosts and editable rows

The [mixed quote app](../../examples/mixed-quote/README.md#compare-streamed-quotes)
now serves `/stream/2?repeat=lit`. Repeating an unguarded Lit host
created a shadow root before the template arrived in all three engines.
Both totals still updated, but Chromium and WebKit left an inert template.
The second render now uses Lit SSR's deferHydration option. In all three
engines the server heading survived, no inert template remained and each
click updated only its own quote. Dev and production packaged consumers
passed. A cold Chromium context requested the same two JS files as
`/lit/2` at 7941 B gzip in total. HTML grew from 382 to 477 B gzip.

A loopback replay split the built HTML after the second opening tag and
after its closing tag before the release script. In nine interruption
and retry cases the first total reached 40 and only complete responses
activated the second quote. Nine local checks also covered a delayed
entry with both inline hashes allowed, blocked inline scripts and
JavaScript disabled.

A separate replay combined the built order list with the quote markup.
It preserved the SSG catalogue and its adjacent module script and added
an explicit early import. This tests parser behavior, not automatic early
activation on ordinary SSG pages. Type a draft before activation and
select offsets 1 to 6. Across 18 runs the input, keyed row, value and
selection survived the two interruptions and complete responses, with
and without a prior reorder. With no reorder all engines retained focus.
Before the placement fix, WebKit lost focus on moving the first row in
all three reorder runs. Chromium and Firefox kept focus. See the B1-02
placement fallback below. These samples do not cover hosted CSP or
a slow consumer applying backpressure.

#### FW-03a local Worker and backpressure

The packaged mixed quote app ran on Node 24.18.0 and a local Nitro
Cloudflare module. In the initial Worker replay, gzip and Brotli held
both sections for about 1.5 seconds. With identity encoding confined
to successful stream routes in the sample, all nine requests delivered
606 or 622 bytes in 13–27 ms and finished after 1.5 seconds. Ordinary
Lit HTML still used gzip. The tradeoff is larger streamed HTML.
Repeat with the [mixed quote instructions](../../examples/mixed-quote/README.md#check-streaming-on-a-local-worker).

The Worker example now checks the original client encoding preferences
and varies the response on `Accept-Encoding`. The normalized request
header hid explicit exclusions in local testing. The old sample sent
identity even for `gzip, identity;q=0`. All twelve checks passed after
the change, including wildcard exclusion and explicit opt-in.

Three local repeats per route, encoding and policy (81 requests) compared
the sample with automatic compression and with `Cache-Control: no-transform`.
The latter still buffered compressed HTML. Decoded HTML hashes matched
within each route. Sizes below count encoded body bytes without framing.

| Quotes | Identity | gzip | Brotli |
| --- | ---: | ---: | ---: |
| Native then Lit | 1081 | 521 | 458 |
| Two Native | 1203 | 491 | 418 |
| Two Lit | 1216 | 477 | 412 |

The first complete entry script arrived in 7–16 ms with the sample and
1513–1538 ms with local compression. These are loopback delivery timings.
Clients excluding identity can still wait for the full page.

Across Chromium, Firefox and WebKit, 18 local Worker runs covered mixed
hosts, repeated Native hosts and repeated Lit hosts. With scripts, the
first total reached 30 before the second section arrived. The second
quote then responded independently. Without scripts, its link opened
the correct quantity and total.

The second supplier waits for a pull. Cancelling the reader clears the
timer. Retaining only the signal let Node lose abort propagation after
garbage collection. Keeping the request through cleanup passed six
batches of 250 paused readers, half cancelled and half aborted per batch.

A separate temporary 64 MiB page measured read-ahead over local sockets.
During a pause, generated 64 KiB chunks stayed constant between 300 ms
and one second (14–64 on Node and 57–85 on workerd). Six resumed transfers
finished and six disconnects triggered both abort and cancellation.
These short runs leave hosted buffering, sustained memory use and
upstream storage cancellation open.

## Local evidence before candidate freeze

- R01–R03 and R09. The nine-route production fixture now responds to the
  sibling counter in Chromium, Firefox and WebKit, including the previously
  failing select, textarea and direct row pages. Browser regressions cover
  typed drafts, focus, form reset, optgroups, multiple selection and mounted
  values. Keyed rows under authored or implied tbody retain identity across
  reorder and support empty and refill. SVG admission accepts the parser
  adjustment table's canonical spellings and diagnoses unknown mixed case.
  Multiple selection now compares resolved option states. An equal array
  preserves a draft and a refreshed in-place edit changes the selection.
  Empty textarea passed. Flat keyed options previously had no SSR entry.
  Claim now recognizes the controlled selected flag inside each entry.
  Comparing selected nodes after list updates preserves drafts when other
  options are added, moved or removed. Single and multiple selects passed
  claim, mount, model updates and form reset in three engines. The source
  compiler passed 2188 tests after the independent signal fix below.
  Claimable table
  rows carry a key marker. The 1000-row benchmark now records four insertions
  for a distant swap and two removals for deletion, up from two and one.
  It checks exactly which two rows and markers move and which pair leaves.
- R08. OEC9013 rejects paragraph-closing elements inside a paragraph,
  including intervening inline wrappers. This diagnostic covers that parser
  repair, with no claim of exhaustive HTML validation.
- R04, R06, R07. The packed UI browser journey exercises first mount, edits,
  reconnect, capture cancellation, keyboard actions, reset, fieldset focus and
  first legend behavior. The Router UI fixture covers DSD, validation and form
  actions. See the EL-06 form checkpoint for draft adoption and focus.
- R05. The POST regression failed on a missing cancel before the adapter fix.
  A local GET probe observed one cancellation both before and after first byte.
- R10. The candidate fixture reproduced EISDIR before the change. The focused
  matrix suite checks embedded repositories, symlink identity, file changes
  and offline errors. A detached replay exposed a second failure when
  copying a link to a directory. Read and recreate the link itself, including
  dangling and external links. Reapply the binary patch to the temporary
  index so staged additions remain tracked. Recompute the overlay key on
  the reconstructed tree before installation. Changing a tracked file,
  an untracked file or a link target during preparation now fails closed.
  The four-cell matrix checks exact Alpha18 and local Alpha20 pins only.
  Keep evidence outside the tree, since changing a tracked report or
  adding an untracked report changes the overlay key.
- R11. The partial insertion browser test failed before the change in all
  three engines. The ordinary and scoped paths now both pass delegatesFocus
  to attachShadow. The ordinary host retains focus forwarding and interaction.
- R13. Native document parsing built nested shadow roots and preserved focus
  delegation in three engines. It consumed the template needed by deep region
  lookup, scoped insertion and script preparation. Ordinary cloning lost
  non-clonable roots. Keep the current template path. Reconsider only with
  equivalent scoped, region, script and fallback tests.
  A direct substitution of `Document.parseHTMLUnsafe` lost the submitted
  input or its echo in all 15 local cases. The comparison also exposed an
  existing 422 bug. A region name can repeat across ordinary shadow trees
  even when all of them use the global registry. Follow the submitting
  host path for every region. Three engines now keep the second form's
  draft, its input node and its own error beside a same-named light or
  shadow region, with one POST. See `morph-webkit-upgrade-pin.browser.test.ts`.
- R14. The event fixture already emits direct listeners. The direct shadow
  keyed-list regression checks pre-upgrade replay, row identity, disconnect
  and reconnect. In the multi-route fixture a forced wrapper added 20 raw
  bytes and 12 gzip bytes to the direct arrow listener. Keep direct emission
  for stable arrows and wrappers for refresh and error boundaries. Native
  capture cancellation preserved defaultPrevented and still delivered the
  listener. Disconnect removed it and clean reconnect restored exactly one.
  Previously a listener appending button.title broke reconnect in all three
  engines. On reconnect only, listener targets inside retained roots accept
  trailing attributes after the declared seed matches in order. This checks
  containment, not the identity of every descendant or who wrote the attribute.
  The browser regression rejects extra attributes on initial claim, a replaced
  root carrying extra attributes and a changed declared attribute. Chromium,
  Firefox and WebKit kept the original button, ignored the disconnected click,
  then updated the title on reconnect with two registrations and one removal.
- R15. Reuse both existing marker assertions to detect missing boundaries
  and advance the cursor once per span. Counter JS went from 2705 to 2459
  raw bytes and 1012 to 989 gzip bytes in its chunk, from 13510 to 13487
  gzip bytes loaded. Empty, adjacent, malformed and edited spans remain
  covered. Reproduced both earlier nested-instance byte pins with the old
  walk before updating the pins for the cursor and temporary-name changes.
- R16. Two distant instances triggered one import when the first became
  visible. Both upgraded and responded once in all three engines. Both guide
  languages describe tag scope. Scheduler tests cover stale hosts and reentry.
- R17–R18. The production module entry passed six split points in each of
  three engines, including reconnect and two clicks. Forcing a private island
  registration before the template left an inert template. Forcing it after
  the button but before the table produced OEIR_LEAF_CLAIM_MISMATCH. Keep the
  production module deferred. Disconnecting at all six positions left the
  element undefined. All 18 retries kept one section, retained nodes and
  responded twice. WebKit did not report the document request failure to
  Playwright. See the registered fragment retry below. At this checkpoint a forced
  private activation could still register during document parsing. See
  the later packed replay below.

### R17 and R18 packed parser replay

Use the FW-04 rebuild and repeat with Router SHA-256
`093c11ac0eb1aeb73bc9a5d7ff341d12bb591d24b3c974053a022884f6a1cc7e`.
The other five archives were unchanged. Serve a built shadow island
containing a counter, swap button and two keyed rows with editable
fields. Pause the response after each of the following in turn, indexed
from zero: opening main, opening host, opening DSD template, first button,
first row, closing template and closing host. Import the activation chunk
from the head while paused. Keep the generated module entry in the body.

An early import alone left the tag undefined. Calling the private
activation before the template left an inert template. Calling it after
the first button or row failed claim in all three engines. A temporary
implementation waiting for readystatechange fixed complete responses but
still attempted to claim partial markup after a socket abort in Firefox
and WebKit. Both can advance readiness despite a truncated document.

The [production registration helper](../../packages/router/src/vite/internal/ssg/entry-client-codegen.ts)
now returns during parsing if the body catalogue has not arrived. The
document bootstrap owns the later activation. There is no timer or
pending registration on an interrupted page. A parsed catalogue also
allows the bootstrap to activate before EOF. This protection covers the
Router helper. Code directly calling `customElements.define` must still
wait for its server-rendered hosts to finish parsing.

Chromium, Firefox and WebKit passed 63 complete responses, seven splits
each for normal registration, forced early activation and normal
registration with `moveBefore` masked. Each registered once, kept both
keyed rows, left zero inert templates and counted two clicks across
disconnect and reconnect. The detached click was ignored. Where the
first field was already present, prefilled text, focus and node identity
survived activation. All 42 aborted responses (normal and forced) left
the tag undefined at the 220 ms observation. A fresh navigation in the
same tab had one section, two rows and a working counter in every case.

Separately, hold the activation chunk after the document capture service
starts. Click once and type before upgrade. In both builds all engines
replayed one click, kept the input and selection 1–4 and reached two on
the next click. This does not cover clicks before capture installation.
The page loaded six JS resources in each build. Summed gzip at level 6
rose from 18950 to 18993 B.

### B1-02 placement fallback

In the same packed page, moving the focused first row preserved the
input, live value and selection offsets 1–3 in every engine. Chromium
147 and Firefox 148 kept focus with native `moveBefore`. WebKit 26.4
had no such method. WebKit and the masked runs in all three engines
lost focus on the moved row before the fix.

When native moves are unavailable, placement now reads the active
element from the list's own root and keeps its retained keyed row
attached. Old positions crossing that row cannot belong to the stable
chain. Excluding them preserves the longest possible chain containing
the editor. This may move more siblings during a distant reorder.
It avoids a blur and a compensating focus call. Native moves retain
their original placement strategy. Removing the active key still removes
the editor.

A fresh four-archive install replayed the streamed swap in Chromium,
Firefox and WebKit with normal and masked placement. In all 18 cases
(two interruptions and a complete response per configuration), no blur
fired. Both nodes, focus, the draft and selection 1–6 survived.
In this fixture the list-only runtime grew from 626 to 750 gzip bytes
(level 6). The event-only module and shared runtime files were unchanged.

### R12 delivery comparison

Production SSG from local sources. The same event page was built alone, then
with a counter, list, field and static route. Chromium clicked the button and
added a row. Count gzip body bytes per URL using a local HTTP server with
cacheable assets and uncached HTML. Cold columns use fresh contexts. Warm
columns use full document navigation with the previous route cached.

| Variant | Cold event JS | Cold list JS | List after event JS | Event after list JS | Event HTML | List HTML |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Before | 13677 | 20591 | 8637 | 1723 | 521 | 584 |
| Direct shadow list | 11138 | 15798 | 5354 | 694 | 525 | 589 |
| Separate marker checks | 9773 | 15959 | 6881 | 695 | 523 | 586 |
| Retained event targets | 9815 | 15985 | 6870 | 700 | 519 | 582 |

The R14 reconnect fix raises standalone event JS from 9686 to 9730 B and
multi-route event JS by 42 B. The two-route total is now 16685 B in either
direction. Before R14, standalone event JS stayed at 9686 B. The earlier multi-route observation was
13666 B, 11 B below the local rebuild. The list alone raised the original page
to 13655 B. Its generic shell enlarged shared descriptor, root and style code.
After direct admission the shared claim module still pulled in list key and
marker codecs. Separating marker checks saves 1365 B on cold event loading at
a cost of 161 B on cold list loading versus direct admission alone. Combined
JS fell from 22314 to 16654 B. Returning to the first event page fetched no
JS. Cold CSS was 123 B throughout. Disabling recursive chunk grouping in a
separate experiment increased direct-only event JS to 11377 B and was dropped.
An independent install of the local tarballs measured 9745 B gzip JS alone
and 9830 B in the multi-route application. The 85 B difference includes 16 B
in the island and 69 B in the shared runtime. Cold list JS measured 16013 B.
The second route fetched 6883 B or 700 B respectively, totaling 16713 B in
either order. On all three engines an intervening click while disconnected
left a sentinel title untouched, then reconnect restored exactly one handler.

#### R12 packaged claim comparison

Rebuilt the event and multi-route fixtures in fresh npm directories
after the list focus change. Only the Element archive changed between
these runs, from `7d040133` to `9f937c81`. The claim now shares one
ancestor walk across cached and uncached checks. It records a chain
only after successful verification. Exact static attributes skip ASCII
folding. Mixed-case names still fold only ASCII letters.

| Chromium gzip body bytes | Before | After |
| --- | ---: | ---: |
| Standalone event JS | 9788 | 9722 |
| Multi-route event JS | 9874 | 9803 |
| Multi-route list JS | 16185 | 16112 |
| Both routes in either order | 16885 | 16809 |
| Event HTML alone | 460 | 462 |
| Multi-route event HTML | 517 | 519 |
| Multi-route list HTML | 580 | 583 |

The 81 B gap between event builds consists of 15 B in the island and
66 B in the runtime. The client and helper were identical. Cold CSS
was 123 B. Returning to the event page fetched no JS. Three engines
each replayed early interaction on four routes, retained one listener
after reconnect, reported an initial extra attribute at the authored
location and loaded the no-script event page without JS requests.

A separate DOM microbenchmark checked 4000 shadow-tree elements 15
times per sample with two attributes each. Each engine ran 12 measured
samples per version in each of two orders after four warmups. Median
milliseconds per 60000 checks are shown below. The dynamic case skips
the title attribute.

| Engine | Static before | Static after | Dynamic before | Dynamic after |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 18.2 | 17.35 | 18.5 | 19 |
| Firefox | 29 | 29 | 27 | 30 |
| WebKit | 13 | 11 | 12 | 11 |

Keep the delivery saving separate from CPU results. Dynamic checks
cost more in Chromium and Firefox in this sample. A separate production fixture
repeated an SSR form eight times, each with 100 keyed input rows and
dynamic names and titles. An input dispatched immediately after custom
element definition updated the final output and retained the original
node. Across 12 measured navigations per version after four warmups,
median synchronous registration time in milliseconds went from 4.25 to
4.10 in Chromium, 9 to 8 in Firefox and 6.5 to 6.5 in WebKit. This
measures registration with 800 inputs, excluding network and parsing.
It does not establish a general speedup.

#### EL-09 dynamic attribute replay

With Compiler `78b6532d`, the earlier dynamic slowdown reproduced
in fresh installations. For Element `7d040133` then `9f937c81`,
the medians were 18.9 and 19.6 ms in Chromium, 27 and 29 in Firefox,
13 and 12.5 in WebKit. The following paired replay compares `9f937c81`
to `3941b40d`. Only the Element archive changed. Exact dynamic names
match immediately. Names of different lengths cannot match under ASCII
folding. Only the remaining candidates require folding on both sides.

| Median ms, previous → new | Chromium | Firefox | WebKit |
| --- | ---: | ---: | ---: |
| Static, 60000 checks | 17.3 → 17.1 | 26 → 26 | 11 → 11 |
| Dynamic title, 60000 checks | 19.05 → 17.4 | 28 → 27 | 11.5 → 10 |
| Six dynamic names, 60000 checks | 38.35 → 27.6 | 50 → 38 | 23.5 → 16 |
| Registration, 800 inputs | 3.8 → 3.7 | 7 → 7 | 6 → 5.5 |
| Registration after editing, 800 inputs | 3.6 → 3.55 | 7 → 7 | 6 → 6 |

The six-name case uses three attributes on each list item and four on
each button. Three dynamic names occur across the pair. Each microtest
uses both build orders and the same sample counts as R12. The ordinary
registration check used 12 measured visits per engine and version.
The edited case used 36 across two runs with opposite starting orders.
Its first 12 visits showed 7 → 8 ms in Firefox and 6 → 6.5 in WebKit.
Across both runs, all original nodes, dynamic names and titles, the
last input's pre-upgrade edit, selection and focus survived. The next
input event immediately updated the output. This supports a reduction
in attribute checking work. Whole-page gains remain unproven.

The standalone event rose from 9722 to 9733 gzip bytes, the same-site
event from 9803 to 9818 and both routes together from 16809 to 16832.
Standalone and same-site HTML changed from 462 to 460 and 519 to 522
gzip bytes. Both event scripts remain below the earlier `7d040133`
sizes. A temporary length-only guard without the exact-name shortcut
cost five extra bytes in each event build but saved less time in the
six-name probe. The selected path keeps exact matches cheap.

The six-package dry run produced Element
`3941b40d5ef25f6e9629540b3b8cfc7e2f4361689eb19fd9f4d762f9fa232b65`.
Element type checking, 626 Node tests and 159 browser tests passed.
The packed examples repeated early interaction on four routes,
reconnection, mismatch location and script-free delivery in all three
engines. Earlier checks on other applications still describe their own
archive sets. The full release combination remains open.

### B1-01 and FW-06 direct Lit comparison

The [Lit quote](../../examples/lit-quote/README.md) and a direct Vite
8.1.7, Hono 5.0.3 and Node adapter 2.1.6 app used identical editor,
registration, browser, print and style sources. The direct app used
`configureServer`, `ssrLoadModule` and `getRequestListener` for its three
page routes. Both passed strict npm installs without overrides. The
separate Hono Vite plugin 0.26.1 control required an override because
its Node adapter 1.19.20 declared Hono 4 as a peer.

After upgrade, Chromium, Firefox and WebKit retained the draft through CSS
edits, reloads and syntax repair on both paths. One direct WebKit run saw
defaults at first paint. Holding the browser module reproduced that state
with the draft still in history. Releasing it restored the fields. Draft
recovery belongs to the example's `client.js`. Both served external scripts
on the editor and the development
error page. OE included the failing file in the response. The direct
app sent the reader to the terminal. Production passed script-free POST,
print, history and delayed upgrade checks. Both browser entries matched
byte for byte. The editor HTML was 745 B gzip with OE and 750 B direct.

OE supplied the dev middleware, build coordination and start command.
The direct app owned those steps and installed fewer packages on this
machine (39 versus 46 after a clean install). Keep draft policy in the
application. This comparison covers one Lit app and leaves long-term
maintenance cost and Native parity open.

### B1-01 Native development server

Vite handles modules, public files and the configured base before the
application middleware runs. The Native plugin loads the generated
`openElementHandler` through `ssrLoadModule`. It shares the HTTP path's
Node request listener and error recovery. Native pages link the external
Vite client alongside the existing page update module. No HTML response
rewrite is needed. The optional Hono adapter remains available to apps
that explicitly use Hono.

The starter can drop the Hono plugin, Node adapter override, minimatch
override and manager-specific configuration. The packed tests install
the application with neither Hono package reachable. Local archive
substitution remains confined to the acceptance harness.

### B1-01 Router Compiler import review

See the [proposed amendment to ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md).
After scan reuse, a TypeScript AST walk of Router source found 47
imports from Compiler subpaths or the root in 44 files, down from 49 in 46. Three files use
only types. One other file names the package in two diagnostic strings.
The review below groups files by main responsibility. Paths start under
`packages/router/src/vite/internal` except for explicit `cli/` and `vite/`
prefixes, which start under `packages/router/src`. Omit the `.ts` suffix.

| Decision | Files |
| --- | --- |
| Keep erased types for package and graph analysis | `package-class-candidates`, `recipe-component-edges`, `recipe-graph-facts` |
| Keep the missing-peer diagnostic without loading the peer | `failure-diagnostics` |
| Load Native build phases on demand. Keep plugin creation, identity and asset joins there | `cli/build-client-config`, `cli/build-client-manifests`, `cli/build-client-setup`, `cli/build-ssg` |
| Keep project creation and scanner access within the Native plugin | `vite/plugin`, `compiler-project`, `scan-module-sources`, `vite/plugin-rescans`, `vite/plugin-scan-phase1` |
| Keep Native HMR, style extraction, class discovery and diagnostics behind that entry | `vite/plugin-config`, `vite/plugin-hmr`, `vite/dev-style`, `vite/dev-style-components`, `vite/dev-style-island-facts`, `collect-shadow-candidates`, `style-assets-server-edges`, `style-discovered-recipe-candidates`, `style-plan`, `build-diagnostics`, `ssg/island-style-admission` |
| Keep package resolution and runtime chunk attribution in Native tooling | `browser-entry-graph-artifact-identity`, `element-runtime-chunk`, `package-component-module`, `recipe-package-components`, `ssg/derived-admission`, `ssg/package-manifest-scan`, `vite/dev-island-client` |
| Keep generated module identity, recipe emission and server host classification in Native | `recipe-island-plan`, `recipe-module-graph`, `recipe-module-graph-plugin`, `server-component-host`, `vite/generated-element-site`, `ssg/entry-client-codegen`, `ssg/generated-element-host-metadata`, `ssg/generated-element-host-refresh` |
| Keep scan and admission checks under the Native entry | `ssg/declared-element-tags`, `ssg/foreign-tag-scanner`, `ssg/island-scanner`, `ssg/package-island-decls`, `ssg/page-classification`, `ssg/route-scanner` |
| Remove direct analysis imports and share the scan pass | `ssg/document-island-source`, `ssg/static-component-scanner` |

Removing the transform hook alone still creates the Native compiler
project in `vite/plugin.ts`. The independent HTTP entry avoids importing
that plugin. Browser chunk attribution uses package names at build time.
The browser does not need the compiler for those checks. The shared
diagnostic formatting moved to Protocol and the shared queue dropped
its eager dependency on Native build phases.

The Native plugin passes its project to discovery. A scan pass memoizes
reads by resolved file, analysis by file and source, and syntax trees by
file, source and script kind. A failed read drops the pending entry.
Client and SSR plugins call `adoptProjectFrom`. Adoption can return false
if the target already owns another project. A direct scan owns an
independent lazy project. Reusing the process-wide cache across these
lifetimes would risk stale results after an edit.

Client manifest discovery and plain route lookup now read the same
snapshot as their graph walk. Alias, unknown tag and enhanced form checks
retain conservative delivery. The [manifest tests](../../packages/router/__tests__/client-document-resources.test.ts)
exercise memo reuse. The [route tests](../../packages/router/__tests__/static-component-scanner.test.ts)
change a page during a walk and check that the next pass sees the edit.
The [ownership tests](../../packages/router/__tests__/scan-module-sources-ownership.test.ts)
also cover a populated target refusing adoption.

In an installed Native route, a visible shadow island conditionally creates
a counter island. A temporary Node hook counted calls in both packed builds.
For each island, the manifest's additional direct read, TSX parse and semantic
analysis each fell from one to zero. Corresponding scan hits rose from
13 to 14, 1 to 2 and 8 to 9. Each operation still missed twice per island
across build phases. Both `dist` and `dist-public` matched byte for byte.
Reverting the scan changes restores the extra work and the mid-walk
inconsistency without changing the public API.

### FW-01 entry isolation

The Router root reached five Element modules through authoring. Shared
predicates, escaping, error formatting and diagnostic projection now live in
Protocol. Native registers its compiler diagnostics when its adapter loads.
The build queue and CLI failure formatting work without loading that adapter.
The entry graph test covers root, HTTP, matching, Hono, dev, build and start.

The public `@openelement/router/vite/http` entry now provides
`httpApp({ server, client?, stylesheet?, prerender? })` for Vite dev, build and start. A server-only
build omits the placeholder client. The application supplies its own routes.
`createPageHandler` passes selected loader props to function pages, wraps
the template in layouts and renders the document once. A Response can bypass
the renderer. See the [Lit quote](../../examples/lit-quote/README.md).

The local npm pack now declares both Element and Compiler optional peers.
Native Starter declares Compiler as a development dependency. Existing
Native apps need that addition before upgrade. Strict packed Route Mode
consumers passed without either peer. The Hono adapter passed with 5.0.0
and 5.0.3. Simulated newer dependencies do not establish rollback.

The installed Lit quote ran without either Native package in Vite dev,
production start and a relocated Nitro build. Chromium, Firefox and WebKit
passed a no-script POST and retained the original select across delayed
upgrade. The estimate reflected the early selection (50), changed to 75
and returned to 50 after reconnect. The dev server picked up a source
edit, returned 500 on syntax failure and recovered on repair. That first run checked HTTP output only. Later browser recovery and
stylesheet checks are recorded below. The later FW-03 run adds public pages. The example avoids an auto-discovered Nitro server filename that
previously registered the editor twice.

A missing Native peer now reports `OE_ADAPTER_NATIVE_PEER_MISSING` with the
installation command. The packed CLI probe checked human and JSON errors.
Keep unrelated missing transitive dependencies distinguishable.

#### FW-01 independent npm replay

With Router archive `093c11ac`, a negative control installed Element but
omitted Compiler. npm reported no Compiler. Node still found the source
package in an ancestor and the Native build succeeded. Discard that run.
The [packed checks](../../tools/release/consumer-packaged-process.ts) now
look for unexpected peers along the search path from Router, including
nested packages and ancestors. The regression test uses a package that
exports only a subpath. The check also caught the original control.

For the replacement run, copy only authored files and archive bytes to
a new temporary directory. Give HTTP, Lit and Native separate npm installs
and install the browser driver in a fourth sibling. Use no workspace
specifiers, symlinks or source aliases. Check each selected SHA-512 against
the lock, reject linked dependencies and reject file modules outside the
app in the Node load hook. npm installed 25, 48 and 41 dependencies.
HTTP and Lit could not resolve either Native peer and loaded zero files
from both in dev, two builds and start. Native loaded 156 Compiler and
82 Element files in dev, 156 and 38 in each build and zero from both in
the preview process. These counts exclude bundled internals. Chromium,
Firefox and WebKit exercised Lit edits and the nested Native counter.

The [Native consumer](../../tools/release/consumer-packaged-native.ts)
removes each peer in turn before testing the restored app. Both oe dev
and oe build named the missing peer and the install command. The JSON
build report agreed. Calling Vite directly gives its module resolution
error. A separate missing sourcemap-codec experiment retained that error
without misidentifying Compiler as missing.

The first combined mixed dev run timed out waiting for 30 after a click
during a pending template edit and navigation to the same URL. The probe
now saves via the same atomic rename used by the other edit cases. Four
rounds per engine with each save strategy passed all 72 delayed edit
cases per strategy. The full Router run passed on replay. The original
timeout remains unexplained. Keep the click and navigation assertions.

#### FW-01 installed scan checkpoint

Router SHA-256 was
`423c0cb01f55a831956a540dad6fb172392713b7751e234899cd11d365a5bdb1`.
The other five archives matched the form checkpoint. Router passed 2,337
tests in 246 files and its packed consumer gate including Hono, Lit, Nitro
and mixed dev and start. Full-suite results for prior archives remain separate.

Three external npm installs used local archives, Vite 8.1.7 and Node
24.18.0 without workspace aliases. Counts exclude the application and
include development tools. Neither HTTP nor Lit had a lockfile entry or
installed copy of Compiler or Element. A temporary Node load hook counted
unique Compiler and Element file URLs per process, in that order.
It cannot inspect bundled internals or the browser graph.

| App | Installed dependencies | Dev | Build | Start | Dev first / warm ms | Start first / warm ms | Build median ms |
| --- | ---: | --- | --- | --- | --- | --- | ---: |
| HTTP response | 25 | 0/0 | 0/0 | 0/0 | 846 / 2.04 | 70 / 1.74 | 139 |
| Lit quote | 48 | 0/0 | 0/0 | 0/0 | 788 / 2.30 | 121 / 1.90 | 242 |
| Native nested islands | 41 | 156/82 | 156/38 | 0/0 | 1056 / 2.06 | 96 / 2.08 | 725 |

First response includes process launch, tracing and polling at 20 ms
intervals. Warm values are medians of ten more requests. Native start
served static preview. Chromium, Firefox and WebKit each selected quantity
2 for an estimate of 50 and revealed and incremented the nested counter
in the respective dev and start applications. Five interleaved fresh CLI
builds per app ran without tracing on an existing install. Native's prior
median was 706 ms. This sample demonstrates less duplicate work but
does not establish a wall-clock improvement or a cold filesystem result.

### FW-03 to FW-05 temporary mixed application

A separate npm install used the earlier two-control order-controls archive
(`30df810a03727f1202b3b253cff69002418f0e4316976d80cdc3601781d332d2`)
in both directions. The later EL-07 run used the new 1.0.0 digest below
and added a Native form inside the Lit line item. In both registration
orders and all three engines, the form submitted quantity 3 and delivered
one versioned receipt. Lit showed 75 and the separate draft stayed at 5.
Dev, start and relocated Nitro passed including the original history checks.
The later client and editor chunks measured 26.80 and 3.12 kB gzip.
A Native editor with server-rendered shadow DOM slotted a Lit quote. A Lit
line item in turn rendered the Native quantity control. The two renderers
shared values and composed events. No OE compiler resolved in this application.
The latest run used the public HTTP plugin. The server still called a
generated editor SSR export directly. The public recipe below replaces that direct reference.

- Ran Vite dev, production build and start, plus a Nitro 3.0.260610-beta
  node-server build using Router's Nitro mount. Copied only the Nitro output
  to another directory for the browser run. No deployment was involved.
- Chromium, Firefox and WebKit read the draft title and total 20 with scripts
  disabled. Both registration orders retained the SSR heading nodes. Three
  clicks across two removals produced exactly 3, 4, 5 and updated both owners.
  After navigating from quote 42 to 43, two back/forward cycles preserved
  one update per click. These were ordinary document navigations.
- Both production servers returned an empty HEAD body, PUT 405 with
  `Allow: GET, HEAD, POST`, a static 303 ahead of the parameter route with
  two separate cookies, and 404 on an unknown path. Aborting after the first
  chunk, before a delayed second chunk, produced one stream cancellation.
  Dev was excluded from the stream cancellation check.
- The mixed build reported 24.17 and 3.05 kB gzip for its client and editor
  chunks. The earlier Lit-only trial has different behavior and markup. A
  matched comparison, enhanced navigation, HMR recovery and
  repeatable fixtures remain open.

### EL-01 to EL-03 and EL-06 local evidence

After packing, run `node tools/release/consumer-packaged-element.ts`.
The standalone author uses the installed Compiler to build three shadow
elements and a separate light DOM checkout host. The order-controls fixture
packs the controls, a dispatch helper, declarations, registration module,
component manifest, theme CSS and SVG. Its only declared runtime dependency is Element.
The test prints the manifest, versions and SHA-256. The local 1.0.0 fixture
with Alpha20-versioned candidate tarballs produced
`ec2a4901c582cd6734387f7d6c455e5d6e14b750add6b1abe1dccf4b5b2528b0`.

The sibling consumer installs this archive once. Neither Router nor Compiler
resolves. Vite 8.1.7 builds five entries and checks the module graph. TypeScript
6.0.3 checks the public declarations with valid and invalid property assignments.
Chromium, Firefox and WebKit passed all five hosts (plain HTML, Lit 3.3.3,
React 19.3.1, Vue 3.5.48 and Native). Each checks quantity 2 to 5, object
identity and rendered text, slot replacement, themed part and relative SVG,
one composed event per click, ten reconnects and a fresh mount. The HTML
entry assigns properties before registration, including a conflicting attribute.
The Native host uses TSX for the numeric attribute and assigns the object
via the editor DOM property. Ordinary dash-tag attributes stringify objects.

### EL-07 public types and Custom Elements Manifest

The earlier UI archive passed byte equality but all six CEM paths pointed
to absent TSX files. The new installed-consumer check failed on open-button
before the fix. The tracked CEM now names JS facades. The archive check
keeps byte equality and checks every module is present. Each declaration
maps to a named constructor at the matching public import target. The
installed UI check compares observed attributes and prototype fields,
and typechecks a Pick of all listed fields against installed declarations.
The schema-valid manifest keeps property-only fields separate, maps
close-label to closeLabel and exposes reflection flags.

The [order fixture](../../tools/release/consumer-packaged-order-metadata.ts)
uses the installed compiler's exported class, tag and observed attributes.
The fixture supplies its own field types, events, slots and styling contract.
It writes types, CEM and an explicit side-effecting register entry from those
inputs. The test validates both installed versions against the official
schema using the UI tool and checks their JS exports. The browser and
author packages have no UI dependency. The five hosts use explicit
registration and the URL examples load the register subpath.

In a separate consumer, misspelling locale as loacle produced TS2551
with a spelling suggestion. Removing the form export produced TS2307
and restoring it passed. Keep that test outside any parent installation.
A nested test silently resolved the intact parent according to TypeScript's
resolution trace.

#### EL-07 installed browser and language service replay

With UI SHA-256 `88882613`, all three browsers received
`open:theme-change` on window but a listener on the component missed it.
The CEM lists it as a component event. Dispatch once on the toggle host
with bubbles and composed enabled. The event reaches window through the
document unless propagation stops. Listeners outside a shadow root see
the retargeted event. A detached host has no path to window.

Repack UI only. New SHA-256
`c86909a7ed8e4eeca917db32db177bcff7628a2d4daa01272255743d1c86731c`.
Run `node tools/release/consumer-packaged-ui.ts`. Its
[installed contract check](../../tools/release/consumer-packaged-ui-contract.ts)
compares the browser tasks from both installed indexes with the trusted
registration and property example. It executes that fixture in a separate
page and checks copy, denial, reconnect and property-only behavior.
It never runs code read from manual records. Chromium, Firefox and WebKit
matched seven slots, sixteen CSS parts and all seven declared event names
across six components. Each click on a toggle inside another shadow tree
reached the host and window once. The UI manifest declares no component
CSS custom properties. Consumed theme tokens remain a separate contract.

An independent npm website install checked all seven archive integrities
and produced 66 pages and 295 verified public files. A TypeScript 6.0.3
language service using those installed named constructors offered all 20
CEM fields. A misspelled copyLabel gave TS2551 with a suggestion and a
number assignment gave TS2322. Correcting both cleared the diagnostics.
This covers language service completion, not editor UI rendering.

On the resulting static files, a Python test server run had eight
Chromium failures including a connection reset. Serving the same output
with Vite preview passed all 72 cases in theme-system, theme-seam-consumer
and theme-toggle-instances across three browsers without retries.
Increasing the Python server's listen backlog from 5 to 128 also passed
all 72 cases with unchanged files. This is consistent with connection
pressure but does not establish the cause of all eight failures.

#### EL-07 nested slots and delivered shadows

A separate npm installation used the UI fixture sources, a standalone
TS config and only the documented UI theme import. The previous Compiler
and UI archives reproduced two failures in Chromium, Firefox and WebKit.

- The dialog page expected static sibling markers around direct slotted
  children although nested host SSR emitted plain groups. Both dialogs
  could upgrade while the page failed with `OE_RUNTIME_STATIC_RANGE_MISMATCH`.
  SSR, mount and claim now share the child-directory decision. Intrinsic
  wrappers still qualify. The dialog test checks page errors as well as
  modal behavior.
- The UI theme lost the scale variables used by the dialog and the
  pressed accent button. Both computed shadows were `none`. The new
  pressed and overlay roles retain the installed scale values. Manual
  stylesheets can still supply the original scale names.

Compiler `a10ef226` and UI `e2fec30b` passed the comparison with scripts
enabled and disabled. Both shadows rendered in all six combinations
and the three scripted pages reported no claim errors. Compiler and UI
passed 2285 tests. The packed UI consumer also passed. The first preview
run passed 141 of 144 tests. The enhanced form test ended before its
response callback completed. It now waits for a changed heading from
the SSR response and checks one fetch. Nine repeats and all 144 preview
checks passed. Earlier package matrices need replay on this combination.

#### EL-07 document palette and standalone shadows

UI `e2fec30b` failed all six new preview cases. In Chromium, Firefox and
WebKit a nested primary button stayed light on a dark SSR page without
scripts. With scripts the theme mirror worked but a custom root primary
was still masked.

UI `c92562af` captures the document roles on the body. Keeping that step
off the root avoids circular references between roles and their defaults.
Unthemed shadow hosts inherit the active palette before upgrade. Explicit
themes use matching roles or their own scale. Direct host overrides and
standalone component styles still work.

The independent npm preview passed 150 checks. The UI suite passed 102
and the packaged consumer passed. All 648 comparisons matched across
27 roles, three engines, light and dark, default and custom palettes,
with scripts on and off. Twelve forced-colors simulations checked variable
inheritance only. Real Windows high contrast remains open.

The document and shared component sheets grew from 3272 and 3148 bytes
to 4037 and 3898 bytes respectively at gzip level 9 (+1515 bytes combined).
All 30 JS assets retained identical content hashes. Only UI was repacked
for this comparison. Repeat the full package matrix at candidate freeze.

### EL-04, EL-05 and EL-10 local URL and registry checks

The same packed consumer command runs the
[embed tests](../../tools/release/consumer-packaged-element-embed.ts).
The author packs a second quantity implementation with an updated button
label in order-controls 1.1.0, SHA-256
`456e955a02ab712e6404be66a5bf6b6b4e77a0ce3edf6e4bdaf951abdc0db01e`.
Both versions use the same candidate Element runtime. The installed consumer
builds both entries with relative asset URLs. Keep each hashed module,
its imports, CSS and SVG available together. Use a trusted origin with CORS
for module requests. An imported script executes with the host page's
privileges. Shadow DOM provides no permission boundary.

- Chromium 147, Firefox 148 and WebKit 26.4 loaded a stylesheet and module
  from another loopback port under `/vendor/v1/`. The plain HTML host needed
  no build. Switch the module and stylesheet URLs together, reload the page
  and restore the previous pair to roll back. The test replayed 1.0.0,
  1.1.0 and 1.0.0, checking both labels, independent updates from 2 to 3
  and 5 to 6, and exactly two composed quantity events on every load.
- At `/shop/orders/42`, a missing script returned 404. The SSR quantity
  remained readable. Loading the valid URL twice kept the button and the
  theme. The relative SVG decoded from the remote asset path. Evaluating a
  distinct entry URL with the same global name threw NotSupportedError and
  left the original constructor usable.
- R17 and R18. Abort a fragment fetch before the closing button tag. All
  three servers observed cancellation, and the live control advanced from
  3 to 4. Retry with the complete SSR fragment. Parse trusted fixture HTML
  in a detached container with setHTMLUnsafe after both tags are defined.
  Insert, detach, click while detached and reconnect. The original button
  in the new fragment survived and the event sequence was exactly 3, 4, 3.
  This exercises buffered fragment insertion. It does not make arbitrary
  parser-time registrations or untrusted HTML safe.
- Importing both constructors left the global quantity tag undefined.
  Chromium and WebKit ran the same tag in two scoped registries with distinct
  constructors and independent updates. Firefox kept both fallback labels
  without global registration.

#### Reproduce the external host and registry checks

With the six archives built and the three Playwright browsers installed,
run `node tools/release/consumer-packaged-element.ts` from the checkout.
The [author and consumer](../../tools/release/consumer-packaged-element-orders.ts)
use separate temporary installs. The loopback server uses the repository's
Node transport. The browser consumes the installed packages. The generated
`order-controls` archives are test inputs, not registry releases.

1. For a global installation, choose one registration entry per document.
   Serve the Vite output tree from a trusted asset origin. Link the manifest's
   theme CSS and load its matching module from the host page. Preserve the
   relative layout of chunks and icons. The test uses a second port and a
   nested host path. Review every imported script as host code. Neither CORS
   nor a shadow root isolates its permissions. Only trusted SSR fixture
   markup enters the fragment test.
2. Keep the server quantity readable during failed imports. Compare a 404
   with HTTP 200 carrying byte-identical JavaScript without a CORS grant.
   Neither should register the controls. Retry using the permitted URL.
   Re-importing it should retain the original button. Evaluating another
   URL for the same registration or loading the other release must report
   a conflict and preserve all three definitions in this fixture. Change
   the entry and theme together on a fresh document for upgrades and rollback.
3. For coexistence, import the constructor exports without the registration
   side effect. Use distinct application names such as `shop-cart` and
   `shop-quote` for the outer hosts. Define `order-quantity` in each private
   registry before attaching its shadow root. On unsupported browsers leave
   ordinary fallback text in the two hosts. Do not put the competing tag
   into the global registry or rely on an undefined tag for fallback.

The Compiler `78b6532d`, Element `638da22f` and Protocol `6b18cd50`
archives reproduced both order-controls hashes in two independent runs.

| Component version | SHA-256 |
| --- | --- |
| 1.0.0 | `b8159b428edaffd7dadc1a3ab9fb14af271455a2aa18cd3f4e4e35f2292d64e6` |
| 1.1.0 | `721c69807ca3979ac3983a3392db30d29714fd004c7887beff72ee460d051126` |

In the final replay the host registered a third constructor before the
two imports. The same tests also ran with the global name free. Chromium
147 and macOS WebKit 26.4 preserved local constructors, child and button
identity across removal and reconnection. Detached clicks left 3 and 6
unchanged. One further click each produced 4 and 7. Firefox 148 preserved
both labels in both cases. All three engines passed the cross-origin
denials, recovery and fresh-document rollback. A separate WebKit control
showed a direct automation import could omit Origin and load the denied
script. The harness now invokes the page's own loader for every import.

### EL-04, EL-06 and EL-08 order saves

The installed compiler builds [order-form](../../tools/release/order-form.tsx)
alongside the editor and quantity controls. The external consumer typechecks
the authored TSX and the public receipt declarations. The
[save exercise](../../tools/release/consumer-packaged-element-save.ts) runs
on the existing cross-origin embed page with a separate host-local endpoint.
Each instance owns one logical order. After the first attempt it freezes
the quantity and reuses the operation key until a receipt is confirmed.

- In each of the three engines, the English form rejected 6 without a
  request. Enter submitted 3 notebooks for 75. A second requestSubmit
  while saving was ignored. The in-memory server stored the order and
  deliberately returned 503. Retry recovered the original receipt.
- The Chinese form showed 100 for 4. Removing it during the second save
  aborted the request at the server. Reconnection retained 4, showed a
  localized retry and recovered the stored receipt using the same key.
- Four requests, two stored orders and two composed, bubbling `order-saved`
  events reached the document. Each event exposed version 1, id, quantity
  and total. The host URL stayed unchanged. These local checks do not cover
  durable persistence, reload after uncertain delivery, timer or observer
  retention, switching orders or long-running memory behavior.

A separate Chromium 147 run exercised the single-file version below.
Per pack, create seven batches of 100 fresh groups, ten at a time. Edit
the input to 3, click the quantity button, remove, click while detached,
reconnect and click again. Both versions retained the total 75 and quantity
3 and delivered exactly 1400 events. After each batch, clear the container,
wait two animation frames and request garbage collection via CDP. All
14 samples had one document, nine nodes and one JS listener (the document
event counter). Used JS heap in bytes after each batch was as follows.

- Alpha20: 1265416, 1324404, 1330484, 1332368, 1336028, 1350384, 1350380.
- Local: 1254684, 1322660, 1328764, 1330648, 1334308, 1348276, 1348272.

Both heaps grew during this short run. Steady DOM counters do not establish
a heap plateau or sustained application memory behavior.

### EL-08 stale receipts and repeated mounts

With the event Compiler and static lookup Router checkpoint, fresh external
author and consumer installs reproduced both order-controls hashes for
each author version below. All four Alpha20 and local pairings passed five
hosts in three engines, including the scoped fallback, registration, URL
rollback, form saves and fragment retry. The loopback fixture uses the
repository Node bridge. The app controls come from the installed archives.

The new late-receipt check pauses a simulated response after reading JSON,
disconnects the form, reconnects and saves with the same operation key.
The current receipt arrives before the old decode finishes. Only the first
request signal was aborted and only the current receipt was emitted.
Removing the post-decode signal check in an external bundle produced
both receipts in all three engines. The existing real HTTP cancellation
test runs separately.

Extend the Chromium 147 single-file exercise above to 600 batches of
100 groups per version. Each delivered exactly 120000 events over 60000
groups. Every post-collection sample had one document, nine nodes and one
JS listener. Holding references to 100 detached groups deliberately raised
the node count to 4509. Clearing them restored nine in both versions.

| Author and runtime | Median JS heap B in successive blocks of 100 samples | Peak post-GC heap B |
| --- | --- | ---: |
| Alpha20 | 1362456, 1363868, 1373124, 1373324, 1373324, 1373412 | 1374736 |
| Local | 1359980, 1360876, 1370512, 1370772, 1370772, 1370772 | 1372096 |

These are high-turnover samples lasting about 30 seconds per version
with forced GC. They do not prove long-session behavior or timer and
observer cleanup in a persistent host.

### EL-08 host history and connection resources

The [packed order test](../../tools/release/consumer-packaged-element-save.ts)
now switches orders in a single editor on the host page. Each order owns
one form. The host chooses which form to connect, manages history and sets
focus. A new form starts at one. Returning to a previous form keeps its
draft and operation key. This exercise does not reassign a live form to
another order.

1. Submit two notebooks for 50. Hold the decoded HTTP receipt. Push a
   host history entry, switch to a fresh form and focus its quantity.
2. Save five for 125. Release the first receipt. Check both form listeners
   and the editor since a detached form's event cannot reach the editor.
3. Go back to two for 50. The retry button receives focus. Retry with the
   first key, then go forward and back. Both totals and saved states must
   survive. The host must return to its initial URL.

The previous two saves and the switch together took seven HTTP requests
for four stored orders. Only order 4 and then the explicit retry of
order 3 notified the switching host. In an external negative control,
skipping the post-decode abort guard only for quantity two produced an
early order 3 event on the detached form in all three engines. The new
assertion caught it before retry. The unchanged form passed.

A separate external probe used the FW-04 pack's installed Compiler, Element
and Protocol with Vite 8.1.7. Instrument a copy of
[the form](../../tools/release/order-form.tsx) inside `onConnect`.
Count distinct hosts in a WeakSet. Observe the host's price attribute,
start a 12 ms interval and attach a window listener using the connection
signal. On cleanup check that the signal has already aborted, clear the
interval and disconnect the observer. The application owns both explicit
cleanup calls. Omitting them yielded 27, 26 and 26 stale callbacks in a
single round across Chromium, Firefox and WebKit respectively.

Start with two unregistered forms and import the same module twice
concurrently. Each round edits only the first form to three, verifies
75 and 25, removes both, reconnects them, checks the draft, then removes
both again. Mutate the observed attribute and dispatch the window event
in each phase. Use fresh pairs in subsequent rounds in the same document.

| Engine | Rounds | Seconds | Hosts | Connections / aborts / cleanups | Window / observer callbacks | Timer ticks | Stale callbacks |
| --- | ---: | ---: | ---: | --- | --- | ---: | ---: |
| Chromium 147 | 1200 | 168.65 | 2400 | 4800 / 4800 / 4800 | 4800 / 4800 | 14398 | 0 |
| Firefox 148 | 1200 | 170.03 | 2400 | 4800 / 4800 / 4800 | 4800 / 4800 | 8910 | 0 |
| WebKit 26.4 | 1200 | 157.06 | 2400 | 4800 / 4800 / 4800 | 4800 / 4800 | 11999 | 0 |

Every 100 rounds Chromium collected garbage via CDP. All twelve samples
had one document, six nodes and zero JS listeners. Used JS heap rose
from 1234212 B at round 100 to 1335852 B at round 700, then stayed
between 1333864 and 1335564 B through round 1200. No heap measurement
was taken on the other engines. This is a short run with explicit GC.
This run did not exercise external subscriptions or prolonged idle periods.

#### EL-08 synchronous subscription removal

In a separate Vite 8.1.7 application, a generated order form subscribed
to Preact Signals Core 1.15.0 inside `onConnect`. Its first notification
synchronously asked the host page to remove the form. With Element
`3941b40d`, the detached output still changed from 25 to 31 and then
44 on all three engines. The callback that unsubscribes had not returned
when the disconnect ran. Counting notifications after abort alone missed
the leak because that connection was never aborted.

Both generated drivers now remember removal during projection. A
successful projection can then release its resources, including the
newly returned cleanup, and re-arm once if already reinserted. A failed
projection uses the existing rollback. The application still owns the
unsubscribe function. The [driver tests](../../packages/element/__wtr__/tests/connect-removal.test.js)
failed all twelve cases before the fix and passed all twelve after it.

The external application with Element `18e897b4` retained 25 while
detached, read 44 on reconnect and updated to 50 exactly once.
Immediate reinsertion opened a second connection after closing the first.
Ordinary disconnect and movement also passed in Chromium, Firefox and
WebKit. Each engine then exercised 600 synchronous removals, half with
immediate reinsertion. After two minutes idle with one connected and
one detached host, only the connected output changed. Replacing it with
the retained host resumed updates. Each engine finished with 1203
connections and 1203 cleanups, all after abort. This is one external
subscription library and a short idle interval. Multi-hour sessions
and cross-engine heap retention remain open.

The six-package dry run changed only Element to
`18e897b4ffb49380231037457aa48ad44b9e5e1a830205462c6645b340bf125c`.
The public interface snapshot, type check, 626 Element Node tests,
171 browser tests and 79 focused tests passed. The latter include
previously counted pre-upgrade checks. Independent packages repeated
four early interactions, reconnect, mismatch location, no-script delivery
and the 800-input preservation check on each engine. Standalone event,
same-site event and combined event/list JS now cost 9809, 9887 and 16895
gzip bytes, up 76, 69 and 63 respectively from `3941b40d`. The new
lifecycle guard also ships on the event-only route.

#### EL-08 moves during the first event replay

An independent production build with Element `18e897b4` delayed a
visible counter's registration until after a real click. A listener
moved the host to a second container while the click was replayed.
The original button survived but the next click did nothing. Counts
were 1, 1, 2 across replay, a second click and a final click after a
separate disconnect and reconnect. Chromium and Firefox reproduced this
with both append and moveBefore. WebKit used the append fallback.
Removing the host and waiting until after replay to reconnect worked.

The [two driver tests](../../packages/element/__wtr__/tests/connect-removal.test.js)
also caught a click dropped when setup removed and immediately reinserted
the host. Enabling reconnect alone still lost a pending input after the
click in six cases. The nested connection cleared the first activation's
event queue. Now a projected host can reconnect immediately, and only
the original activation releases its queue. The capture registry checks
each target for detachment before dispatch.

Element `638da22f6f7536abcf42b00d813a9e73d48825c1069595148bd4e784c7c1cb43`
passed the counter replay and a second packed example with a pending
click followed by typing. All 18 runs produced counts 1, 2, 3 on the
same node. A synchronous move preserved the draft and delivered the
input once. A host left detached through the end of replay kept the
native value but received no stale input event. Typing after reconnect
updated the output in both cases.

Element type checking, 626 Node tests, 189 browser tests, 84 focused
checks with overlapping coverage and the public interface snapshot
passed. The 12 external Preact scenarios matched the previous fix.
The four early interactions, 800-input preservation, reconnect,
diagnostic and no-script checks passed again. The standalone event,
same-site event and combined event/list JS measured 9811, 9896 and
16904 gzip bytes. Only Element changed in the six-package dry run.

### EL-10 compiler and runtime compatibility

A separate local experiment used the same packed order helpers with four
fresh pairs of npm projects. Run the author with Compiler, Element and
Protocol from one set, and the consumer with Element and Protocol from
either set. Verify SHA-512 lock integrity against the archives. The npm
Alpha20 and local sets share version labels. Browsers ran the five hosts,
registration, URL rollback, form retries and buffered SSR fragment tests.

| Author | Consumer | Chromium | Firefox | WebKit |
| --- | --- | --- | --- | --- |
| npm Alpha20 | npm Alpha20 | Pass | Pass | Pass |
| npm Alpha20 | Local | Pass | Pass | Pass |
| Local | npm Alpha20 | Pass | Pass | Pass |
| Local | Local | Pass | Pass | Pass |

Firefox exercised the readable scoped fallback in each pair. The Alpha20
author produced SHA-256 `8682b5937c6daf73b3e65a9ee5f1fce85f17afc5c697fdbbe56eb2ff4f174f6a`
for 1.0.0 and `c649e3570829d2a856600114a1eb23c155ca385878952f71a7515726aa9996ec`
for 1.1.0. The local author reproduced both hashes in the URL section.

A fifth consumer kept the Alpha20-generated Native checkout and the other
four host sources unchanged. Install Alpha20 with fixture 1.0.0, switch to
local with fixture 1.1.0, restore the manifest and lock and run npm ci.
All three stages passed strict consumer types, production build and all
five host exercises on three engines. These runs used a temporary driver.
The public support matrix still needs a frozen candidate, cold-cache URL
rollback and enhanced mixed navigation.

### EL-09 delivery samples

#### Speculation rule matching

Chromium skipped both actions when a document predicate combined
`href_matches` and `not` at the same level. The [Router generator](../../packages/router/src/vite/internal/ssg/speculation-rules.ts)
now joins predicates with `and` and negates one array of URL patterns.
A loopback probe with two public and four excluded links selected only
the public prefetch and prerender candidates in both delivery modes.

The automatic rules use emitted static paths and locale copies. A
URLPattern optional group matches directory links with or without a
trailing slash. Nested pages still match their descendants. Grouping
patterns per action requires escaping literal operators such as the
plus signs in `/c++`. Tests cover a rendered dynamic slug that must
stay out of the shared rules and exclusions applied to inferred routes.

Using the links from the English and Chinese homepages, Chromium
reported 5 and 1 candidates before the change and 14 each afterwards.
A local server returned the built external rules with both headers.
The two unmodified home documents produced the same 14 candidates
each with other subresources blocked. A separate link fixture selected
all 64 normal page URLs, neither error page and no `/docs-extra/`.
These are candidate counts. Browser policy determines actual requests.

The external file changed from 3,024 to 1,828 B (464 to 528 B gzip).
All 66 HTML files from the separately installed Oros candidate matched
the previous microdata checkpoint byte for byte. With pinned Oros
0.1.3, inline rules increased total individually gzipped HTML by 3,114 B
to 1,145,587 B. Removing the rule tag recovers each candidate document.
The two API reference pages still exceed the advisory HTML budget.

#### Homepage microdata

Both homepages now use WebSite and publisher Organization microdata.
An independent parser recovered the same values as the four former
JSON-LD blocks. With published Oros 0.1.3, the 66 pages still contain
66 inline speculation rules and total 1,142,473 B individually gzipped.
With the separately packed local CLI, the same pages total 1,117,693 B
plus the external rules file. Each page has two external scripts.
The static HTML scan found no inline scripts, styles, event attributes
or data URLs in src, href, srcset or poster.

The candidate passed 138 browser checks. With JavaScript disabled,
both languages at 390 and 1280 px in Chromium, Firefox and WebKit gave
identical body text before and after. Eleven screenshot pairs matched
immediately. WebKit varied on the Chinese desktop page even between
baseline loads. With an extra 1.5 seconds after font readiness, all
four alternating captures matched. Hosted delivery remains open.

#### External speculation rules for Pages

At this checkpoint the site embedded rules with Oros 0.1.3. A
separate local npm installation of the candidate Oros CLI exercised
`application.externalSpeculationRules` with the site's current Router.
That experimental pass (since removed) moved
the same ten prerender and 46 prefetch rules to one 3,024-byte file
(464 B gzip). Removing that tag alone from each original document gave
the candidate HTML byte for byte. All 66 pages together dropped from
1,142,551 to 1,117,786 B individually gzipped. Four homepage JSON-LD
blocks remained at that checkpoint. The first rules fetch has its own request cost.

Local Wrangler Pages served the quoted header and
`application/speculationrules+json`. Chromium and WebKit requested the
file on the English home, Chinese home and getting started pages
(200, 304, 304). Firefox made no rules request. Search activated in
each engine. This proves local delivery, not a particular speculative
navigation or hosted behavior. The candidate passed 251 Oros and site
tests and 84 browser cases. Rebuilding with the pinned CLI restored the
inline path and passed 235 site tests and nine browser checks.
Recheck the installed release and hosted headers before closing this item.

#### Document and site activation

A document that only needs deep fragment navigation now omits the
empty island data script. The [descriptor regression](../../packages/router/__tests__/client-document-resources.test.ts)
checks the same DSD body with inert, executable and absent head scripts.
A local browser probe used the rebuilt site's module entry and a
fragment-only document under `default-src 'self'`. Chromium, Firefox
and WebKit followed the anchor into the shadow root and kept it in view
on reload. Each loaded the bootstrap and Vite helper without an island
activation request. The site also passed 15 checks for search, theme,
navigation and native links with scripts blocked.

Before the site entry change, 66 HTML files shared an 888-byte catalogue. The
global theme script can introduce hosts, so the Router retains all
activations. Inspecting the executable head first avoids a redundant
body walk. With the English reference body and the theme script as the
head input, the median descriptor call fell from 3.11 ms to 0.005 ms
across seven batches of 15 calls. The serialized descriptors matched.
This measures selection only and excludes rendering and network time.
The current [client build](../../packages/router/src/cli/build-client-setup.ts)
keeps those imports in the external entry when the structured head
includes a global script. It uses the existing activation modules, so
Vite still resolves CSS and the island's strategy still controls loading.
The response catalogue remains available to sites without global scripts.

| Local site sample | Previous gzip bytes | Site entry gzip bytes |
| --- | ---: | ---: |
| HTML, sum of 66 separately compressed files | 1160372 | 1142551 |
| Client JS, sum of 25 separately compressed files | 106766 | 106814 |
| Cold home HTML and JS | 62201 | 61995 |
| Cold getting started HTML and JS | 65695 | 65475 |
| Cold English reference HTML and JS | 197366 | 197142 |

For the cold sample, use a fresh Chromium page at 1280 × 800 and gzip
each distinct HTML or JS response at level 9 through network idle. Counts
stayed at 20, 18 and 18. A discarded build regrouped the island modules
and cost 15,637 extra gzip bytes on home. The selected build retained
the original module split. The 66 public pages have no island data
script. Speculation rules and four JSON-LD blocks remain.

The site passed 39 cases across Chromium, Firefox and WebKit including
delayed search, counter replay and navigation with scripts blocked. A
second local build added a global script to the static fixture under
`/sub/`. With `default-src 'self'`, each engine kept a truncated host
inert and applied the external 7 px border after a complete response.
The unchanged static fixture passed 96 browser cases in document mode.

Three rotating rounds on Node 26.15.1, Vite 8.1.7 and Chromium 147 in fresh
browser contexts. Use relative URLs, zero asset inlining and a new Node
process for each build. Quantity imports the quantity constructor and theme.
Widget loads the full 1.0.0 embed entry. Shared builds that entry alongside
quantity and the 1.1.0 entry but loads only 1.0.0. Count browser response
bodies and gzip each independently. These three cases also loaded one document,
one 97 B stylesheet (112 gzip) and one 114 B SVG (123 gzip).
The separate inline run rotated the two packs over three more rounds.
It used a CSS `?inline` import in a style element and the 4096 byte asset
threshold. The single JS file included the theme and a decoded SVG data URL.
Only the document and the module were requested.

| Pack | Entry | JS requests | Raw JS B | Gzip JS B | Build ms by round |
| --- | --- | ---: | ---: | ---: | --- |
| Alpha20 | quantity | 1 | 54259 | 17790 | 289, 135, 135 |
| Local | quantity | 1 | 54242 | 17877 | 233, 132, 135 |
| Alpha20 | widget | 1 | 66103 | 20808 | 135, 142, 133 |
| Local | widget | 1 | 65303 | 20847 | 138, 138, 136 |
| Alpha20 | shared | 3 | 66409 | 22278 | 135, 138, 138 |
| Local | shared | 3 | 65610 | 22259 | 140, 138, 136 |
| Alpha20 | inline | 1 | 66436 | 21022 | 141, 133, 133 |
| Local | inline | 1 | 65638 | 21046 | 248, 135, 137 |

One group contains one quantity control or an editor with a quantity and a
form. After document load, measure dynamic import through registration and
upgrade on localhost. Then click the last quantity button programmatically,
wait one microtask and verify 2 became 3. These are elapsed milliseconds,
rounded to 0.1 ms. Zero is below timer resolution. This excludes paint and
real pointer input. The previous fixture had a 48 ms shared-entry outlier. The tables below
use the EL-07 archives.

| Pack | Entry | Groups | HTML raw / gzip B | Upgrade ms by round | Click ms by round |
| --- | --- | ---: | ---: | --- | --- |
| Alpha20 | quantity | 1 | 557 / 328 | 4.8, 4.4, 4.6 | 0.0, 0.1, 0.1 |
| Alpha20 | quantity | 10 | 1043 / 335 | 5.3, 5.2, 5.3 | 0.1, 0.1, 0.1 |
| Alpha20 | quantity | 50 | 3203 / 349 | 6.1, 6.7, 6.2 | 0.2, 0.1, 0.1 |
| Local | quantity | 1 | 557 / 329 | 4.7, 4.5, 4.7 | 0.1, 0.1, 0.2 |
| Local | quantity | 10 | 1043 / 335 | 5.7, 5.4, 5.3 | 0.2, 0.1, 0.1 |
| Local | quantity | 50 | 3203 / 349 | 6.3, 6.7, 5.9 | 0.0, 0.1, 0.1 |
| Alpha20 | widget | 1 | 613 / 340 | 7.8, 6.6, 7.0 | 0.1, 0.2, 0.1 |
| Alpha20 | widget | 10 | 1657 / 354 | 8.1, 7.8, 8.3 | 0.2, 0.1, 0.1 |
| Alpha20 | widget | 50 | 6297 / 383 | 12.8, 12.2, 12.4 | 0.2, 0.2, 0.1 |
| Local | widget | 1 | 613 / 341 | 6.4, 6.4, 7.2 | 0.1, 0.1, 0.2 |
| Local | widget | 10 | 1657 / 356 | 8.1, 8.0, 8.4 | 0.1, 0.1, 0.2 |
| Local | widget | 50 | 6297 / 385 | 12.3, 12.2, 12.3 | 0.2, 0.2, 0.2 |
| Alpha20 | shared | 1 | 615 / 341 | 8.5, 8.1, 7.5 | 0.1, 0.1, 0.1 |
| Alpha20 | shared | 10 | 1659 / 359 | 8.8, 9.1, 8.7 | 0.2, 0.1, 0.2 |
| Alpha20 | shared | 50 | 6299 / 387 | 12.8, 13.1, 13.5 | 0.2, 0.1, 0.2 |
| Local | shared | 1 | 615 / 342 | 7.4, 8.6, 7.2 | 0.1, 0.2, 0.1 |
| Local | shared | 10 | 1659 / 357 | 8.7, 8.9, 8.6 | 0.1, 0.2, 0.1 |
| Local | shared | 50 | 6299 / 387 | 14.4, 12.9, 12.9 | 0.2, 0.3, 0.2 |
| Alpha20 | inline | 1 | 557 / 308 | 7.7, 6.8, 6.9 | 0.2, 0.2, 0.1 |
| Alpha20 | inline | 10 | 1601 / 320 | 8.2, 8.1, 7.9 | 0.2, 0.1, 0.2 |
| Alpha20 | inline | 50 | 6241 / 345 | 13.1, 12.4, 12.4 | 0.1, 0.2, 0.1 |
| Local | inline | 1 | 557 / 308 | 7.2, 7.6, 7.0 | 0.2, 0.1, 0.1 |
| Local | inline | 10 | 1601 / 320 | 8.4, 8.7, 8.0 | 0.1, 0.1, 0.1 |
| Local | inline | 50 | 6241 / 345 | 12.6, 13.2, 12.9 | 0.1, 0.2, 0.2 |

Instance count increased HTML and upgrade work without adding JS requests.
Each loaded graph had one rendered shell-class module and no OE Compiler
or Router. Claim code remained even for quantity alone. Local quantity
and widget grew by 87 and 39 gzip bytes despite smaller raw JS. The
shared case saved 19 gzip bytes versus Alpha20 but cost 1412 more than
the single-entry local widget. Attribute claim and shared chunk costs
before selecting any special delivery path. The local inline module grew
by 24 gzip bytes against Alpha20. It saved 36 gzip bytes versus the sum
of the local widget, external theme and icon. This excludes headers and
the document. Inline styles and data URLs depend on the host's policy.

### B1-00 published pair and site replay

On 2026-12-20, resolve [alpha.20](https://github.com/open-element/openelement/releases/tag/alpha.20)
to `c45cbda37` and [oros-v0.1.3](https://github.com/open-element/openelement/releases/tag/oros-v0.1.3)
to `56621407f`. Fetch the six framework archives and Oros with npm pack
from the public registry. Compare the archive SHA-512 values with the
npm receipts and the installed lock entries outside the repository.
All seven installed manifests, exports and package-local task indexes
passed verifyManual. The repository lacked the Alpha20 tag. A temporary
clone used the commit from the remote tag for the Starter contract.

| Work item | Replay and remaining limits |
| --- | --- |
| A20-01 | Release-tag Element and UI consumers passed. Standalone Vite, pre-upgrade input, claim, reconnect and the React code block passed. Chromium and WebKit used scoped DSD. Firefox used the readable fallback. |
| A20-02 | The installed Element graph excluded Router and checked 30 declaration modules. The UI consumer checked 40. See R12 for separate page transfer measurements. These do not establish every delivery budget. |
| A20-03 | Release-tag Route Mode without Element, Framework Mode, Hono 5.0.0 and 5.0.3 passed. Native passed nine cells including TSX edits, dev restart, production forms and browser continuation. Published Starter and runtime qualification passed including the CDN probe. |
| A20-04 | The source inventory below shows the code reduction excluding Oros. The [post-release assessment](../release/alpha20.md#remaining-engineering-evidence) counted 50 retirements and at least 51 additions. Existing task counts improved from 9/13/10 to 8/12/8 but reached 10/14/11 including independent release work. Combined maintenance and complexity reductions remain unproven. |
| A20-05 | Published Oros produced translated HTML and the installed acme-counter 2.3.4 manual. Markdown, Markdoc, trusted MDX, refusal without opt-in and custom components ran in the external author fixture. See the site split below. |

Use three distinct site comparisons. Install outside the workspace with
dependency scripts disabled. Keep the tarballs unchanged.

- On `38bd1c905`, immediately before the shared header, substitute the
  published archives into both site manifests. All framework and Oros
  entries in both locks matched the downloaded archives. The website
  built 66 HTML pages and verified 294 public files. Oros built 16 pages.
- With the current header and the published pair, both builds failed.
  The UI archive lacks the `./site-header.css` export added in
  `1063495b5`. Keep this compatibility gap open. The earlier site is a
  rollback reference. Do not substitute its success for the current site.
- For the local framework and published Oros, run the workspace site
  build and `node tools/release/consumer-packaged-site.ts --registry-oros`.
  Before fixing the installer, npm chose the published Protocol with
  the same version as local Element. The CLI failed importing formatError.
  The website now declares Compiler for Native. The combined harness
  pins transitive packages and checks archive integrity and duplicate
  copies before building. Router archive `093c11ac` and its companion
  packages passed. The 66 website pages matched workspace routes,
  canonical links, alternates and IDs. 295 public files verified.
  Both reference pages still exceed the advisory 200 KiB HTML budget.
  The 16-page Oros site and Arabic RTL fixture passed search, keyboard,
  touch and no-script checks in Chromium, Firefox and WebKit.

Live HTTP checks followed the two public sitemaps. All 64 openElement
and 16 Oros destinations returned 200 at their canonical addresses.
All 192 and 32 alternate links were reciprocal respectively, including
self links. This observation cannot establish deployment archive identity.
Keep deployment provenance and the published UI gap open.

### B1-00 source inventory

Recount the extensions and two generated exclusions in the
[Alpha20 baseline](./alpha20-plan.md#reproducible-code-baseline). Use
`git ls-tree` and `git cat-file --batch` for each committed tree. For this
local estimate, count existing files in `git ls-files -co --exclude-standard`
so removed files drop out and new files count before commit.

| Revision | Files | Bytes | Gross lines | Oros | Excluding Oros | Package src |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Alpha19 0b66c6841 | 2039 | 17126651 | 422588 | 0 | 422588 | 116659 |
| Alpha20 c45cbda37 | 2085 | 17175818 | 423556 | 2436 | 421120 | 116809 |
| Starting HEAD a23c1cec4 | 1912 | 16464847 | 406810 | 3451 | 403359 | 115585 |
| Local HTTP and Lit checkpoint | 1928 | 16534004 | 408606 | 3451 | 405155 | 116075 |
| Local URL and registry checkpoint | 1929 | 16547809 | 408944 | 3451 | 405493 | 116075 |
| Local save checkpoint | 1931 | 16558432 | 409205 | 3451 | 405754 | 116075 |
| Local CEM checkpoint | 1932 | 16565489 | 409377 | 3451 | 405926 | 116075 |
| Local HTTP styles checkpoint | 1933 | 16575975 | 409632 | 3451 | 406181 | 116155 |
| Local Nitro types checkpoint | 1933 | 16579276 | 409719 | 3451 | 406268 | 116155 |
| Local public list checkpoint | 1934 | 16590920 | 410007 | 3451 | 406556 | 116252 |
| Local page modules checkpoint | 1935 | 16602685 | 410287 | 3451 | 406836 | 116307 |
| Local option and streaming checkpoint | 1974 | 16793646 | 414932 | 3451 | 411481 | 116534 |
| Local single-entry URL checkpoint | 1985 | 16876578 | 417133 | 3451 | 413682 | 116579 |
| Local external script checkpoint | 1987 | 16878696 | 417176 | 3451 | 413725 | 116591 |
| Local HTTP assets and test cleanup | 1987 | 16878953 | 417177 | 3451 | 413726 | 116595 |
| Local fragment navigation checkpoint | 1987 | 16879860 | 417194 | 3451 | 413743 | 116594 |
| Local site entry checkpoint | 1987 | 16881750 | 417234 | 3451 | 413783 | 116618 |
| Local Oros Pages checkpoint | 1987 | 16884873 | 417293 | 3559 | 413734 | 116618 |
| Local homepage microdata checkpoint | 1987 | 16884167 | 417287 | 3559 | 413728 | 116618 |
| Local speculation matching checkpoint | 1987 | 16885445 | 417314 | 3559 | 413755 | 116628 |
| Local quote cancellation checkpoint | 1987 | 16887072 | 417359 | 3559 | 413800 | 116628 |
| Local receipt recovery checkpoint | 1987 | 16889560 | 417412 | 3559 | 413853 | 116628 |

At the HTTP asset and cleanup checkpoint the total excluding Oros is
8,862 lines below Alpha19 and 10,367 above the starting HEAD. The style
probe reuses its parent scratch directory. Route, HMR, peer and TSX
fixtures register cleanup per allocation. An isolated run of 126 checks
across 11 files left its temporary directory empty.

At the single-entry URL checkpoint, excluding Oros leaves 8,906 fewer
lines than Alpha19 and 10,323 more than the starting HEAD. Of the latter,
994 are package source, 3,032 root tools, 3,911 examples, 2,326 root
tests or remaining test directories and 60 elsewhere. Files prefixed
`tools/release/consumer-` account for 2,821 of the tools delta. Example
files named `check-*` account for 1,936 of the examples delta. Both
sets remain in the maintenance inventory.

The earlier 15-line test discrepancy came from
`packages/create/templates/tests/ping.test.ts.tmpl`. Count root `tests/`,
`__tests__` directories and test/spec filenames ending in a JS or TS
source extension. Keep the template in gross lines only. This reproduces
239,025 test lines on Alpha19, 239,087 on pre-Alpha20 and 238,307 on
Alpha20. Starting HEAD has 233,804 and this checkpoint has 236,291.
This classification overlaps the location breakdown above.

The option and streaming checkpoint is 11107 lines below Alpha19 excluding
Oros. Package source is 125 lines below Alpha19. Relative to the starting
HEAD, that checkpoint adds 8122 lines. Grouped by location, 2962 are
in root tools, 2756 in examples, 949 in package source, 1375 in root
tests or remaining `__tests__` directories and 80 elsewhere. The source
delta includes Router +521, Compiler +337, Protocol +142, Create +3,
Element −52 and UI −2. These counts include checks inside the examples
and tools. They leave the cost of maintaining the extra host logic and
the overlap between consumer checks open.

The CEM scope excluding `oros/` was 16662 lines below Alpha19. That
checkpoint **adds 2567 lines** relative to the starting HEAD. Of these,
490 are in package src, 1310 in root tools, 37 in UI tools and 125 in examples. A separate test
estimate using root tests, `__tests__` directories and test/spec filenames
gives 234432 lines, up 613. That test split overcounts the historical Alpha19
figure by 15 lines. Gross lines, bytes and file counts match its published
baseline. The new count resolves test classification. Transferred
responsibilities still need review before claiming a maintenance saving.

### B1-02 package switch and reversal

Copied the Native quote outside the workspace and added a SKU to the terms
component. Installed all six npm Alpha20 tarballs, kept the manifest and
lockfile, installed the six local archives, then restored both files and ran
`npm ci`. Verified every lockfile integrity against the selected archive at
each step. All three stages built, typechecked, retained the SKU and passed
the example browser script in Chromium, Firefox and WebKit, including POST
without JavaScript. Both sets use Alpha20 version labels. This covers a
consumer already installing Compiler.

A second copy initially received Compiler transitively from published
Router, pinned to its Alpha20 archive via an npm override. Removing the
override and switching Router, Protocol and Element removed Compiler.
The next build reported `OE_ADAPTER_NATIVE_PEER_MISSING` and the expected
`npm install --save-dev @openelement/compiler` hint. Adding the matching
local compiler archive as a dev dependency restored build and typecheck.
Restoring the original manifest and lock with `npm ci` also passed both.
This second run checked the edited source but did not rerun browsers.
The Oros pairing and a released Beta version remain open.

#### B1-02 mixed quote rollback

Build the independent app with unit prices 10 and 17. Direct registration
returned 500 on the second server import during a request. Skipping a
duplicate in a scratch build returned 200 with the wrong total, 20
instead of 34. The [server factory](../../examples/mixed-quote/app/define-quote.js)
now selects the caller's component during synchronous template collection
and restores the previous selection in a finally block. No selection spans
a supplier wait. The two tags have independent factories. This applies to
the mixed quote example with a shared Lit installation. It does not provide
isolation for arbitrary async templates or unrelated registries.

The [packed check](../../examples/mixed-quote/app/check-revisions.js)
interleaves both builds, verifies streamed and ordinary totals, then
returns to the original. Full dev and production consumer runs passed.
Both registration orders passed 5000 requests each in batches of 20.
Chromium, Firefox and WebKit each switched both ways while the previous
document was waiting for its Lit section. After adding one notebook, the
old and new tabs displayed their own totals of 30 and 51. The local
server retained hashed assets from both builds. Client JS for price 10
matched the pre-fix files byte for byte.

An older direct registration still conflicts with the new factory in the
same server registry. The sequence old, new, old returned 200, 500, 200.
Separate Node processes behind one loopback origin passed the same six
browser switches across that boundary. This covers a local app revision
change, not a hosted traffic switch or a published framework upgrade.

### FW-06 short local quote comparison

Node 26.15.1 and npm 11.16.0. Rotate the three outside-workspace installs
over three rounds. Clear build output and Vite cache, time npm run build
without installation, then start a new production server. Warm up with
50 GETs and read 1000 sequential localhost responses from `/edit` per round.
Report medians of round metrics and the throughput range. RSS and used heap
are end samples in MiB. Chromium in round one selected 3 and reached 75.
Gzip each response body separately and sum by type in bytes. No separate
CSS requests appeared.

| Quote | Build ms | GET/s (range) | p50 / p95 ms | RSS / heap | HTML / JS gzip B | Requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Alpha20 Native | 1544 | 3116 (2306–3463) | 0.275 / 0.519 | 140.5 / 31.1 | 666 / 19693 | 5 |
| Local Native | 1193 | 3314 (3184–3393) | 0.265 / 0.450 | 138.8 / 33.3 | 669 / 19696 | 5 |
| Local Lit | 282 | 2886 (1842–2982) | 0.323 / 0.459 | 120.6 / 19.7 | 544 / 7915 | 2 |

The Native copies share the SKU edit. Their throughput ranges overlap and
the candidate used more heap at the end. Check retained memory under longer
load before drawing conclusions. Lit shares the price and quantity task but
differs in markup, state and route work. Native also builds a static page.
Do not attribute the whole gap to renderer choice. Match features and add
Astro, concurrency, sustained load and live browser recovery for FW-06.

### FW-06 Lit on two local Node servers

Use a fresh install of the Lit example and an external Astro 7.5.2 app
with [@astrojs/node](https://docs.astro.build/en/guides/integrations-guide/node/)
11.2.1 in standalone mode. Use the same Lit 3.3.3 editor, SSR 3.3.1, SSR
client 1.1.8, CSS, icon and print module. Astro renders the outer page and
inserts the Lit SSR result using
[Fragment set:html](https://docs.astro.build/en/reference/directives-reference/#sethtml).
Both prerender the list and serve the editor and print page on demand.
The OE install had 48 package entries on disk and Astro had 231, counting
package-lock paths with installed manifests. These include build tools.

Chromium completed the form, print link and history journey with and
without scripts. For quantity 3 and reference `Desk&B` the complete
827-byte editor element matched byte for byte. Both no-script browser
forms returned 303 for 3 and 422 for 0. Both rejected print quantity 0
with 404. The Astro 404 lacked the OE cache header. A separate Node fetch
POST with Origin returned 403 on Astro and 303 on OE. These implementations
do not establish identical request policies.

| Route | OE HTML / external JS gzip B | Astro HTML / external JS gzip B | Requests OE / Astro |
| --- | ---: | ---: | ---: |
| / | 411 / 0 | 300 / 0 | 3 / 3 |
| /edit | 659 / 7986 | 641 / 7977 | 4 / 4 |
| /print/3 | 411 / 117 | 382 / 0 | 4 / 3 |

Each cold page also loaded CSS (267 B OE, 268 B Astro) and a 180 B SVG.
Astro inlined the print script in the HTML. Gzip each decoded response
separately with Node defaults. Only the list has no script.

Run three local rounds in OE/Astro, Astro/OE, OE/Astro order with Node
26.15.1. Clear output and tool caches, time npm run build without install,
then launch production. After 100 warmups, issue sequential GETs for 3 s
and 12 concurrent clients for 20 s. Change the public reference on every
request, rotate quantities 1 to 3 and check the reference, shadow markup
and server result. Report medians of the per-round metrics.

| Host | Build ms | Sequential GET/s | 12 clients GET/s (range) | p50 / p95 / p99 ms at 12 | Peak RSS MiB at 12 |
| --- | ---: | ---: | ---: | ---: | ---: |
| OE + Lit | 447 | 3253 | 4978 (4948–4989) | 1.929 / 4.198 / 5.250 | 205.2 |
| Astro + Lit | 1010 | 4406 | 8806 (8173–8830) | 1.153 / 2.837 / 4.096 | 252.6 |

OE built faster and used less peak RSS here. Astro handled more requests
with lower latency. The two servers differ in outer rendering, routing,
streaming and asset handling. Profile before attributing the throughput gap.
These external probes share a machine with other local tasks. They do not
replace an independent reproduction, Native comparison or hosted load test.

Separately, run six 15-second windows with 12 clients per server. After
each window pause 500 ms and collect twice with Node's exposed GC.
Retained heap in MiB was 12.8, 11.8, 12.0, 12.2, 12.7, 12.1 on OE and
14.7, 15.0, 14.5, 13.8, 14.6, 14.1 on Astro. No sustained growth appeared
in this interval. This cannot rule out longer-lived retention.

A separate OE-only probe added a server export marking only `/edit` as a
request-time path. The installed start server checks this predicate before
static lookup. Control, modified, modified, control for five seconds each
with 12 clients gave 4685, 12395, 12302 and 4535 GET/s. Peak RSS also rose
from 178–182 to 258–278 MiB. This identifies static dispatch as a major
cost for this application. The temporary export is internal to the probe.
Any general change must preserve static precedence, private file checks,
symlink handling and malformed URL responses. Recheck memory at equal
request counts before adopting it.

### FW-06 dynamic GET dispatch with the public output manifest

Retain ordinary HTTP app URLs with no admission hint. Resolve the reserved
namespace first. Check which static spellings exist before resolving the
canonical tree. A negative probe survives only this request. An existing
candidate still needs containment, private alias and point-of-read checks,
plus the manifest and digest when configured. A private alias in any
spelling still wins over an earlier public file. The regression replaces
a miss with a page, then an exact file, then a private alias at the page
path, then removes both and tests a same-size edit. Run with and without
a manifest.

In separate installs of the same Lit example, the built directories were
byte-identical. The installed Router differed only in `static-serve.js`.
For a GET to `/edit`, instrumenting Node's filesystem exports showed
10 realpath calls before and 3 existence checks with no realpath calls
after. Neither read a file. A GET to the private server entry made zero
filesystem calls in either version.

Use the same Node production harness, alternating order for three rounds.
Start a fresh process per install, warm up with 500 GETs, then check 3000
sequential and 48000 concurrent GETs at 12 clients, varying reference
and quantity as above. Pause 500 ms before collecting twice. Sample RSS
every 25 ms. These are medians of the three round metrics.

| Router | Sequential GET/s | 12 clients GET/s | p50 / p95 / p99 ms at 12 | Peak RSS MiB at 12 | After GC heap MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Page module checkpoint | 2788 | 4786 | 2.062 / 4.581 / 5.553 | 175.4 | 11.9 |
| Static lookup change | 4737 | 9766 | 0.935 / 2.560 / 4.046 | 185.0 | 12.6 |

The faster version had a higher peak, reaching 216.5 MiB in round three
with 17.5 MiB heap after collection. This comparison holds request counts
constant but increases the number of requests completed per second.

Pace the same 12 clients at one request every 4 ms per client for
48000 GETs per install. In this separate run, control and candidate
achieved 3000 and 3001 GET/s, with p95 of 2.542 and 1.812 ms and peak RSS
of 174.4 and 174.2 MiB. After another six idle seconds and two forced
collections both heaps measured 11.5 MiB. This is one fixed-rate sample.
Direct dispatch of 4000 static hits after 100 warmups validated each body
against the file. Two rounds gave 7348–7894 vs 9434–9846 responses/s at
`/` and 6708–6896 vs 9356–9631 at `/style.css`. These static samples
exclude HTTP transport.

Only Router changed from the event checkpoint, to SHA-256
`7679767ed81da4e0b15a7d1f6003f901a1ed9db1239cc4fdcf5cd919ff11456b`.
The 118 focused Router tests, packed Router checks including Hono, Lit,
relocated Nitro and mixed pages, project and tool types, 230 seams and
public interface snapshot passed. Full combined qualification remains open.

### FW-03 and FW-04 styles and browser recovery

Before the fix the dev server announced a page reload after editing the Lit
component but the open document stayed stale. The HTTP renderer owns its HTML,
so the browser entry now imports the Vite client during development. A thrown
HTML GET can return a generic 500 document with a live dev connection. The
production client omits that import. An explicit CSS entry resolves the linked
`/style.css` through Vite. Redirecting the link to the source file loaded the
icon but failed live CSS updates because the browser link kept its original URL.

The packed Lit application passed Chromium, Firefox and WebKit in dev, start
and relocated Nitro Node. With scripting disabled each browser fetched the
SVG and applied the stylesheet before posting the form. In dev each changed
the border width and restored it without replacing the select or losing its
value. A component edit reloaded the page. A syntax error then returned 500
and saving the fix restored interactivity without manual refresh. Module
reloads can discard local state. Lit's SSR development registry warns on
repeat registration. Production restart and Nitro passed independently.
The six focused HTTP tests include CSS-only output, relative asset hashing
and a conflicting public file. Recheck per-route assets and
Signals separately. The earlier FW-06 byte table predates this stylesheet.

### FW-01 and FW-03 Nitro consumption and stream lifecycle

The JavaScript Lit app booted while a strict install importing
`@openelement/router/nitro-mount` failed with TS2307 and two implicit-any
errors. The handler declaration reached the optional Element build tools.
Import both types from their owner, Protocol runtime. The installed Router
probe now imports document and Nitro with TypeScript 5.9.3, strict checking
and library checks enabled. It also rejects assigning a numeric binding to
a string. Neither Element nor Compiler is installed in that probe.

The temporary Lit copy adds stream and event routes for the consumer test.
Dev, production start and a relocated Nitro Node build each delivered two
separate cookies on HEAD, including a comma in Expires. HEAD disposed the
producer once. GET delivered the first bytes before disconnect. POST read
the upload before disconnect and returned its stream only after the abort
event. Both streams were cancelled once. A separate scratch run delayed
POST by 1800 ms without observing the request signal and found one cancel
on each host. In a separate run the producer failed 250 ms after sending
the first chunk. Each host sent 200 and the original cookies, then the next
read failed with UND_ERR_SOCKET. The application observed one abort and
served a subsequent status request. These checks cover local HTTP transport.

### FW-03 public list and private editor

The HTTP plugin dispatches anonymous GETs for explicit paths through the
built handler in a fresh Node worker per build. Importing that handler in
the build process originally broke a second Lit build with a duplicate
custom element definition. The packed regression now rebuilds in one
process with a price change from 25 to 27. Three notebooks cost 75, then
81. A third build targeting the private editor must fail. The HTTP suite
also rejects cookies, Vary, absent or private cache policy, redirects,
non-HTML, paths reserved for runtime dispatch and file collisions. A
failed build leaves no valid publish record. The application must still
mark only anonymous data public. The worker isolates the JS registry and
module cache, and has access to the build environment.

Chromium, Firefox and WebKit requested no script on the Lit price list in
dev, production start and relocated Nitro Node. Each production response
matched the built file. Without JS each engine followed the new quote link,
submitted an invalid quantity, corrected the 422 form and reached 75.
The editor stays private and uses ordinary document navigation. A separate
nested trial served `/prices/books`, its slash and index.html forms and a
query variant on both production hosts. Each list response measured 411 B
gzip HTML. The editor measured 587 B gzip HTML, excluding script and styles.
Node sent no-cache for the list. Nitro did not set a cache-control header.
Both returned private, no-store for the editor.

At the public list checkpoint the example still selected a global client
script in its renderer. That checkpoint
passed 161 focused tests. The Router archive grew from 471023 to 472844
bytes including the updated README.

### FW-04 page modules and upgrade

The explicit HTTP build accepts a list of browser entries. Server-side
JS and TS `?url` imports in that mode must match a declared entry. The
entry's file identity connects Vite's dev URL or hashed production output
to the handler's module script in the resolved document. The application
serializer writes that descriptor. Raw loader Responses bypass this path.
The previous string client still serves `/client.js`.

The single-entry URL checkpoint covers switching between these two
configurations without editing the server import. A server importing
`./editor.ts?url` for a string client previously received a filesystem
URL in the development fixture and a `data:video/mp2t` URL containing
uncompiled TypeScript in production. All three browsers fell back to
native form navigation. Both modes now resolve declared JS and TS
entries by file identity. The string form returns `/client.js`. Array
mode retains source URLs in development and hashed entry URLs in builds.
An independent install used one editor, then added a print entry. Across
Chromium, Firefox and WebKit, dev and start, all 12 scripted cases
loaded the selected module once and incremented without navigation.
All 12 script-disabled cases submitted the quantity by GET.

The packed Lit regression passed in Chromium, Firefox and WebKit in dev,
production and relocated Nitro Node. A blocked editor script left the SSR
select and input usable. Selecting 2 and typing a draft before upgrade
preserved the original nodes, focus, text and selection range 2 to 5.
The estimate became 50. Without JS a reference containing an ampersand
survived the 422 retry, submission and link to the printable quote.
The print page loaded its own entry without defining the editor. One
click called the browser print stub once. The build check also scans
the public HTML, scripts and maps for the injected server cookie marker
and dev client. This is a regression check, not a general secret scanner.

A separate installed TypeScript 6.0.2 client passed strict NodeNext with
Vite client types. For each cold Chromium page on `oe start`, gzip the
decoded responses individually with Node defaults. Each page also fetched
267 B of CSS and a 180 B SVG. Both scripts carried immutable caching.
History back restored the editor and changing the quantity updated its
estimate. Forward restored the print reference. These were full document
navigations. Enhanced navigation remains open.

| Path | HTML gzip B | JS gzip B | Requests |
| --- | ---: | ---: | ---: |
| `/` | 411 | 0 | 3 |
| `/edit` | 659 | 7986 | 4 |
| `/print/3` | 411 | 117 | 4 |

An external Chromium dev probe changed the editor five times. Each fresh
document reflected the new SSR label and registered the editor and the
select change listener once. The Lit server registry warning during module
reload remained open until the standalone editor check below. The local Router archive grew by 1008 B to 473852 B.

### FW-04 optional Signals probe

Only a temporary copy installed `@preact/signals-core` 1.14.4. Each loader
created its own quantity and reference signals, then awaited a delay before
reading them. Dev, start and Nitro Node each returned the right total and
reference to 36 concurrent requests. A shared reference signal in the dev
negative control returned the wrong reference in 35 of 36 responses.

Each browser editor subscribed after first render and on reconnect, and
disposed on disconnect. On all three hosts and engines, ten cycles each
gave 21 callbacks including the initial one. Writes while disconnected
produced zero callbacks. Reconnect delivered the current value once, and
a change delivered one update. The input and output nodes and local text
survived. Omitting disposal in dev triggered a detached update in every
engine. The instrumented editor measured 9574 B gzip and the print entry
remained 117 B. The delta includes probe code. This experiment remains
outside the repository and adds no dependency to the shipped packages.

### FW-02 separate routes in the mixed application

The [mixed example](../../examples/mixed-quote/README.md) uses one
`createRouteMiddleware` table, one page loader and three browser entries.
A fresh Node process for each built route recorded imports through module
load hooks. The Native route rendered a precompiled shadow editor at
`/native/2` without loading Lit or Lit SSR. The Lit route at `/lit/2`
loaded neither the Element runtime nor the Native editor. The mixed route
`/2` loaded both renderers. This checks first-request imports. Both
dependencies are installed in the application, which has no Compiler.

The [packed check](../../tools/release/consumer-packaged-mixed.ts) ran on
the static lookup checkpoint. In dev and production start each page
returned a shadow template and one distinct client URL. Chromium, Firefox
and WebKit checked browser script markers and registrations. The standalone
pages showed 20, then 30 in place. Without scripts the links reached the
corresponding quantity 3 page. Document rules hiding headings and buttons
did not hide either shadow tree in the mixed page.

The earlier literal `/new` wins over `/:quantity` and returns a 303.
HEAD has an empty body. POST and DELETE receive 405 with `Allow: GET, HEAD`.
Invalid quantities and unknown URLs return 404. A loader failure injected
only in the temporary install returns 500 without private details or a
client module. Duplicate route IDs and repeated GET/get handlers throw
during registration. These checks do not reject every overlapping pattern.
The scan regression keeps `about.ts` a page next to `api/about.ts`.
The seven focused Router files passed 108 tests.

Editing the Lit total initially left dev returning 500. The unchanged
line item constructor was being registered again as the parent module
reloaded. Skip registration only for that exact constructor. Each engine
then observed edits and restoration of the total and line item in the
browser and in fresh SSR, followed by one working increment. Lit can still
warn when a changed constructor replaces the old one in its development
SSR registry. An unconditional name guard would retain stale output.
See the later FW-04 shared price check for the replacement.

### FW-05 mixed quote from separate installs

[Mixed quote](../../examples/mixed-quote/README.md) builds the Native
editor and button in a sibling author directory. The author aliases
the compiler's returned SSR export name. The app resolves Router, Element,
Protocol and Lit. Compiler resolution fails in the app as intended.
The packed Router check runs this example alongside the Lit-only application.

Chromium, Firefox and WebKit passed dev and production start on the
page module archives listed below and again after the event change.
With scripts disabled the link navigated from
quantity 2 to 3 and the server showed 30. While the Lit module was held
back the link stayed usable and no button appeared. Both registration
orders retained the server headings and slot projection across two
reconnections. Each action updated the heading and total with one event,
including two back and forward cycles. History here uses full documents.
This check does not promise preservation of in-memory edits across a reload.

The Native TSX callback initially reported OEC9043 for inline
`new CustomEvent`. The regression failed before the fix. The resolver now
admits this global in the same listener bodies as `fetch`. Tests cover
inline, named and async listeners, local precedence, setup, server reads,
refs, nested functions and early calls. The example now emits directly
without a helper. The standalone order package still tests a relative ESM
import. All 2180 Compiler tests and the packed mixed app passed. Only the
Compiler archive changed from the page module checkpoint below, to
`fd23f3757d9a19ee17f5ec1c33a51f817648dea0d013cd278a1bcd1803fefe7e`.
The earlier three-control archive and relocated Nitro run remain
separate coverage. The checked-in mixed example covers dev and start.

### FW-05 controlled quantity and EL-10 archive replay

The original mixed example showed Draft 3 and a total of 30 but left the
Native button's quantity at 2. The page now passes the next value to Lit
and the editor. Lit writes the new count to the button. Reset returns to
one without emitting a change. With scripts disabled the links navigate
to the corresponding server quantities. The browser check covers reset
after reconnection, history navigation and reaching 99.

A separate install of the earlier EL-03 archive exposed a second problem.
Feeding 3 back into the control produced 4 because a private increment
survived. The standalone fixture now writes the public quantity through
`useHost()`. The compiler had required an SSR host binding even when only
a client listener referenced it. The new regression failed first. The
producer now requests a host only for a server read. The existing test
for rendering the host still requires a missing-binding diagnostic.

All 2181 Compiler tests and the packed Element check passed. Repacking
changed only Compiler, to
`98e563dd5d25b1c6cac813acc726bcb4500ef38efe3dab382b3e1304429453b5`.
The new fixture hashes are
`b8159b428edaffd7dadc1a3ab9fb14af271455a2aa18cd3f4e4e35f2292d64e6`
for 1.0.0 and
`721c69807ca3979ac3983a3392db30d29714fd004c7887beff72ee460d051126`
for 1.1.0. The new 1.0.0 archive also replaced the editor and button in a
temporary mixed application through import aliases. The lock integrity
matched. Both registration orders passed on three engines in dev and start,
including two reconnections, reset and two history cycles.

The candidate compiler's output ran with published Alpha20 and candidate
Element across all five hosts, including feeding the emitted quantity back,
resetting it to one on the same button, URL recovery and registry checks.
The temporary switch test kept that compiler fixed. It installed Alpha20
Element with 1.0.0, changed to candidate Element with 1.1.0, and restored
the first manifest and lock with npm ci. Types, builds and all five hosts
passed on three engines at every step. **Compatibility limit:** the published
Alpha20 compiler still generates a failing SSR host for this new listener
with either runtime. Recompile with the fixed compiler before rendering
that source on the server. The older four-way matrix covers the previous
fixture only.

The checked-in mixed consumer exercises each template before editing,
after the edit and after restoring it. Two complete dev and start runs
passed with atomic file replacement. **Open development issue:** direct
overwrites intermittently produced Lit's hydration value mismatch in the
dev browser. Two isolated probes of in-place edits subsequently passed
four edit and restore cycles per engine for both templates. The first used
async writes and the second used a synchronous edit and async restore.
This does not establish the cause or prove recovery under repeated saves.
Keep the rapid-write case separate from the atomic-save result.

### FW-03 and FW-05 comparison navigation

The [comparison links](../../examples/mixed-quote/README.md#compare-document-and-same-document-navigation)
are ordinary anchors. Opening `/2?live` or `/4?live` opts into the public
Router client in browsers with Navigation API and URLPattern. The two
addresses carry all state needed for the comparison. The app derives the
quantity from the match, updates both renderers and uses the committed
`router.currentPath` for the current link. During Firefox traversal,
`location.href` could still report the previous address in the callback.

Before enhancement the browser check saw a second document request.
The packed dev and start runs now pass on Chromium, Firefox and WebKit.
Switching from two to four and traversing back and forward twice kept the
original shadow button and made no second document request. Six pointer
actions produced exactly six changes, in order 3, 5, 3, 5, 3, 5.
Switching to the Lit-only page requested the expected new document.
The link also reached the server with scripts disabled or URLPattern
removed from the browser. WebKit can commit the same-document address
while Playwright still waits for a load. The test reads the live URL,
uses pointer coordinates and checks both the DOM and document requests.

The HTTP entry still leaves navigation to the browser by default. This
trial does not fetch new layouts, replay server loaders, intercept form
actions or transfer client drafts between documents. The comparison
resets edits to the quantity in the URL on every committed traversal.

Cold Chromium contexts on local production start, Node gzip defaults
applied separately to each decoded response, on the useHost checkpoint:

| URL | HTML gzip B | JS gzip B | JS requests |
| --- | ---: | ---: | ---: |
| `/2` | 562 | 27636 | 5 |
| `/2?live` | 562 | 34329 | 6 |
| `/native/2` | 382 | 18187 | 2 |
| `/lit/2` | 384 | 8387 | 3 |

Only the enhanced page fetched the additional 6693 B comparison chunk.
The pages have different content. These numbers isolate the navigation
increment on the same mixed page and cannot rank renderer performance.

### FW-04 edit during a pending module request

A temporary trace of 14 ordinary edit and restore cycles per engine on
each Lit template passed. To reproduce the failure, intercept the first
request for `total.js` on `/lit/2` or `lines.js` on `/2` by pathname,
including cache-busting queries. After the old document arrives, change
the template text on disk while the request is held. Release the module
after 130 ms and record document bodies, Vite reloads, the heading inside
the server shadow root, the loaded template and browser exceptions.
On all six browser and page combinations the new template reached old
HTML and Lit reported a hydration mismatch. In one run Vite eventually
displayed the edited text in all six. A separate interaction run timed
out waiting for the new line heading in Chromium. A reload announcement
does not prove a successful update.

A scratch-only check comparing Lit template digests before registration
and requesting one reload restored clicks in all six combinations but
still saw stale HTML during a reload and aborted imports. It depends on
Lit marker details and session storage. We discarded that approach.

### FW-04 recovery in the mixed quote example

Static imports alone still reproduced the mismatch on both pages in
Chromium, Firefox and WebKit. The first fix imported hydration support
before the components and deferred registration until it compared the
server and client template keys in development. Each key combined Lit's
public `digestForTemplateResult` for the wrapper and inner template.
The example owns the HTML attribute. No framework code reads Lit comments
or stores state between visits.

The packed consumer holds the first component request until a fresh SSR
response contains the edit. It checks the old text before registration,
then requires the new text, a working increment and no page errors.
It restores the file while the page is connected and clicks again.
Closing the page before restoring could leave Vite's reload queued for
the next visitor. The delayed upgrade check separately holds the exact
entry URL from the mixed HTML, independent of chunk names.
Two fresh installs passed the full mixed quote run in development and
production on Chromium, Firefox and WebKit with the useHost archives.

A separate probe forced the wrong key on every document response for
both paths in all three engines. Each direct visit fetched the document
twice, kept the components undefined and followed the server link to
quantity three without a browser exception. The retry covers a direct
visit only. The key covers fixed strings, so changes solely to expressions
and repeated saves during recovery still need separate review. Lit's
development registry warns on replacing a changed class during HMR.

With the same archives and measurement method as the comparison above,
the mixed page saved 717 B of JS gzip and two requests. The optional
comparison still adds 6693 B. Production HTML omits the key.

| URL | HTML gzip B | JS gzip B | JS requests |
| --- | ---: | ---: | ---: |
| `/2` | 563 | 26919 | 3 |
| `/2?live` | 563 | 33612 | 4 |
| `/native/2` | 382 | 18187 | 2 |
| `/lit/2` | 384 | 7969 | 2 |

### FW-04 edits with a second tab connected

Changing only the price expression from 10 to 12 passed six times
with one tab. With a second tab connected to Vite on `/native/2`, all
six cases kept 20 instead of 24. Vite delivered the reload to the other
tab and the fixed template strings still matched. The mixed example now
uses a development-only Vite transform to stamp the source of each of
the two components before import rewriting. This replaces the template
digests above. Edits to imported dependencies are outside this check.

The packed check holds both the component and Vite client while the other
tab receives a reload. It tests a label change and a price change separately.
Fresh HTML must contain the change before the requests resume. After a
price change, the page must show 24 before a click and 36 after one click.
Restoring the file must return those values to 20 and 30. Chromium, Firefox
and WebKit passed the mixed application in dev and production start.

In a separate two-save test, hold the component again during the retry
and change the price to 14. All six combinations initially stopped at 24.
Starting Vite's client independently of the component graph let the retry
receive the second save. All six then displayed 28 and advanced to 42.
The persistent mismatch probe still made only two document requests
before following the fallback link. A second save before the retry's
socket connected still needed a manual refresh at that checkpoint.
The next check covers this case and the server registry warning.

The production build contained neither the development marker nor the
Vite client. Cold measurements using the same archives and gzip settings
as above gave the following results.

| URL | HTML gzip B | JS gzip B | JS requests |
| --- | ---: | ---: | ---: |
| `/2` | 567 | 26915 | 3 |
| `/2?live` | 567 | 33608 | 4 |
| `/native/2` | 382 | 18187 | 2 |
| `/lit/2` | 385 | 7964 | 2 |

### FW-04 shared price and repeated saves

The [mixed app](../../examples/mixed-quote/README.md) now uses one unit
price in all three routes. Moving that value out of the two Lit components
reproduced a stale first visit. The old source stamp missed the dependency
edit and the expected retry never started. Including the numeric price in
each key exposed the second failure. Saving 14 while both the retry's Vite
client and component were held left the total at 24 instead of 28.

A direct visit with empty history state can store the first module key for
one reload. Consume it before registration. Only a retry whose HTML reached
that key while the module advanced again gets a final reload. The
[packed test](../../tools/release/consumer-packaged-mixed.ts) checks
label and expression edits separately, then changes the dependency from
10 to 12 to 14 before either connection. On both routes the total reached
28 and one click gave 42. Restoring 10 gave 20 and 30. Forcing a constant
mismatch took two document requests and left a working link to quantity 3.

With Lit SSR DOM shim 1.6.0, ten successive price changes took the
development registry from two tags and two reverse entries to two tags
and 22 reverse entries. In a scratch install only, read both map sizes
after fetching all three pages at each price from 10 through 20.
The [server helper](../../examples/mixed-quote/app/define-quote.js)
now registers a stable development factory per tag. It initializes Lit
property conversion for each new implementation before rendering.
The same probe stayed at two entries in each map and showed the expected
price on every route. The packed test uses public registry identity
across SSR evaluations. This measures retention in one registry only.

The FW-01 scan archives passed the updated mixed gate in Chromium,
Firefox and WebKit in dev and production start. No revision, retry,
factory update or Vite client marker appeared in production output.
Fresh Chromium pages with gzip level 6 yielded the following sizes.

| URL | HTML gzip B | JS gzip B | JS requests |
| --- | ---: | ---: | ---: |
| `/2` | 569 | 26894 | 3 |
| `/2?live` | 569 | 33587 | 4 |
| `/native/2` | 384 | 18182 | 2 |
| `/lit/2` | 382 | 7941 | 2 |

The key covers the two component sources and the shared numeric price.
Other imports and arbitrary bursts of saves remain outside this example's
recovery guarantee.

### FW-04 standalone Lit editor during an edit

Ten successive button label edits in the [Lit app](../../examples/lit-quote/README.md)
kept one tag but took the reverse registry from one entry to eleven.
The packed development test failed on the first replacement with its
registry identity check enabled. The two independently copyable apps now
carry the same small server helper. Neither imports the other or needs
another installed package. Repeating the probe kept both sizes at one.
The production server and browser use the real class directly.

In a separate two-tab test, hold the second tab's entry and Vite client,
select two notebooks and type a draft. Change the button label in
`editor.js` and wait for the first tab to display it. Releasing the second
tab initially produced a Lit hydration error in Chromium, Firefox and
WebKit. The selection read 2 while the estimate stayed at 25.

The development [client](../../examples/lit-quote/client.js) compares a
source revision with an editor-only meta element before registration.
A matching revision keeps the same input and select. For a changed source
only, the client replaces the host, passes the live values to the new
element and restores focus and selection after the first update. The
[packed check](../../tools/release/consumer-packaged-lit.ts) requires the
new label, a single document visit through recovery, the draft with
selection 2–5, estimate 50, a change to 75 and a successful POST with the
same draft. All three engines passed in dev. This covers the current form
fields and a direct module edit. It does not migrate an arbitrary schema.

Production output omitted the development marker and registration
factory. Production start and relocated Nitro passed the standalone
browser matrix including the no-script form and delayed registration.

#### Server constructor retention

In scratch installations, take a `WeakRef` to each new authored class
before registration. Change the editor label or shared price 30 times,
checking the latest SSR on every edit. After every ten edits, run four
separate HTTP requests triggering explicit Node GC and count live
references on the last one. The control registered every changed class
with the same tag. Both runs started in fresh dev processes.

| App | Live at 10, 20 and 30 edits with direct registration | Live with development factory |
| --- | --- | --- |
| Lit editor | 11, 21, 31 | 1, 1, 1 |
| Mixed, two Lit tags | 22, 42, 62 | 2, 2, 2 |

The standalone probe used the production rebuild archives below. The
mixed probe used the scan archives and the factory result repeated on
the rebuild. The probe establishes collection of superseded constructors
in these runs. It does not measure long-term process memory. Keep explicit
GC and shim internals out of the application and release gates.

### FW-01 and FW-04 production rebuild

Vite 8.1.7 fills in `ssr.optimizeDeps.esbuildOptions.preserveSymlinks`
even for an application with no optimizer configuration. The HTTP plugin
passed the resolved object back to the nested server build as user input.
An installed Lit build emitted one deprecation warning, zero after excluding
the development optimizer, then one after restoring the old code. All
three output directories matched. The [HTTP build test](../../packages/router/__tests__/http-app.test.ts)
failed before the change and now checks both the warning and a bundled
`ssr.noExternal` dependency.

Router changed to SHA-256
`fce422586ffa71a069685155feefd10c847cdd81c2b558883414189de8c8ee9a`
(473920 B). The other five archives matched the FW-01 scan checkpoint.
Fresh HTTP, Lit and Native installs matched their respective pre-fix
`dist` and `dist-public` trees and emitted no optimizer warning. Repeating
the Node load probes gave the same Compiler and Element counts. Chromium,
Firefox and WebKit passed the Lit calculation and nested Native counter
in dev and start. On fresh Chromium pages at gzip level 6, the Lit list,
editor and print page sent 413, 661 and 413 B of HTML and 0, 7986 and
117 B of JS respectively. Each HTML result was 2 B above the earlier
page-module measurement. The JS sizes and request counts were unchanged.
The fresh mixed build also matched its earlier production output.
Router passed 2,338 tests in 246 files. The workspace checks, tools
typecheck, 230 seam checks and six public snapshots passed. Earlier
whole-repository suite results remain separate. The packed Router gate passed Route Mode, Hono 5.0.0 and 5.0.3, standalone
Lit in dev, start and relocated Nitro, mixed dev and start, and Native
Framework Mode. The Lit install still reports npm's separate transitive
`node-domexception` deprecation.

### EL-06 form checkpoint and EL-10 UI compatibility

The packed UI test now renders three inputs from the installed SSR export
with the packaged stylesheet, then edits them before registration. Initially
all three engines preserved the visible draft but submitted the original
`abc`. Clearing the required field also left the form valid. During the
first shadow claim the form controller now adopts an input marked
`data-form-value` when its live value differs from its default and the
host still matches that default. The packed test verifies the same node,
focus, selection, host properties, FormData, required validation and an
application override supplied before upgrade. It separately checks fresh
mount, edits, reconnect and reset.

Setting `open-input.disabled` previously left the value in FormData and
an empty required field still blocked submission. The compiler and runtime
now allow an opt-in reflected disabled row on value controls only when
the target is the native disabled attribute. Existing non-reflecting
descriptors retain their state-only behavior. UI opts in. Fieldset changes
never write the host preference. The exception for the first legend,
focus, Tab, capture cancellation and keyboard submit and reset are covered
by the packed browser check.

During a disabled fieldset's button to link to button transition, all
three engines originally focused both replacements. The opted-in native
button now receives the effective state. The link loses its destination
and exposes its disabled state. The test changes the destination twice,
reconnects and checks the restored link before switching back to button.
Chromium, Firefox and WebKit passed the packed journey. React production
and the 144 Router UI preview cases passed separately.

The earlier Router page test expected an unresolved identifier for
`new CustomEvent` in a native listener. That use now compiles. The negative
build still checks the location and OEC9043 for an unknown constructor.
The positive page checks that the async click handler dispatches the
new count once. The targeted 117 tests passed after this change.

The following four installations used the same prefilled input probe on
all three engines. The runtime column includes its matching Protocol.

| UI | Runtime | Visible value | After setting disabled |
| --- | --- | --- | --- |
| Published Alpha20 | Published Alpha20 | Empty | Still submits abc |
| Published Alpha20 | Local | Empty | Still submits abc |
| Local | Published Alpha20 | Import rejected | Old descriptor validation rejects reflection |
| Local | Local | abc | Matches disabled and omits the value |

An isolated npm ci cycle restored the original Alpha20 lock, generated
input module digest and behavior after upgrading the three packages
together. Rollback restores the earlier defects too. Local archives still
carry the Alpha20 development version. Install by file and lock integrity
for these checks. At release, verify the UI dependency floor excludes
the old runtime before qualifying the upgrade.

The complete Node rerun passed 6316 tests across 636 files with two
skips. The separate Element browser matrix passed 159 tests. The packed
Element, Router and UI consumers used the archives below. The Router run
included Route Mode without either optional peer, Hono 5.0.0 and 5.0.3,
the Lit app in dev, start and Nitro Node, and mixed pages in dev and
start. The six archive digests still matched after testing. This is a
local checkpoint before the remaining Beta 1 work and independent review.

| Form checkpoint | SHA-256 |
| --- | --- |
| compiler | `c3164a29a42fb4e92686f01c142ab5fca9cbd083dc1fc9c94e2128f9c8b61c7f` |
| element | `7eb3118f9674e2875dc1ad72a5e09693506040834a59c4759f0974e03d0e3059` |
| protocol | `6b18cd504dd7e10c27e67d7c2c348eccf10ccbb682ae5853a3907d1e5e439bc1` |
| router | `7679767ed81da4e0b15a7d1f6003f901a1ed9db1239cc4fdcf5cd919ff11456b` |
| create | `d9c3e226be0b764b115565a10ca25d3c3a61f6cabe656697b0b173a6d04c3625` |
| ui | `88882613e0984b61d519a32e80a4292db6f722af6a64f2e7cb009e2ba6eaa517` |

### EL-10 and B1-02 upgrade rehearsal

Upgrade UI together with any direct Element and Protocol pins. Inspect
`npm ls @openelement/element @openelement/protocol` and check bundler
aliases and deduplication before testing the built app. Keep the old
manifest and lock together for rollback with `npm ci`.

In a separate source copy, the version tool and pack pipeline produced
six 1.0.0-beta.1 archives. The package graph, release state, packaged UI
and three simulated beta.2 consumer cases passed. These rehearsal
archives are separate from the development builds above. Repeat with
the final release files.

A loopback registry served the rehearsal and cached Alpha20 packages to
npm 11.16.0 on Node 24.18.0. Each successful install matched the archive
integrity in the lock and the installed versions. The same directory
went from Alpha20 to Beta1 and back with the original lock intact.

- UI requires Element >=1.0.0-beta.1. With Alpha20 Element and Protocol
  pinned at the root, npm nested both Beta1 packages under UI. Element
  and Compiler also received nested Beta1 Protocol when tested separately
  against an Alpha20 Protocol pin.
- Router alone installed without either optional peer. Pinning either
  Element or Compiler to Alpha20 caused ERESOLVE with both default and
  strict peer handling.

The mixed tree and aligned Beta1 produced identical SSR bytes for one
prefilled `open-input`. In Vite 8.1.7 production builds, Chromium, Firefox
and WebKit showed abc and submitted abc in both trees. Disabling the
fieldset removed the entry from FormData. The Alpha20 control showed an
empty field while submitting abc. Forcing Vite to deduplicate Element
and Protocol to the Alpha20 root prevented registration in all three
engines. The old runtime rejected reflection of disabled. Keep the UI
dependency floor and avoid forcing an older runtime across the tree.

### FULL-01 local Worker orders

[Worker orders](../../examples/worker-orders/README.md) uses the candidate
Router and Protocol archives. Nitro's cloudflare_module build ran in local
workerd with compatibility date 2026-11-30. Missing bindings and a nonlocal
backend returned 503 before writes. The configured Worker served the form and
CSS. Two concurrent accounts retained separate orders and attachments.
The login redirect set two cookie chunks. Refresh expired both and set one
replacement. Logout cleared it. Cross-origin submissions returned 403,
invalid quantities 422, duplicate and foreign uploads 409 and foreign
downloads 404. Chromium, Firefox and WebKit completed the order, attachment
and logout flow with JavaScript disabled.

This run used synthetic Auth, PostgREST and Storage endpoints backed by
PostgreSQL 17 and in-memory files. The separate SQL test ran the policies
against disposable identity and Storage tables. Disabling item row security
in a temporary copy made the cross-user read check fail. Real Supabase
sessions, direct Storage operations and signing, remote latency, isolated
preview and rollback remain open.

A separate Node 24 clean install used Router `093c11ac` and Protocol
`6b18cd50`. The old handler buffered the note and mapped Storage outages
to 404 and 409. The new handler streams the attachment and returns 503
for throttling and outages. Four built-handler checks, SQL policies and
the two-account Worker check passed. All three browsers downloaded
`note.txt` with the expected contents and JavaScript disabled.

In local Wrangler 4.168.0 the simulated Storage response paused after
three bytes. Default gzip delayed those bytes even with no-transform.
The binary attachment reached the client before releasing the remainder.
Cancelling the reader and aborting a pending request worked in direct
handler tests. Cancelling the HTTP download through Wrangler did not
close the upstream connection during a 2.5 second pause.

The follow-up used a simulated Storage socket and the same Nitro build
directly on workerd and through Wrangler. A TCP reset closed the upstream
in 0–1 ms on direct workerd. Wrangler did not propagate it promptly.
An ordinary client close also left a stalled response open. Passing
a deadline to the SDK alone stopped a pending GET but left the body
open past 6.8 seconds. The local example now gives the SDK and stream
pipe the same five-second deadline. This limit applies to the entire
download, even with a connected reader.

For stalls before headers and after three bytes, Wrangler closed the
upstream in 5004–5011 ms after client close or reset. A connected
client got 503 before headers. After headers it got 200 and a rejected
body read, with a timeout exception in workerd logs. Both upstream
sockets closed. Complete downloads, six handler checks on Node 24 and
26, PostgreSQL 17 policies, two accounts and three no-script browser
runs passed. This bounds local work without establishing immediate
proxy cancellation or hosted behavior.

#### FULL-01 Auth outage and refresh recovery

On 2026-12-20 the isolated Worker install matched the Router and Protocol
archives above. Eight initial handler checks reproduced incorrect 401
responses for throttled or unavailable Auth endpoints. An expired session
also lost its cookies when refresh returned 429. The example now returns
503 for outages, keeps the original cookies after a throttled refresh
and forwards rotated credentials if the next user lookup fails. Rejected
refreshes still clear expired credentials. All 18 Auth and six Storage
handler checks passed with the installed SDK and simulated responses.

On local Wrangler, Chromium, Firefox and WebKit with scripts disabled
retained two cookie chunks on 429, received one replacement on successful
refresh followed by a failed user lookup, and opened the order page on
reload without signing in again. A separate rejected refresh returned 401
and cleared the cookies. No order writes occurred. These tests used
loopback endpoints. A follow-up measured refresh retries in local Wrangler.

With an expired token and persistent Auth 503, one order request made
eight refresh attempts in 25,494 ms. A per-request limit now allows one
upstream refresh with a five-second fetch deadline. A second SDK attempt
gets a local 429. Three 503 replays took 219–244 ms and an upstream
disconnect took 222 ms. Stalls before headers and within JSON closed
the upstream at 5011 and 5012 ms. The client received 503 after 5225
and 5228 ms respectively. All six cases retained the cookies, made zero
writes and recovered with a 200 on reload after service restoration.

For proactive refresh with 45 seconds left, the same service outage
and disconnect both allowed a verified current token to read orders.
A rejected token stopped before the data request in handler tests.
All 24 Auth and six Storage tests passed, as did the three no-script
browser recovery runs. Hosted latency and a lost response after actual
server-side token rotation remain open.

The [order retry check](../../examples/worker-orders/README.md#retry-an-unconfirmed-order)
first reproduced two orders for a repeated two-book purchase. With the
owner and submission constraint, 32 submissions from 16 PostgreSQL clients
returned one order ID for two books. In two local Worker runs, the simulated
service returned 503 after commit in each of Chromium, Firefox and WebKit.
All six no-script retries recovered the original order. Across browser
and two-account checks, 20 successful calls produced ten orders.
Replaying old forms against the new handler returned 409 and new forms
against the previous handler returned 422 in all three engines without
writes. All 31 handler tests passed. These checks used a clean schema
and simulated Supabase HTTP services. See the local upgrade check below
for PostgREST and a populated database.

#### FULL-01 order migration and Worker rollback

The [order migration](../../examples/worker-orders/order-retries.sql)
adds per-owner submission keys and a two-argument RPC in one transaction.
An upgraded installation retains its one-argument RPC during the rollback
window. A [fresh installation](../../examples/worker-orders/README.md#run-the-worker)
applies the base schema and migration in order. It has no legacy RPC.

PostgreSQL 17.12 passed the policy tests on both installations. The
[upgrade test](../../examples/worker-orders/check-upgrade.sql) starts
with two old orders and one note. It verifies that rolling the caller
back and forward preserves the old note, quantities and new retry ID.
Replacing random defaults with a constant in a disposable copy failed
the unique check. In separate runs a held lock and a function collision
after ALTER left the original table and order intact. Retrying succeeded
after releasing the lock and removing the conflicting test function.

With the previous example schema and handler, PostgREST 16.8 served
the old call before migration and both signatures after the schema cache
reload. On the Node HTTP adapter, an injected 503 after commit followed
by 16 concurrent retries returned one original order ID. Switching to
the old handler and back left four orders for ten notebooks across two
accounts. A changed amount produced PT409 and HTTP 409 on both Node
and the locally built Worker.

Chromium, Firefox and WebKit ran with scripting disabled against each
host. Each of the six runs retried after an unconfirmed write and saw
exactly one new order. A second account could not see it. All 31
simulated Auth and Storage checks also passed. The HTTP runs used real
PostgREST and PostgreSQL with local test identities. They leave hosted
Auth, Storage bytes, production table size and remote rollout open.

### FULL-02 local CloudBase orders

[CloudBase orders](../../examples/cloudbase-orders/README.md) targets Node 24,
Auth v2, traditional document storage and a private file prefix. This is a
private consumer of the same Router and Protocol archives. The staged app
built with Vite and ran in a separate production install. Omitting
`dist-public` failed manifest verification. The container recipe now copies
both output directories. Removing the public CSS or the server entry stopped
startup before listening. A mismatched region or missing session token
returned 503. A configured process served health, the form and CSS.

Three built-handler tests used simulated Auth, privileged collection access
and file operations. They covered two users, rejected environment and origin
changes, expired access, explicit refresh, logout, owner injection and
foreign paths. A separate loopback HTTPS proxy used a temporary local origin
in the built copy. Chromium, Firefox and WebKit each placed an order without
JavaScript, downloaded their distinct note and signed out. Login and logout
each delivered three cookie changes. The service responses were simulated.

No working Docker daemon or CloudBase CLI was available in this run.
Image startup, account and region eligibility, cost, actual Auth and
credential rotation, direct client policies, index readiness, privileged
SDK operations, external ingress and revision rollback remain unverified.
A later standalone npm build used Router `093c11ac` and Protocol
`6b18cd50`. Four new failure cases failed on the previous handler. The
updated handler passed all seven checks. It returns an order reference
and a read-only lookup link on ambiguous writes. With JavaScript disabled,
each of the three browsers followed that link for four simulated faults.
A lost upload reply or failed insert returned 404 on lookup. A lost
insert reply or mismatched document ID showed the saved total. Switching
to the other account returned 404 in all twelve runs. Playwright routed
requests to the built handler with simulated session jars and services.
This replay does not cover ingress or cookie transport. The earlier handler accepted two simultaneous copies of one form and
created two orders and two files.

The follow-up adds one private submission document per form that reaches
the write step. Only a confirmed unique insert allows an upload. A
separate server-generated order ID keeps the storage path independent
of the submitted key. A saved submission link lets the owner recover
a lost response. New forms can still create distinct orders. See the
[application checklist](../../examples/cloudbase-orders/README.md#check-an-unconfirmed-order)
for the extra collection, cost and retention requirements.

Eleven built-handler tests passed with simulated services. A separate
offline SDK probe checked insert serialization and result mapping.
The three engines repeated the twelve fault cases with scripts off.
A loopback HTTPS adapter forwarded cookies to two builds of the example
and translated the local origin. In each engine an old form reached the
candidate with 409 and a candidate form reached the prior build with
422. Neither wrote. Both versions could read both generations of notes.
The prior build still lacks submission lookup and replay protection.
In three more runs the adapter dropped the successful POST response.
A saved link returned the receipt and replay left the original file
and order intact. POST and replay in these last runs used the browser
context request client. Actual CloudBase uniqueness, rules, hosted
ingress and image rollback remain open.

#### FULL-02 recovery after token rotation

The previous built handler returned 503 when the first identity check
after rotation failed transiently. One refresh POST now permits one
additional identity GET on 502, 503 or 504 without Retry-After. Both
lookups share the original Auth deadline. The installed handler passed
21 tests, including abort, throttling, denial, wrong subject and a failed
token endpoint. A loopback HTTP service delayed rotation 1.2 seconds,
left the first error body open and stalled the second JSON body. The
handler returned 503 after 8,005 ms with no Set-Cookie.

Chromium, Firefox and WebKit each ran three no-script HTTPS flows using
the built handler, real cookie jars and a local origin translation.
Transient failure recovered the account and rotated cookies. Persistent
failure and throttling preserved the jar, showed a sign-in form and
allowed a new login. No order writes or uploads occurred. The Auth and
data services were simulated. Live rotation and container ingress remain open.

Two independent handlers shared simulated services. Each tab posted once
with the same refresh cookie. The simulated provider accepted one and
rejected one. The original rejected page only offered login. It now offers
a read-only check of the current session. The home page ignores unrelated
cookies and malformed encoding no longer prevents local logout. All 24
built-handler tests passed.

In six no-script HTTPS runs (two response orders per engine), the server
originally sent three cookies on 303 and none on 401. Browser jars showed both tokens
changed and the device stayed the same. WebKit did not expose the redirect
cookies through Playwright response headers, so the check used the local
HTTPS writer and final browser cookies. Both tabs returned to the same
account after the GET. Three more account switches rejected the original
draft with 409 before reservation, upload or insert. The nine previous
outage and recovery flows passed again. Concurrent live-provider exchanges remain unqualified.

#### FULL-02 delayed renewal after logout

Two tests held a completed 303 until after logout or a change of account.
Both originally restored Alice. The [updated example](../../examples/cloudbase-orders/README.md#a-refresh-arrives-after-sign-out)
scopes token names to the selected login. Only sign-in selects a login.
Renewal now sets two cookies. The next request discards inactive pairs.
Older fixed-name sessions need a new sign-in.

The installed build passed 27 handler tests. Six no-script HTTPS runs
across Chromium, Firefox and WebKit held the response at the local writer.
The redirect after logout left zero cookies. After an account switch it
kept Bob's three cookies unchanged. The six concurrent renewals, three
old forms and nine fault cases passed again. The stalled Auth probe took
8,004 ms. These tests used simulated services. They do not verify remote
revocation, proxy header limits with overlapping cookies or mixed-version
deployment. A late sign-in response is distinct from a late renewal.

#### FULL-02 resume a receipt after session expiry

The [CloudBase example](../../examples/cloudbase-orders/README.md#check-an-unconfirmed-order)
used to redirect every successful renewal or login to the latest 25
orders. A lost acknowledgement followed by session expiry therefore
hid an older receipt. The HTML forms now carry only a validated order
or submission status path. The 303 makes a GET, which checks the current
owner again. A download or purchase cannot be the return target.

An independent install of Router `1f95e230` and Protocol `6b18cd50`
passed 29 handler tests. In Chromium, Firefox and WebKit with JS disabled,
the previous and revised builds each ran twice over local HTTPS. One run
used a recent order and the other put 25 newer orders ahead of it.
All six previous runs lost the requested URL. All six revised runs
returned to the exact submission after renewal and the exact order
after a rejected then successful sign-in. A second account received
404. Each run recorded one upload, one insert and no downloads.
The browser harness changed the configured origin to loopback and used
simulated Auth, database and file operations.

The unmodified build also passed 12 local HTTP checks in a separate
production install. With the wrong environment the five dynamic requests
returned 503 while CSS remained available. The Node process check leaves
the container, live account service and hosted data permissions open.

### Declaration delivery probe

The only tracked declaration file exposes `*.css` imports through
`@openelement/element/css-modules`. The Starter, UI and website use it.
An external TypeScript probe importing a local CSS file reported TS2307
without the type entry, accepted StyleSheetLike with it and rejected a
string assignment with TS2322. On the CEM archives 64 public type entries reached 212 of 221 declarations.
The other nine accompanied JS-only build entries in Router and Element.
Removing them in temporary archives saved 8789 raw bytes and 2785 packed
bytes. The Native app typechecked, built and ran in three engines. Lit
built without Element or Compiler. This probe did not change the shipped
archives. It measured package size only, with no browser JS saving.

### Verification checkpoints

The checkpoints in this section are historical local runs at the trees named in
[Provenance and status](#provenance-and-status), not one qualification run on
`b54815074`. The committed-head status is recorded there.

Before the URL and registry harness extension, the full source suite passed
636 files with 6303 passes and two skips. The extended packed Element run
passed separately. The CEM repack changed only UI. The six artifact
checks, UI consumer (including React), Element consumer and 51 focused
tests passed. The UI project passed 100 tests. The repacked Starter and
UI appliance passed 36 and 18 browser tests. The HTTP styles checkpoint exposed a stale website assertion that treated
every manifest field as JS-only. Both reference pages already separated the
two kinds of member. Check each component against both localized lists,
including attribute spellings and defaults. The root suite then passed 636
files with 6306 passes and two skips. Its Vitest selection excludes the
separate Element browser projects. The Nitro type change followed that root run. The 73 focused tests
for Nitro, Node HTTP, routing, documents and HTTP applications passed.
Only the Router hash changed in the six archives. The later page module
checkpoint passed 183 focused tests, then the root suite passed 636 files
with 6309 passes and two skips. The separate Element browser projects are
outside that root command. The six archives below passed package inspection,
the Router consumer including Lit, Starter and the UI appliance.
The separate Compiler run passed 2179 tests. Seven project type checks,
the tools type check, 230 seam checks and the public interface snapshot passed.
The website built 66 pages. Both reference pages exceed the advisory 200 KiB
uncompressed HTML budget. The final English file is 850957 bytes and the
Chinese file is 926045 bytes. Investigate reference delivery separately.

The six local archives passed package inspection. External runs passed
Router Route Mode, Hono, Element, UI, Starter (36 tests) and the UI appliance
(18 tests). Mixed-version simulations passed. These are local artifacts
from an uncommitted tree with Alpha20 version labels. This does not establish
a published upgrade, rollback, hosted CI or final candidate qualification.

| Page module checkpoint | SHA-256 |
| --- | --- |
| compiler | `b39ac784ccebcacefcc19e97eb8b9c325aa60d3f2b2b1229e1ca8c7f29e5e9f1` |
| element | `2007b706e2b599ab675eaa39dc64e4b35b138cd1a21259136b8c1cf75948ee78` |
| protocol | `6b18cd504dd7e10c27e67d7c2c348eccf10ccbb682ae5853a3907d1e5e439bc1` |
| router | `564fb96c6672169fb2c6f5459b7a3f59e2b1ed33d340027b23a4e643cde79454` |
| create | `d9c3e226be0b764b115565a10ca25d3c3a61f6cabe656697b0b173a6d04c3625` |
| ui | `8a0aa6c9ebd7ad254ffaf0f8296ae41b1e8f51954881ecd7b320aef30e6ae1a2` |

#### R01 independent option updates and FW-03b package replay

An installed Native field with Compiler `35f86591` kept showing and
submitting C after removing and restoring the model's G option. The
original recipe test refreshed every prop. The packaged host subscribed
only to the choice and missed writes to the items prop. Compiler
`78b6532d` also tracks option sources and subscribes after the option
writers. Static and dynamic values with an independent list signal passed
both claim and mount. All nine focused cases passed in each engine.

The isolated npm author compiled a field with six options. The consumer
installed Element, Protocol and Router without Compiler. Chromium,
Firefox and WebKit submitted the native GET form with scripts off. With
scripts on, both normal placement and forced fallback kept the draft,
focus and node identity, restored G on refill and reset to B. Six further
keyboard checks exercised visible labels, End and Enter, including option
values derived from label text. The GET destination received both fields.

Between the two option probes only Compiler changed. Relative to the
earlier R12 table below, both Compiler and UI changed. The two updated SHA-256 values
are listed here.

| Package | SHA-256 |
| --- | --- |
| compiler | `78b6532d830792cf68075f07f5c8bf2bae61a4a9cb4d7425ad56e6f3f5ef130d` |
| ui | `c92562af527d7e942cbc73b57f398835fad3bde7cfb4ea62054110267c4565ef` |

All seven type checks, six package inspections and installed Element,
Router, UI, Starter and UI appliance checks passed. Starter passed 36
browser cases and the UI appliance passed 18. The Vite discovery matrix
passed all twelve combinations. The separate Element browser suite passed
159 cases. The quote app passed 15 stream and regeneration tests, twelve
browser visits, three bursts of 24 Node requests and 26 requests against
the instrumented local Worker. The single-isolate Worker still renders
concurrent cold misses separately. These local archives retain Alpha20
version labels and remain subject to the final freeze.

Separate installed Native checks passed 18 cases each in dev and start.
UnoCSS passed three per mode. Oros 0.1.3 generated translated HTML and
an offline manual. Three simulated mixed-version installs passed. The
66-page website still exceeds the 200 KiB HTML advisory on the reference
pages (850980 bytes English and 926068 bytes Chinese).

The first root run exposed missing registry clauses and a guard referring
to a new untracked test. Both form paths now run in the tracked form
control suite. All 235 seam rows pass. Firefox also timed out waiting
for the two dev component definitions before the stale stylesheet check.
Three isolated Firefox runs and all 16 tests in that file passed without
a timeout change. The full rerun passed 6337 tests across 635 files with
two skips. The cause of the initial registration delay is unknown.

#### R12 local package checkpoint

Element, Compiler and Router passed 5146 tests across 512 files. The
separate Element browser matrix passed 159 tests across 27 files.
All four archives in the R12 comparison matched their counterparts
in the six-package repack byte for byte. Package checks and the isolated
Element, Router and UI consumers passed. Starter passed 36 tests and the
UI appliance passed 18. Three simulated mixed-version installs passed.
Offline attempts lacked publint and TypeScript cache entries. Package
inspection and the empty-cache UI check passed on normal npm settings.
These are local Alpha20-labelled builds before the Beta1 freeze.

| R12 package | SHA-256 |
| --- | --- |
| compiler | `c3164a29a42fb4e92686f01c142ab5fca9cbd083dc1fc9c94e2128f9c8b61c7f` |
| create | `d9c3e226be0b764b115565a10ca25d3c3a61f6cabe656697b0b173a6d04c3625` |
| element | `9f937c81a4f4c450341e1c0189258a89738ad1d059b26e4a95075c3523eafbca` |
| protocol | `6b18cd504dd7e10c27e67d7c2c348eccf10ccbb682ae5853a3907d1e5e439bc1` |
| router | `093c11ac0eb1aeb73bc9a5d7ff341d12bb591d24b3c974053a022884f6a1cc7e` |
| ui | `c86909a7ed8e4eeca917db32db177bcff7628a2d4daa01272255743d1c86731c` |

#### B1-03 packed consumer follow-up

On 2026-12-20 a fresh pack matched all six R12 archives above. The
installed Create CLI produced a sibling application. Its lockfile
matched the SHA-512 integrity of Compiler, Element, Protocol and Router.
The application used no workspace links or source aliases. Repository
tools still drive the browser probes and inspect the build.

Beta 1 now requires Vite 8.1.7 or newer for the Router and Compiler
plugins. Both packages keep Vite optional. The starter pins 8.1.7.
Earlier measurements below describe the previous baseline. In a separate
installed application under `/sub/`, Vite 8.0.0 and 8.0.16 each reloaded
the initial document in four of four cold Chromium runs. Vite 8.1.6 and
8.1.7 each loaded it once in all four runs. The minimum follows the
tested starter version. The packed signal check exercises both automatic
and explicit discovery and rejects a second initial navigation.

- Native dev and build diagnosed missing Compiler and Element. Vite
  8.0.0 and 8.1.7 passed 12 development signal runs with discovery on
  and off across Chromium, Firefox and WebKit. The packed UnoCSS app
  passed development and production checks in all three engines.
- The stock precompiled package ABI matrix passed 16 checks covering
  66 rows. Both lifecycle tests passed. A separate Oros 0.1.3 archive
  generated translated HTML and an offline manual.
- The third-party component browser checks originally passed despite
  TS7016 and TS1240 in the application. Stencil now compiles separately
  and emits declarations. Both projects pass type checking after their
  respective builds. Removing the generated host declaration reproduced
  TS7016 in the consuming app.
- Two independent packed runs agreed on the SSR HTML and server entry
  hashes. All 11 tags upgraded in Chromium, Firefox and WebKit with
  preserved hosts and the expected definition styles. Ten also proved
  visible no-script text, child identity and slot projection in every
  engine. The slotless `wc-lit-host` has no authored child and remains
  ungraded. The closed-root control stayed unregistered.
- The [T1 upgrade probe](../../tests/fixtures/third-party-web-components/qualify-snapshot.ts)
  replayed Shoelace 2.20.1 `sl-switch` shadow markup as DSD. All three
  engines found two inputs after registration. The original remained
  checked and focused while the host reported false. Deny this snapshot
  and retain T0. Raw snapshot hashes also varied between runs. Two
  fresh captures per engine differed only in the numeric Lit comment
  inside the help-text slot. This byte difference alone says nothing
  about upgrade safety. The duplicate control independently rules it out.
  In six separate local controls each engine accepted a
  single preserved input with matching state and rejected the same input
  with divergent host state. T1 admission for other components, full
  snapshot qualification and untested third-party adapters remain open.
- The [T2 diagnostic](../../tests/fixtures/third-party-web-components/qualify-adapter.ts)
  qualified only `@material/web` 2.4.1 `md-filled-button` on the explicit
  `/buy` test route. The installed Router document handler used Lit 3.3.3,
  Lit SSR 3.3.1 and SSR Client 1.1.8. The loopback host used the repository
  Node transport. The separate client was 50,881 bytes. Chromium, Firefox
  and WebKit kept the server host, shadow root, focused button and light
  children, reflected disabled state and handled Enter once before EOF.
  Each engine showed the alternate quantity without scripts. Removing
  hydration support failed all three probes. A Chromium-only run earned
  no tier. The ordinary static application retained its T0 grading.
- Missing capability, unsupported version and forced preflight failure
  returned the exact light-DOM button. A separate isolated installation
  with the server package withheld did too. Shoelace 2.20.1 `sl-button`
  could not iterate host child nodes on the server and took the same
  fallback. The reader saw errors after output started. Cancel and abort
  before the second read skipped tail work. No general third-party
  admission change or hosted qualification follows from this route.
- On the Element `638da22f` pack, the original `/buy` listener counted
  detached clicks in all three engines. The placement now ignores them.
  In a fresh install each engine kept the same button, shadow root and
  light children across two reconnects before EOF. Three Enter presses
  counted exactly three times. The adapter client grew from 50,881 to
  50,898 bytes. This test covers visibility only with scripts disabled.
- A pending tail exposed a second fixture gap. Request abort left the
  read pending and neither abort nor reader cancellation signalled the
  producer. Both now forward the cause before the producer resumes.
  Abort rejects the read and cancellation ends it normally. A separate
  Node probe found zero remaining request abort listeners after 20 runs
  each of early abort, completion, cancel, abort after prefix and late
  error. These changes are local to the adapter example.
- The subsequent [HTML-first checkout](../../tests/fixtures/third-party-web-components/README.md)
  kept the isolated DSD focus test under `?probe`. The default `/buy`
  form sent one POST per Enter in Chromium, Firefox and WebKit for five
  paths each. A focused native button survived registration. Disabled JS,
  a failed module request and a missing server adapter left native submit
  available. The upgraded button used Material's own submit behavior.
  Each engine received five matching receipts. Streamed pages accepted
  submission before EOF. A Chromium control with an extra POST failed
  on the duplicate quantity. The local handler rejected five invalid
  quantities and an unsupported media type. It records no orders and
  processes no payments. The separate client now weighs 51,070 bytes.
- Replaying the recorded evidence with a simulated Firefox projection
  failure failed the capability check. Independently removing WebKit
  child identity, Firefox styling or WebKit pre-upgrade capture lowered
  T0 from ten to nine and identified the affected engine and tag.
- EL-08 reconnect. The original fixture handled clicks while detached
  and rejected its own extra light child on reconnect in all three
  engines. Connection-scoped listeners and temporary children now clean
  up on abort. The next connection restores all three child identities.
  The packed run verified eight actions on each of three connections per
  engine. The new check caught the detached listener in all three
  engines on the original build. A separate 100 cycles per engine included 50 immediate extra
  reconnects each. All 300 connected clicks fired once and none of the
  300 detached clicks reached the application log.

The [delivery comparison](../../tests/fixtures/third-party-web-components/qualify-delivery.ts)
used Vite 8.1.7 from the independent consumer. All three engines requested
the same 19 scripts. Gzip is the sum of per-file level 9 sizes.

| JS set | Files | Bytes | Gzip bytes |
| --- | ---: | ---: | ---: |
| Public build before reconnect fix | 23 | 414253 | 115319 |
| Public build after reconnect fix | 23 | 413707 | 115208 |
| Interactive route after reconnect fix | 19 | 400136 | 110145 |
| Identical standalone registration outputs | 3 | 310819 | 78879 |
| Remaining requested scripts | 16 | 89317 | 31266 |

The two registration entries alone exceed the 200 KiB advisory budget
when built without OE. Their three outputs include fixture code. The
shared `ion-button` file also includes FAST and Lit. The remaining
scripts include the application and runtime together. The budget warning
remains visible. No component was removed.

These local runs extend the R12 evidence. The final frozen candidate
still needs independent verification.

#### B1-03 combined local replay

On 2026-12-21 we repacked the six local `1.0.0-alpha.20` archives and
verified their bytes against the preceding build. Oros is a separate
local `0.1.3` build. The version labels alone cannot identify these
archives. All seven SHA-256 digests below are for local output.

| Package | SHA-256 |
| --- | --- |
| compiler | `78b6532d830792cf68075f07f5c8bf2bae61a4a9cb4d7425ad56e6f3f5ef130d` |
| create | `d9c3e226be0b764b115565a10ca25d3c3a61f6cabe656697b0b173a6d04c3625` |
| element | `638da22f6f7536abcf42b00d813a9e73d48825c1069595148bd4e784c7c1cb43` |
| protocol | `6b18cd504dd7e10c27e67d7c2c348eccf10ccbb682ae5853a3907d1e5e439bc1` |
| router | `1f95e230ca46f7ed7e81cc13778de3aa5fa86a777bbddd5a6da73f2d4cd71d3a` |
| ui | `c92562af527d7e942cbc73b57f398835fad3bde7cfb4ea62054110267c4565ef` |
| oros | `b36eecc7f55b233c26de71b5fe9c80fc1b5a756926facb4377301445ec336c81` |

The first Node run passed 6,343 tests, skipped two and failed the
seam registry check. Git did not list two new guard files,
`connect-removal.test.js` and `http-app.test.ts`. We used a temporary
index including new files for the local replay. A separate ESM check
found a CommonJS dependency lookup in the packed Router probe. The
probe now walks from the installed Router directory and rejects
nested, application and ancestor peers even with subpath-only exports.
We reran the packed Native and Router consumers after this change.
The next run exposed seven ABI test failures. The fixture cleared
inherited Git variables during setup but reused them during candidate
discovery. The tests now isolate both operations and restore the
environment afterwards. The focused replay passed 98 tests.

- The Node replay on local tree `3bb98dd7c3c517ae954dfb6830eb973f5478dea2` (a local uncommitted tree, not a commit in this repository; historical only) passed 6,345 tests
  with two skips. All 235 seam rows passed with the temporary index.
  Seven package type checks, six artifact checks and all 189 Element
  browser tests passed. The request-time fixture passed 264 browser
  tests. Local Nitro Node and Workers runtime probes passed.
- Independent installs exercised Router with optional peers absent,
  Lit and mixed pages, Element, UI, Starter (36), the UI app (18),
  Native (36), UnoCSS (6), dev signal (12), three simulated version
  mismatches and Oros. The stock component consumer passed 66/66 rows.
  Third-party T0 stayed at 10/11. T1 remains a probe, T2 covers the
  Material button on `/buy`, and the fixture still exceeds its JS budget.
- The installed-site check now rejects inline scripts (including
  speculation rules), style blocks, style attributes, event attributes
  and embedded resource URLs in the generated HTML. The local packages
  passed across 66 site pages and 16 Oros pages. The site emitted an
  external rules file and a matching `Speculation-Rules` entry in
  `_headers`. The default site build using published Oros still embeds
  one rules block per page. The exception stays confined to that
  compatibility check. An independent scan counted 132 external script
  references on the installed site. Under a local policy allowing scripts
  and styles from the same origin, links from both homepages to their
  respective documentation worked in Chromium, Firefox and WebKit with
  JavaScript enabled, blocked and disabled (18/18).
- The website update refreshed both architecture tables
  and the shared homepage measurement. Compared with the previous
  table the home route fell from 154,112 to 153,863 raw bytes across
  18 files, up from 17. The complete files containing Element modules
  grew from 21,652 to 22,794 gzip bytes. This includes non-Element
  code. In the independently installed build, the home route contained
  153,874 raw bytes across 18 files. The six files containing Element
  modules totaled 62,458 raw bytes and 22,821 bytes with `gzip -9 -c`
  on each file. Attribution and the two reference-page HTML warnings remain open.

This replay covers a local candidate before freeze. Hosted headers,
stream delivery, sustained memory, cloud application acceptance and
independent verification of the frozen candidate remain open.

#### R12 marker diagnostics and package attribution

The 2026-12-21 follow-up changed only the Element archive from the
B1-03 table. Its new local SHA-256 is
`30fed55ac7d059d210e5462fa267fbdf8c6654d6f81af0e8685726c52a72a205`.
Keep the earlier full-suite result attached to its original tree.

We installed the archives outside the repository and held the site,
Vite 8.1.7 and the other six packages fixed. Substituting published
Alpha20 Element yielded a client graph but failed SSG on reflected
`disabled`. The old UI also lacks the site's new CSS export. Neither
mix qualifies as an upgrade. The client graph alone isolates where the
additional bytes appeared. Each column sums `gzip -9 -c` per file,
including filenames. Rows count whole files containing Element modules.

| File users | Alpha20 Element, client only | B1-03 | Follow-up |
| --- | ---: | ---: | ---: |
| Shared runtime including marker code | 14,897 | 15,397 | 15,350 |
| Button | 840 | 1,159 | 1,159 |
| Page rail and search | 695 | 819 | 819 |
| Registry and search | 2,755 | 2,782 | 2,784 |
| Shared helper | 2,664 | 2,664 | 2,664 |
| Total | 21,851 | 22,821 | 22,776 |

The marker code serves eight of eleven island entries. Recombining it
with the common claim module in a disposable package saved 577 gzip
bytes on the homepage but added 1,517–1,525 bytes to each of the
theme toggle, menu and layer strip entry closures. We kept the split.
Shared mismatch formatting runs only on failure. The decimal parser
rejects leading zeros and checks the safe integer limit once after at
most 16 digits. The intermediate diagnostics-only variant added 24
gzip bytes to a standalone counter. We discarded that variant.

The installed site's 66 page closures each lost 695 raw JS bytes
and 44–48 gzip bytes. The homepage now has 153,179 raw bytes across
18 files. The architecture tables separately measure the default
site build. For continuity with the earlier R12 fixtures, the following
table uses per-file gzip level 6 without filenames.

| Fixture | B1-03 | Follow-up |
| --- | ---: | ---: |
| Event alone | 9,811 | 9,811 |
| Event with other routes | 9,896 | 9,896 |
| Counter alone | 12,199 | 12,198 |
| Counter with other routes | 13,622 | 13,603 |
| Field with other routes | 13,781 | 13,762 |
| List with other routes | 16,202 | 16,184 |

Cold requests in Chromium, Firefox and WebKit matched the six rows.
Clicks, text updates, typing and appending a keyed item while retaining
the first node passed. The 85-byte event difference remains. The
standalone Router fixtures still emit a non-executable
`application/open-islands+json` catalogue. The two sites' external
resource check does not establish zero inline data in that mode.

#### R12 external document bootstrap

The production Router now emits one external module with a space-separated
`data-oe-islands` selection. Its lazy imports carry the module addresses,
strategies and media queries. Vite loads CSS through those imports. This
removes the inline JSON block, the runtime URL importer and the separate
CSS dependency walk. It requires the matching Element document serializer.
The no-inline check covers generated production output. Applications
can still supply their own scripts and structured data.

We installed each package set outside the repository. The four-island
app adds a counter, field, list and static page to the event route.
The 64-island app adds 60 separately named copies of the event island.
Each pair below reports before and after bytes using per-file gzip
level 6 without filenames. JS includes the cold activation closure.

| Route and site | JS files | JS gzip | HTML gzip |
| --- | ---: | ---: | ---: |
| Event alone | 4 | 9,811 → 9,762 | 463 → 413 |
| Event, four islands | 4 | 9,896 → 9,906 | 521 → 429 |
| Event, 64 islands | 4 | 9,903 → 10,804 | 1,315 → 575 |
| Counter, four islands | 5 | 13,603 → 13,610 | 474 → 428 |
| Counter, 64 islands | 5 | 13,621 → 14,521 | 472 → 428 |

The shared entry now names other routes' lazy imports. It grows from
1,977 to 2,929 gzip bytes across the three sites. The opaque event
fixture selects all tags. The closed counter selects only itself, yet
still pays for the shared map. Keep that cost open under R12. The packed
Starter home fits its unchanged budget at 15,377 of 17,071 gzip bytes.

In the 64-island app, Chromium, Firefox and WebKit requested no unrelated
island chunks on the event, counter and list routes. Clicks, counter
updates and keyed append with first-node identity passed. The static
route requested no JavaScript. We paused the HTTP response after the
counter opening tag and invoked the activation module directly. The
element remained undefined until the body arrived, then handled a click.
Truncation at the same point left the element undefined in all three engines.

#### R12 compact document selection and media delivery

For a document whose possible descendants cannot be enumerated, the
Router emits `data-oe-islands="*"` on the external module. The exact
value selects the entry's own admitted tags. A missing attribute selects
none. A mixed list cannot widen the selection with a wildcard. A closed
document still lists just its tags. The release payload check expands
the wildcard against the build graph and checks the dynamic import edges.
Keep HTML and the corresponding external entry together during upgrades
and rollbacks. The earlier bootstrap cannot interpret the new marker.

Only media entries now carry a deferred call to `matchMedia`. In a packed
application with a 700px threshold, Chromium, Firefox and WebKit showed
the server-rendered counter at 500px without requesting its module. At
950px the counter upgraded and handled clicks. Crossing the threshold
twice more retained the count and issued no repeat request. With JS off
the original value remained readable. An opaque native host still added
a working child in its open shadow root in the base-path suite.

The same local fixtures and compression method as the previous table
give the following cold transfers. The last column includes HTML and JS.

| Route and site | JS gzip | HTML gzip | Total change |
| --- | ---: | ---: | ---: |
| Event alone | 9,762 → 9,744 | 413 → 412 | −19 |
| Event, four islands | 9,906 → 9,888 | 429 → 412 | −35 |
| Event, 64 islands | 10,804 → 10,785 | 575 → 412 | −182 |
| Counter, four islands | 13,610 → 13,592 | 428 → 428 | −18 |
| Counter, 64 islands | 14,521 → 14,502 | 428 → 428 | −19 |

The Starter home used 15,352 gzip bytes against its 17,071-byte limit.
The shared entry still grows from 1,959 to 2,910 gzip bytes across these
sites. A separate experiment wrapping each import with a shared activation
helper saved 1,114 uncompressed bytes at 64 islands but added 7, 10 and
14 gzip bytes across the three site sizes. We discarded that variant.
R12 remains open for the cost of the shared lazy import map.

For a local upgrade rehearsal we restarted the packed `oe start` server
at one loopback origin in the sequence previous build, current build,
previous build. Each engine kept the same browser context and normal
HTTP cache. All nine loads received `no-cache` for HTML and the stable
entry, the entry bytes matched the active build and the event fired.
Forcing current HTML onto the previous build's assets separately left
the button inert in all three engines. The opposite mix worked for this
fixture. These are two unpublished local builds. Hosted cache behavior
and upgrades from a published version require separate qualification.

#### FW-03b SQLite background refresh across Node processes

In the [mixed quote application](../../examples/mixed-quote/README.md#persist-the-public-quote-on-node),
six independent Node 24.18.0 processes shared one SQLite file and one
release. Each sent 12 requests at age 61 seconds through the installed
application's cache and built Native and Lit handler. Previously, all
six processes rendered the same refresh. The revision check accepted
one result. With a 30-second refresh lease and 50 ms busy timeout,
each of three fresh runs served 72 stale responses with one render,
no storage errors and one revision advance. The earlier implementation
of the claim attempted writes even for occupied leases. A zero-wait
run logged four lock errors. A read check before the conditional write
avoided those errors in one replay. Concurrent first claims can still
contend. These are local handler calls without a proxy or network hop.

A separate child exited during refresh before cleanup. With an injected
clock, a request 29,999 ms after the claim read the old page without a
task. At 30,000 ms another process refreshed it and cleared the claim.
Opening a database created before this change retained revision two and
all 1,140 HTML bytes without rendering. Tests cover a replaced owner
finishing late, failed publication and release, failed supplier, purge
and a foreground request hitting the five-minute limit. Cold and expired
requests in separate processes can still render concurrently.

The [storage checks](../../examples/mixed-quote/app/check-storage.js) (15 tests),
[ISR checks](../../examples/mixed-quote/app/check-isr.js) (21 tests) and
[streaming checks](../../examples/mixed-quote/app/check-stream.js) (7 tests) —
43 checks in total — passed twice, with and without exposed GC. The packed
mixed consumer passed dev and start, including the
two-price rehearsal. Direct workerd 2026-11-23 discarded a reset orphan,
preserved a surviving reader and served 12 stale requests with one
refresh on restart. Hosted delivery and long-running load remain open.

#### FULL-02 delayed sign-out and cookie format handoff

The [CloudBase orders trial](../../examples/cloudbase-orders/README.md#a-sign-out-arrives-after-another-sign-in)
previously scoped the access and refresh cookies but still used one fixed
selector. A delayed sign-out from Alice deleted Bob's selector. The next
page discarded his two tokens. This reproduced in the built handler and
in Chromium, Firefox and WebKit with scripts disabled.

All three names now include the login ID. The selector comes only from
a verified sign-in. The installed application passed 33 tests. On local
HTTPS, each browser preserved Bob's three cookies when Alice's delayed
sign-out returned 303, 401 or 503. Her draft returned 409 before any
reservation, upload or order write. The reverse timing with late renewal
still left zero cookies after logout or Bob's three after account change.

Each engine also tried both response orders for concurrent sign-ins.
Two selectors required a fresh login, with 401 for a pending draft and
no writes. Upgrading, rolling back and upgrading again in the same
browser required sign-in on each transition. The previous build left
one unused marker at rollback. The current build cleared it at the
next upgrade. A mixed selector format or a marker without tokens also
requires sign-in. A delayed sign-in with no competing selector can still
establish a session after logout.

The harness translated loopback origin and used two unpublished builds
with simulated Auth, database and storage. These checks do not establish
remote revocation or concurrent live-provider behavior.

#### EL-06 submitted names and disabled actions

In Chromium, Firefox and WebKit the installed UI previously submitted
the old key after a property rename or clear. A field named through its
property before connection had no entry. Reflecting `open-input.name`
lets the browser use the current host attribute. The packed checks cover
a pre-upgrade write, repeated names in order, omission and restoration.

Two button cases also failed in all three engines. Disabling the button
during `open-click` still submitted the form. Fields named `tagName` and
`ownerDocument` could interfere with external form lookup. The button
now rechecks disabled state after notification and uses the host realm
to identify the form and access its methods. A native control comparison
matched field entries and submit/reset counts for these cases, including
fieldset changes and controls masking `requestSubmit` and `reset`.

R06 cancellation applies to the original click during capture. A later
host bubble listener still observes the form action after it has run.
The local comparison does not establish identical event ordering or
assistive technology behavior. The Router UI form response also checks
for a single external island module with an empty body and the wildcard
selection marker.

#### R12 Router UI dialog delivery

The two dialogs on `/dialog` each serialized a wrapper style attribute.
The wrapper now uses the existing `contents` utility in the external
component stylesheet. The fixture rejects inline styles on that route
and checks computed display after activation. A local scan of six routes
in both output directories found one external module per document, no
script bodies, style elements, style or event attributes, or embedded
resource URLs. This covers emitted HTML. Dropdown anchor positioning
and theme selection still update CSS properties at runtime.

#### R12 theme selection and dropdown styles (EL-06)

The pre-paint script and the UI toggle now select `data-theme` without
writing a document style. The site already maps both explicit palettes
to `color-scheme`. UI consumers need the external theme sheet or their
own equivalent selectors for native controls. The generated boot script
fell from 5,395 to 5,225 bytes (2,088 to 2,047 gzip at level 9). These
are script sizes only. The UI sheet gained the two document rules.
The Router UI fixture checks computed color schemes with scripts on and
off. Site checks include saved preferences, system changes and hydration.

Closing a dropdown previously removed an application style from the
popover in Chromium, Firefox and WebKit. The panel no longer receives
anchor writes, so activation, close and disposal now leave its styles
alone. A single host custom property supplies both CSS anchor names.
The browser test renames the anchor while the popover is open.

With script and style sources limited to self and style attributes
blocked by CSP, each local engine measured zero horizontal offset and
an 8px gap before and after renaming. No policy violation was reported.
That version still wrote a style attribute on the host. A typed
`attr()` probe resolved the requested name only in Chromium.

The current version sets the variable on a private adopted shadow sheet.
This costs one rule per connected dropdown. On rename, replace the sheet
in its existing slot. Editing an adopted rule in place left WebKit using
the previous anchor name in the built app. Disconnect removes only this
sheet. Check computed placement in the built app and test reconnect
both while open and after close. The close check does not establish reconnect support
for arbitrary application changes to compiled shadow nodes.

The common HTML scan now flags a nonempty script body even when the tag
has a valid external source. The installed-site gate previously accepted
this combination. Reference payload accounting now reuses the same tag
scan for script URLs and island selection. Whitespace between the script
tags remains permitted. At this checkpoint the published Oros build retained a speculation rules
exception. The following B1-03 site check supersedes it.

#### FW-03 supplier cancellation and SQLite lease recovery

The installed [quote stream](../../examples/mixed-quote/app/stream.js)
previously stopped its timer on disconnect but passed no cancellation
signal to work already in progress. A pending supplier now receives
the request signal before headers and a body-owned signal for the tail.
The latter stops on either request abort or reader cancellation. An
upstream operation still has to observe that signal.

On a real Node socket, disconnect before headers stopped the supplier
once. The bridge previously logged the disconnect reason as a dispatch
failure. It now suppresses only that exact reason. An independent error
named AbortError is still reported. With two readers on the pending
tail, losing both cancelled once and published nothing. Losing one
let the other finish and a later request replayed identical HTML.
The packaged browser check now clicks the first link before the tail
and the second after EOF with scripting disabled, covering a mixed
pair and both repeated renderers.

On SQLite a host with a stalled local refresh could not reclaim its own
expired lease. It now checks the same deadline used in the database.
The request at 29,999 ms still shares the claim. At 30,000 ms a new
request can replace the background reader. A foreground reader already
attached can finish without publishing over the replacement. This check
runs on demand. It does not start a timer or serialize foreground
rendering across processes.

For the Node 24.18.0 replay, separate client and server processes used
loopback HTTP and SQLite. Each round purged the quote, dropped all eight
readers after their prefix, then dropped eight of sixteen readers of
a second cold stream. Another 512 fresh requests preceded a 61-second
cache clock advance and 512 requests during revalidation. Each round
waited for background work. The 1.5-second supplier used real time.

With the revised Node bridge before local lease recovery, 120 rounds
took 367 seconds. Of 125,760 requests, 1,920 disconnected and 123,840
returned the same 1,140 bytes. The second cold burst had a median first
chunk at 1.42 ms and median completion at 1,503 ms. Last twenty round
samples ranged from 140.4 to 191.8 MiB RSS. Used heap fell to 11.8 MiB
after three forced collections at the end. Other tests overlapped.
These measurements do not establish a long-term memory plateau or
hosted performance.

After the SQLite change the same workload ran separately for 30 rounds
in 92.55 seconds. Of 31,440 requests, 480 disconnected and 30,960
returned matching HTML. Each round cancelled one orphan and completed
two renders with no outstanding tasks or storage errors. Median first
chunk and completion were 1.40 and 1,503 ms. The installed application
passed 43 checks twice (15 storage, 21 ISR and 7 streaming), with and without
exposed GC. The mixed consumer
passed dev and start in all three engines. Direct workerd 2026-11-23
passed the reset and surviving-reader checks and served 12 stale hits
with one refresh after restart. The proxy distinction remains open.

#### B1-03 external speculation rules with published Oros

The [site](../../www/openelement.config.ts) uses `speculation: 'headers'`.
Router emits one route-derived JSON file before HTML finalization and
combines the response headers with the cache policy before publication.
This replaces the experimental Oros HTML extraction and removes the
inline exception from both site checks. The [Oros configuration](../../www/oros.config.js)
uses an `application.headers` map, an `application.sitemap` options object
and `application.pages` for the verified Pages output. Oros 0.1.3 stays pinned.
The Router option requires the candidate framework.

Across two consecutive builds all 66 documents passed the inline resource
scan. The shared JSON matches every prior inline payload. Removing the old
script line reproduces 64 pages byte for byte. Both generated API references
also changed with the option signature. Summed per-document gzip changed
from 1,145,307 to 1,118,227 B. The separate JSON costs 1,828 B (528 B gzip)
plus a request when fetched. This comparison includes the reference edits.

Local Pages served the quoted URL and the rules MIME type. Chromium and
WebKit requested the file. Firefox followed ordinary navigation without
requesting it. Hosted response headers and speculative navigation remain
unverified.

#### R12 production entry identity and upgrade window

Production uses the emitted entry hash for the external island module.
Dev keeps its fixed URL. The [rebuild test](../../packages/router/__tests__/api-only-rebuild.test.ts)
changes only a transitive lazy import. Both builds previously referenced
the same entry URL. Now the URL changes, the new snapshot excludes the
old entry and the new entry carries the immutable policy.

A local same-origin rehearsal used an npm Alpha 20 installation and
two separately built pages from the installed candidate. The pages
used the published inline catalogue, an explicit tag and the wildcard,
respectively. Chromium, Firefox and WebKit each visited versions
0 → 1 → 2 → 1 → 0 → 2 with normal caching and handled every click.
Version 2 incremented by two, the others by one. Holding version 1's
entry until version 2 was active preserved the original behavior when
all three asset graphs remained available. Native links and the initial
count worked without scripts. This checks local retention and rollback.
It cannot recover an old page after its host deletes the needed assets.

Local Wrangler Pages revalidated HTML and served the hashed entry as
immutable. Search worked in all three engines. The isolated new snapshot
returned 404 with no-store for the absent legacy entry. The official site
entry stayed byte-identical at 5,056 B. Relative to replacing its hashed
name with the old URL in those same 66 pages, the total HTML cost was
630 B gzip. Hosted retention and the shared entry map cost remain open.

The fixture also reproduced a server rendering failure in both Alpha 20
and the candidate for an inline function passed to definePage. The
documented exported function reference built in both versions. The
legacy page classifier still accepts the inline syntax without producing
a server renderer. Earlier diagnostics remain open.

#### B1-03 page function diagnostics

The [page classifier](../../packages/router/src/vite/internal/ssg/page-classification.ts)
now rejects known inline and uncompiled local page functions before SSR.
The diagnostic `OE_ROUTE_SCAN_UNCOMPILED_PAGE_FUNCTION` names the route
and file and shows how to pass an exported JSX function to definePage.
The [CLI fixture](../../packages/router/__tests__/generated-page-root-composition.test.ts)
checks the JSON report. Factory calls, unresolved names and mutable
bindings retain the existing fallback.

In an isolated npm installation a valid page built without scripts.
An inline function, an arrow and a local function each failed with the
new code. Local publish verification rejected the stale snapshot after
each failure and accepted the repaired build. With the Starter TypeScript
configuration the dev server logged the same code and recovered on edit
without restarting. A direct request during the broken edit still
returned a generic JSX 500. This closes the build diagnostic only.
