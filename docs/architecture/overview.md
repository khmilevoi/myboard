# Architecture overview

Companion to the component map in `CLAUDE.md`. It describes intent and the reasons behind the
layering; the code is the source of truth. If the prose form stops being enough,
`architecture:architecture-generate` can expand this directory into per-component Mermaid documents
anchored to the code.

## Widget system

- **`packages/client/src/widget-registry`** — synchronous codegen-generated catalog metadata and
  icon map. Only `loadComponent` crosses the Module Federation boundary, and only when a placed
  widget mounts.
- **`packages/widgets/<widget-name>`** — one pnpm package per widget, split into `model/` and `ui/`,
  exposing only `./ui` as a federation remote and providing a standalone `dev/` harness. Each widget also has a dependency-free `meta.ts` (title, description, size, icon) that server codegen reads; codegen fails without it. Adding a
  widget package and running codegen updates the client catalog, the server registry and the stable
  port map without editing a hand-written registry.
- **`packages/client/src/widget-host`** — mounts first-party widget components in the board React
  tree and provides the frame, error boundary and fullscreen behavior.
- **`widget-runtime` / `widget-sdk`** — shared runtime contracts and connections, and stateless
  React/UI helpers respectively. React, React DOM, Reatom and `widget-runtime` are strict federation
  singletons.

### The Кошки widget and shared code

`packages/widgets/cats` is the Кошки widget: one card per placed instance, showing one cat's weight
history and its litter. Each card remembers its own choice of cat and litter under the
instance-scope keys `w:i:<instanceId>:card/cat` and `w:i:<instanceId>:card/litter`
(`CARD_CAT_KEY` / `CARD_LITTER_KEY` in `module-cats/domain/keys`); renaming either forgets every
card's choice. The data itself lives in the `cats` module's shared scope.

`WidgetRuntimeProps.board` is optional, board-only access (`WidgetBoardAccess`):
`firstInstanceOf(typeId)` is an atom of the first placed instance of a widget type on the active
board, and `expand(instanceId)` opens that instance fullscreen. The cat switchers use it to
open the placed Кошки card fullscreen from "Управлять кошками →" (or show a hint when none is
placed); standalone harnesses leave it undefined.

Where shared code lives:

- **`widget-sdk`** — the UI primitives (`src/ui`: button, dialog, input, tabs, ...), the avatar crop
  (`AvatarCropDialog`, `files/avatar-crop-model`) and `LineChart` (which takes an optional `yDomain`
  so a chart can share its domain with its labels). Widgets never import UI from
  `packages/client/src`.
- **`@shared/format/ru`** — Russian date and number formatting (month names, genitive forms).
- **`module-cats/ui`** — the cat UI shared by the cats widgets: `MemberAvatar`, `CatAvatar`, the
  cat and litter switchers, `WeighDialog` and the shared form-sheet chrome (`sheet.module.css`).
  The server bundle never imports it: it may only reach `domain/` code.

Server-side widget behavior — authored records, crons, the bundling constraint — is documented in
`docs/agent/widget-server.md`.

## Modules

`packages/modules/<module-id>` holds widget-independent modules: one pnpm package per module, named
`module-<module-id>`, where the directory basename is the module ID. Codegen (`pnpm codegen
modules`) binds each `module.ts` to its ID in `generated/module.ts`, records module package versions
for the widget build, lists modules that have a `server.ts` for the server bundle (`@modules/*`),
and carries each module's scopes into the scoped owner list. A widget names the modules it uses in
its `client.ts`; codegen rejects a reference to a module that has no package, and reserves the
widget directory name `module`.

The `health` module (account scope only) is shared by the Вес and Питание widgets. Besides the
scale readings it stores one weekly nutrition record per account under `nutrition-v1`
(`packages/modules/health/domain/nutrition.ts`): a strict v1 JSON shape (unknown fields rejected,
seven consecutive dates from a Europe/Warsaw Monday). It arrives only through the
`importNutrition` module action, which the Питание card calls with a file the owner picks; the
account comes from the session, never from the payload, and an older `updatedAt` or week never
replaces a newer one. Every figure the card shows (week total, remaining = target − eaten, the
balance over complete days that have both food and expenditure) is derived in that same domain
file.

## Storage system (offline-first + sync)

`packages/widget-runtime/src/storage` owns per-widget instance and shared scopes, the Dexie and HTTP
backends, SSE/BroadcastChannel fanout, and the Reatom bindings. The board and the standalone
harnesses construct the same `WidgetRuntimeProps`; widgets never import storage through
`packages/client/src`.

