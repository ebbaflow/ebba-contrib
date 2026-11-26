<!-- Ebba wrote this file; you may use, copy, modify and distribute it without restriction. -->

# AGENTS.md

`twilio-voice` is an Ebba integration: `manifest.json` declares the surfaces and
`src/integration.ts` default-exports ONE object implementing them, closing with
`satisfies Integration`. Ebba fetches this repository, compiles it, and runs
it in a sandbox.

## Conventions

- Never hand-edit the files in `types/` as they are generated from 
  `manifest.json`. After any manifest change run `npm run types` and commit the 
  result.
- **Every name you invent is lowerCamelCase** — actions, events, webhooks,
  schedules, config slots. They are emitted verbatim as JavaScript members, so a
  flow author writes `targets.twilio-voice.someAction(…)`.
- `npm test` runs typecheck, lint and the unit test suite — including 
  conformance test.

## Schema discipline

The manifest is the contract a flow author sees.

- **Every config slot is `"required": true` unless it has a `default`.** A slot
  that is neither is generated optional, and every read of it then needs a `??`
  that can never usefully fire. A missing required slot blocks the install,
  which is where a config error belongs.
- **Every action declares a `response` schema with its own `required`.**
  Without it the flow author gets `Promise<unknown>` and has to cast. Return
  only what a flow would plausibly branch on — do not mirror the upstream
  envelope.
- **Constrain params**: `enum` (which becomes a TypeScript literal union),
  `minimum`/`maximum`, `minLength`/`maxLength`, `additionalProperties: false`.
  If the upstream rejects a value, the manifest should too.
- **Write a `description` on every param, response field and config slot.**
  They become the doc comments in `types/` and are the documentation a flow 
  author ever sees.

## When something fails

Applied in order:

- Can't do the job → **throw**. The invocation is recorded as failed and the
  calling flow sees the error. It is **never** retried.
- Known persistent condition (401/403 after refresh, invalid credentials, plan
  limits) → assert a **finding**, then throw. A finding is a standing fact
  about the operator has to go and fix; it must be declared in `manifest.json` 
  under `findings`.

Note that a transient failure is **not** a finding — it's not actionable.

## Saying what it is doing

Four ways to report something. Ask one question — **would a flow ever act on
it?**

- Yes → a **state** (`ctx.states.publish`): a fact about the world, declared in
  `manifest.json`, versioned and bindable.
- No, and something needs fixing → a **finding** (`ctx.findings.set`).
- No, and nothing is wrong → **status** (`ctx.status.set({ summary, details })`):
  what this install is doing, for an operator only. Not declared; one report
  per install, replaced on every write, cleared on activation. `details` is a
  flat map of string/number/boolean.

**Health** is none of these — it is derived from findings and failures, never
written. A status summary may restate a state in prose; never declare a state
just to show telemetry, and never keep operator-facing data in `ctx.store`,
where nobody can see it.
