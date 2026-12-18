# hardware-gateway

A small Node service that runs next to the Bluetooth hardware (a Raspberry Pi), registers with a
board, and bridges it to the scales. The connection is **outbound only**: the gateway opens no port.
It holds the SSE command stream (`GET /api/hardware/gateway/stream`) and posts events and readings
(`POST /api/hardware/gateway/{register,events,readings}`). The wire contract lives in
`packages/shared/hardware/gateway-protocol.ts` and is not modified here.

Everything that can fail returns an error value (errore); the service never throws on expected
failures. BLE goes through BlueZ over the host's system D-Bus (see [BlueZ](#bluez)).

## Running

```bash
HARDWARE_GATEWAY_SERVER_URL=https://board.example \
HARDWARE_GATEWAY_STATE_DIR=/var/lib/hardware-gateway \
HARDWARE_GATEWAY_CODE=<one-time registration code> \
pnpm --filter hardware-gateway start
```

| Variable | Meaning |
| --- | --- |
| `HARDWARE_GATEWAY_SERVER_URL` | required, http(s) base URL of the board |
| `HARDWARE_GATEWAY_STATE_DIR` | required, directory for the files below |
| `HARDWARE_GATEWAY_CODE` | one-time registration code; ignored while a stored token exists |
| `HARDWARE_GATEWAY_LABEL` | label shown on the board, 1-60 chars, default: hostname |
| `HARDWARE_GATEWAY_SESSION_INTERVAL_MS` | pause between reading sessions per scale, integer ms, default `300000`, minimum `60000` |
| `HARDWARE_GATEWAY_ADAPTER` | BlueZ adapter, default `hci0` |
| `HARDWARE_GATEWAY_MGMT_HELPER` | path of the connection-parameter helper, default `/usr/local/bin/mgmt-conn-params` (the image's) |
| `DBUS_SYSTEM_BUS_ADDRESS` | system bus, default `unix:path=/var/run/dbus/system_bus_socket` |

The registration code is one-time: the board deletes it after the first successful registration.
A revoked token (any `401`) stops the service, deletes `token.json` and exits the process with
code 1. Mint a new code on the board, set `HARDWARE_GATEWAY_CODE` and restart (the process
supervisor restart will then register). `SIGTERM`/`SIGINT` stop it cleanly.

## State layout

All files are in `HARDWARE_GATEWAY_STATE_DIR`, written atomically.

- `token.json` - gateway id and bearer token (mode 0600). Never logged.
- `readings.json` - readings buffered on disk before any upload; survives restarts and board outages.
- `readings.rejected.json` - readings the server refused with a 4xx (quarantined, never retried).
- A corrupt state file is renamed aside and the service starts empty instead of crashing.

## Session model

The BF 950 advertises continuously, so an advertisement says nothing about a fresh weighing, and a
weighing made while a connection is open delivers nothing. The gateway therefore reads in short
sessions (about 20 s): one per attached scale that has a binding or a pending profile update, due
`sessionIntervalMs` after the previous one ended, plus on-demand sessions (a fresh `bindings.sync`,
a `scaleUser.update`, a `session.request` from the board's refresh button). A `session.request`
is answered with `session.finished` once a session that started after it ends: `ok` with one
`readingIndexes` entry per reading buffered for a bound user, or the failure reason (for example
`scale_unreachable`). A request while a session runs waits for the follow-up session. A gateway
that predates the command answers `command.failed` with `invalid_command`. A scale with
no binding gets sessions only until its user list has been
reported once per process: the list needs no Consent, and the board can attach an existing profile
only by an index it has seen. One BLE session runs at a time. A session reads the battery, sends Consent
for each bound profile, lists scale users, applies queued profile updates, collects the stored
measurements and buffers them. Discovery runs only inside scan windows opened by `scan.start`.

## Host requirements

- Linux with BlueZ 5.6x or newer running as the host's `bluetoothd` (proven on BlueZ 5.82, kernel
  6.18, Raspberry Pi 5).
- `Privacy = device` in the `[General]` section of `/etc/bluetooth/main.conf`, then
  `systemctl restart bluetooth`. Without it Linux does not hand the scale its identity key during
  pairing, the scale keeps no bond, and every bonded reconnect fails with "PIN or Key Missing".
  Never turn it off on a gateway host.
- The gateway container (root inside, no user namespace remapping):
  - `--net=host`: the MGMT socket that pins connection parameters lives in the host network
    namespace;
  - `--cap-add NET_ADMIN`: MGMT Load Connection Parameters is a privileged command;
  - `-v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket`: BlueZ itself is the host's; the
    default D-Bus policy for `org.bluez` admits root;
  - a volume on `HARDWARE_GATEWAY_STATE_DIR` (`/var/lib/hardware-gateway` in the image) for
    `token.json` and the reading buffer.
- Exactly one gateway per adapter.

## Docker

`Dockerfile` builds a linux/arm64 (or amd64) image from the repository root; it compiles the MGMT
helper (`native/mgmt-conn-params.c`) in an Alpine stage and runs the gateway with tsx on
`node:26-alpine`.

```bash
docker build -f packages/hardware-gateway/Dockerfile -t myboard-hardware-gateway .
docker run -d --name hardware-gateway --restart unless-stopped \
  --net=host --cap-add NET_ADMIN \
  -v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket \
  -v hardware-gateway-state:/var/lib/hardware-gateway \
  -e HARDWARE_GATEWAY_SERVER_URL=https://board.example \
  -e HARDWARE_GATEWAY_CODE=<one-time code> \
  myboard-hardware-gateway
```

`deploy/hardware-gateway/compose.yml` is the same as a Compose project. `rpi` cannot deploy it:
every rpi project needs an `[ingress]` service with a published port, and a host-network container
publishes none. It runs as that Compose project on the Pi, outside rpi.

## Deploying on the Pi

The gateway lives in `~/myboard-hardware-gateway` of `piuser` on `pihost.local`, as compose project
`myboard-hardware-gateway` (container `myboard-hardware-gateway-hardware-gateway-1`, state volume
`myboard-hardware-gateway_gateway_state`). `src/` holds only the files the image needs, shipped from
a checkout with `git archive`; the Pi needs no GitHub access. The configuration is
`src/deploy/hardware-gateway/.env` (not in git); re-shipping `src/` leaves it in place.

Updates ship with the production release: `pnpm run deploy` runs `pnpm run deploy:gateway`
(`scripts/deploy-hardware-gateway.ts`) after rpi. That script archives the paths below at
`origin/main`, builds them on the Pi next to the running source, swaps them in, and keeps `.env` and
the token. It skips the ship when nothing the gateway uses has changed (`--force` overrides).

A first install by hand, from a checkout on the release ref (`origin/main` for production):

```bash
git fetch origin
git archive origin/main package.json pnpm-lock.yaml pnpm-workspace.yaml patches \
    packages/shared packages/modules/health/domain packages/hardware-gateway deploy/hardware-gateway \
  | ssh pihost.local 'mkdir -p ~/myboard-hardware-gateway/src && tar -x -C ~/myboard-hardware-gateway/src'
ssh pihost.local 'cd ~/myboard-hardware-gateway/src &&
  docker compose -f deploy/hardware-gateway/compose.yml up -d --build'
```

First install only: create the `.env` before `up` (from `.env.example`), with the board's URL and a
registration code minted in the board's «Оборудование» dialog (codes are one-time and expire):

```bash
ssh pihost.local 'cd ~/myboard-hardware-gateway/src/deploy/hardware-gateway &&
  printf "HARDWARE_GATEWAY_SERVER_URL=https://board.iiskelo.com\nHARDWARE_GATEWAY_CODE=<code>\nHARDWARE_GATEWAY_LABEL=Pi\n" > .env &&
  chmod 600 .env'
```

Day to day, on the Pi in `~/myboard-hardware-gateway/src`:

```bash
docker compose -f deploy/hardware-gateway/compose.yml restart        # restart
docker compose -f deploy/hardware-gateway/compose.yml logs -f --tail 100
docker compose -f deploy/hardware-gateway/compose.yml down           # stop, keeps the token
```

Pointing it at another board (dev -> production, say): delete the gateway on the old board, then
drop the state volume, because `token.json` belongs to the old board and the stored token wins over
any new code:

```bash
docker compose -f deploy/hardware-gateway/compose.yml down -v       # -v drops gateway_state
# edit .env: new HARDWARE_GATEWAY_SERVER_URL and a fresh HARDWARE_GATEWAY_CODE from that board
docker compose -f deploy/hardware-gateway/compose.yml up -d
```

A gateway deleted on the board gets a `401`, removes its token and exits; with `restart:
unless-stopped` it then restarts and tries the code in `.env`, which was used up at the first
registration. Put a fresh code into `.env` and `up -d` again.

The host side is not managed here and must survive any Pi rebuild: `Privacy = device` in
`/etc/bluetooth/main.conf` (see Host requirements). The scale's bond lives in the host's BlueZ
(`/var/lib/bluetooth`), not in the gateway volume, so dropping the volume keeps it.

`src/tools/bf950-session.ts` runs one real reading session without a board (pair if needed, clock,
Consent, user list, collect) - the hardware check used for this package:

```bash
docker run --rm --net=host --cap-add NET_ADMIN \
  -v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket \
  -e HARDWARE_GATEWAY_PROBE_ADDRESS=<scale> -e HARDWARE_GATEWAY_PROBE_CONSENT=<index>:<code> \
  myboard-hardware-gateway node_modules/.bin/tsx src/tools/bf950-session.ts [--fresh]
```

## BlueZ

- `src/ble/dbus.ts` is the slice of D-Bus the gateway uses; `src/ble/dbus-next.ts` implements it
  with `@jellybrick/dbus-next` (the maintained fork of dbus-next: pure JS, typed, ESM, no native
  build), and `src/testing/fake-bluez.ts` fakes BlueZ for the unit tests.
- `src/ble/bluez-transport.ts` is the `BleTransport`: Adapter1 discovery (LE filter, shared between
  scan windows and connects to a device BlueZ has not seen yet), Device1 Connect / Pair /
  RemoveDevice, GattCharacteristic1 ReadValue / WriteValue / StartNotify.
- A bonded connect aborted with `le-connection-abort-by-local`, or a bonded link that drops before
  its services resolve (an encryption failure; BlueZ 5.82 has no `Device1.Disconnected` reason
  signal), is a `BondRejectedError`: the session removes the bond and pairs again.
- `src/ble/bluez-pairing-agent.ts` registers an `org.bluez.Agent1` (KeyboardDisplay) on the same
  bus connection as the transport and does not make it the default agent, so BlueZ asks it only
  for pairings the gateway starts. The BF 950 pairs Just Works and never calls it.
- Connection parameters: bluetoothd loads the scale's own preferred parameters (100-200 ms) after
  every session, and with them a bonded connect never completes. Before every connect and every
  pairing the gateway pins 24/40/0/42 through `mgmt-conn-params` (MGMT Load Connection
  Parameters). If pinning fails (no helper, no `NET_ADMIN`) the session still runs: the first
  bonded connect is then rejected and the remove-bond-and-pair fallback takes over, which costs
  about 10 s per session.

## Spike answers (BF 950, 2026-12-17)

Advertises continuously as `BF950` with 0x181D (so no advertisement trigger); pairing is LE Legacy
Just Works (no PIN); the consent code is 4 digits and Consent (`02 idx codeLE16` on 2A9F ->
`20 02 01`) is needed on every connection; readings are pushed as 2A9D/2A9C indications right after
Consent, carrying the original time stamp; Current Time must be written every session (the clock
drifts); 2A9C has no user/time and pairs with the preceding 2A9D; body water arrives in kg and basal
metabolism in kJ; no bone mass; bonded reconnects need `Privacy = device` and pinned connection
parameters, and a remove-bond-and-pair fallback always works.

Full report: `packages/shared/hardware/bf950-spike.md` on branch `chore/bf950-spike`.

Added on the hardware with this package: the user list is the vendor characteristic 0xFFFF/0001
(write `00`, one notification `00 idx initials(3) birthYearLE16 month day heightCm sex activity`
per user, then `01`); it needs encryption but no Consent. `listUsers` reports the slot index and the
initials the scale displays; the birth date, height and sex in the same frame are never decoded.

## Open questions

1. Register New User with a board-chosen consent code, profile writes, delete, the slot limit
   (`SCALE_USER_SLOTS` 8 untested). The driver returns `DriverNotImplementedError` for
   `createUser` and `updateUser`; a queued profile update is requeued every session.
2. Bone mass and the vendor characteristics 0008-000A.
3. A reliable "new weighing" trigger (advertising service data / rate) that would replace the
   interval.
4. Whether the scale refuses a second bond (one central tested); whether a weighing taken during an
   open connection is stored or lost.
5. Deployment: `rpi` support for an ingress-less, host-network service would replace the manual
   Compose project described in [Deploying on the Pi](#deploying-on-the-pi).