Key derivation is a persistence contract. The rules, and the incident that proves what breaking them
costs, live in the header comment of `packages/shared/storage/scope.ts`.

## Server (storage API)

`packages/server/src/index.ts` is the entry point: it wires the production dependencies and hands
them to `createApp` in `packages/server/src/app.ts`, a plain `node:http` server routed with
`find-my-way`, backed by Valkey (Redis-compatible):

- REST-ish endpoints under `/api/storage` (`GET` / `PUT` / `DELETE` by key, prefix listing, atomic
  `append` via `runExclusive` per-key locking in `storage/key-lock.ts`).
- `GET /api/storage/events` opens an SSE stream; clients `POST /api/storage/events/:connId` to
  subscribe and unsubscribe to key prefixes. Server-side fanout (`realtime/sse.ts`) is driven by a
  Valkey pub/sub subscriber on the `storage:events` channel, so writes from any server instance
  reach every connected SSE client.
- All request and response bodies are validated with Zod schemas (`storage/schemas.ts`); validation
  failures return 422 with a formatted Zod error.
- Errors and control flow follow the errore pattern (tagged errors, `Error | T` unions) rather than
  throwing.

### Hardware

`packages/server/src/hardware/` is the server-owned registry of hardware gateways and the hardware
(smart scales) paired through them. Wire types shared with the gateway live in
`packages/shared/hardware/`; `hardware/routes.ts` lists every route. How the one supported scale
(Beurer BF 950) actually behaves over Bluetooth — pairing, consent, readings, the bonding fixes a
gateway host needs — is in `packages/shared/hardware/bf950-spike.md`.

- **Registry.** All keys start with `hw:`, are built only in `hardware/keys.ts`, and `hw:` is not an
  allowed storage namespace, so `/api/storage` can never read or write them. The key list and why
  renaming one orphans data (binding records hold the only copy of each scale's consent code) are in
  the header of `packages/shared/storage/scope.ts`. Records (`hardware/records.ts`) are
  Zod-validated; `hardware/store.ts` does every read-modify-write under the per-key `runExclusive`
  lock used by storage `append`.
- **Registration.** A signed-in member mints a one-time code (`POST /api/hardware/codes`; 5-minute
  TTL, one live code per board, only its hash stored, at most 10 failed attempts, reusing the
  device-add code machinery). The gateway presents it to `POST /api/hardware/gateway/register` and
  receives a random bearer token exactly once; only the token's SHA-256 hash is stored. Revoking a
  gateway deletes its token, record and scan under the same lock as the last-seen update, and
  detaches its hardware (`gatewayId: null`) without deleting it, keeping the consent codes.
- **Gateway protocol.** Every call except `register` carries `Authorization: Bearer <token>`.
  `GET /api/hardware/gateway/stream` is an SSE command stream (`ready` first, 25 s heartbeat; on open
  the server sends `bindings.sync` and pending profile updates); the gateway answers with
  `POST /api/hardware/gateway/events` (scan results, pairing, profile outcomes) and
  `POST /api/hardware/gateway/readings`, which `hardware/readings.ts` writes into the bound
  account's health data through `ingestMeasurement`. Gateway routes are exempt from the CSRF check
  because no ambient credential authenticates them.
- **Protocol rules a gateway must follow** (`packages/shared/hardware/gateway-protocol.ts`):
  - `bindings.sync` lists every hardware attached to the gateway, bound or not
    (`hardware: { hardwareId, address, model }[]`), plus every binding. It is the only way a gateway
    learns the `hardwareId` it must use in `scaleUsers`, `battery` and readings, so it is resent on
    stream open, adopt, bonded, unpair, unbind and every created/attached profile.
  - A reading with an unknown metric kind, or a wrong unit on any metric, is `rejected` as a whole:
    the gateway sends only the kinds in `METRIC_KINDS` with the units in `METRIC_UNITS`
    (`packages/modules/health/domain/metrics.ts`). Posting the same reading twice, even
    concurrently, stores it once (`duplicate`).
  - The events batch is all-or-nothing on validation (`422` for the whole batch): the gateway
    truncates strings to the schema bounds (`reason`, `name` ≤ 64 characters). Unknown hardware
    models in `scan.result` and `bonded` are accepted and dropped by the server, never a `422`.
  - `scaleUser.updated` echoes the `revision` of the `scaleUser.update` it applied (≥ 1); an ack
    beyond the revision the server sent is capped, never trusted.
- **Board side.** `GET /api/hardware` returns a snapshot (hardware, bindings, gateway presence,
  `lastReadingAt` only, never a metric, consent code or PIN); `GET /api/hardware/events` streams
  change notices. Board routes require a session and the CSRF header; only a binding's own account
  may unbind it or reveal its consent code.
- **Board UI.** `packages/client/src/hardware` (`model/` + `ui/`) is entered from the account menu
  and renders one `HardwareDialog`: a single Radix `Dialog` whose view (`list` / `addGateway` /
  `wizard`) is switched by `model.view`, so the steps replace each other in place. `makeHardwareModel`
  owns the `GET /api/hardware` snapshot and, through `withConnectHook`, the `GET /api/hardware/events`
  stream: a change notice refetches the snapshot, and it stays live only while the dialog is open. At
  phone width (≤640 px) the dialog becomes a full-screen sheet (`widget-sdk/ui/phone-sheet`). It
  reads and writes no storage keys; everything goes through the board routes above.
- **nginx.** `packages/client/nginx.conf` opens `= /api/hardware/gateway/register` (rate limited) and
  `/api/hardware/gateway/` (no buffering, 120 s read timeout) without `auth_request`: the server
  checks the token on every call. Board hardware routes stay under the gated `/api/` block;
  `e2e/nginx-gate.spec.ts` proves both sides.
- **Presence is in-process.** `hardware/connections.ts` (`GatewayConnections`) holds the open
  stream responses in memory. The deployment runs one server process per stack, so there is no
  cross-process presence; a second process would need a shared presence store first.

### Web Push

`packages/server/src/push/` sends Web Push to the board's installed PWA (Android Chrome, and iOS
when the board is added to the home screen):

