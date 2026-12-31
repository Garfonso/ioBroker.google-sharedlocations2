import type { GoogleSharedlocations2 } from '../main';
import puppeteer from 'puppeteer';
import type { Browser, Page, CookieData, CookiePriority, CookieSameSite } from 'puppeteer';
import { access, mkdir, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { isLoginPage } from './loginPage';
import { RemoteControl } from './RemoteControl';

const execFileAsync = promisify(execFile);

/** File name of the login screenshot inside the instance file storage. */
const LOGIN_SCREENSHOT_FILE = 'login/current.png';
/** Fallback for how long to keep the browser open while the user confirms a Google challenge, if not configured. */
const DEFAULT_CHALLENGE_TIMEOUT_SECONDS = 120;
/** Minimum for the same, if the user started the login in the settings and is about to operate the browser. */
const INTERACTIVE_TIMEOUT_SECONDS = 300;
/** Fallback remote debugging port, if remote debugging is enabled but no port is configured. */
const DEFAULT_REMOTE_DEBUGGING_PORT = 9222;
/**
 * Cookies a logged in Google session always has. Only checking the length of the cookie string accepted the
 * few cookies google.com sets for anonymous visitors, so a failed login could overwrite a working store.
 * Kept deliberately short: a name that is missing although the session works would make the adapter throw
 * away usable cookies. More names can be added if they turn out to be always present.
 */
const REQUIRED_COOKIE_NAMES = ['SID'];
/** Where a Chromium of the system usually is. Used on 32-bit ARM, because there is no Chrome to download for it. */
const SYSTEM_CHROMIUM_PATHS = ['/usr/bin/chromium', '/usr/bin/chromium-browser'];
/** The visible password field. Google also puts a hidden one into other pages of the login. */
const PASSWORD_INPUT = 'input[type="password"]:not([aria-hidden="true"])';
/** How long to wait for the password field after a page change, before looking for another way to get there. */
const PASSWORD_PAGE_TIMEOUT = 10000;
/** Button that leads to the list of login methods. The login is opened in German, English is just in case. */
const ANOTHER_WAY_TEXT = /ander(e|en|er) (option|methode|möglichkeit|weg)|weitere optionen|try another way|more ways/i;
/** Entry for the password in that list. Must not match "forgot password". */
const USE_PASSWORD_TEXT =
    /passwort (eingeben|verwenden)|(gib|geben sie) (dein|ihr) passwort|(enter|use) your password/i;
/** Wait time before asking again, if new cookies got an answer without locations (see takeCookiesFromPage). */
const EMPTY_RESPONSE_RETRY_DELAY = 5000;
/**
 * How many logins with the password may fail in a row before the adapter stops entering it on its own. Every
 * further attempt can cause another confirmation prompt on the phone or get the account blocked. The refresh
 * with the browser needs no password and is still tried after that.
 */
const MAX_FAILED_PASSWORD_LOGINS = 4;

/**
 * Tells "we have no internet" apart from a real problem with the login or the cookies. puppeteer reports it
 * as net::ERR_*, fetch throws "fetch failed" and carries the actual reason, for example EAI_AGAIN, in its
 * cause chain. Such an error says nothing about our cookies, so it must not trigger a login.
 *
 * @param e - the error to classify
 * @returns true if the error means the network or DNS was unavailable
 */
function isNetworkError(e: unknown): boolean {
    let text = '';
    let current: unknown = e;
    for (let depth = 0; current instanceof Error && depth < 5; depth++) {
        text += ` ${current.message} ${(current as { code?: string }).code ?? ''}`;
        current = (current as { cause?: unknown }).cause;
    }
    return /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION_|ERR_ADDRESS_UNREACHABLE|ERR_PROXY_CONNECTION_FAILED|ERR_TIMED_OUT|fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH/i.test(
        text,
    );
}

/**
 * Find the system library Chrome could not load in the error of a failed start.
 *
 * @param message - error message of puppeteer, contains the output of Chrome
 * @returns name of the library or undefined if the start failed for another reason
 */
export function findMissingLibrary(message: string): string | undefined {
    return /error while loading shared libraries: ([^\s:]+)/.exec(message)?.[1];
}

/**
 * Helper class to manage Google cookies.
 */
export class Cookie {
    cookies: CookieData[] = [];
    username?: string;
    password?: string;
    adapter: GoogleSharedlocations2;
    log;
    private browser: Browser | null = null;
    /** Lets the user operate the browser while the login waits for a confirmation. */
    readonly remote = new RemoteControl();
    private browserInstallTried = false;
    /** Set on unload, so nothing starts a browser or keeps waiting for the user anymore. */
    private stopped = false;
    /** There might be a screenshot and page text to remove. True at the start, they can be from an earlier run. */
    private browserStatePublished = true;
    /** Logins in a row where the password was entered, but that did not lead to working cookies. */
    private failedPasswordLogins = 0;
    /** The last login failed after the password, so the next one starts without the cookies of the browser. */
    private clearBrowserBeforeLogin = false;
    /** true if the last request failed because the network was unavailable, so not because of the cookies. */
    lastRequestFailedDueToNetwork = false;
    /**
     * true if the last request reached Google, but did not bring any usable locations back, either because the
     * list was empty or because the status code was not ok. That usually means we are not logged in, but Google
     * also answers with an empty list now and then while the cookies are perfectly fine, so the caller has to
     * see a few of those in a row before acting on it.
     */
    lastRequestReturnedNoLocations = false;
    dataDir: string;

    /**
     * Construct cookie helper
     *
     * @param adapter - adapter instance
     * @param dataDir - data directory of the instance to store browser data to.
     */
    constructor(adapter: GoogleSharedlocations2, dataDir: string) {
        this.username = '';
        this.password = '';
        this.adapter = adapter;
        this.log = adapter.log;
        this.dataDir = dataDir;
    }

    /**
     * Initialize the cookie helper by loading the cookie from state.
     */
    async init(): Promise<void> {
        this.username = this.adapter.config.googleUsername;
        this.password = this.adapter.config.googlePassword;
        this.log = this.adapter.log; // does not exist during construction...
        try {
            //ensure data dir exists
            await mkdir(this.dataDir, { recursive: true }); //recursive true should prevent error if already exists.
            const state = await this.adapter.getStateAsync('info.cookieStore');
            const stringState = await this.adapter.getStateAsync('info.currentCookies');
            if (state && state.val && typeof state.val === 'string') {
                try {
                    this.cookies = JSON.parse(state.val);
                    this.log?.debug(`Loaded ${this.cookies.length} cookies from state.`);
                    if (this.isValid()) {
                        return;
                    }
                } catch (e) {
                    this.log?.error(
                        `Error parsing cookies from state: ${(e as Error).message}, using string as cookie.`,
                    );
                }
            }

            if (stringState && stringState.val && typeof stringState.val === 'string') {
                this.log?.debug('Loaded cookie string from state, trying to convert to new format.');
                this.readCookieFromString(stringState.val);
                if (this.isValid()) {
                    return;
                }
            }

            this.log?.debug('No cookie found in states, trying to log in to get new one.');
            await this.loginToGetNewCookies();
        } catch (err: any) {
            this.log?.error(`Error loading cookie from state: ${err}`);
        }
    }

    /**
     * Store the current cookie in an iobroker state.
     */
    async storeCookie(): Promise<void> {
        try {
            await this.adapter.setState('info.cookieStore', JSON.stringify(this.cookies), true);
            await this.adapter.setState(
                'info.currentCookies',
                this.cookies.map(c => `${c.name}=${c.value}`).join('; '),
                true,
            );
        } catch (err: any) {
            this.log?.error(`Error storing cookie: ${err}`);
        }
    }

    /**
     * Read cookie from a string in the format "name=value; name2=value2" and store it in the cookies array.
     *
     * @param cookieString - cookie string to read from
     */
    readCookieFromString(cookieString: string): void {
        this.cookies = cookieString
            .split(';')
            .map(pair => {
                const parts = pair.trim().split('=');
                return parts.length >= 2
                    ? {
                          name: parts[0].trim(),
                          value: parts.slice(1).join('=').trim(),
                          domain: '.google.com',
                          path: '/',
                          secure: true,
                      }
                    : null;
            })
            .filter(c => c !== null);
        this.log.debug(`Converted cookie string to ${this.cookies.length} cookies.`);
    }

    /**
     * Augment the current cookie with data from the 'set-cookie' header.
     *
     * @param headersObj - HTTP headers of response
     */
    async augmentCookieFromHeader(headersObj: Headers): Promise<void> {
        const headers = headersObj.getSetCookie();
        if (headers.length > 0) {
            this.log?.debug('New header received.');
            const oldLength = this.cookies.length;

            //split old cookie and new cookie. Update single values.
            for (const header of headers) {
                //console.log('Processing header cookie:', header);
                const keyValues = header.split('; ');
                const firstCookie = keyValues.shift();
                if (firstCookie === undefined) {
                    this.log.debug(`Invalid cookie header: ${header}`);
                    continue;
                }
                const [name, value] = firstCookie.split('='); // first part is cookie, rest are attributes like path, secure etc.
                const cookie = {
                    name: name.trim(),
                    value: value.trim(),
                    domain: '.google.com',
                } as CookieData;
                for (const kv of keyValues) {
                    const [k, v] = kv.split('=');
                    switch (k.toLowerCase()) {
                        case 'domain':
                            cookie.domain = v ? v.trim() : '.google.com';
                            break;
                        case 'path':
                            cookie.path = v ? v.trim() : '/';
                            break;
                        case 'secure':
                            cookie.secure = true;
                            break;
                        case 'httponly':
                            cookie.httpOnly = true;
                            break;
                        case 'samesite':
                            cookie.sameSite = v ? (v.trim() as CookieSameSite) : 'Lax';
                            break;
                        case 'expires':
                            cookie.expires = new Date(v).getTime() / 1000; //puppeteer expects expires in seconds, not milliseconds
                            break;
                        case 'priority':
                            cookie.priority = v ? (v.trim() as CookiePriority) : 'Medium';
                            break;
                        default:
                            this.log.debug(`Unknown cookie attribute: ${k}=${v}`);
                    }
                }
                const cIndex = this.cookies.findIndex(c => c.name === name);
                if (cIndex < 0) {
                    this.log.debug(`Adding new cookie from header: ${cookie.name}`);
                    this.cookies.push(cookie); //add
                } else {
                    this.log.debug(`Updating cookie from header: ${cookie.name}`);
                    this.cookies[cIndex] = cookie; //update
                }
            }

            // seems puppeteer sets expires to -1 if not present.
            this.cookies
                .filter(c => c.expires && c.expires > 0 && c.expires < Date.now() / 1000)
                .forEach(c =>
                    this.log.debug(
                        `Cookie ${c.name} expired at ${new Date(c.expires! * 1000).toISOString()} - ${c.expires}`,
                    ),
                );
            this.cookies = this.cookies.filter(c => !c.expires || c.expires < 0 || c.expires > Date.now() / 1000); //remove expired cookies

            this.log?.debug(`Cookie updated. Length: ${oldLength} -> ${this.cookies.length}`);
            return this.storeCookie();
        }
    }

    /**
     * Improve the current cookie by making a request to Google My Account page.
     */
    async improveCookie(): Promise<boolean> {
        const url = 'https://myaccount.google.com/?hl=en';
        const options = {
            headers: {
                Cookie: this.cookies.map(c => `${c.name}=${c.value}`).join('; '),
            },
            method: 'get',
        };

        try {
            this.log.debug('Trying to improve cookie.');
            const response = await fetch(url, options);

            if (response.status !== 200) {
                this.log?.error(`Failed improving cookie: ${response.status} - ${response.statusText}`);
                //response body can be a whole Google account page, so only log a truncated version on debug.
                this.log?.debug(`Response body was: ${(await response.text()).slice(0, 500)}`);
                return false;
            }
            await this.augmentCookieFromHeader(response.headers);
            return true;
        } catch (err) {
            this.log?.error(`Connection to google maps failed: ${(err as Error).message}`);
            return false;
        }
    }

    /**
     * Start a puppeteer browser instance and return a new page. Sets up user agent and hides automation flag.
     *
     * @returns puppeteer page or undefined if browser could not be started
     */
    private async startBrowser(): Promise<Page | undefined> {
        if (this.stopped) {
            return;
        }
        if (this.browser) {
            this.log.info('Seems we are already trying to log in. Aborting new login attempt.');
            return;
        }
        this.log.debug('Starting browser.');
        const args = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled'];
        if (this.adapter.config.remoteDebugging) {
            const port = this.adapter.config.remoteDebuggingPort || DEFAULT_REMOTE_DEBUGGING_PORT;
            //no --remote-debugging-address on purpose: Chrome then only listens on localhost. Whoever reaches
            //this port can control the browser and read the Google session, so it has to be tunneled (ssh -L).
            args.push(`--remote-debugging-port=${port}`);
            this.log.info(
                `Remote debugging enabled on localhost:${port}. Forward the port to your PC, for example ` +
                    `"ssh -L ${port}:localhost:${port} user@iobroker-host", then open http://localhost:${port} in Chrome.`,
            );
        }
        const executablePath = await this.findChromePath();
        try {
            this.browser = await puppeteer.launch({
                executablePath,
                headless: true,
                args,
                ignoreDefaultArgs: ['--enable-automation'], //h// ide automation flag, did not help.
                userDataDir: this.dataDir,
            });
            if (this.stopped) {
                //the adapter was stopped while Chrome was starting, so nobody else would close it anymore
                await this.cleanUp();
                return;
            }
            this.log.debug('browser started, opening new page.');
            const page = await this.browser.newPage();
            //hide puppeteer automation flag
            await page.evaluateOnNewDocument(() => {
                Object.defineProperty(navigator, 'webdriver', { get: () => false });
            });
            await this.hidePasskeySupport(page);
            //derive the spoofed user agent from the Chrome we actually run, a version mismatch between the
            //user agent and the real browser is an obvious bot detection signal. Also keeps working after
            //puppeteer upgrades that bring a new Chrome.
            const majorVersion = (await this.browser.version()).match(/Chrome\/(\d+)/)?.[1];
            if (!majorVersion) {
                this.log.debug('Could not determine Chrome version, using the user agent Chrome reports itself.');
            } else {
                await page.setUserAgent({
                    userAgent:
                        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
                        `Chrome/${majorVersion}.0.0.0 Safari/537.36`,
                });
            }

            return page;
        } catch (e) {
            // Browser could not be started (e.g. Chrome binary or system libs missing). Do not crash the adapter,
            // just skip the browser based cookie refresh and keep polling with the existing cookies.
            if (this.stopped) {
                await this.cleanUp();
                return;
            }
            const message = (e as Error).message;
            this.log.error(`Could not launch browser: ${message}`);
            const missingLibrary = findMissingLibrary(message);
            if (missingLibrary) {
                this.log.error(
                    `Chrome is installed, but the system library ${missingLibrary} it needs is missing. This is typical ` +
                        `for Docker containers and minimal systems. Install the missing libraries with the package ` +
                        `manager of the system, see https://pptr.dev/troubleshooting for a list.`,
                );
            }
            try {
                await this.browser?.close();
            } catch {
                /* ignore */
            }
            this.browser = null;
            // The Chrome binary is missing (typically after a puppeteer upgrade that needs a newer Chrome).
            // Try to download the matching Chrome once and retry, so the adapter self-heals without manual steps.
            if (/Could not find Chrome/i.test(message) && process.arch === 'arm') {
                this.log.error(
                    'There is no Chrome to download for 32-bit ARM. Install Chromium with the package manager of the ' +
                        'system and, if it is not found automatically, enter its path in the adapter settings.',
                );
            } else if (/Could not find Chrome/i.test(message) && !this.browserInstallTried) {
                this.browserInstallTried = true;
                if (await this.installBrowser()) {
                    return this.startBrowser();
                }
            }
            return undefined;
        }
    }

    /**
     * Make the browser look like one without support for passkeys. The passkey of the user is on another device,
     * so it can never be used here. And while a page waits for a passkey, the invisible Chrome ignores all
     * clicks, so there would be no way to choose another login method either.
     *
     * @param page - puppeteer page, before anything is loaded
     */
    private async hidePasskeySupport(page: Page): Promise<void> {
        await page.evaluateOnNewDocument(() => {
            //runs in the browser, typed locally because the adapter is compiled without the DOM library.
            const win = globalThis as any;
            delete win.PublicKeyCredential;
            //in case the page asks for a passkey anyway, answer at once instead of waiting forever
            const container = win.CredentialsContainer?.prototype;
            for (const method of ['get', 'create']) {
                const original = container?.[method];
                if (original) {
                    container[method] = function (options?: { publicKey?: unknown }) {
                        return options?.publicKey
                            ? Promise.reject(new win.DOMException('Not supported', 'NotSupportedError') as Error)
                            : original.call(this, options);
                    };
                }
            }
        });
    }

    /**
     * Click the first visible button, link or list entry with a matching text.
     *
     * @param page - puppeteer page
     * @param pattern - text to look for
     * @returns true if there was something to click
     */
    private async clickByText(page: Page, pattern: RegExp): Promise<boolean> {
        return page.evaluate(
            (source, flags) => {
                //only the function text gets into the browser, so everything it needs has to be a parameter
                const regex = new RegExp(source, flags);
                const elements: any[] = Array.from(
                    (globalThis as any).document.querySelectorAll('button, a, [role="button"], [role="link"], li'),
                );
                const matches = elements.filter(e => e.offsetParent !== null && regex.test(e.innerText || ''));
                //a list entry can contain the real button, so take the innermost element
                const element = matches.find(e => !matches.some(other => other !== e && e.contains(other)));
                element?.click();
                return !!element;
            },
            pattern.source,
            pattern.flags,
        );
    }

    /**
     * Wait for the password field. If Google prefers another login method, choose the password instead.
     *
     * @param page - puppeteer page, after the username was entered
     * @returns true if the password can be entered now
     */
    private async openPasswordPage(page: Page): Promise<boolean> {
        const waitForField = (): Promise<boolean> =>
            page.waitForSelector(PASSWORD_INPUT, { visible: true, timeout: PASSWORD_PAGE_TIMEOUT }).then(
                () => true,
                e => {
                    this.log.debug(`No password field: ${(e as Error).message}`);
                    return false;
                },
            );

        if (await waitForField()) {
            return true;
        }
        if (this.stopped || !isLoginPage(page.url())) {
            return false;
        }
        this.log.debug('Google does not ask for the password, trying to choose it as login method.');
        if (await this.clickByText(page, ANOTHER_WAY_TEXT)) {
            await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), 3000));
        }
        //the list of methods can also be shown right away
        if (!(await this.clickByText(page, USE_PASSWORD_TEXT))) {
            this.log.debug('The password is not offered as login method.');
        }
        return waitForField();
    }

    /**
     * Decide which Chrome to start: the one from the settings or, on 32-bit ARM, a Chromium of the system.
     *
     * @returns path to Chrome or undefined to use the one puppeteer downloaded
     */
    private async findChromePath(): Promise<string | undefined> {
        const configured = this.adapter.config.chromePath?.trim();
        if (configured) {
            try {
                await access(configured);
                return configured;
            } catch {
                this.log.error(
                    `Chrome "${configured}" from the adapter settings does not exist, using the one of the adapter instead.`,
                );
                return undefined;
            }
        }
        if (process.arch === 'arm') {
            for (const candidate of SYSTEM_CHROMIUM_PATHS) {
                try {
                    await access(candidate);
                    return candidate;
                } catch {
                    /* not installed there */
                }
            }
        }
        return undefined;
    }

    /**
     * Download the Chrome build that the installed puppeteer version expects, using puppeteer's own CLI so the
     * version always matches. Used as a self-heal when launching the browser failed because Chrome is missing.
     *
     * @returns true if the install command finished without error
     */
    private async installBrowser(): Promise<boolean> {
        try {
            this.log.info('Chrome is missing, trying to download the matching version. This can take a while...');
            // Resolve puppeteer's CLI from the installed package so the downloaded Chrome matches this puppeteer version.
            const pkgPath = require.resolve('puppeteer/package.json');
            const bin = JSON.parse(await readFile(pkgPath, 'utf8')).bin;
            const binRel = typeof bin === 'string' ? bin : bin.puppeteer;
            const cliPath = path.join(path.dirname(pkgPath), binRel);
            const { stdout } = await execFileAsync(process.execPath, [cliPath, 'browsers', 'install', 'chrome']);
            this.log.info(`Chrome download finished: ${stdout.trim()}`);
            return true;
        } catch (e) {
            this.log.error(`Could not download Chrome: ${(e as Error).message}`);
            return false;
        }
    }

    /**
     * Publish what the (invisible) browser currently shows: a screenshot in the instance file storage and the
     * visible page text in a state. Google challenges like "choose the number shown" only appear inside the
     * headless browser, so this is the only way for the user to see which number to confirm on the phone.
     *
     * @param page - puppeteer page to capture
     * @param reason - short description why the capture was made, stored together with the page text
     */
    private async captureBrowserState(page: Page, reason: string): Promise<void> {
        this.browserStatePublished = true;
        try {
            const screenshot = Buffer.from(await page.screenshot({ type: 'png' }));
            await this.adapter.writeFileAsync(this.adapter.namespace, LOGIN_SCREENSHOT_FILE, screenshot);
            await this.adapter.setState(
                'info.loginScreenshot',
                `/files/${this.adapter.namespace}/${LOGIN_SCREENSHOT_FILE}?ts=${Date.now()}`,
                true,
            );
        } catch (e) {
            this.log.warn(`Could not store login screenshot: ${(e as Error).message}`);
        }
        try {
            //the callback runs in the browser, so document exists there. Typed locally, because the adapter
            //is compiled without the DOM library.
            const text = await page.evaluate(
                () => (globalThis as { document?: { body?: { innerText?: string } } }).document?.body?.innerText || '',
            );
            await this.adapter.setState(
                'info.loginPageText',
                `${reason}\n${page.url()}\n\n${text.trim().slice(0, 2000)}`,
                true,
            );
        } catch (e) {
            this.log.warn(`Could not read login page text: ${(e as Error).message}`);
        }
    }

    /**
     * Clear the published browser state as soon as the cookies work, so an old challenge (and the account data
     * visible on it) does not stay around in the states and the file storage. After a failed login it is kept,
     * because it shows what went wrong.
     */
    private async clearBrowserState(): Promise<void> {
        if (!this.browserStatePublished) {
            return;
        }
        this.browserStatePublished = false;
        try {
            await this.adapter.delFileAsync(this.adapter.namespace, LOGIN_SCREENSHOT_FILE);
        } catch (e) {
            //usually there just is no screenshot
            this.log.debug(`No login screenshot deleted: ${(e as Error).message}`);
        }
        try {
            await this.adapter.setState('info.loginPageText', '', true);
            await this.adapter.setState('info.loginScreenshot', '', true);
        } catch (e) {
            this.log.debug(`Could not clear login states: ${(e as Error).message}`);
        }
    }

    /**
     * Google sometimes wants an extra confirmation after the password (2FA, "is this you?", "choose the number
     * shown on your device"). Keep the browser open and publish what it shows, so the user can answer on the
     * phone instead of the login just timing out.
     *
     * @param page - puppeteer page that is still on the Google login
     * @param timeoutSeconds - how long to wait for the user to confirm
     * @returns true if the browser left accounts.google.com, i.e. the challenge was answered
     */
    private async waitForLoginChallenge(page: Page, timeoutSeconds: number, byHand: boolean): Promise<boolean> {
        this.remote.begin(page, timeoutSeconds);
        try {
            return await this.waitForUser(page, timeoutSeconds, byHand);
        } finally {
            this.remote.end();
        }
    }

    private async waitForUser(page: Page, timeoutSeconds: number, byHand: boolean): Promise<boolean> {
        if (byHand) {
            this.log.info(
                `Waiting for the user to log in by hand in the login settings of the instance. ` +
                    `The login ends after ${timeoutSeconds}s without any input.`,
            );
        } else {
            this.log.warn(
                `Google wants an additional confirmation. The number to choose on your phone is in state ` +
                    `info.loginPageText, a screenshot of the browser in /files/${this.adapter.namespace}/${LOGIN_SCREENSHOT_FILE}. ` +
                    `You can also operate the browser in the login settings of the instance. ` +
                    `Waiting up to ${timeoutSeconds}s for the confirmation.`,
            );
        }
        let nextCapture = 0;
        while (!this.remote.isExpired() && !this.stopped) {
            if (!isLoginPage(page.url())) {
                this.log.info(`${byHand ? 'The user logged in' : 'Confirmation accepted'}, continuing login.`);
                return true;
            }
            //refresh screenshot and text every 15s, the shown challenge can change while we wait
            if (Date.now() >= nextCapture) {
                nextCapture = Date.now() + 15000;
                await this.captureBrowserState(
                    page,
                    byHand ? 'Waiting for the user to log in' : 'Google wants an additional confirmation',
                );
            }
            await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), 1000));
        }
        if (this.stopped) {
            return false;
        }
        this.log.warn(
            `${byHand ? 'The user did not log in' : 'Google confirmation was not answered'} in time, giving up this login attempt.`,
        );
        return !isLoginPage(page.url());
    }

    /**
     * Request location Data from Google Maps
     *
     * @returns Array of location data or undefined if request failed
     */
    async sendRequest(): Promise<Array<any> | undefined> {
        //clear before the early return below, otherwise the caller would still see the reason of the last call
        this.lastRequestFailedDueToNetwork = false;
        this.lastRequestReturnedNoLocations = false;
        if (!this.isValid()) {
            this.log.error('Cannot send request, no cookies available!');
            return;
        }

        //send request with current cookies
        //see https://github.com/costastf/locationsharinglib/blob/master/locationsharinglib/locationsharinglib.py#L105 for info on parameters
        this.log.debug('Sending request with current cookies');
        const url =
            'https://www.google.com/maps/rpc/locationsharing/read?authuser=2&hl=en&gl=us&pb=!1m7!8m6!1m3!1i14!2i8413!3i5385!2i6!3x4095!2m3!1e0!2sm!3i407105169!3m7!2sen!5e1105!12m4!1e68!2m2!1sset!2sRoadmap!4e1!5m4!1e4!8m2!1e0!1e1!6m9!1e12!2i2!26m1!4b1!30m1!1f1.3953487873077393!39b1!44e1!50e0!23i4111425';
        const options = {
            method: 'GET',
            headers: {
                Cookie: this.cookies.map(c => `${c.name}=${c.value}`).join('; '),
            },
            /*params: {
                authuser: 2,
                hl: 'en',
                gl: 'us',
                //pb is place on map. Is irrelevant, set to google head quarters here.
                pb: '!1m7!8m6!1m3!1i14!2i8413!3i5385!2i6!3x4095!2m3!1e0!2sm!3i407105169!3m7!2sen!5e1105!12m4!1e68!2m2!1sset!2sRoadmap!4e1!5m4!1e4!8m2!1e0!1e1!6m9!1e12!2i2!26m1!4b1!30m1!1f1.3953487873077393!39b1!44e1!50e0!23i4111425',
            },*/
        };
        try {
            const response = await fetch(url, options);
            this.log.debug(`Request successful, response code: ${response.status}`);
            if (response.ok) {
                const dataBuffer = await response.text();
                const data = dataBuffer.split('\n').slice(1).join('\n');
                const locationData = JSON.parse(data);
                const locations = locationData[0];
                if (locations && locations.length > 0) {
                    this.allowPasswordLogin();
                    await this.clearBrowserState();
                    await this.augmentCookieFromHeader(response.headers);
                    return locations;
                }
            }
            //Google answered, it just did not send any locations. Most of the time that means the cookies are
            //not accepted anymore, but a single empty list also happens while everything is fine, so this is
            //only reported and the caller decides when enough of them in a row justify a new login.
            this.lastRequestReturnedNoLocations = true;
            this.log.info('No shared locations found in the response, probably not logged in.');
        } catch (e) {
            if (isNetworkError(e)) {
                //google was not reachable. Says nothing about our cookies, so do not trigger a login.
                this.lastRequestFailedDueToNetwork = true;
                this.log.info(`Could not reach Google (${(e as Error).message}), trying again on the next poll.`);
            } else {
                this.log.error(`Error during request: ${(e as Error).message}`);
            }
        }
    }

    /**
     * Read the cookies from the given page and store them in the states, but only if Google really returns
     * locations for them. Otherwise the previous cookies are kept, they might still work.
     * Closing the browser is up to the caller, use cleanUp() for that.
     *
     * @param page - puppeteer page
     * @returns true if the new cookies work and were stored
     */
    private async takeCookiesFromPage(page: Page): Promise<boolean> {
        //using deprecated function, but browser.cookies just does not work...???
        const cookies = await page.cookies();
        const browserCookies = await this.browser!.cookies();
        this.log.debug(`Got ${cookies.length} cookies from page, ${browserCookies.length} from browser.cookies().`);

        const previousCookies = this.cookies;
        const newCookies = cookies.filter(c => c.domain.includes('google')); //only keep google cookies, maybe some other cookies are set during login which we do not want to store.
        this.cookies = newCookies;
        if (!this.isValid()) {
            this.log.warn('Cookie string seems too short, login probably failed!');
            this.cookies = previousCookies;
            return false;
        }

        let results = await this.sendRequest();
        if (!results && this.lastRequestReturnedNoLocations) {
            //Google returns an empty list now and then although the cookies work (issue #70), so ask once more
            //before throwing away the result of a login.
            this.log.debug('No locations for the new cookies, asking once more.');
            await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), EMPTY_RESPONSE_RETRY_DELAY));
            results = await this.sendRequest();
        }
        if (!results) {
            this.log.info('The new cookies do not return any locations, keeping the previous ones.');
            //the user might have set a cookie by hand in the meantime, do not overwrite that.
            if (this.cookies === newCookies) {
                this.cookies = previousCookies;
            }
            return false;
        }

        this.log.info(`Obtained ${this.cookies.length} working cookies from the browser.`);
        await this.storeCookie();
        return true;
    }

    /**
     * Refresh the current cookie by using puppeteer to load Google Maps with existing cookie.
     *
     * @param withCookies - if true, will try to set existing cookies in browser before loading page, default is false. This can help if cookies are still valid but not complete enough to work without browser session.
     * @returns true if refresh was successful
     */
    async refreshCookieWithBrowser(withCookies: boolean = false): Promise<boolean> {
        if (this.browser) {
            this.log.info('Seems we are already trying to log in. Aborting new login attempt.');
            return false;
        }

        this.log.debug('Trying to refresh cookie by loading Google Maps with existing cookie in Browser.');
        const page = await this.startBrowser();
        if (!page) {
            this.log.error('Could not start browser for cookie refresh.');
            await this.cleanUp();
            return false;
        }

        if (withCookies) {
            const cookieArray = [...this.cookies];
            // Legacy: this retry comes from a time when we stored broken cookies, so setCookie could fail and
            // dropping the last cookie and trying again was a way to get rid of the bad one. That bug is fixed,
            // so setCookie should succeed on the first run and the loop should break immediately. Kept for
            // backward compatibility with cookies that were stored by an older version. If the error below ever
            // shows up in a log again, something is wrong with our stored cookies and this needs a real look.
            while (cookieArray.length > 0) {
                try {
                    //await page.setCookie(...cookieArray);
                    await this.browser!.setCookie(...cookieArray);
                    break;
                } catch (e) {
                    this.log.error(`Error setting cookies in browser: ${(e as Error).message}, trying again...`);
                    const cookie = cookieArray.pop(); //remove last cookie and try again, maybe some cookies are not valid for puppeteer or something.
                    this.log.debug(`Removed cookie: ${cookie?.name}`);
                }
            }
        }

        try {
            this.log.debug('Loading Google login page to refresh cookie.');
            await page.goto(
                'https://accounts.google.com/ServiceLogin?hl=de&continue=https://www.google.com/maps&gae=cb-eomtm',
                { waitUntil: 'networkidle2', timeout: 60000 },
            );
            this.log.debug(
                'Waiting for page to load, currently waiting fixed 5 seconds, because network never gets idle for maps',
            );
            await new Promise(r => this.adapter.setTimeout(() => r(undefined), 5000));
            if (!isLoginPage(page.url())) {
                this.log.debug('Browser logged in, refreshing cookie.');
                if (await this.takeCookiesFromPage(page)) {
                    await this.cleanUp();
                    return true;
                }
            }
        } catch (e) {
            if (this.stopped) {
                this.log.debug('Cookie refresh aborted, because the adapter stops.');
            } else if (isNetworkError(e)) {
                this.log.info(`Could not reach Google (${(e as Error).message}), skipping the cookie refresh.`);
            } else {
                this.log.error(
                    `Error during cookie refresh: ${(e as Error).message}, ${e instanceof Error ? e.stack : ''}`,
                );
            }
        }
        await this.cleanUp();
        return false;
    }

    /**
     * Enter username and password on the login page.
     *
     * @param page - puppeteer page with the Google login
     * @param username - username to enter
     * @param password - password to enter
     * @param logDebug - logs and remembers the current step
     */
    private async enterCredentials(
        page: Page,
        username: string,
        password: string,
        logDebug: (msg: string) => void,
    ): Promise<void> {
        let accountChosen = false;
        try {
            logDebug('Trying to click on username, if user was logged in before.');
            const userElement = await page.$(`[data-email="${username.replace(/["\\]/g, '\\$&')}"]`);
            if (userElement) {
                await userElement.click();
                accountChosen = true;
            }
        } catch (e: any) {
            logDebug(`Could not click on the known user (${e}).`);
        }
        if (!accountChosen) {
            logDebug('No user element found, filling in username.');
            await page.locator('#identifierId').fill(username);
            //only this page has a next button, choosing a known account leads directly to the password.
            logDebug('clicking user next button.');
            await page.locator('#identifierNext').click();
        }
        //waiting for #password fails in headles.. :-(
        logDebug('waiting for network idle before filling password');
        try {
            await page.waitForNetworkIdle({ idleTime: 2000 });
        } catch (e) {
            //not fatal, filling in the password waits for the input field anyway
            this.log.debug(`Network did not get idle: ${(e as Error).message}`);
        }

        logDebug('looking for the password field.');
        if (await this.openPasswordPage(page)) {
            logDebug('filling in password.');
            await page.locator(PASSWORD_INPUT).fill(password);
            logDebug('clicking password next button.');
            this.failedPasswordLogins += 1; //reset as soon as the cookies work
            await page.locator('#passwordNext').click();
            //await page.waitForNetworkIdle({ idleTime: 2000 }); -> does never happen in headless.. :-/
            logDebug(
                'waiting for page to load after password, currently waiting fixed 3 seconds, because network never gets idle?',
            );
            await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), 3000));
        } else if (isLoginPage(page.url())) {
            //Without a password field all we can do is to show the user what Google wants. That can be a
            //confirmation on the phone, so it counts as a login attempt like entering the password.
            this.failedPasswordLogins += 1;
            this.log.warn('Google does not offer to log in with the password, see state info.loginPageText.');
        }
    }

    /**
     * Forget about failed logins with the password, so the adapter may enter it again. Called when the cookies
     * work or when the user explicitly asks for a login.
     */
    allowPasswordLogin(): void {
        this.failedPasswordLogins = 0;
        this.clearBrowserBeforeLogin = false;
    }

    /**
     * Whether the adapter stopped to log in with the password, because that failed too often.
     *
     * @returns true if only the user can start the next login with the password
     */
    isPasswordLoginStopped(): boolean {
        return this.failedPasswordLogins >= MAX_FAILED_PASSWORD_LOGINS;
    }

    /**
     * Login to Google using puppeteer to get new cookies.
     *
     * @param forceLogin - if true, will try to login even if current cookie seems valid, default is false
     * @param interactive - if true, the user is there to operate the browser, so the login is also possible without username and password. Default is false.
     */
    async loginToGetNewCookies(forceLogin: boolean = false, interactive: boolean = false): Promise<boolean> {
        let currentStep;
        const failedLoginsBefore = this.failedPasswordLogins;
        try {
            // try to refresh cookie from browser session first:
            if (!forceLogin) {
                let result = await this.refreshCookieWithBrowser();
                if (result) {
                    this.log.info('Cookie refresh successful, no need to login again.');
                    return true;
                } else if (this.isValid()) {
                    this.log.info('Current cookie seems valid, trying refresh.');
                    result = await this.refreshCookieWithBrowser(true);
                    if (result) {
                        this.log.info('Cookie refresh with existing cookies successful, no need to login again.');
                        return true;
                    }
                }
            }

            if (this.browser) {
                this.log.info('Seems we are already trying to log in. Aborting new login attempt.');
                return false;
            }
            //read into locals so the rest of the method can rely on them being set
            const username = this.username;
            const password = this.password;
            if (!interactive && (!username || !password)) {
                //Running without credentials is a supported setup (see "Use a cookie" in the README), so this is
                //not a misconfiguration we should warn about. Refreshing the cookie in the browser above was all
                //we could do here.
                this.log.info(
                    'No Google username and password configured, so only the cookie refresh in the browser was possible.',
                );
                return false;
            }

            if (this.isPasswordLoginStopped()) {
                this.log.info(
                    `Not entering the password again after ${this.failedPasswordLogins} failed logins, only the cookie refresh in the browser was tried.`,
                );
                return false;
            }

            this.log.info('Trying to login to Google to get new cookies.');
            //testing puppeteer:
            const page = await this.startBrowser();
            if (!page) {
                this.log.error('Could not start browser for login.');
                await this.cleanUp();
                return false;
            }

            const logDebug = (msg: string): void => {
                currentStep = msg;
                this.log.debug(msg);
            };

            if (forceLogin || this.clearBrowserBeforeLogin) {
                logDebug('Starting from scratch, clearing cookies and local storage.');
                const cookies = await this.browser!.cookies();
                await this.browser!.deleteCookie(...cookies);
            }

            logDebug('going to google login page.');
            await page.goto(
                'https://accounts.google.com/ServiceLogin?hl=de&continue=https://www.google.com/maps&gae=cb-eomtm',
                {
                    waitUntil: 'networkidle2',
                    timeout: 60000,
                },
            );

            logDebug('waiting for login / maps page to load (fixed 3 seconds timeout)');
            await new Promise(resolve => this.adapter.setTimeout(() => resolve(undefined), 3000));
            if (!isLoginPage(page.url())) {
                logDebug('Already logged in, refreshing cookie.');
                const success = await this.takeCookiesFromPage(page);
                await this.cleanUp();
                if (success) {
                    this.log.info('Login successful with existing session, no need to fill in credentials.');
                    return true;
                }
            } else {
                const byHand = !username || !password;
                if (username && password) {
                    try {
                        await this.enterCredentials(page, username, password, logDebug);
                    } catch (e) {
                        if (!interactive || this.stopped || isNetworkError(e)) {
                            throw e;
                        }
                        //a page we do not know, but the user is there and can go on by hand
                        this.log.info(`Could not log in automatically: ${(e as Error).message}`);
                    }
                } else {
                    logDebug('No username and password configured, the user has to log in by hand.');
                }

                //still on the login page -> Google asks for something else, most likely a 2FA confirmation.
                if (isLoginPage(page.url())) {
                    if (!byHand) {
                        logDebug('Still on login page, Google seems to want a confirmation.');
                    }
                    let timeout = this.adapter.config.challengeTimeout ?? DEFAULT_CHALLENGE_TIMEOUT_SECONDS;
                    if (interactive) {
                        timeout = Math.max(timeout, INTERACTIVE_TIMEOUT_SECONDS);
                    }
                    let confirmed = false;
                    if (timeout > 0) {
                        confirmed = await this.waitForLoginChallenge(page, timeout, byHand);
                    } else {
                        //waiting disabled, but still publish what Google wants, so the user can see it in the log.
                        await this.captureBrowserState(page, 'Google wants an additional confirmation');
                        this.log.warn(
                            'Google wants an additional confirmation, but waiting is disabled (challengeTimeout = 0). ' +
                                'See state info.loginPageText / info.loginScreenshot.',
                        );
                    }
                    if (this.stopped) {
                        return false;
                    }
                    if (!confirmed) {
                        //Without the confirmation we are not logged in. Reading the cookies anyway would store
                        //the few cookies google.com sets for anonymous visitors and overwrite a working cookie
                        //store, which then keeps failing until someone sets a cookie by hand.
                        this.log.error('The login was not confirmed, so the previous cookies are kept.');
                        await this.cleanUp();
                        return false;
                    }
                }

                logDebug('navigating to google maps to load right cookies.');
                await page.goto('https://www.google.com/maps');
                logDebug('getting cookies.');
                const success = await this.takeCookiesFromPage(page);
                await this.cleanUp();
                if (success) {
                    this.log.info('Login successful.');
                    return true;
                }
            }
        } catch (e) {
            if (this.stopped) {
                //closing the browser on unload makes the running step fail, that is not an error
                this.log.debug('Login aborted, because the adapter stops.');
                await this.cleanUp();
                return false;
            }
            if (isNetworkError(e)) {
                //Google is not reachable. Retrying with a forced login would only burn login attempts, and a
                //screenshot of a network error page helps nobody.
                this.log.info(`Could not reach Google (${(e as Error).message}), trying the login again later.`);
                await this.cleanUp();
                return false;
            }
            this.log.error(`Error in puppeteer: ${(e as Error).message}`);
            this.log.error(`The step puppeteer failed was: ${currentStep}`);
            //publish what the browser was showing, that is usually the only way to see why the login got stuck
            try {
                const pages = await this.browser?.pages();
                if (pages?.length) {
                    await this.captureBrowserState(pages[0], `Login failed at step: ${currentStep}`);
                }
            } catch {
                /* ignore, we are in the error path already */
            }
            // try to close browser if open
            await this.cleanUp();
        }
        if (this.failedPasswordLogins > failedLoginsBefore) {
            // Do not enter the password a second time right away. The caller tries again later.
            this.clearBrowserBeforeLogin = true;
            return false;
        }
        // ok, somehow everything failed before we got to the password -> see if we can retry:
        if (!this.stopped && !forceLogin && this.canLogin()) {
            this.log.info('Retrying to login with user & password.');
            return this.loginToGetNewCookies(true);
        }
        return false;
    }

    /**
     * Whether the browser is in use.
     *
     * @returns true if no other login or refresh can start right now
     */
    isBrowserRunning(): boolean {
        return !!this.browser;
    }

    /**
     * Abort a running login and close the browser. To be called on unload, no login is possible after that.
     */
    async stop(): Promise<void> {
        this.stopped = true;
        await this.cleanUp();
    }

    /**
     * Close the browser, if it is running.
     */
    async cleanUp(): Promise<void> {
        const browser = this.browser;
        if (!browser) {
            return;
        }
        try {
            await browser.close();
        } catch (e) {
            this.log.error(`Error closing browser: ${(e as Error).message} - ${e instanceof Error ? e.stack : ''}`);
        } finally {
            //also if closing failed, otherwise every later login would be refused because one seems to be running
            this.browser = null;
        }
    }

    /**
     * Whether a real login with username and password is possible at all. If not, the adapter is running in the
     * cookie-only setup described in the README and refreshing the cookie in the browser is the only recovery.
     *
     * @returns true if credentials are configured
     */
    canLogin(): boolean {
        return !!(this.username && this.password);
    }

    /**
     * Check if the current cookie is valid.
     */
    isValid(): boolean {
        // we can not really check if cookie is valid without sending a request, but we can see if it looks
        // like a logged in session at all: the session cookies have to be there and it must not be too short.
        const present = new Set(this.cookies.filter(c => c.value).map(c => c.name));
        const missing = REQUIRED_COOKIE_NAMES.filter(name => !present.has(name));
        if (missing.length > 0) {
            //log the names we do have, that is what tells you afterwards what went wrong. Never the values.
            this.log?.debug(
                `Cookies do not look like a Google session, missing: ${missing.join(', ')}. ` +
                    `Available cookies: ${[...present].join(', ') || '(none)'}`,
            );
            return false;
        }
        return this.cookies.map(c => `${c.name}=${c.value}`).join('; ').length > 50;
    }
}
