# Deploying myboard

Generic `rpi` behavior — the CLI surface, the `rpi.toml` schema, environment overlays, how secret
layers merge — belongs to the `rpi:rpi-cli` and `rpi:rpi-toml` skills. This file records only what
is specific to this repository.

## Targets

`rpi.toml` deploys to a Raspberry Pi target via `docker-compose.yml`, with the `client` service as
the ingress (port 80) and a generous 30-minute build timeout: the SPA build plus the server image
build is slow on Pi hardware. The client image builds every widget remote first, stages them under
`/widgets/<id>/`, and precaches them in the same PWA release. `rpi.dev.toml` and `rpi.branch.toml`
overlay that configuration.

Three targets, each with its own hostname, Valkey volume and device invite:

```bash
pnpm run deploy          # production, board.iiskelo.com          (rpi.toml), then the gateway
pnpm run deploy:dev      # dev integration, board-dev.iiskelo.com (rpi.dev.toml)
pnpm run deploy:branch   # current branch, board-branch.iiskelo.com (rpi.branch.toml)
```

Use `pnpm run deploy`, not `pnpm deploy` — the latter is pnpm's own built-in command and never
reaches the script.

`pnpm run deploy` is `rpi deploy` followed by `pnpm run deploy:gateway`, which ships the hardware
gateway to the Pi (see [The hardware gateway](#the-hardware-gateway)). Extra flags land on the
last command of a script, so pass rpi flags for production to `rpi deploy` itself.

Extra flags reach the CLI without a separator: `pnpm run deploy:branch --cancel`,
`pnpm run deploy:branch --server home`. Do not add `--` — pnpm forwards the separator itself into
the command, rpi's parser reads a bare `--` as end-of-flags, and everything after it lands as a
rejected positional.

## After a PR merges

The worktree and the branch are not kept around for the release:

```bash
git worktree remove .worktrees/<short-name>
git branch -d feat/<short-name>
git push origin --delete feat/<short-name>   # unless GitHub already deleted it on merge
```

Then deploy dev. Nothing about it is automatic:

```bash
rpi secrets push --env dev   # only after .env.dev changed
rpi deploy --env dev
```

The dev environment runs under the project key `myboard--dev` with its own compose project, network
and Valkey volume, so its data starts empty, and WebAuthn is scoped to `board-dev.iiskelo.com` — it
needs its own device invite (`rpi command create-invite --env dev`; an agent signs itself in with
`pnpm stand:login --env dev`, see [Signing an agent into a stand](#signing-an-agent-into-a-stand)).

Once dev is verified, open a PR from `dev` into `main`, squash-merge it as `release: …`, and deploy
production with `pnpm run deploy` (rpi, then the gateway). A squashed release is not in `dev`'s
history, so before the next release GitHub reports the `dev` → `main` PR as conflicting: first
merge `main` back into `dev` (`chore: merge main into dev to release dev`). `main`'s tree equals
`dev`'s at the previous release, so that merge keeps `dev`'s tree unchanged. Keep `dev` a fast-forward ahead of `main`; do not cherry-pick individual commits into
`main`. If dev testing turns up a defect, branch off `dev` again — never patch `main` directly.

## The hardware gateway

The gateway that owns the Pi's Bluetooth adapter is one Compose project outside rpi, and it always
serves production. `pnpm run deploy:gateway` ships it from `origin/main`:

- It skips the ship when no gateway path changed since the revision recorded on the Pi. `--force`
  ships anyway, and `--ref <ref>` ships another ref.
- It builds the new image next to the running source and swaps the source only after the build
  succeeds. A failed build leaves the running gateway untouched.
- It keeps `.env` and the state volume (the token and the reading buffer). The gateway does not
  re-register.
- It fails unless the container is running with no restarts 20 s after it is recreated. The
  previous source stays in `src.old`.

Dev and branch deploys never touch it. A first install, and repointing at another board, are
manual: `packages/hardware-gateway/README.md`, "Deploying on the Pi".

## Web Push keys

The server sends Web Push (medication reminders and the like) with a VAPID key pair read from
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. `docker-compose.yml` passes them to the
`server` service as `${VAR:-}`, so they are optional: a stack without them boots with push off
(`GET /api/push/config` answers `{ "publicKey": null }`, widgets report `unconfigured`), and a
partial or malformed set logs `Web Push is disabled: invalid <VAR>` once and runs the same way.

Generate a pair once per stack and keep it — rotating it makes every device enable notifications
again, because each subscription is bound to the public key it was made with:

```bash
npx web-push generate-vapid-keys   # prints a public and a private key (base64url)
```

`VAPID_SUBJECT` is a contact the push services may use: `mailto:<address>` or an `https:` URL.

- **Production**: put the three lines in `.env` and `rpi secrets push` (production has no group of
  its own, so `.env` is the only bundle that reaches it). Because the `dev` group is pushed from the
  same file, the pair also reaches dev and the branch stand underneath their own bundles.
- **Dev / branch stand**: optional lines in `.env.dev` / `.env.branch` override that with a pair of
  their own (`rpi secrets push --env dev`, `rpi secrets push --group branch --env branch`).

`rpi secrets ls --env <env>` shows which layer wins. Test mode (`ALLOW_TEST_DB_RESET=1`) never
delivers: it records every send for `GET /api/test/push/sent` instead.

## The branch stand

`rpi.branch.toml` is one shared stand for trying the checked-out branch on real hardware, not one
stack per branch. `source.branch` resolves through `${git.branch}`, so rpi reads the branch out of
the checkout and no `--vars` are passed anywhere — `pnpm run deploy:branch`,
`rpi command … --env branch` and `rpi env destroy branch` all take the environment alone.

Since rpi 0.27 the environment key gets a per-branch suffix only when the configuration references
`${env.slug}`; nothing in `rpi.branch.toml` does, so every branch deploys onto the key
`myboard--branch` behind `board-branch.iiskelo.com`, keeping the same volumes. The test device stays
invited and board data survives a branch switch, but the previous branch's service worker,
IndexedDB and Valkey contents are still there afterwards — `rpi env reset-data branch` wipes the
volumes. `rpi config show --env branch` prints a warning about the shared key; that is the intended
configuration, not drift. The environment carries `ttl = "72h"`, so a stand nobody redeploys reaps
itself.

A rebuilt branch project does get a fresh deploy key, and the first deploy can lose the race between
registering it on GitHub and cloning — if `git clone` fails with `Permission denied (publickey)`,
just run the command again.

## Signing an agent into a stand

An agent tests `board-dev` and `board-branch` with a passkey of its own, without the user:

```bash
pnpm stand:login --env dev      # or --env branch
```

It prints the path of a Playwright storage state, `.auth/stand/<env>/storage.json` in the **main
checkout** (shared by every worktree, gitignored). Load it with `storageState` in a Playwright
script, or with `browser_set_storage_state` in the `playwright` MCP. That tool needs the server
started with `--caps=storage`.

The passkey is a CDP WebAuthn virtual authenticator, the same one `e2e/support/webauthn.ts` uses.
The server cannot tell it from hardware, because the stand checks the signature, origin and `RP_ID`
but no attestation. The script takes the cheapest path that works:

1. the saved session cookie still passes `GET /api/auth/session`, so nothing happens;
2. the saved credential (`credential.json`, the private key exported with
   `WebAuthn.getCredentials`) is put back into a fresh authenticator and signs in through
   `/activate`, so no new invite or device is created;
3. otherwise `rpi command create-invite --env <env> -- --label agent --ttl 15m` mints a one-use
   invite and the authenticator registers a new account named `agent` on it. This happens on a fresh
   stand, after `rpi env reset-data`, after the branch TTL reaper, or with `--fresh-invite`.

`rpi` must be on `PATH` for step 3. The account shows up in `rpi command list-devices --env <env>` as
`agent`, and `revoke-account` / `revoke-device` take it down like any other. Production is not a
target: the stand list in `packages/client/scripts/stand-login/model.ts` holds only `dev` and
`branch`, and an invite printed for any other origin is refused.

Do not reach for `/api/test/seed-session` instead. It exists only with `ALLOW_TEST_DB_RESET`, which
also exposes the database reset and server-time override, and must never be set on a public stand.

## Which stack am I looking at

Every non-production stack brands itself, so a screenshot, a tab title or an installed PWA icon
identifies its origin without checking the URL:

| Stack | accent | title / manifest | badge |
| --- | --- | --- | --- |
| `board.iiskelo.com` | violet | `myboard` | none |
| `board-dev.iiskelo.com` | amber | `myboard · dev` | `DEV` |
| `board-branch.iiskelo.com` | raspberry | `myboard · branch` | the deployed branch name |
| `pnpm dev` / `pnpm dev:docker` | teal | `myboard · local` | `LOCAL` |

Tapping the badge (on a phone it is just a dot beside the logo) opens a popover with the branch
and short commit the stand was built from. Those travel `RPI_BRANCH_NAME` / `RPI_COMMIT_SHA` → the
`APP_BRANCH` / `APP_COMMIT` build args → `VITE_APP_BRANCH` / `VITE_APP_COMMIT` → `__APP_BUILD__`;
an rpi agent older than 0.27 injects neither, and the badge then falls back to the plain label.

The name travels `RPI_ENV` → the `APP_ENV` build arg in `docker-compose.yml` → `VITE_APP_ENV` in
`packages/client/Dockerfile` → the `__APP_ENV__` build constant. It is baked into the bundle at
image-build time, so **a stand that comes up violet usually means `APP_ENV` never reached the
build**, not that a CSS rule lost — but rule out the stale-service-worker cause in the next section
first, especially on the shared `branch` hostname. Check `rpi config show --env <name>` for
`RPI_ENV`, then rebuild without a cached client layer.

An unrecognised value fails the build outright, naming the value and the known environments — a
typo can never ship production branding onto a stand.

Recolouring an environment, or adding one to the branding itself, is one entry in
`packages/client/src/shared/app-env/registry.ts` followed by `pnpm icons:generate`; committing the
regenerated `public/env/**` and `icons.lock.json` together is enforced by a unit test. Adding a new
*deploy target* is more than that — it also needs its own `rpi.<name>.toml`, a `.env.<name>`, a
hostname and a `deploy:<name>` script, same as `dev` and `branch` have.

Known accepted limitation: production's activation page references root-absolute icons
(`/favicon.ico`, `/favicon.svg`, `/apple-touch-icon.png`), which fall into nginx's gated catch-all
and come back 401 with the activation HTML instead of the icon — the same failure `location /env/`
exists to prevent on every branded stack. Left open deliberately for production, the one stack that
is not branded, because closing it would change a production response.

## Verifying a deploy in the browser

Nothing about a deployed board is safe to judge on a normal reload. Three separate caches sit
between the build and what runs, and each of them fails silently — the page renders, no error is
logged, and the measurements describe a different release.

**The service worker and IndexedDB survive a redeploy.** The client is a PWA
(`vite-plugin-pwa`, `generateSW`, ~148 precached entries) with offline-first Dexie storage, both
keyed to the origin rather than to the stack. On the shared `branch` hostname that means switching
the env from branch A to branch B leaves A's precache and A's board layout in place. The symptom is
`[Federation Runtime]: Please call createInstance first. #RUNTIME-009` on every widget while the
board shell renders fine — two copies of the module graph, because the cached `remoteEntry.js`
resolves the old chunk hashes. Clear site data (DevTools → Application → Storage) before believing
anything; a hard reload is not enough, the old worker controls the page until the new one activates
and nothing evicts IndexedDB. From a console, the equivalent is:

```js
const regs = await navigator.serviceWorker.getRegistrations()
await Promise.all(regs.map((r) => r.unregister()))
await Promise.all((await caches.keys()).map((k) => caches.delete(k)))
await fetch('/widgets/<id>/remoteEntry.js', { cache: 'reload' })  // then navigate with ?v=N
```

The `{cache: 'reload'}` fetch matters on its own: `remoteEntry.js` also sits in the HTTP disk cache,
which `caches.delete` does not touch (this only bites a copy cached before the entries went
`no-store`, see below). Navigate twice: `unregister()` does not release the page that called it, so
the first navigation can still be served by the old worker.

**URL-stable, content-changing files are exposed to the edge cache.** Almost every asset is
content-hashed, but `/remoteEntry.js` and `/sw.js` are not — their URLs stay put while their
contents change every release, so Cloudflare's default `max-age` served the previous release's copy
and produced the same RUNTIME-009. They, and every `/widgets/<id>/remoteEntry.js`, now carry
`Cache-Control: no-store` in `packages/client/nginx.conf`, asserted by
`packages/client/e2e/nginx-smoke.spec.ts`. Any new file with that shape needs the same rule, and a
header only affects the *next* fetch — an object already at the edge must be purged by URL or waited
out, and a copy already in a browser's disk cache lives until its old `max-age` runs out.

It has to be `no-store`, not `no-cache`. Cloudflare's zone Browser Cache TTL (4 hours by default)
rewrites any origin `Cache-Control` it considers shorter than itself — `no-cache` included — to
`max-age=14400` on the way to the browser, for every response it treats as a static asset (`.js`,
`.svg`; HTML and `/api` come back `DYNAMIC` and untouched). With `no-cache` the edge stayed fresh
but every browser kept the previous release's entries in its HTTP disk cache, so any load that
reached the network instead of the service worker — an evicted or unregistered worker, or the
recipe above — mixed two builds in one federation share scope and crashed the host
(`makeWidgetModules is not a function`, 2026-11-26). `no-store` arrives untouched with
`cf-cache-status: BYPASS`; the service worker's precache is unaffected, because the Cache API
ignores `Cache-Control`. The other fix — Browser Cache TTL set to *Respect Existing Headers* — is a
zone-wide Cloudflare setting shared with the other sites on `iiskelo.com`, so the repository does
not rely on it.

**So read response headers before reading any bundle.** `cf-cache-status: HIT` with a non-zero `age`
and a `last-modified` older than the deploy is the whole answer. Comparing the chunk hashes in the
console trace against the build log's emitted asset list tells you cache-vs-server directly: a hash
absent from the build log is proof you are looking at cache, not at code. Four plausible causes —
service-worker cache, a missing remote, a host-init race, a stale BuildKit layer — were investigated
and disproved before the edge cache was found, and all four live on the wrong side of it.

## File storage (Garage)

File slots keep their bytes in Garage, a single-node self-hosted S3, next to Valkey in every stack
built from `docker-compose.yml` — production, dev and the branch stand alike. The design is in
`docs/architecture/overview.md` (Files); what matters for operating it:

- **Services.** `files-secrets` is a one-shot `alpine` that exits after writing two secrets;
  `garage` (`dxflrs/garage:v2.6.0`, config `deploy/garage/garage.toml`) keeps its metadata in
  `garage_meta` and the object data in `garage_data`. No Garage port is published on the Pi: the
  server reaches the S3 API (3900) and the admin API (3903), and nginx the website endpoint (3902),
  over the compose network only. Each rpi environment is its own compose project, so dev and the
  branch stand get their own `garage_*` volumes and containers beside production without any
  overlay setting — and, like their Valkey, start empty.
- **Generated secrets.** `files-secrets` creates `rpc_secret` and `admin_token` in the
  `garage_secrets` volume on first boot and never touches them again, so there is no
  `rpi secrets push` entry for Garage. They are `0600`: Garage refuses to start on secrets readable
  by group or others. The server mounts the volume read-only and reads only `admin_token`. Deleting
  `garage_secrets` while keeping the data volumes rotates the token, and the bootstrap then imports
  a second key — harmless, but do not delete it casually.
- **First boot.** Nothing to run by hand. On startup the server bootstraps Garage through the
  Admin API v2 (`packages/server/src/files/garage-bootstrap.ts`): it gives the node a role (zone
  `pi`) and applies the layout, creates the `files` bucket with website access, and imports an S3
  key derived from the admin token with read and write on it. Every step checks first, so a restart
  or a half-finished run converges on the same state, and an existing cluster costs three GET
  calls. Until it succeeds — Garage still starting, say — it logs `garage bootstrap failed ...` and
  retries after 1s, 5s, 15s and then every 60s, the rest of the board keeps working, and file
  routes answer 503. `file storage ready: Garage bucket files` in the server log is the success
  line. A stack whose `FILES_GARAGE_ADMIN_URL` or `FILES_GARAGE_ADMIN_TOKEN_FILE` is missing logs
  `file storage stays unavailable` once and never retries.
- **Backup.** `rpi command backup-files` runs `/garage meta snapshot --all`, a clean copy of the
  metadata DB in `garage_meta`'s `snapshots/`; `garage.toml` also takes one every 6 hours and Garage
  keeps the two newest. Object data blocks are immutable and content-addressed, so `garage_data`
  needs no snapshot of its own. Like `rpi command backup` for Valkey, this survives a bad deploy or
  a DB corrupted by an unclean stop, not the deletion of the volumes — run both together. A blob
  only means something with its `files:blob:*` record in Valkey, so restore the two from the same
  point in time.
- **Inspecting it.** The image has no shell; call the binary, which reads `/etc/garage.toml` and
  the secrets itself:

  ```bash
  docker compose exec garage /garage status       # on the Pi, in the stack's directory
  docker compose exec garage /garage bucket info files
  docker compose exec garage /garage key list
  ```

  A healthy node shows zone `pi` and a capacity in `status`. `NO ROLE ASSIGNED` means the bootstrap
  has not run yet — check the server log.

## An aborted deploy leaves a container on a dead network

If `rpi deploy` gets past the image build and then fails while starting containers (a host port
still held by another stack, say), Compose has already created every container. The next deploy
recreates only the services whose config it considers changed and leaves the rest — typically
`valkey` — attached to the network from the aborted run. The stack then comes up with every service
`running`, the server logging `getaddrinfo ENOTFOUND valkey` forever, and `client` never becoming
healthy because it depends on the server.

The tell is **ENOTFOUND, not ECONNREFUSED**: a refused connection means valkey is not ready yet, a
name that does not resolve means the containers are on different networks, so waiting cannot help.
`rpi restart` re-attaches a container to the networks it already recorded, and re-running the deploy
skips the container for the same reason it did the first time. The only fix is to recreate:

```bash
rpi rm <project>        # keeps volumes without --volumes
pnpm run deploy:branch  # re-sends the secrets bundle by itself
```

`rpi rm` asks for the project name at an interactive prompt, so an agent with no stdin cannot run
it — ask the user.

## Secrets

Secrets are shared through named groups wherever more than one stack needs the same set.
`rpi.dev.toml` attaches `dev`, `rpi.branch.toml` attaches `["dev", "branch"]`, and both clear
`[secrets].files`; `[secrets].env` / `files` in each file is the local source a push reads, never a
deploy-time input.

```bash
rpi secrets push                                 # production: .env + the passport-checker files
rpi secrets push --group dev                     # the same files, for dev and the branch stand
rpi secrets push --group branch --env branch     # .env.branch, the stand's own configuration
rpi secrets push --env dev                       # dev's own .env.dev
```

Production deliberately has no group. It would be the only project attaching one, and a keyless push
always writes the same content into the deploy key's own bundle, which is the last layer — so the
group would sit shadowed by an identical copy, and a rotation pushed only to it would never reach
production.

The branch stand's own configuration lives in the `branch` group rather than in the environment's
bundle, which stays empty. Two things follow. Groups belong to the base project, so neither
`rpi env destroy branch` nor the TTL reaper takes the configuration down with the stand — a stand
that reaped itself is still configured when it is deployed again. And a *declared* group that is
missing or empty fails the deploy at the layer-load step, before the checkout is written and long
before the ~3-minute image build, naming the group and the push that fixes it — where a missing
bundle of its own would have deployed silently unconfigured, with the WebAuthn gate on production's
hostname and this stack fighting the others for their host ports. That is why `deploy:branch` is a
bare `rpi deploy --env branch` and needs no script around it.

Layers apply in the order declared, with the environment's own bundle always last — so for the
branch stand `branch` overrides `dev`, and anything pushed to its deploy key overrides both.
`rpi secrets ls [--env <env>]` shows which layer wins every entry, which is how you catch a stale
copy in a bundle shadowing the group it should be reading.