- **Config.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`push/config.ts`); none set
  or a partial/malformed set means push is off and the server still boots. `AppDeps.push` carries
  the public key and the transport (`web-push`, TTL 1 h, urgency `high`); tests and test mode inject
  a recording transport (`push/testing/recording-transport.ts`).
- **Routes** (session; the mutating ones also need the CSRF header): `GET /api/push/config` →
  `{ publicKey | null }`; `POST /api/push/subscriptions` registers `PushSubscription.toJSON()` for
  the session's account (204); `DELETE /api/push/subscriptions` `{ endpoint }` forgets the account's
  own registration (204). Bad bodies answer 422. They sit under nginx's gated `/api/` block. Test
  mode adds `GET`/`DELETE /api/test/push/sent`.
- **Keys** (`push/keys.ts`, outside `ALLOWED_STORAGE_NAMESPACES`): `push:sub:<accountId>:<sha256
  of endpoint>` holds one device; `push:endpoint:<hash>` names the account holding an endpoint, so a
  device that signs in to another account moves instead of being held twice.
- **Sending.** `api.push.notify(accountId, notification)` on widget handlers, widget crons, module
  actions and module crons validates against `PushNotificationSchema`, sends to every device in
  parallel, forgets those answered 404/410 and returns `{ delivered }`. Crons find the accounts to
  notify through `api.accounts.list()` and read each one's data through
  `api.accounts.storage(accountId)` (the widget's `w:a:<typeId>:<accountId>:` or the module's
  `m:<moduleId>:a:<accountId>:` scope).
- **Device side.** The host gives every widget `WidgetRuntimeProps.push`
  (`client/src/widget-host/model/push-access.ts`): `status()` (`unsupported`, `unconfigured`,
  `denied`, `off`, `on`; a live subscription is re-registered so it follows the signed-in account),
  `enable()` (asks permission, subscribes with the VAPID key, registers) and `disable()`.
- **Service worker.** `client/public/push-sw.js`, pulled into the generated `sw.js` by workbox
  `importScripts` and served `no-store` like `sw.js`. `push` shows the notification with the
  environment's manifest icon; an action click posts `{ ...onAction.payload, action }` as the
  device's session to `/api/widgets/<typeId>/<event>` (with `instanceId: 'push'`) or, for
  `typeId: 'module:<id>'`, to `/api/modules/<id>/actions/<event>`, closing the notification on 2xx
  and opening `url` otherwise; a body click focuses a board window or opens `url`;
  `pushsubscriptionchange` re-registers.

## Agent API and CLI

`packages/server/src/agent/` serves a session-gated `/api/agent/*` surface and `packages/cli` is its
client (`myboard`, bundled with esbuild, installed with `pnpm cli:install`). Details and the
authoring rules are in `docs/agent/agent-cli.md`.

