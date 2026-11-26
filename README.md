# Ebba contrib

Integrations for [Ebba](https://github.com/ebbaflow/ebba), a self-hosted
workflow automation engine. Each top-level directory holds one integration: a
manifest and TypeScript source that Ebba fetches, compiles and runs in its
sandbox. The integration's own README describes its config, actions, events and
findings, and shows how to use it from a flow.

## Install an integration

Integrations listed in Ebba's curated registry appear under **Integrations →
Install**, ready to pick. To install one by URL, copy the `url`, `ref` and
`path` of its entry in
[`registry.json`](https://github.com/ebbaflow/ebba-registry/blob/main/registry.json).
To upgrade, give the install's page the `ref` of the newer entry.

Each release is pinned to the commit it was made from, and each integration is
released on its own, so upgrading one never moves another.

## Develop an integration

Each directory is a standalone npm project with its own `package.json` and
lockfile.

```bash
cd pushover
npm install
npm test    # verify-types, tsc, eslint with Ebba's rules, and vitest
```

`npm test` runs offline against the `@ebbaflow/testkit` harness. To try a change
on a running instance, set `$EBBA_URL` to the instance and `$EBBA_TOKEN` to an
API key with the `write` scope, then run `npm run deploy`.

`types/` is generated from the manifest. After you edit `manifest.json`, run
`npm run types`, which asks your instance for the new types, and commit the
result. Each directory's `AGENTS.md` briefs a coding agent working on that
integration.

[Building integrations](https://docs.ebbaflow.com/building-integrations/overview/)
in Ebba's documentation covers writing one from scratch.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request. Report
security problems through
[Ebba's security policy](https://github.com/ebbaflow/ebba/security/policy).

## License

Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). Each integration also
carries the license in its own `LICENSE` file.
