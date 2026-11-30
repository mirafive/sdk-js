# Contributing

Thank you for helping. Bug reports, questions and pull requests are all welcome.

## Before you start

- Small fixes (a bug, a typo, a missing test) can go straight to a pull request.
- For anything that changes behaviour or the public API, open an issue first, so we can agree on
  the approach before you write it.
- The wire format every SDK speaks is defined in [`packages/protocol`](packages/protocol). A
  change to what is sent starts there.

## Working on a package

```sh
bun install
bun run check   # format, build, lint, types, tests, package verification: what CI runs
```

README.md describes the layout and each step of the check.

## Rules

- **No new runtime dependencies.** A package depends only on other MIRA FIVE packages;
  frameworks are peers.
- **Never throw into the host.** Event methods report problems (`onError`, `debug`) and keep the
  app running.
- **A secret key never reaches browser code**, and a public key is refused on the server.
- Tests for every change; comments only where the reason is not obvious.
- Conventional Commits with the package as scope (`fix(node): …`, `feat(web): …`).

## Releasing (maintainers)

Bump the package's version, add its section to the package's `CHANGELOG.md`, and merge to
`main`. README.md, Releasing, has the details.

## Security

Please report vulnerabilities privately, as
[SECURITY.md](https://github.com/mirafive/.github/blob/main/SECURITY.md) describes.
