# Qualification toolchain

Build the optional Debian Bookworm container from the repository root. The
base image uses the version in `.node-version`. The build reads the pnpm and
Playwright pins from the root `package.json`, the same source used by the
workspace.

```sh
(
  set -e
  node_version=$(cat .node-version)
  node_image="node:${node_version}-bookworm-slim"
  pnpm_version=$(node -p 'require("./package.json").packageManager.split("@")[1]')
  playwright_version=$(node -p '
    const { playwright, "@playwright/test": test } = require("./package.json").devDependencies;
    if (!playwright || playwright !== test) throw new Error("Playwright pins must match");
    playwright
  ')
  docker build \
    --build-arg "NODE_IMAGE=$node_image" \
    --build-arg "NODE_VERSION=$node_version" \
    --build-arg "PNPM_VERSION=$pnpm_version" \
    --build-arg "PLAYWRIGHT_VERSION=$playwright_version" \
    -t openelement-toolchain:qualification tools/release/toolchain
)
```

For a frozen qualification, append the digest obtained from
`docker image inspect` to `node_image` and record the base and built image
digests, along with the candidate revision. The image labels record the
versions, and the build checks the installed Node and pnpm versions.

Mount the candidate checkout and install from its frozen lockfile:

```sh
docker run --rm -it -v "$PWD:/work" -w /work openelement-toolchain:qualification bash
pnpm install --frozen-lockfile
./node_modules/.bin/vp run check
./node_modules/.bin/vp run test
```
