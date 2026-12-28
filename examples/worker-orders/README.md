# Notebook orders on a local Worker

Use native forms with JavaScript disabled. Sign in, order three notebooks and check the total of 75. Attach a private note and download it. Sign out and try another account. The second account should see only its own orders.

This example deliberately skips Hono: a plain `(request, env) => Response`
fetch handler composed with `createRouteMiddleware` from
`@openelement/router/http`. The public HTTP boundary is WinterCG; Hono is a
replaceable internal engine in the default examples and is not needed here.

This example is not part of the release gate.

## Check the policies offline

From this directory run `sh test-policies.sh` as a regular user with PostgreSQL 17 tools on PATH. It creates and removes a private cluster with TCP disabled. It substitutes a test identity function and metadata tables for the Supabase services. The script runs both the fresh installation and a copy upgraded from the earlier order function. Keep `check-policies.sql` and `check-upgrade.sql` inside this disposable test.

The checks exercise [row policies](https://supabase.com/docs/guides/database/postgres/row-level-security), parent ownership, transaction rollback and [Storage access policies](https://supabase.com/docs/guides/storage/security/access-control). Two psql sessions also submit the same order and check that both receive the same ID. The local checks cannot verify the Storage HTTP API, signed links or Auth.

## Run the Worker

Use a disposable local Supabase stack at `http://127.0.0.1:54321`. In an empty local project apply [schema.sql](./schema.sql) and then [order-retries.sql](./order-retries.sql), once each. Create two confirmed test accounts in local Studio. Export its `sb_publishable_` key as `SUPABASE_PUBLISHABLE_KEY`. Keep credentials outside the checkout. Do not use a service key or forward the local endpoint to a hosted project.

Build the candidate archives at the repository root and install them in an independent npm project. Use Node 24. The two tarballs must come from the same build. The first run downloads Nitro and Wrangler.

```sh
node_modules/.bin/vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack:dry-run
version=$(node --input-type=module -e "import state from './docs/release/release-state.json' with { type: 'json' }; console.log(state.sourceVersion)")
demo=$(mktemp -d)
cp -R examples/worker-orders "$demo/app"
mkdir -p "$demo/app/archives/base"
cp "packages/element/openelement-element-$version.tgz" "packages/router/openelement-router-$version.tgz" "$demo/app/archives/base/"
cd "$demo/app"
npm install --ignore-scripts ./archives/base/*.tgz
npm run build
node --test check-auth.js check-storage.js
npm run local -- --var SUPABASE_URL:http://127.0.0.1:54321 --var "SUPABASE_PUBLISHABLE_KEY:$SUPABASE_PUBLISHABLE_KEY"
```

Both test files use the installed Supabase SDK with simulated HTTP responses and run without the local stack.

Keep the archives with the lockfile. Follow the [dependency rollback rehearsal](../README.md#rehearse-an-order-app-dependency-upgrade) before changing either package. The database upgrade below is a separate step.

The Auth checks distinguish a rejected session (401) from throttling and service failures (503). A failed identity check must stop the order before any write. An expired session can retry after a throttled refresh using the original cookies. When refresh succeeds and the user lookup then fails, the browser needs the replacement cookies. A rejected refresh clears the expired session. The SDK may log the simulated refresh errors.

The storage test checks that the handler returns bytes before the upstream stream ends, passes cancellation and request aborts through, and reports rate limits and service outages as 503.

Open <http://127.0.0.1:41910/>. The app checks this exact origin for form submissions. Restart without the two bindings and check that `/health` and writes return 503. With the bindings, `/health` checks configuration only. Login and order placement exercise connectivity.

## Retry an unconfirmed order

With JavaScript disabled, submit an order for three notebooks. Have the simulated service commit the transaction and return 503 instead of the order ID. Use **Retry order** on the error page. The original submission ID and quantity travel with the form. Check for one order totaling 75. If the whole response was lost, review your orders before placing another one. A freshly rendered order form starts a new order.

PostgreSQL enforces one submission ID per owner while the order exists. A retry with the same quantity returns the existing ID. A changed quantity returns a conflict (`PT409`, shown as HTTP 409). Deleting the order removes this protection. The Worker rejects a form from a different signed-in account before calling the database. The database derives ownership from the authenticated session.

### Upgrade and roll back a local Worker

For an existing local installation with only `place_notebook_order(amount integer)`, keep the original tables and apply [order-retries.sql](./order-retries.sql) once. Skip this step if `submission_id` and the two-argument function already exist. Use a quiet window for this small example. Adding random submission IDs to existing orders and building the unique index requires a table lock. The transaction limits lock waits to two seconds and each statement to fifteen seconds. On failure, roll back any open transaction, resolve the cause and retry the migration.

The migration keeps the old function and asks PostgREST to reload its [schema cache](https://docs.postgrest.org/en/stable/references/api/functions.html). Check both argument lists with a test account before switching the Worker. An order placed with the old form gets a new submission ID in the database. The old client cannot reuse that ID on retry.

To roll back, switch to the previous Worker while leaving the upgraded database in place. Keep the new function, column and constraint so a later retry can recover an already committed order. Fresh installations have only the new function. Retire the old overload on upgraded installations once all old callers and the rollback window are gone.

Older forms lack a submission ID and receive 409 from the new Worker. The previous Worker expects `quantity` and rejects the new `amount` field with 422. Review existing orders and reload the form after switching versions.

## Check refresh latency

Each Worker request allows one upstream token refresh. The local example gives that fetch five seconds including its response body. If the SDK retries, the request-local fetch hook returns 429 to the SDK without contacting Auth again. This local limit can appear in SDK logs. The application returns 503 if it cannot verify the session. With a still-current access token, the SDK can continue only after the user lookup succeeds. The limit applies to refresh requests only.

Use a simulated local Auth service and an expired test session. Return 503 on refresh, then try a stalled response before headers and partway through the JSON body. Count upstream requests and confirm no order was written. Restore Auth and reload the order list with the original cookies. An actual lost response after a server-side rotation may require a new sign-in.

## Check a download

The private note is stored as plain text and downloaded as an attachment named `note.txt`. The Worker serves it as `application/octet-stream` to avoid buffering small text responses during local gzip compression. A 503 after an upload leaves its outcome uncertain. Check the existing attachment before trying again.

To test streaming in local workerd, pause the simulated Storage response after the first few bytes. Read those bytes from the Worker before releasing the rest. Check the completed file separately. Cancel another download while paused and observe the upstream connection. Try both closing the client socket and resetting it. Local Wrangler can hide a disconnect from the Worker.

This loopback example allows five seconds for the whole Storage GET, including the streamed body. It shares one abort signal between the SDK request and the stream pipe. A timeout before headers returns 503. After the first bytes, the status is already 200. The stream fails and workerd may log a timeout. Discard partial bytes and retry the download. Check this with a client that waits for the entire file. Uploads have separate retry considerations.

## Verify two accounts

In another shell in the copied app, set `EMAIL_A`, `PASSWORD_A`, `EMAIL_B` and `PASSWORD_B` to the two local test accounts. Run `node check-worker.js`. It creates one order and one note per account and leaves them in the disposable stack. It tests redirects, cookies, uncached responses, rejected origins, invalid quantities, duplicate uploads, cross-account requests and logout. Discard the isolated stack after testing.

[orders.js](./orders.js) creates a [Supabase server client](https://supabase.com/docs/guides/auth/server-side/creating-a-client) for each request. The Worker handles sessions entirely on the server. Inspect the login redirect and a refresh after token expiry to verify that all cookie changes reach the browser and personalized responses carry `private, no-store`.

This app deliberately accepts only loopback addresses. A hosted preview still needs separate credentials, HTTPS cookie settings, an isolated backend, direct Storage API checks and a rollback trial.
