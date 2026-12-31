import { expect } from 'chai';
import { Cookie, findMissingLibrary } from './Cookie';
import { isLoginPage } from './loginPage';

const LONG_VALUE = 'x'.repeat(60);

function createCookie(config: Record<string, unknown> = {}): { cookie: any; states: Record<string, unknown> } {
    const states: Record<string, unknown> = {};
    const log = { silly() {}, debug() {}, info() {}, warn() {}, error() {} };
    const adapter = {
        log,
        namespace: 'google-sharedlocations2.0',
        config,
        setState: (id: string, value: unknown) => {
            states[id] = value;
            return Promise.resolve();
        },
        delFileAsync: () => Promise.resolve(),
        //no need to really wait in tests
        setTimeout: (cb: () => void) => setImmediate(cb),
    };
    return { cookie: new Cookie(adapter as any, '/nonexistent') as any, states };
}

function page(value: string): unknown {
    return { cookies: () => Promise.resolve([{ name: 'SID', value, domain: '.google.com' }]) };
}

describe('Cookie => taking cookies from the browser', () => {
    const originalFetch = globalThis.fetch;
    let answers: Array<unknown[] | Error>;

    beforeEach(() => {
        globalThis.fetch = (() => {
            const answer = answers.shift();
            if (!answer || answer instanceof Error) {
                return Promise.reject(answer ?? new Error('unexpected request'));
            }
            return Promise.resolve(new Response(`)]}'\n${JSON.stringify([answer])}`));
        }) as typeof fetch;
    });
    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    async function take(value: string): Promise<{ result: boolean; current: string; stored: unknown }> {
        const { cookie, states } = createCookie();
        cookie.cookies = [{ name: 'SID', value: `old${LONG_VALUE}`, domain: '.google.com' }];
        cookie.browser = { cookies: () => Promise.resolve([]) };
        const result = await cookie.takeCookiesFromPage(page(value));
        return { result, current: cookie.cookies[0].value, stored: states['info.cookieStore'] };
    }

    it('stores cookies that return locations', async () => {
        answers = [['location']];
        const { result, current, stored } = await take(`new${LONG_VALUE}`);
        expect(result).to.equal(true);
        expect(current).to.match(/^new/);
        expect(stored).to.contain(`new${LONG_VALUE}`);
    });

    it('accepts cookies if only the first answer is empty', async () => {
        answers = [[], ['location']];
        const { result, current } = await take(`new${LONG_VALUE}`);
        expect(result).to.equal(true);
        expect(current).to.match(/^new/);
    });

    it('keeps the previous cookies if the new ones return no locations', async () => {
        answers = [[], []];
        const { result, current, stored } = await take(`new${LONG_VALUE}`);
        expect(result).to.equal(false);
        expect(current).to.match(/^old/);
        expect(stored).to.equal(undefined);
    });

    it('keeps the previous cookies if Google is not reachable', async () => {
        answers = [new Error('fetch failed')];
        const { result, current, stored } = await take(`new${LONG_VALUE}`);
        expect(result).to.equal(false);
        expect(current).to.match(/^old/);
        expect(stored).to.equal(undefined);
    });

    it('keeps the previous cookies without a request if the new ones are no session', async () => {
        answers = [];
        const { result, current } = await take('');
        expect(result).to.equal(false);
        expect(current).to.match(/^old/);
    });
});

describe('Cookie => login with password', () => {
    function createWithCredentials(): { cookie: any; browserStarts: () => number } {
        const { cookie } = createCookie();
        let starts = 0;
        cookie.username = 'user';
        cookie.password = 'secret';
        cookie.refreshCookieWithBrowser = () => Promise.resolve(false);
        cookie.startBrowser = () => {
            starts += 1;
            return Promise.resolve(undefined);
        };
        return { cookie, browserStarts: () => starts };
    }

    it('stops after too many failed logins until it is allowed again', async () => {
        const { cookie, browserStarts } = createWithCredentials();
        cookie.failedPasswordLogins = 4;
        expect(await cookie.loginToGetNewCookies()).to.equal(false);
        expect(cookie.isPasswordLoginStopped()).to.equal(true);
        expect(browserStarts()).to.equal(0);

        cookie.allowPasswordLogin();
        await cookie.loginToGetNewCookies();
        expect(browserStarts()).to.equal(1);
    });

    it('allows a new login after closing the browser failed', async () => {
        const { cookie } = createCookie();
        cookie.browser = { close: () => Promise.reject(new Error('already gone')) };
        await cookie.cleanUp();
        expect(cookie.browser).to.equal(null);
    });
});

describe('isLoginPage', () => {
    it('only looks at the host name', () => {
        expect(isLoginPage('https://accounts.google.com/v3/signin/challenge')).to.equal(true);
        expect(isLoginPage('https://www.google.com/maps?from=https://accounts.google.com/')).to.equal(false);
        expect(isLoginPage('about:blank')).to.equal(false);
        expect(isLoginPage('')).to.equal(false);
    });
});

describe('findMissingLibrary', () => {
    it('returns the library Chrome could not load', () => {
        const message =
            'Failed to launch the browser process: Code: 127\n\nstderr:\n/opt/chrome: error while loading shared ' +
            'libraries: libnss3.so: cannot open shared object file: No such file or directory';
        expect(findMissingLibrary(message)).to.equal('libnss3.so');
        expect(findMissingLibrary('Could not find Chrome (ver. 159.0.8154.59).')).to.equal(undefined);
    });
});
