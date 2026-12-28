# Agent notes

This repository is an OpenCode Desktop GUI plugin. Read this before changing the
fallback engine, the settings page, or the tests.

## Layout

- `index.js` — server-side plugin entry. It registers nothing; all behavior runs
  in the desktop window.
- `gui/plugin.toml` — the Psychoscript manifest: `id = "local-model-fallback"`,
  `contract = "1.23"`, `entry = "init.js"`, `capabilities = ["server-write"]`,
  and one global store `config`. `package.json` maps `./gui-experimental` to
  this file, so OpenCode Desktop finds the manifest through the package export.
- `gui/init.js` — the whole window plugin: `plugin.defineWindow((ctx) => ...)`
  with the settings page, the persisted store, i18n, the badge, the log panel and
  the fallback engine.
- `gui/locales/en.json`, `gui/locales/ru.json` — flat message catalogs in the
  plugin folder. `I18n.T(key, args)` uses `{{name}}` placeholders and falls back
  to `locales/en.json`, then to the key.
- `test/harness.mjs` — a mock runtime: `@opencode/plugin`, `@opencode/ui` (nodes
  with keys and handlers), services, signals, editors, the HTTP surface and the
  event stream.
- `test/engine.mjs` — behavioral tests for the fallback engine.
- `test/ui.mjs` — settings page, chain editing, badge, log panel and menu tests.
- `test/run.mjs` — the runner (`bun run test`).

## Runtime model

The desktop app loads the manifest at `gui/plugin.toml` and runs `gui/init.js` as
a CommonJS-style module with `require("@opencode/plugin")` and
`require("@opencode/ui")` resolved from the app's own module map. The module must
`module.exports = plugin.defineWindow((ctx) => { ... })`.

- Use only plain JavaScript: functions, `const`/`let`, `for...of`, `Map`/`Set`,
  template literals, optional chaining, nullish coalescing, `async`/`await`,
  `Promise`. No JSX, no TypeScript, no imports outside the two allowed modules.
- `setTimeout`/`clearTimeout` are available for the first-token watchdog.
- The package has **no runtime or dev dependencies**. Nothing is bundled; do not
  add `effect`, `solid-js` or a build step. Tests run under plain Bun.
- Registration calls (`AddSettingsPage`, `AddPanel`, `AddMenuItem`, `AddSlot`)
  are wrapped in `try/catch` so a host that rejects one contribution keeps the
  engine and the other contributions running. Keep those guards.
- `ctx.CreateSignal()` drives redraws; put `changed.Version()` (and the locale
  id) in every `view.Memo(key, version, build)` version string.
- Editors come from `ctx.CreateEditor(initial)`; `editor.Changed.Connect((text) => ...)`,
  `editor.Focused()`, `editor.Text()`/`SetText` are the API used. Never call
  `SetText` while the field is focused unless the text is already current.

## Persisted config

`const store = Store.Value("config", cloneDefaults())` stores one global object
under the plugin's store. `config()` normalizes whatever `store.Get()` returns,
so saved values that are partial or carry old fields never break the UI.

- The plugin id comes from `gui/plugin.toml`, not the npm package name. Keep it
  stable: renaming it loses every user's saved settings.
- `DEFAULTS.models`, `DEFAULTS.patterns` and `DEFAULTS.confirmModels` **must stay
  empty**. They are what a new installation and a published checkout see;
  personal providers must never be committed.
- `confirmModels` holds chain entries that need a confirmation before switching
  (paid models). It is a string list because the setting is edited as rows; keep
  it in sync when a row is edited, renamed, moved or deleted (the mark follows
  the normalized entry text).
- Numeric settings are strings (`maxAttempts`, `cooldownSeconds`,
  `timeoutSeconds`) because the UI edits them as text. Parse with
  `int(value, fallback)`; `0` disables the timeout only (`<= 0` check).
- `clickAction` (`"last"` or `"log"`, default `"log"`) is validated by
  `normalizeConfig`; anything else falls back to `"log"`.
