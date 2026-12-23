# Working on the MIRA FIVE JavaScript SDKs

Ten npm packages in one Bun workspace. README.md says what lives where and how a release works.

## Commands

```sh
bun install
bun run check     # everything CI runs: format, build, lint, types, tests, verify-package
bun run build     # every dist/, in dependency order
bun run test      # root tests, then every package's tests
bun --filter @mirafive/web test   # one package
bun run test:browser              # packages/web in real browsers (--docker without local ones)
```

A package imports its siblings through their built `dist/` (the `exports` npm sees), so run
`bun run build` before a package's tests or types when a sibling changed.

## Rules

- No runtime dependencies besides other `@mirafive/*` packages; frameworks are peers.
- Event methods never throw into the host and never block it: they report problems instead.
- A secret key (`mira_sk_…`) never reaches browser code; a public key (`mira_pk_…`) is refused
  on the server.
- What goes on the wire is defined by `packages/protocol`; tests check events with its
  `validateEvent`. The protocol must match what the MIRA FIVE ingest accepts: the ingest's own
  schema is checked against the published `@mirafive/protocol` on every server build, so a wire
  change lands in both.
- The published output is the contract: names, versions, `exports`, `files` and entry points
  change only on purpose, with a version bump.
- `@mirafive/web`'s script tag stays small: `packages/web/build.ts` holds every script file's
  gzip budget and fails the build over it. A feature that not every page needs is a sibling file
  loaded only where needed.
- Each package's README section "For AI coding assistants" is written from its `AGENT_GUIDE.md`
  (which ships in the package) by `bun run guide`: edit the guide, then run it.
- Tests for every change. What only a browser shows (leaving the page, beacons, consent on the device,
  a content security policy) is tested in `browser/`. Comments explain why, briefly. Conventional
  Commits, with the package as scope (`fix(node): …`).

## Workspace conventions

- Internal dependencies are `workspace:<range>`; packing turns them into `<range>`, the range npm
  sees. A root test fails when a range excludes the sibling the package is tested with.
- Dependencies that several packages share in tests (React, Vue) come from the root `catalog`.
  Tooling (TypeScript, oxlint, oxfmt, `@types/bun`) lives only in the root `package.json`.
- A package's `build.ts` names its entries for `scripts/build-package.ts` and builds only what is
  its own after it (protocol's CLI, web's script files).
- `mira.external` and `mira.nodeLoad` in a package.json steer the build and the verifier
  (externals such as Nuxt's `#imports`; entries that cannot load in plain Node).
- Every package ships a copy of the root `LICENSE` (npm reads it from the tarball); a root test
  keeps the copies equal.
- `.oxlintrc.json` ends with a baseline: per rule, the files that broke it before the monorepo.
  Fixing such a file means removing it from that list; new files never go on it.

## Releasing

Bump `version` in the package's package.json (and `src/version.ts` in web and node; a root test
checks they agree), add the version's section to its CHANGELOG.md in the format of the entries
below it, and merge to main. The release workflow publishes every package whose version is not
on npm yet, in dependency order. `bun run release:plan` shows what it would publish. Never
publish from a laptop.