- **Manifest builder** (`manifest.ts`) turns module contracts and the widget catalog into one
  `AgentManifest`: every module action and widget event with its `description` and `kind`
  (`query` / `command`), validated by `action-metadata.test.ts`. The CLI is generic and learns
  everything from it.
- **Widget catalog.** Each widget keeps its static metadata in a dependency-free `meta.ts`; codegen
  (`scripts/codegen/widget-meta.ts`) imports only that file, never `client.ts`, and generates
  `serverWidgetCatalog` for the server (module ids come from the widget's `module-*` dependencies).
- **Board routes** (`boards.ts`, `routes.ts`) place and remove widget instances on `root:boards`
  under `runExclusive('root:boards')` and then `publishChange`, so open boards update over SSE.
  Browsers still `PUT` that key unlocked: the lock orders only server writers.
- **CLI auth.** The CLI is a device with its own WebAuthn passkey (`packages/cli/src/webauthn/`),
  signs in through the normal login routes, and re-signs in when its session lapses.

## Files

Bytes (avatars today; any file type a slot's policy accepts) never live in Valkey. A **file slot**
is a storage key under the `@files/<key>` sub-namespace whose value is a `FileRef`
(`packages/shared/files/contract.ts`): same branches, same ACL, same SSE as any other key. The
bytes are an immutable **blob** — a random, unguessable `blobId`, never overwritten; a new upload
is a new blob, and the slot swap deletes the old one. Each blob has a record `files:blob:<blobId>`
in Valkey naming its owning slot, its access rule (`members` or one `account`), its type and its
`Content-Disposition`. The persistence rules are in the header of `packages/shared/storage/scope.ts`.

- **Writes go through Node** (`packages/server/src/files/`): `PUT /api/files/scoped/...` and
  `PUT /api/files/account/avatar` read the raw body, enforce the slot's `FilePolicy` (deny by
  default; size → 413, sniffed type vs declared and `accept` → 415), store the blob, write its
  record, and swap the slot under the slot's lock. The browser resizes images before upload
  (`widget-sdk` `prepareImage`); the server never resizes.
- **Image rules** live in `FilePolicy.image` (`square`, `maxSide`, `minSide`; the avatar is a
  square of at most 512 px) and are checked by one pure function, `checkImageRules`
  (`packages/shared/files/image-rules.ts`), on both sides. The browser checks the cropped result
  before any request, for a clear message, then encodes it as WebP. The server is the authority:
  for a slot with image rules it rejects a header that already breaks them, then fully decodes the
  bytes and checks the decoded size — undecodable → 415 `file_image_undecodable`, a broken rule →
  422 `file_image_rejected` with the `reason`. Both sides use the same codecs, jSquash's WebAssembly
  builds of Squoosh, through the `image-codec` package: the browser fetches each `.wasm` lazily
  from the bundler's assets, the server compiles the decoders at startup from `dist/wasm/` (copied
  by `rspack.config.ts`) and answers image-rule uploads 503 until they are ready.
- **Bytes live in Garage** — a single-node, single-copy self-hosted S3 (`dxflrs/garage:v2.6.0`,
  `deploy/garage/garage.toml`) behind the `BlobStore` interface. On startup the server bootstraps
  it idempotently through the Admin API v2 (`garage-bootstrap.ts`): node role and layout, bucket
  `files` with website access, and an S3 key derived from the admin token by HMAC, so nothing is
  stored. It retries with backoff; file routes answer 503 until it succeeds. Without
  `FILES_S3_ENDPOINT` (host-run dev and e2e) a directory store at `FILES_FS_DIR` stands in.
- **Reads are a URL**, `/files/<blobId>`. In production nginx answers them: an `auth_request` to
  `GET /api/files/authorize` checks the session **and** the blob's access rule and hands back the
  recorded disposition, then nginx proxies the object from Garage's website endpoint. Node never
  streams a production read. Its own `GET /files/:blobId` fallback (dev, e2e) answers with the same
  headers: stored `Content-Type`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`,
  and `Cache-Control: private, max-age=31536000, immutable` — never `public`, or Cloudflare would
  serve the file past the gate. The service worker caches `/files/` CacheFirst, since a blob URL
  never changes content.
- **Clients** reach slots through the runtime's `makeFileSlot` (`ref` atom over SSE, `upload`,
  `remove`), exposed as `files(scope, key)` on a module's context and `files(key)` on branch
  storage.
