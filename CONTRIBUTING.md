# Contributing

1. Open an issue before starting a large change.
2. Branch from `main`.
3. Run `npm run typecheck`, `npm test` and `npm run test:browser`.
4. Open a pull request. CI must pass. Pull requests are squash merged, so the title becomes the commit message.

Use [Conventional Commits](https://www.conventionalcommits.org) for titles: `feat:`, `fix:`, `docs:`, `test:`, `ci:`, `refactor:`.

Code conventions are in [AGENTS.md](AGENTS.md).

## Test data

Never commit or attach real statements, account numbers, names or amounts. Use invented ones. CI rejects ledger, statement and backup files.

## Releasing

1. Update `version` with `npm version <version> --no-git-tag-version` and merge it.
2. Tag the merge commit `v<version>` and push the tag.

The release workflow runs the tests, builds the app and publishes a GitHub release with a zip that needs only Node.js.