- `enabled` is the master switch: when false, every event handler returns before
  touching a model.
- Treat schema changes as additive. Renaming or removing a key breaks existing
  installations; `normalizeConfig` already drops unknown fields, so removing a
  key from `DEFAULTS` also silently resets that setting for existing users.

## Settings UI

- Sections are `ui.col({ key, w: "full", gap }, [...])` with a
  `ui.settingsList({ key, title? }, rows)` per section and
  `ui.settingsRow({ id, title, description? }, control)` rows. Keep stable `key`s
  (tests and the settings search entries reference them).
- Switches: `ui.switch({ checked, disabled?, label, onChange })`; the handler
  receives an event with `.checked`. Selects: `ui.select({ value, options: {value,label}[], onChange })`;
  the handler receives `.value`.
- Fields wrap `ctx.CreateEditor`: `ui.field({ editor, label?, placeholder?, w })`.
  `Changed` handlers write straight into the store; `syncFixedEditors` /
  `ensurePatternRows` / `ensureModelRows` reconcile the editors from the store on
  every render, but only while the field is not focused.
- Icon buttons inside a row control need a wrapping `ui.row({ gap, align: "center" })`
  so they align with the input; follow the existing chain-row structure.
- The picker uses `Dialog.SelectAsync`. It reads the live catalog through
  `catalogFor(Models)` (`Models.List()` + `Models.Get(providerId, modelId)` for
  the paid flag), groups options by provider, and writes the canonical
  `provider/model-id`, never the typed text. If `SelectAsync` is missing the
  picker buttons are hidden and manual input stays; picking must never be
  required.
- A picked model is marked **Ask first** when the catalog reports it as paid
  (`entry.paid` or `Models.Get(...).paid`). When the catalog reports no price,
  marking is a silent no-op: do not guess.
- `addCurrentModel` only appends `Composer.Model()` to the chain; it must not
  switch the session or touch `lastSetBySession`.

## Error matching

`matchError` prefers the machine-readable shape over the text, because providers
answer in any language:

1. `isUserAbort` (error type or name containing `abort`/`cancel`, or status
   `499`) returns no match — a cancellation is never a provider failure.
2. A `provider.*` error type (and every type in `RETRY_ERROR_TYPES`) switches,
   with or without a status.
3. Any status `>= 400` switches, except `NON_RETRY_STATUSES` (`400`, `413`, `414`,
   `415`, `422`, `499`). Those are caused by the request itself; switching would
   cool healthy models, so they need an explicit code in `retryCodes` or a
   pattern.
4. `BUILTIN_PATTERNS`, then the user's `patterns`, are the last resort for errors
   that carry neither a status nor a known type. Do not add a pattern for
   something a status or type already covers.
5. `fallbackOnAnyError` matches whatever is left.

## Event contract (Psychoscript, contract 1.23)

The engine subscribes with `Server.OnEvent(type, { server: "*" })` and connects
each signal once, inside a `try/catch` (`onEvent`). All events carry
`data.sessionID` and `serverId` on the event object.

| Event | Payload used |
| --- | --- |
| `session.execution.started` | `data.sessionID` — records the execution's model and arms the first-token timeout |
| `session.execution.failed` | `data.sessionID`, `data.error` — primary fallback trigger |
| `session.retry.scheduled` | `data.sessionID`, `data.error`, `data.assistantMessageID` — one switch per execution, deduped by message id |
| `session.execution.succeeded` | `data.sessionID` — clears per-turn attempts, execution state and handled retries |
| `session.model.selected` | `data.sessionID`, `data.model { id, providerID }` |
| `session.text.started`, `session.reasoning.started`, `session.step.started`, `session.tool.called`, `permission.asked`, `session.execution.interrupted`, `session.idle` | cancel the timeout |

Sessions are found through `Sessions.Get(sessionId, server)` /
`Sessions.List({ server })`; the routed one through `Sessions.Routed()`. Requests
go through `Server.RequestAsync(method, path, body, { server?, directory? })`
against `/api/session/:id/model` (body `{ model: { id, providerID } }`),
`/api/session/:id/interrupt` and `/api/session/:id/prompt` (body `{ text }`).

