# hardware-gateway

A small Node service that runs next to the Bluetooth hardware (a Raspberry Pi), registers with a
board, and bridges it to the scales. The connection is **outbound only**: the gateway opens no port.
It holds the SSE command stream (`GET /api/hardware/gateway/stream`) and posts events and readings
(`POST /api/hardware/gateway/{register,events,readings}`). The wire contract lives in
`packages/shared/hardware/gateway-protocol.ts` and is not modified here.

Everything that can fail returns an error value (errore); the service never throws on expected
failures. Real BlueZ wiring and the BF 950 session are marked seams (see below).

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
a `scaleUser.update`). One BLE session runs at a time. A session reads the battery, sends Consent
for each bound profile, lists scale users, applies queued profile updates, collects the stored
measurements and buffers them. Discovery runs only inside scan windows opened by `scan.start`.

## Seams (next plan)

- `src/ble/bluez-transport.ts` - the real `BleTransport` over BlueZ/dbus (connect, GATT, bonding,
  bond recovery, connection-parameter pinning).
- `src/ble/bluez-pairing-agent.ts` - the dbus `org.bluez.Agent1` for passkey models.
- `src/drivers/beurer-bf950.ts` - `openSession` (SIG weight scale / body composition / user data
  characteristics, Consent, Current Time); recognition, Just Works pairing and pinned parameters
  are already there. Marked `// SPIKE:` where the spike must decide.
- Deployment - see open question 6.

Host requirements found by the spike: BlueZ with `Privacy = device` (otherwise bonded reconnects
fail), and `CAP_NET_ADMIN` so the connection parameters can be pinned (MGMT Load Connection
Parameters).

## Spike answers (BF 950, 2026-12-17)

Advertises continuously as `BF950` with 0x181D (so no advertisement trigger); pairing is LE Legacy
Just Works (no PIN); the consent code is 4 digits and Consent (`02 idx codeLE16` on 2A9F ->
`20 02 01`) is needed on every connection; readings are pushed as 2A9D/2A9C indications right after
Consent, carrying the original time stamp; Current Time must be written every session (the clock
drifts); 2A9C has no user/time and pairs with the preceding 2A9D; body water arrives in kg and basal
metabolism in kJ; no bone mass; bonded reconnects need `Privacy = device` and pinned connection
parameters, and a remove-bond-and-pair fallback always works.

Full report: `packages/shared/hardware/bf950-spike.md` on branch `chore/bf950-spike`.

## Open questions

1. Register New User with a board-chosen consent code, profile writes, delete, the slot limit
   (`SCALE_USER_SLOTS` 8 untested).
2. Bone mass and the vendor characteristics 0008-000A.
3. A reliable "new weighing" trigger (advertising service data / rate) that would replace the
   interval.
4. Whether the scale refuses a second bond (one central tested); whether a weighing taken during an
   open connection is stored or lost.
5. Battery via 0x180F on every connection (readable, not yet verified per session).
6. Deployment: `rpi` support for an ingress-less service vs. a host Compose file; host network,
   `NET_ADMIN`/`NET_RAW`, `bluetooth` group, `/var/run/dbus`, a state volume.
