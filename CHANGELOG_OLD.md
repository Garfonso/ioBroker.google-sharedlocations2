# Older Changes
## 0.4.0 (2026-07-03)
- (ioBroker-Bot) Adapter requires admin >= 7.8.23 now.
* (Garfonso) minor fixes and improvements.
* (Garfonso/Claude) added self heal if wrong chrome version is installed (e.g. after update of puppeteer).

## 0.3.6 (2026-04-25)
* (Garfonso) somehow the old improve cookie call does not work anymore (since switch to fetch). Don't see why. -> So we just run the browser once a day.
* (Garfonso) Login with browser no tries to clear cookies in browser, if normal login does not work.

## 0.3.5 (2026-04-22)
* (Garfonso) resize logo.

## 0.3.4 (2026-04-22)
* (Garfonso) replaced axios dependency. Tried to make login more robust.

## 0.3.3 (2026-02-17)
* (Garfonso) if deleting cookies, also delete cookies in Browser to force login with username & password.

## 0.3.2 (2026-02-09)
* (Garfonso) refresh with browser ignores cookies from adapter

[Older entries can be found in CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## 0.3.1 (2026-02-09)
* (Garfonso) improved logging during login.
* (Garfonso) handle situation where browser logs in with his cookie, so we only need to read the cookie.

## 0.3.0 (2026-02-09)
* (Garfonso) do not update states if no new position is available.
* (Garfonso) fixed: refresh via browser
* (Garfonso) added: force refresh via browser by setting "forceRefresh" state to true
* (Garfonso) changed: now store complete cookies array

## 0.2.0 (2026-02-03)
* (Garfonso) now using data directory to store chrome data
* (Garfonso) try to use existing cookie in browser to refresh cookie without login.

## 0.1.1 (2026-02-02)
* (Garfonso) improved recovery from login errors

## 0.1.0 (2026-02-02)
* (Garfonso) added: support for places
* (Garfonso) added: support for fences
* (Garfonso) try to prevent login as much as possible.

## 0.0.3 (2026-01-28)
* (Garfonso) prevent login if no username and password is set
* (Garfonso) fix tests

## 0.0.2 (2026-01-28)
* (Garfonso) store password encrypted
