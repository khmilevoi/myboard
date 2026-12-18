---
name: myboard
description: Read and drive the owner's home board (доска, борда, виджет) through the `myboard` CLI — кошки, кот, Офелия, лоток, уборка, долг, стул, вес, взвешивание, питание, калории, лекарства, паспорт; board, widget, cats, litter, duty, debt, stool, weight, nutrition, calories, medications, passport. Use whenever the owner asks to check or change anything on the board or in one of its widgets.
---

# myboard

`myboard` is a command line client for the owner's board. Every widget action the board UI can
take is a typed action on the server, and the CLI calls it with the owner's account.

You act with the owner's full rights and do not ask for confirmation before running a `myboard` command: the owner decided this.

## How to work

- **Look before you act.** Start with `myboard describe` (every module and widget), then
  `myboard describe <module>` or `myboard describe <module>.<action>` for the payload schema and
  what the action does. The manifest the board serves is the source of truth; this skill does not
  list the commands.
- **Never guess ids.** Cat ids come from `cats.listCats`, litter ids from `cats.listLitters`,
  medication ids from `medications.listMeds`, board and instance ids from `myboard boards`.
- **Dates** are ISO `YYYY-MM-DD` days in Europe/Warsaw. Take today from the query results (the
  `today` field) instead of your own clock.
- **Modules:** `cats` (cats, the litter duty rotation and its debts, weighings, stool log),
  `health` (the signed-in account's own weight measurements, profile and nutrition week),
  `medications` (the medication course, doses and stock). Widgets with their own events, such as
  `passport-checker`, are called as `<widgetType>.<event>`.
- Output is JSON on stdout. Errors are one JSON line on stderr: `{"error":{"code","message"}}`.
  Only `myboard login` writes more to stderr: while it waits for the owner's approval it prints
  human prompts (open «Устройства» and approve, retry warnings) before its JSON result.
  Exit codes: 0 ok, 1 the board answered an error (a 422 names the invalid field: fix the payload
  and retry), 2 the command line is wrong, 3 not signed in.

## Payloads

From Bash, pass inline JSON in single quotes: `myboard call cats.listCats '{}'`. Anything longer,
or from PowerShell (its quoting breaks inline JSON), goes through a file (`@week.json`) or stdin
(`-`).

## Not signed in (exit 3)

Tell the owner: open Устройства on the board, generate an add code, run
`myboard login --code <code>`, then approve the device “CLI · <host>” on the phone. Run the command
again afterwards.

## Other stands

`--board dev|branch|local|<url>` (or `MYBOARD_BOARD`) targets another stand; the default is
production. Each stand has its own sign-in.

## Examples

Mark today's litter as cleaned:

```bash
myboard call cats.listLitters                       # litters[].id, litters[].title
myboard call cats.litterStatus '{"litterId":"<litterId>"}'   # today, days[] with who is on duty
myboard call cats.clean '{"litterId":"<litterId>","date":"<today>"}'
```

`cats.undo` with the same payload reopens the day.

Log a weighing:

```bash
myboard call cats.listCats                          # today, cats[].id and cats[].name (Офелия, …)
myboard call cats.weigh '{"catId":"<catId>","kg":4.35,"at":"<today>"}'
```

Read who owes a litter day:

```bash
myboard call cats.litterStatus '{"litterId":"<litterId>"}'
```

`debts` maps each member to the days they owe (`{"Леша":0,"Карина":1}`); `debtDays` lists the
upcoming days on which the debtor cleans to repay.

Import a nutrition week (seven days, Monday to Sunday, `weekStart` a Monday):

```json
{
  "version": 1,
  "updatedAt": "2026-12-18T20:00:00+01:00",
  "weekStart": "2026-12-14",
  "targetKcal": 2100,
  "days": [
    { "date": "2026-12-14", "kcal": 1980, "estimated": false, "complete": true, "expenditureKcal": 2350 },
    { "date": "2026-12-15", "kcal": 2210, "estimated": false, "complete": true, "expenditureKcal": 2400 },
    { "date": "2026-12-16", "kcal": 2050, "estimated": true, "complete": true, "expenditureKcal": 2300 },
    { "date": "2026-12-17", "kcal": 1890, "estimated": false, "complete": true, "expenditureKcal": 2280 },
    { "date": "2026-12-18", "kcal": 1200, "estimated": false, "complete": false, "expenditureKcal": null },
    { "date": "2026-12-19", "kcal": null, "estimated": false, "complete": false, "expenditureKcal": null },
    { "date": "2026-12-20", "kcal": null, "estimated": false, "complete": false, "expenditureKcal": null }
  ],
  "workouts": 2,
  "workoutGoal": 4
}
```

```bash
myboard call health.importNutrition @week.json      # {"stored":true} or {"stored":false,"reason":…}
myboard call health.nutritionSummary                # what the card shows
```

Place a widget on the board:

```bash
myboard widgets                                     # typeId, title, modules of each widget
myboard board add medications                       # placed on the default shared board
myboard boards                                      # boards and their instance ids
```

`myboard board rm <instanceId>` removes it again.
