# The myboard CLI and the agent API

`myboard` is a command-line client that lets an agent read and drive the board with the owner's
full rights. It is generic: it holds no per-widget knowledge and learns what exists from a manifest
the server builds from the same contracts the board itself uses.

## How it works

- **Manifest.** `GET /api/agent/manifest` (`packages/server/src/agent/manifest.ts`) lists every
  module (its actions) and every widget type (title, description, group, default size, modules,
  server events). `myboard describe` / `widgets` render it; `myboard call` checks only that the
  action name exists in it. The CLI never validates a payload: the server does, and answers 422
  naming the invalid field.
  The widget list comes from the generated `serverWidgetCatalog`, built from each widget's
  `meta.ts` (see below).
- **Routes** (`packages/server/src/agent/routes.ts`, paths in `packages/shared/agent/contract.ts`):
  `GET /api/agent/manifest`, `GET /api/agent/boards`, `POST /api/agent/boards/:boardId/instances`
  (place a widget), `DELETE /api/agent/boards/:boardId/instances/:instanceId`. Board writes run
  under `runExclusive('root:boards')` and then `publishChange`, so open boards update live.
- **Calling actions.** `myboard call <module>.<action>` hits the existing module action route
  (`POST /api/modules/:moduleId/actions/:action`); `myboard call <widgetType>.<event>` hits the
  widget event route. `--module` / `--widget` disambiguate a name that is both; `--instance <id>`
  addresses a widget event (and implies `--widget`). `storage get|set|del|ls` go to `/api/storage`.
- **Auth.** The CLI is a real device of an account: it signs in with a WebAuthn passkey it holds
  itself (`packages/cli/src/webauthn/`), keeps the session cookie in a jar, and sends the CSRF
  header on writes (`x-requested-with`). Through nginx on a stand it passes the same gate as a
  browser. When the session expires the CLI signs in again with the saved passkey, once, before
  failing.

## Install

```bash
pnpm cli:install
```

`scripts/cli-install.ts` builds the bundle (`pnpm --filter myboard-cli build`), packs it
(`pnpm pack` rewrites `catalog:` / `workspace:` specs; `npm install -g ./packages/cli` would not),
installs the tarball with `npm install -g`, then runs `myboard skill install`, which writes the
Claude Code skill to `~/.claude/skills/myboard/SKILL.md`.

**nvm-windows:** every Node version has its own global prefix, so the CLI is installed for the Node
on `PATH` only. After switching versions run `pnpm cli:install` again.

## Boards (profiles) and `--board`

`--board <name|url>`, else `MYBOARD_BOARD`, else `default` from `~/.myboard/config.json`, else
`prod`. Built-ins: `prod` (`board.iiskelo.com`), `dev`, `branch`, `local`
(`http://localhost:5173`). Any other value is a name from `config.json`
(`{ "default": "dev", "boards": { "home": { "url": "https://..." } } }`, which overrides a built-in
of the same name) or a bare URL (stored as `url-<host>`). Every board has its own passkey and
session. Source: `packages/cli/src/config/profiles.ts`.

## Login

- **`myboard login --code <ADD-CODE>`** — adds this CLI as a device of the owner's existing
  account. The owner creates the add-code in the board's profile dialog; the CLI registers a
  passkey and waits for the owner to approve the device on the phone. The argument may also be the
  add-code URL (a URL for another board is `wrong_board`).
- **`myboard login --invite <url> [--name <account>]`** — registers a new account from an invite.
  For a stand, mint one with `rpi command create-invite --env <env> -- --label agent --ttl 15m`
  (see `docs/agent/deployment.md`).
- **`myboard login`** — signs in again with the saved passkey. Other commands do this
  automatically when the session is gone; no saved passkey means exit 3.
- The device shows up as `CLI · <host>` (from the User-Agent, `deviceLabelFromUa`). To revoke the
  CLI, delete that device in the board's «Устройства» list; the next call fails with exit 3.

## Files under `~/.myboard`

`MYBOARD_HOME` overrides the directory (tests use it).

| File | Holds |
| --- | --- |
| `config.json` | optional `default` board and extra `boards` |
| `boards/<name>/credential.json` | the board's passkey (private key, mode 0600) |
| `boards/<name>/session.json` | the cookie jar |

The skill lives outside, at `~/.claude/skills/myboard/SKILL.md`. Never commit or share these files.

## Output and exit codes

Data is JSON on stdout. An error is one line on stderr, `{"error":{"code","message"}}`; for every
command except `myboard login` that line is all stderr ever carries. `myboard login --code` also
writes human prompts to stderr while it waits — the «Устройства» approval request and a warning
for each approval poll that failed and is being retried — and still ends with JSON on stdout (or
the one error line). Exit
codes: `0` ok, `1` API or network error (`ApiError`, `network`, `local_io`, `internal`), `2` usage
error, `3` not signed in.

## Adding an action an agent can see

The manifest is built from contracts, so nothing is registered separately — but the contracts must
describe themselves:

1. **Every module action and every widget event declares `description` and `kind`**
   (`'query'` for reads, `'command'` for writes). `packages/server/src/agent/action-metadata.test.ts`
   fails when one is missing. Modules: `domain/actions.ts` / `domain/contract.ts`; widget events:
   the widget's `server.ts`.
2. **A query reuses the `domain/` functions** the card already uses to compute its view; do not
   re-derive state in the handler. Return plain JSON: dates and instants as ISO strings, not
   `Temporal` objects.
3. **Ids are discoverable.** Any id a command needs (cat, litter, entry...) must be listed by a
   query, so an agent never guesses. Say so once, on the id field:
   ``EntityIdSchema.describe('Cat id, from `cats.listCats`.')``. Do not list in a query's
   description which actions consume its ids, and do not repeat a field's hint in the action
   description; both go stale. The metadata test fails when any description or field
   `.describe()` names a backticked `` `<module>.<action>` `` that does not exist.
4. **A widget needs a dependency-free `meta.ts`** next to `client.ts`: `export default { title,
   description, defaultSize, icon, group?, tiers? } satisfies WidgetStaticMeta`. Server codegen
   (`pnpm codegen:server`, `scripts/codegen/widget-meta.ts`) imports only `meta.ts` — never
   `client.ts`, which pulls in React. Both the client and the server codegen fail with
   `MissingWidgetEntrypointError` when a widget directory has no `meta.ts`, so a widget never
   drops out of `serverWidgetCatalog` and the manifest unnoticed. The module ids a widget
   uses are read from its `package.json` `module-*` dependencies. `client.ts` imports `meta.ts`.
5. Run `pnpm test` (the metadata and manifest tests) and `pnpm codegen`.

## Known limits

- **The active board is device-local.** The CLI's `--board` is a deployment choice; "which board
  inside the account" is per call (`boards` lists them). The server marks only `boards[0]` as the
  default and cannot reach the browser-local `local` board.
- **Board writes are only ordered against each other.** Server writers take
  `runExclusive('root:boards')`, but browsers `PUT root:boards` unlocked, so a concurrent browser
  edit can still overwrite a CLI placement (or the reverse).
- **Passport checks from the CLI do not update the card.** The card stores its last results in
  the server's shared widget storage (`w:t:passport-checker:` keys `lastResultV2:*`), and the
  `lastResults` query reads exactly those keys. `checkV2` called from the CLI returns its result
  but never writes them, so it shows up neither on the card nor in a later `lastResults`.
- Author names on records are the stamped `createdBy.name`; the server does no member lookup.
