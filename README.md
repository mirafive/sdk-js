# MIRA FIVE JavaScript SDKs

Every JavaScript package of [MIRA FIVE](https://mirafive.io), consent-aware analytics and
revenue attribution, in one repository. Each package has its own README, the one npm shows.

| Package                                   | What it is                                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@mirafive/protocol`](packages/protocol) | The wire format: types, validation, `mirafive-validate`, `eventIdFor`, JSON Schema, fixtures |
| [`@mirafive/web`](packages/web)           | Browser SDK and the script tag                                                               |
| [`@mirafive/node`](packages/node)         | Server SDK for Node, Bun, Deno and edge runtimes                                             |
| [`@mirafive/react`](packages/react)       | Provider and hooks over `web`                                                                |
| [`@mirafive/vue`](packages/vue)           | Plugin and composables over `web`                                                            |
| [`@mirafive/astro`](packages/astro)       | An Astro integration                                                                         |
| [`@mirafive/next`](packages/next)         | `react` with env defaults, and a server client that sends after the response                 |
| [`@mirafive/tanstack`](packages/tanstack) | `react`, and middleware for TanStack Start                                                   |
| [`@mirafive/nuxt`](packages/nuxt)         | A Nuxt module                                                                                |
| [`@mirafive/convex`](packages/convex)     | Events from Convex mutations, delivered after commit                                         |

The PHP SDKs live in their own repositories:
[sdk-php](https://github.com/mirafive/sdk-php), [sdk-laravel](https://github.com/mirafive/sdk-laravel)
and [sdk-symfony](https://github.com/mirafive/sdk-symfony).

## Develop

You need [Bun](https://bun.sh) (the version in `package.json`, `packageManager`) and Node 24,
which the package verifier uses to install each package the way an app does.

```sh
bun install
bun run check
```

`bun run check` is exactly what CI runs:

1. `format:check`: oxfmt, one config for the repository.
2. `build`: every package's `dist/`, in dependency order (`bun --filter` waits for a package's
   workspace dependencies), so each package builds and tests against its siblings as they are now.
3. `lint`: oxlint with type information; a warning fails it.
4. `typecheck`: the root scripts and every package, from one strict `tsconfig.base.json`.
5. `test`: the root tests (release planning, and the repository's consistency: VERSION constants,
   workspace ranges, package metadata, licenses, and that each README's agent section equals the
   package's `AGENT_GUIDE.md`), then each package's own tests, protocol's conformance fixtures
   among them.
6. `verify`: packs every package with `bun pm pack`, installs each into a fresh app with npm
   together with the workspace packages it depends on, type-checks every entry under `bundler`
   and `nodenext` resolution, checks every import is declared and loads the entries in Node.

The script tag's size budgets are part of `packages/web/build.ts`, so the build fails when a
script file outgrows its budget.

There is no Turborepo: `bun --filter` already runs scripts in dependency order, and the whole
build takes a few seconds, so a task cache would not earn its configuration.

### In real browsers

```sh
bun run test:browser            # the browsers of this machine: bunx playwright install
bun run test:browser --docker   # Playwright's own container, where their system libraries are missing
```

It builds the script tag and tests in Chromium, Firefox and WebKit what only a browser shows: leaving
a page, beacons, recordings, being offline, consent, a content security policy, the back-forward
cache. It needs the browsers, so `check` and CI leave it out; run it when you change `packages/web`.
Other arguments go to Playwright: `bun run test:browser --docker --project=firefox -g offline`.

## Layout

```
packages/<name>/       one npm package: src/, build.ts, README.md, AGENT_GUIDE.md, CHANGELOG.md, LICENSE
browser/               the browser suite: a test site with a fake ingest, and the tests
scripts/               build-package.ts, verify-package.ts, release.ts, agent-guide.ts, browser-tests.ts;
                       and tests of the repository itself
tsconfig.base.json     the compiler options every package extends
.oxlintrc.json         lint rules, and the baseline of findings from before the monorepo
.github/workflows/     ci.yml and release.yml
```

## Releasing

Versions stay independent per package. To release one:

1. Bump `version` in its `package.json` (web and node also in `src/version.ts`).
2. Add the version's section to its `CHANGELOG.md`, in the format of the entries below it.
3. When a dependent needs the new version, raise its `workspace:` range too, and release it as
   well.
4. Merge to `main`.

The release workflow (`.github/workflows/release.yml`) asks npm which package versions it lacks
(`scripts/release.ts`; `bun run release:plan` shows the same plan locally). If there are any, a
job without publishing rights runs `bun run check` and packs exactly those packages. A second job,
the only one with publishing rights, runs no install and no repository code: it publishes the
tarballs to npm in dependency order (protocol, then web and node, then the packages on them)
through trusted publishing with provenance, tags each `<name>@<version>` and creates its GitHub
release from the changelog section. A prerelease version goes to npm's `next` tag.

Nothing is published from a laptop.

## License

MIT, see [LICENSE](LICENSE).
