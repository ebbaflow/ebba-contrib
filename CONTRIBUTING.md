# Contributing

Fixes and new integrations are welcome.

## Before you open a pull request

- Run `npm test` in each integration you changed. CI runs the same command, one
  job per integration.
- After changing a manifest, run `npm run types` and commit the regenerated
  `types/`. `npm test` fails until the types match the manifest.
- For any change an installer would notice, bump the integration's version in
  `package.json`. Follow
  [semver for contracts](https://docs.ebbaflow.com/building-integrations/publishing/#semver-for-contracts):
  removing an action, field or event is a major bump.
- Describe the change in the integration's README. When installers need to act,
  add a note to its `## Upgrading` section.
- Change one integration per pull request where you can, so each one is released
  on its own.

Commit only values that work for everyone: example hostnames such as
`https://ebba.example`, and Twilio's test number `+15005550006` for phone
numbers. Git already ignores `.ebba/`, where the CLI keeps your instance's
address.

## Add an integration

From the repository root, run `ebba integration init <id>` from
[`@ebbaflow/cli`](https://www.npmjs.com/package/@ebbaflow/cli). It creates
`<id>/` with the project layout Ebba expects. Then:

1. Delete `<id>/.github/`. The repository's own workflow tests every
   integration.
2. Replace the placeholder copyright line in `<id>/LICENSE` with yours.
3. Add the integration to the CI matrix in `.github/workflows/ci.yml` and to the
   npm directories in `.github/dependabot.yml`.

Give the README the same sections, in the same order, as the other integrations'
READMEs. If the integration talks to an outside service, its `## Upstream API`
section says what it sends there and why.

## Releases

An integration is released when a merged change raises the version in its
`package.json`. A maintainer then updates its entry in
[`ebbaflow/ebba-registry`](https://github.com/ebbaflow/ebba-registry) to that
version, pinned to the merge commit's SHA. A merged change that keeps the
version is published with the next release that raises it.

## License

Your contribution is licensed under the Apache License 2.0, like the rest of the
repository.
