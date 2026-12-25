# Vessel HQ Extensions

Native extensions for [Vessel HQ](https://github.com/TheModCraft-TMC/Vessel-HQ)
and the source of the [extension hub](https://themodcraft-tmc.github.io/Vessel-HQ-Extensions/).

| Extension | Category | What it adds |
| --- | --- | --- |
| [stack-network-overview](extensions/stack-network-overview/README.md) | Networking | Stack resource tree, networks, traffic and Traefik routing |
| [stack-gitops](extensions/stack-gitops/README.md) | GitOps | Stack GitOps status and sync |
| [stack-image-updates](extensions/stack-image-updates/README.md) | Images | Image update checks, redeploy and schedules |
| [nexcore](extensions/nexcore/README.md) | Delivery | Deploy and watch NexCore master, builder and replica stacks |

| [environment-summary](extensions/environment-summary/README.md) | Environment | Native page showing the current environment ID |
| [environment-summary-service](extensions/environment-summary-service/README.md) | Environment | Environment summary plus a Go SDK reader for Linux |
| [persistent-notes](extensions/persistent-notes/README.md) | Utilities | Shared notes with version checks and audit |

These sources came from Vessel-HQ and the Vessel HQ Extension SDK. How
packages are validated, uploaded, approved and compiled is documented in Vessel:
[native extensions](https://github.com/TheModCraft-TMC/Vessel-HQ/blob/develop/docs/native-extensions.md)
and the [trusted builder](https://github.com/TheModCraft-TMC/Vessel-HQ/blob/develop/scripts/native-extensions/README.md).

## Layout

```text
extensions/<id>/       manifest.json, ui/ (TypeScript/React/CSS and tests), README.md
marketplace/           static hub page (HTML, CSS, JS)
stories/               Storybook fixtures for stack delivery extensions
.storybook/            Storybook config reusing the Vessel checkout's setup
scripts/               test, typecheck, builder, Storybook and hub build helpers
vessel-ref             Vessel-HQ commit used for the SDK, test setup and builder
.github/               CI, Pages deployment and release workflows
```

## Develop against a Vessel checkout

Extensions import the host SDK (`@/core/native-extensions/sdk`) and test
helpers (`@/core/native-extensions/test-support/*`) from Vessel, and use its
dependencies, Vitest setup and trusted packer. There is no separate
`package.json`; do not run `bun install` or `pnpm install` here.

```sh
git clone https://github.com/TheModCraft-TMC/Vessel-HQ.git ../Vessel-HQ
git -C ../Vessel-HQ checkout "$(cat vessel-ref)"
# Vessel commits with bun.lock use Bun; older ones use pnpm.
(cd ../Vessel-HQ && if [ -f bun.lock ]; then bun install --frozen-lockfile; else pnpm install --frozen-lockfile; fi)
export VESSEL_ROOT="$PWD/../Vessel-HQ"
export VESSEL_GO="$(command -v go)"

node scripts/typecheck.mjs          # tsc with Vessel's web-src/tsconfig.json
node scripts/test.mjs               # Vitest; extra arguments go to vitest
node scripts/build-marketplace.mjs  # writes dist/marketplace
node scripts/storybook.mjs          # Storybook on http://localhost:6006
```

`scripts/storybook.mjs` reuses `$VESSEL_ROOT/.storybook` (framework, Next
config, aliases, global CSS, theme toolbar and MSW worker) and serves only
`stories/`. Use `node scripts/storybook.mjs build` for a static copy in
`dist/storybook`; other arguments go to Storybook.

Every script also accepts `--vessel-root <path>`; a checkout at `./vessel`
(as in CI) is used when neither is set. The scripts create a git-ignored
`node_modules` link to `$VESSEL_ROOT/node_modules`.

Pack one extension for manual upload. `scripts/builder.mjs` runs Vessel's
`scripts/native-extensions/builder.mjs` (`digest`, `inspect` or `pack`) and
fails unless it produced a digest, report or archive:

```sh
node scripts/builder.mjs digest extensions/stack-gitops
node scripts/builder.mjs pack extensions/stack-gitops /tmp/stack-gitops.vesselhq
```

Service packages also require the Go version declared by their `backend-src/go.mod`.
The builder stages declared Linux executables and computes the digest from their
built bytes. Backend sources and dependencies stay in Git.

The package digest covers the shipped UI and executables. Tests and README
files do not affect package identity. When changing shipped files or manifest
settings, bump the version. For UI-only packages, update the manifest's
`packageDigest` with the output of the `digest` command. The builder fills
that field during staging for service packages.

### Updating Vessel

`vessel-ref` holds a full Vessel-HQ commit SHA. CI checks out exactly that
commit. To move to a newer SDK or builder, update the SHA in a pull request and
let CI run the tests and pack every extension against it.

## Extension hub

`node scripts/build-marketplace.mjs` packs every extension and writes
`dist/marketplace` with the page, `catalog.json`, the `.vesselhq` files and
their SHA-256 checksums. A new extension needs a category in
`scripts/build-marketplace.mjs`; the build fails otherwise.

The [Extension hub workflow](.github/workflows/pages.yml) runs on every push to
`main` (or manually) and deploys to GitHub Pages. The repository's
**Settings → Pages → Source** must be set to **GitHub Actions**.

## Releases

Push a tag named `<extension-id>-v<version>`, where the version equals the
manifest's `version`:

```sh
git tag stack-gitops-v0.1.0
git push origin stack-gitops-v0.1.0
```

The tagged commit must already be on `main`. The
[release workflow](.github/workflows/release.yml) checks the tag against the
manifest, runs typecheck and tests, packs the extension with Vessel's
builder and creates a GitHub release with the `.vesselhq` file and
`SHA256SUMS`. Versions with a suffix such as `0.5.0-beta.1` become
prereleases. Vessel HQ application releases no longer include extension
packages.

## License

zlib license; see [LICENSE](LICENSE). Vessel HQ is a fork of Portainer
Community Edition.