`session.execution.failed` and `session.retry.scheduled` can both fire for one
failure, and the retry event can repeat while the server retries. Both are
attributed to the model recorded at `session.execution.started`, never to the
composer's current model. Each execution causes at most one switch: the final
failure of an already-switched execution resumes on the newly selected model
instead of walking the chain again. `assistantMessageID` from
`session.retry.scheduled` is kept in `handledRetries` so a late retry from an old
execution cannot switch after a new execution started.

Failures are handled for every live session, not only the one routed in the app
window: a background chat keeps failing over on the server instead of sitting dead
until the user returns. The composer is only mirrored for the routed session
(`Composer.SetModel` after the server call). A model marked in `confirmModels` is
skipped (never confirmed) outside the routed session, so no dialog interrupts an
unseen chat. The timeout uses one timer at a time.

## Switching

`switchTo` does all of the following:

1. Resets per-turn attempts if the user changed the model since the last switch.
2. Enforces `maxAttempts`.
3. Orders the chain after the current model, wrapping around. Matching uses
   `entryMatches`, which is case-insensitive and tolerates provider-prefixed
   model ids.
4. Resolves each entry against the live catalog via `catalogFor(Models)` /
   `resolveEntry`; a provider that is connected but does not list the model keeps
   the typed ids (the server decides).
5. Drops entries in cooldown or equal to the current model.
6. For a target marked in `confirmModels`, interrupts the execution (to stop a
   pending retry) and asks with `Dialog.ConfirmAsync`, then on decline skips every
   other marked target in that attempt. Without `ConfirmAsync`, marked targets
   are skipped safely and reported. Outside the routed session the dialog is not
   shown: the marked target is skipped instead.
7. Calls `POST /api/session/:id/model` on the server first, then mirrors the
   choice in `Composer.SetModel` when the session is routed. The composer call
   alone only changes the UI: a prompt sent before the server knows the new model
   runs the old one.
8. Interrupts the running execution and sends the resume prompt when requested.
   A confirmation already interrupted it, so an approved switch resumes even if
   the caller did not ask for a prompt.
9. Records the canonical model key in `lastSetBySession`, updates the header
   badge, and notifies.

Invariants:

- Failures belong to the model the execution started on
  (`executionBySession`), not to the composer's current model. The composer may
  already show a different model because of an earlier switch.
- One execution causes at most one switch. Later failures of that execution are
  stale: they must not cool the newly selected model or walk the chain again.
  If auto-resume is on, the final failure resumes on the selected model.
- `handledRetries` is keyed by `session.retry.scheduled`'s
  `assistantMessageID`, so retries that arrive after a new execution started do
  not switch again.
- Bookkeeping keys (`cooldownUntilByModel`, `lastSetBySession`) are produced by
  `modelKey`, which lowercases provider and model ids. Never key them by a raw
  chain entry.
- `cooldownUntilByModel` stores an expiry timestamp. A provider `retryAfterMs`
  extends the cooldown beyond `cooldownSeconds`, capped at 24 hours.
- A timeout passes `cool: false`. A slow model is not a failed model; cooling it
  made the only healthy model look unavailable right after the timeout.
- `session.model.selected` cancels the first-token watchdog, otherwise a manual
  model change could still be interrupted by the old timer.
- An entry that resolves to no connected provider must be reported to the user
  (`unresolvedBody`), not silently ignored.
- Provider and model ids from the catalog win over the ids typed in settings.
- A failed switch, interrupt, prompt or confirmation must never throw out of the
  event handler; every async call is awaited inside `switchTo`'s `try/catch` or
  wrapped by `run(...)`.
- A declined paid switch sets `execution.stopped`, so late failures and retries
  of that execution cannot walk the chain again. One decline skips all remaining
  marked targets in that attempt; unmarked targets are still tried.
- A confirmation interrupts before the dialog and sets `execution.resumed`, so
  the old model cannot resume itself while the dialog waits. An approved switch
  sends the resume prompt even on the `session.retry.scheduled` path.
