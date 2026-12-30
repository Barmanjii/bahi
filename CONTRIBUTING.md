# Contributing

1. Open an issue before starting a large change.
2. Branch from `main`.
3. Run `npm run typecheck`, `npm test` and `npm run test:browser`.
4. Open a pull request. CI must pass. Pull requests are squash merged, so the title becomes the commit message.

Use [Conventional Commits](https://www.conventionalcommits.org) for titles: `feat:`, `fix:`, `docs:`, `test:`, `ci:`, `refactor:`.

Code conventions are in [AGENTS.md](AGENTS.md).

## Pull request size

One feature or fix per pull request. Split larger work into a stack, where each pull request targets the branch below it:

```
main <- feat/loans-api <- feat/loans-page <- feat/loans-chart
```

- Each one passes CI on its own.
- Each one lists the whole stack in its description.
- Merge from the bottom. After a squash merge, rebase the next branch: `git rebase --onto origin/main <old base> <branch>`.

## Test data

Never commit or attach real statements, account numbers, names or amounts. Use invented ones. CI rejects ledger, statement and backup files.

## Releasing

1. Update `version` with `npm version <version> --no-git-tag-version` and merge it.
2. Tag the merge commit `v<version>` and push the tag.

The release workflow runs the tests, builds the app and publishes a GitHub release with a zip that needs only Node.js.
