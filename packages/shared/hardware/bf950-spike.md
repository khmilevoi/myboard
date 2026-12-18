# Beurer BF 950 on the Raspberry Pi — hardware spike

Date: 2026-12-17. Hardware: Raspberry Pi 5 Model B (Debian 13, kernel 6.18, BlueZ 5.82, onboard
Cypress Bluetooth 5.0 controller) and one Beurer BF 950 (hardware 115, firmware 1.0, software 2.0)
with one existing scale user. The spike used throwaway Python scripts over BlueZ D-Bus and `btmon`
traces on the board's production Pi. It did not exercise the gateway package or the board.

This document is the evidence behind `spike-assumptions.ts` next to it. Addresses
below are placeholders: `<scale>` is the scale's public address, `<pi>` the Pi's. Personal values
(initials, consent code, birth date, sex, height and every measurement) are synthetic placeholders
in the real wire format, not what the owner's scale returned.

## Verdicts

| Assumption | Verdict | Evidence |
| --- | --- | --- |
| Pairing needs a 6-digit PIN (`PAIRING_PIN_*`) | **Changed for BF 950**: no PIN. LE Legacy pairing, Just Works (scale IO capability NoInputNoOutput) | [Pairing](#pairing) |
| Consent code has 4 digits (`CONSENT_CODE_DIGITS`) | **Confirmed** | [Users](#users-on-the-scale) |
| Profile is height cm, birth date, sex (`ScaleProfileSchema`) | **Confirmed** for reading (UDS 2A8E, 2A85, 2A8C); writing not exercised | [Users](#users-on-the-scale) |
| 8 user slots (`SCALE_USER_SLOTS`) | **Not tested** | — |
| A 30 s scan finds the scale (`SCAN_DURATION_MS`) | **Confirmed**: the scale advertises all the time | [Discovery](#discovery) |
| Readings carry a user index and a time stamp | **Confirmed** for Weight Measurement; Body Composition carries neither | [Readings](#readings) |
| Metrics fit `METRIC_KINDS` / `METRIC_UNITS` | **Mostly**: body water arrives in kg, basal metabolism in kJ, bone mass is absent | [Readings](#readings) |
| A stored bond survives reconnects | **Only with two host-side fixes** | [Bonding](#bonding-root-cause-and-fixes) |

## Discovery

- Advertises continuously as connectable `ADV_IND` (also some `ADV_NONCONN_IND`), name `BF950`,
  appearance 0x0C80, service UUID 0x181D, service data `181D: 03`. Model rule for `scan.result`:
  name `BF950` plus UUID 0x181D.
- Because it advertises all the time, advertising alone does not reveal a fresh weighing.
- Device Information: manufacturer `Beurer GmbH`, model `BF950`, PnP ID `01 ffff 0000 0100`.

## GATT map

| Service | Characteristics (properties) |
| --- | --- |
| Device Information 0x180A | 2A23–2A2A, 2A50 (read) |
| Battery 0x180F | 2A19 (read) |
| Current Time 0x1805 | 2A2B (read, write, notify) |
| User Data 0x181C | 2A85 date of birth, 2A8C gender, 2A8E height (read, write); 2A99 database change increment (read, write, notify); 2A9A user index (read); 2A9F user control point (write, indicate) |
| Weight Scale 0x181D | 2A9E feature (read), 2A9D measurement (indicate) |
| Body Composition 0x181B | 2A9B feature (read), 2A9C measurement (indicate) |
| Vendor 0xFFFF | 0000 Scale Setting, 0001 User list, 0002 Initials, 0003 Target Weight, 0004 Activity Level, 000B Refer Weight/BF, 0005 Copy User Measurement List from MCU to BT-Module, 0006 Take Measurement, 0007 Take Guest Measurement, 0008–000A Beurer I/II/III, 000C Advanced user setting (names from the 2901 descriptors) |
| Vendor 0xFAA0 | FAA2 (write without response), FAA1 (read, notify) |

- Weight Scale Feature `0x000000B7`: time stamp, multiple users, BMI; weight resolution 0.01 kg,
  height resolution 0.01 m.
- Body Composition Feature `0x000031CF`: time stamp, multiple users, basal metabolism, muscle
  percentage, soft lean mass, body water mass, impedance; mass resolution 0.01 kg. No bone mass.
- Without encryption, User Data reads time out and vendor reads fail with ATT 0x0E.

## Pairing

- Pairing Response: IO capability NoInputNoOutput, `Bonding, No MITM, Legacy`, initiator key
  distribution `IdKey`, responder key distribution `EncKey IdKey`. Just Works, no passkey prompt;
  bonded in about 4–7 s.
- The scale shows a Bluetooth icon while connected.
- Consequence: any central in range can pair. Per-user data is still gated by the consent code.

## Users on the scale

- When a known person steps on, the display shows `Pin`, the user slot, the initials (`<initials>`, for
  example `AB`) and that user's 4-digit consent code. This is how an **existing** user (here created earlier,
  outside the board) is attached: the person reads the code off the display.
- UDS Consent `02 <index> <code LE16>` (for example user 1, code 1234 → `02 01 d2 04`; the real code is not recorded) is answered with the
  User Control Point indication `20 02 01` (response, Consent, success). It does not change the
  profile and is needed again on every connection before user data or readings flow.
- After Consent, user 1 read back its date of birth (`year LE16, month, day`, e.g. `c6 07 06 0f`
  = 1990-06-15), gender (`00` male / `01` female), height in cm (LE16, e.g. `b4 00` = 180 cm) and the
  database change increment (`03 00 00 00`). User index without Consent: `ff`.
- The vendor user list (0xFFFF/0001, write `00`) needs an encrypted link but no Consent: one
  notification per user, `00 idx i1 i2 i3 yearLE16 month day heightCm sex activity`, ended by `01`
  (`02`: no users). `i1..i3` are the initials ASCII, padded with spaces.
- Not exercised: Register New User with a code chosen by the board (`scaleUser.create`), Delete
  User, profile writes (`scaleUser.update`), the slot limit.

## Readings

- Weighing while a connection is already open delivers nothing, and neither do vendor writes
  `0005 ← 00` or `0006 ← 00` (the latter notifies `02`).
- Readings arrive **on connect, right after Consent**: enable indications → write Current Time →
  Consent → the scale sends the measurements it stored since the last sync. A weighing taken while
  no gateway was connected arrived later with its original time stamp.
- The scale clock had drifted to 2026-09-10 on 2026-12-17. Write Current Time (`2A2B`: year LE16,
  month, day, hours, minutes, seconds, ISO day of week, fractions256 = 0, adjust reason = 1) on
  every connection, before Consent.

Fixtures (2A9D then 2A9C, user 1, after the clock was set; values synthetic):

```text
2A9D 0e a4 38 ea 07 0c 11 0f 00 1f 01 e0 00 08 07
2A9C 98 03 d2 00 58 1b 90 01 f8 2a 40 1f f6 ff
```

| Field | Raw | Value |
| --- | --- | --- |
| 2A9D flags | `0e` | kg, time stamp, user ID, BMI + height present |
| weight | `a4 38` | 14500 × 0.005 = 72.50 kg |
| time stamp | `ea 07 0c 11 0f 00 1f` | 2026-12-17 15:00:31 (scale local time) |
| user | `01` | user 1 |
| BMI | `e0 00` | 22.4 |
| height | `08 07` | 1800 × 0.001 = 1.800 m |
| 2A9C flags | `98 03` | basal metabolism, muscle %, soft lean mass, body water mass, impedance; no time stamp, no user ID |
| body fat | `d2 00` | 21.0 % |
| basal metabolism | `58 1b` | 7000 kJ ≈ 1673 kcal |
| muscle | `90 01` | 40.0 % |
| soft lean mass | `f8 2a` | 11000 × 0.005 = 55.00 kg |
| body water mass | `40 1f` | 8000 × 0.005 = 40.00 kg ≈ 55.2 % of weight |
| impedance | `f6 ff` | treat as invalid |

2A9C has no user ID or time stamp: pair it with the 2A9D that precedes it. Mapping to the health
module: `body-water` must be converted from kg to % of the weight, `basal-metabolism` from kJ to
kcal; `bone-mass` is not in the SIG profile — if the scale computes it, it is in a vendor
characteristic (0008–000A are the candidates).

## Bonding: root cause and fixes

Out of the box a bonded reconnect never works: every attempt ends in `le-connection-abort-by-local`,
whether the scale is asleep, just woken, or just weighed on. Removing the bond and pairing again
always works. Two independent defects, both on the host side to fix:

1. **Connection parameters.** For a bonded device the kernel reuses stored connection parameters.
   bluetoothd reads the scale's Peripheral Preferred Connection Parameters (2A04:
   100–200 ms, latency 0, 10 s) and loads them. With them the scale never answers the CONNECT_IND:
   `LE Connection Complete` succeeds, then `LE Read Remote Used Features` fails after ~6 intervals
   with 0x3E "Connection Failed to be Established". Unbonded connects use the kernel default
   30–50 ms / 420 ms and work; 10–20 ms / 6 s, which the scale itself requests later through an
   L2CAP Connection Parameter Update, works too. **Fix:** pin the scale's parameters (MGMT Load
   Connection Parameters, or `[ConnectionParameters]` in
   `/var/lib/bluetooth/<pi>/<scale>/info` followed by a bluetoothd restart) to a working set such
   as 24/40/0/42 before connecting.
2. **Missing central identity.** The scale asks for the initiator's IdKey. Linux distributes its
   IRK and identity address only with privacy enabled, so the scale got none, kept no bond, and
   answered the next `LE Start Encryption` with `Encryption Change: PIN or Key Missing (0x06)`.
   **Fix:** `Privacy = device` in `/etc/bluetooth/main.conf`. Then the Pi sends Identity
   Information and Identity Address Information during pairing, and the bonded reconnect
   encrypts (`Enabled with AES-CCM`).

With both fixes: two bonded sessions in a row connected on the first attempt, encrypted, wrote the
time and got Consent `20 02 01`. Watch-outs seen once each: a pairing attempt with privacy on that
the scale terminated right after Pairing Random (the retry paired), and a bonded session the scale
dropped ~6 s in, right after bluetoothd applied the 2A04 parameters mid-session.

Fallback that always worked: bond-less sessions — remove the device, connect, pair, run the
session, disconnect.

## What the gateway needs

- Host: BlueZ with `Privacy = device`; the gateway needs CAP_NET_ADMIN (or root) to pin the
  scale's connection parameters.
- Session per wake: connect (retry a few times; first attempts may fail) → Just Works pair if not
  bonded → enable indications on 2A9D, 2A9C, 2A9F → write Current Time → Consent for every bound
  user → collect readings until quiet → disconnect. On a bonded-connect or encryption failure,
  remove the bond and pair again.
- Session trigger: still open. Advertising does not change visibly after a weighing; connecting
  on a timer is cheap (a session takes ~20 s), or the advertising service data / rate needs a
  closer look.
- Board/server: the `pin_required` → `pairing.pin` step never happens for BF 950; attaching an
  existing scale user means typing the code the scale displays.

## Open questions

- Register New User with a board-chosen consent code, profile writes, delete, slot limit.
- Bone mass and the vendor characteristics 0008–000A.
- A reliable "new weighing" trigger.
- Whether the scale ever refuses a second bond (only one central was tested).
