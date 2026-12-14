# TinyPNG

> Tools for shrinking images using TinyPNG’s API

[![Coverage Status](https://coveralls.io/repos/github/rasshofer/tinypng/badge.svg?branch=master)](https://coveralls.io/github/rasshofer/tinypng?branch=master)

| Package                               | Description                                    |
| ------------------------------------- | ---------------------------------------------- |
| [`tinypng`](packages/tinypng)         | A simple and tiny library for shrinking images |
| [`tinypng-cli`](packages/tinypng-cli) | Handy command line tool for shrinking images   |

## Development

This repository is a [pnpm](https://pnpm.io/) workspace and requires Node.js 22 or newer.

```sh
pnpm install
pnpm build   # Build all packages
pnpm test    # Build and test all packages
pnpm lint    # Lint and check formatting
```

## Releasing

Bump the `version` of the affected packages (and their changelogs), then run:

```sh
pnpm release
```

This builds all packages and publishes every package whose version is not yet on npm. Workspace dependencies (`workspace:^`) are replaced with the actual version range on publish.

## License

MIT, see the `LICENSE` file of each package.
