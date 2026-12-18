/**
 * Where the installable apps of the origin live. Their scopes do not overlap: the board at
 * `/board/`, each widget app at `/w/<widgetId>/<instanceId>/`. Android attributes a page, a link and
 * a notification to the installed app whose scope contains it, so a URL meant for the board has to
 * sit under `BOARD_PATH` — `/` belongs to no app and opens in the browser.
 */
export const BOARD_PATH = '/board/'