- The header badge (`ctx.AddSlot`, `at: "session.header"`) is per session and in
  memory. A manual `session.model.selected` for a different model clears it; the
  automatic `session.model.selected` emitted by the switch itself must not. Its
  registration is guarded: a host without the slot logs `header badge unavailable`
  and keeps the engine running.
- A badge click follows `clickAction`: `log` opens the side panel's `log` panel
  (`Layout.OpenPanel("log", { sessionId })`) and, when that fails, falls back to
  the last-switch dialog; `last` shows the previous switch in a dialog. The
  `session.panel` menu item always opens the log, whatever `clickAction` says.
- The log panel (`ctx.AddPanel`, id `"log"`, width 340) lists only today's
  switches (newest first, `LOG_LIMIT` 60 kept in memory per session). Clearing
  the log must not clear the badge: they are separate views.
- Never switch to a marked model without a confirmation. On a host without
  `Dialog.ConfirmAsync`, skip marked targets instead of spending silently.

## Tests

```sh
bun run test
```

No dependencies and no desktop app are needed. The harness loads `gui/init.js`
as a CommonJS module, mocks every service, renders the settings page, badge and
log panel into `ui` node trees, and replays the sidecar event stream through
`Server.OnEvent` signals. Tests cover chained switches, resume prompts, dedupe,
unrelated errors, empty chains, case-insensitive canonical resolution, chain
order, cooldown after wrap, reporting of unresolved entries, first-token
timeouts, stale failures after a switch, late retries from an old execution,
`retryAfterMs` cooldowns, per-minute throttling reported as HTTP 403,
language-independent matching (a Chinese rate-limit message, a type without a
status), request-shape errors that must not cool models, user aborts, background
chats that keep failing over without touching the visible composer, paid-model
confirmation (approve, decline then free, decline all, late failures/retries
after stopping, no dialog from a background chat), the safe fallback when
`ConfirmAsync` is unavailable, disabled fallback, the settings page (edits,
pattern rows, chain rows, picker, reset, normalization, Russian text), the badge
(details, click action, fallback dialog), the log panel (per-session, newest
first, clear keeps the badge, manual selection clears the badge) and the
`session.panel` menu item.

## Debugging

- CLI logs: `~/.local/share/opencode/log/opencode.log`.
- Desktop renderer logs live under the app's user data folder
  (`%APPDATA%\ai.opencode.desktop\logs\...`); plugin messages appear with the
  `[Fallback]` prefix there.
- The settings page is registered under the id `local-model-fallback`.
- Direct sidecar HTTP calls return `401` without the app's credentials; prefer
  the plugin API over poking the server from a script.

## Publishing checklist

1. `DEFAULTS` contain no personal models, providers or patterns.
2. No `config.json` or other local state is committed.
3. `bun run test` passes.
4. `node_modules/` and logs are ignored.
5. `package.json` keeps `gui`, `index.js`, `README.md` and `LICENSE` in `files`,
   and maps `./gui-experimental` to `./gui/plugin.toml`. The package name is
   `opencode-model-fallback-gui`, while the plugin id stays
   `local-model-fallback`.
6. Bump `version` in `package.json` and `gui/plugin.toml`, commit, and tag the
   release (`git tag v2.4.0 && git push --tags`). The plugin is distributed
   through Git, not npm.
7. Git installs (`opencode plugin add github:aleksslab/opencode-model-fallback-gui`)
   use the committed `gui/` folder; commit it before tagging.
8. The license is **MIT + Commons Clause v1.0** in `LICENSE`, and
   `package.json` refers to it with `"license": "SEE LICENSE IN LICENSE"`. Never
   replace it with plain MIT: the Commons Clause is what forbids selling the
   plugin. Do not describe the project as OSI-approved open source.
9. Write the GitHub release notes in English, using the `## Changes` and
   `## Upgrade` sections. README, `AGENTS.md` and release notes stay English;
   Russian exists only in the plugin's i18n strings and settings UI.
