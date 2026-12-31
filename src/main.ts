/*
 * Created with @iobroker/create-adapter v3.1.2
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
import * as utils from '@iobroker/adapter-core';

import { User } from './lib/User';
import { Fence } from './lib/Fence';
import { createSystemHome, getHomeOptions, SYSTEM_HOME } from './lib/home';
import { Cookie } from './lib/Cookie';
import { getHealthFindings } from './lib/health';
import { COMMANDS, HELP } from './lib/help';
import { findPerson } from './lib/persons';
import { updatePresence, type Presence } from './lib/presence';
import type { RemoteAction } from './lib/RemoteControl';

//used to test timeout against
const MAX_INT32 = 2 ** 31 - 1; // 2147483647 (hex 0x7FFFFFFF)

/**
 * Minimum wait time before the next login attempt, depending on how many attempts failed in a row. The last
 * value is used for all further attempts. Retrying a failing login on every poll would hammer Google and
 * risks getting the account blocked, never retrying leaves the adapter stuck until it is restarted.
 */
const LOGIN_RETRY_DELAYS = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000];

/**
 * How many answers without any shared locations in a row are needed before we treat that as "not logged in".
 * Google returns an empty list now and then although the cookies work, and polling continued normally
 * afterwards (see issue #70). Acting on the first one started a browser and produced warnings for nothing,
 * while a cookie that really stopped working never recovers on its own, so a few polls of patience cost
 * nothing but remove the false alarms.
 */
const EMPTY_RESPONSES_BEFORE_LOGIN = 3;

/** States below a user that only exist if a home is configured. */
const PRESENCE_STATES = ['atHome', 'lastArrival', 'lastDeparture'];

// Load your modules here, e.g.:
// import * as fs from 'node:fs';

/**
 * The adapter class
 */
export class GoogleSharedlocations2 extends utils.Adapter {
    _pollTimeout: ioBroker.Timeout | undefined;
    _pollInterval: number = 300;
    _successFullPolls: number = 1; // let us try a relogin at start, if cookie does not work.
    _lastBrowserRefresh = 0;
    _lastLoginAttempt = 0;
    _failedLoginAttempts = 0;
    _emptyResponses = 0;
    _stopped = false;
    /** The user started a login that is not finished yet */
    _userLoginRunning = false;
    /** Result of the last login the user started in the settings, empty if there was none or it still runs */
    _userLoginResult: '' | 'success' | 'failed' = '';
    /** The cookies worked for the last request */
    _loggedIn = false;
    _users: Record<string, User> = {};
    fences: Fence[] = [];
    /** The location of the system or a geofence. Only its place counts, it is used for all persons. */
    _home: Fence | undefined;
    _presence: Record<string, Presence> = {};
    cookie: Cookie;

    /**
     * Creates an instance of the adapter.
     *
     * @param options - adapter options
     */
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'google-sharedlocations2',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        // this.on('objectChange', this.onObjectChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.cookie = new Cookie(this, utils.getAbsoluteInstanceDataDir(this));
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    private async onReady(): Promise<void> {
        // Initialize your adapter here

        // Reset the connection indicator during startup
        await this.setState('info.connection', false, true);

        //meta object is required to store the login screenshot in the instance file storage
        await this.setForeignObjectNotExistsAsync(this.namespace, {
            type: 'meta',
            common: {
                name: 'Adapter files',
                type: 'meta.user',
            },
            native: {},
        });

        await this.cookie.init();
        await this.subscribeStatesAsync('info.*');

        //sanitize polling interval:
        this._pollInterval = this.config.pollInterval;
        if (!this._pollInterval) {
            this._pollInterval = 300;
        }
        if (this._pollInterval < 60) {
            this._pollInterval = 60;
        }
        if (this._pollInterval > MAX_INT32) {
            this._pollInterval = MAX_INT32;
        }
        this.log.info(`Working with pollInterval of ${this._pollInterval}s`);

        //read fences:
        for (const fenceConfig of this.config.fences || []) {
            const fence = new Fence(
                fenceConfig.name,
                fenceConfig.latitude,
                fenceConfig.longitude,
                fenceConfig.radius,
                fenceConfig.user,
                fenceConfig.fenceId,
            );
            if (fence.valid) {
                this.fences.push(fence);
                const fenceStateId = `fences.${fence.fenceId}`;
                await this.setObjectNotExistsAsync(fenceStateId, {
                    type: 'state',
                    common: {
                        name: `${fence.name}`,
                        type: 'boolean',
                        read: true,
                        write: false,
                        role: 'sensor.presence',
                    },
                    native: {},
                });
                //older versions created the state with a role that no visualization recognizes. Only replace that
                //one, so a role the user has chosen is kept.
                const fenceObject = await this.getObjectAsync(fenceStateId);
                if (fenceObject?.common.role === 'sensor') {
                    await this.extendObjectAsync(fenceStateId, { common: { role: 'sensor.presence' } });
                }
            } else {
                this.log.warn(`Fence ${fenceConfig.name} is not valid and will be ignored.`);
            }
        }
        if (this.config.homeFence === SYSTEM_HOME) {
            const systemConfig = await this.getForeignObjectAsync('system.config');
            this._home = createSystemHome(systemConfig?.common, this.config.homeRadius);
            if (!this._home) {
                this.log.warn(
                    'No location is set in the system settings of ioBroker, so it is unknown who is at home.',
                );
            }
        } else if (this.config.homeFence) {
            this._home = this.fences.find(fence => fence.fenceId === this.config.homeFence);
            if (!this._home) {
                this.log.warn(
                    `The geofence "${this.config.homeFence}" configured as home does not exist, so it is unknown who is at home.`,
                );
            }
        }
        //clear old fences:
        const adapterObjects = await this.getAdapterObjectsAsync();
        for (const objId of Object.keys(adapterObjects)) {
            if (objId.startsWith(`${this.namespace}.fences.`) || objId.startsWith('fences.')) {
                const fenceId = objId.split('.').pop() || '';
                const found = this.fences.find(f => f.fenceId === fenceId);
                if (!found) {
                    this.log.info(`Deleting old fence state ${objId} as it is not in configuration anymore.`);
                    await this.delObjectAsync(objId);
                }
            } else if (
                !this.config.homeFence &&
                objId.startsWith(`${this.namespace}.users.`) &&
                PRESENCE_STATES.includes(objId.split('.').pop() || '')
            ) {
                //without a home nobody updates them anymore, so they would show an old presence forever
                this.log.debug(`Deleting ${objId}, because no home is configured anymore.`);
                await this.delObjectAsync(objId);
            }
        }

        //start polling positions
        this.pollPositions();
        if (this.cookie.isValid()) {
            await this.sendRequest();
        }
    }

    private pollPositions(): void {
        if (this._stopped) {
            return;
        }
        this._pollTimeout = this.setTimeout(async () => {
            if (this._userLoginRunning) {
                //the login replaces the session, so Google would answer without locations until it is done
                this.log.debug('The user is logging in, skipping this poll.');
            } else if (!this.cookie.isValid()) {
                //no usable cookies, so a request would fail anyway. Try to log in instead of idling forever.
                this.log.debug('Cannot poll positions, no valid cookies available!');
                await this.tryToGetNewCookies();
            } else {
                this.log.debug('Polling positions with current cookies.');
                const lastSuccessPolls = this._successFullPolls;
                await this.sendRequest();
                if (this._successFullPolls > 0 && lastSuccessPolls < this._successFullPolls) {
                    if (Date.now() - this._lastBrowserRefresh > 24 * 60 * 60 * 1000) {
                        //try to get some more headers from google:
                        //await this.cookie.improveCookie(); -> somehow fails always..?? Don't understand, why.
                        await this.cookie.refreshCookieWithBrowser();
                        this._lastBrowserRefresh = Date.now();
                    }
                }
            }
            //schedule next poll
            return this.pollPositions();
        }, this._pollInterval * 1000);
    }

    /**
     * Try to obtain new cookies after polling failed, with a growing delay between the attempts.
     *
     * The delay matters in both directions: the old code reset a counter before the login and only retried
     * while that counter was positive, so a single failed login stopped the adapter from ever trying again
     * until it was restarted. Retrying on every poll instead would send a login to Google every minute.
     *
     * @param failedAttempts number of logins that failed in a row since the last successful one
     * @returns the number of milliseconds to wait before the next login attempt
     */
    private loginRetryDelay(failedAttempts: number): number {
        //after the first failure we want the first entry, not the second one. 0 failures can happen directly
        //after a successful login and then means "do not log in again right away".
        const index = Math.min(Math.max(failedAttempts - 1, 0), LOGIN_RETRY_DELAYS.length - 1);
        return LOGIN_RETRY_DELAYS[index];
    }

    /**
     * Log in, because the user asked for it. The previous cookies are kept until there are new ones that work.
     *
     * @param interactive - the user is in the settings and can operate the login browser
     */
    private async loginByUser(interactive: boolean): Promise<void> {
        if (this._userLoginRunning || this.cookie.isBrowserRunning()) {
            this.log.info('A login is already running.');
            return;
        }
        this._userLoginRunning = true;
        this._userLoginResult = '';
        let success = false;
        try {
            this.cookie.allowPasswordLogin();
            this._emptyResponses = 0;
            this._lastLoginAttempt = Date.now();
            success = await this.cookie.loginToGetNewCookies(true, interactive);
            this._failedLoginAttempts = success ? 0 : 1;
            if (success) {
                await this.sendRequest();
            }
        } catch (e) {
            this.log.error(`Login failed: ${(e as Error).message}`);
        } finally {
            this._userLoginRunning = false;
            this._userLoginResult = success ? 'success' : 'failed';
        }
    }

    private async tryToGetNewCookies(): Promise<void> {
        if (this._userLoginRunning) {
            this.log.debug('The user is logging in, so there is no need for another login.');
            return;
        }
        const delay = this.loginRetryDelay(this._failedLoginAttempts);
        const sinceLastAttempt = Date.now() - this._lastLoginAttempt;
        if (this._lastLoginAttempt && sinceLastAttempt < delay) {
            this.log.debug(
                `Not logged in, but the last login attempt was only ${Math.round(sinceLastAttempt / 1000)}s ago. ` +
                    `Waiting at least ${Math.round(delay / 1000)}s after ${this._failedLoginAttempts} failed attempts.`,
            );
            return;
        }

        this.log.info('Not logged in, trying to obtain new cookies.');
        this._lastLoginAttempt = Date.now();
        this._successFullPolls = 0;
        if (await this.cookie.loginToGetNewCookies()) {
            this._failedLoginAttempts = 0;
        } else if (!this._stopped) {
            this._failedLoginAttempts += 1;
            const nextDelay = this.loginRetryDelay(this._failedLoginAttempts);
            let hint = 'If this keeps failing, set a cookie manually in state info.currentCookies.';
            if (!this.cookie.canLogin()) {
                hint =
                    'No username and password are configured, so please set a fresh cookie in state info.currentCookies.';
            } else if (this.cookie.isPasswordLoginStopped()) {
                hint =
                    'The password is not entered automatically anymore to protect the account. Set state ' +
                    'info.currentCookies to an empty string to log in again, or set a fresh cookie there.';
            }
            this.log.warn(
                `Could not obtain new cookies (${this._failedLoginAttempts} failed attempts in a row). ` +
                    `Trying again in ${Math.round(nextDelay / 60000)} minutes. ${hint}`,
            );
        }
    }

    private async sendRequest(): Promise<void> {
        const results = await this.cookie.sendRequest();
        if (results || !this.cookie.lastRequestFailedDueToNetwork) {
            //without network we do not learn anything about the login
            this._loggedIn = !!results;
        }
        if (!results) {
            await this.setState('info.connection', false, true);
            if (this.cookie.lastRequestFailedDueToNetwork) {
                //no network is not a login problem, so do not spend a login attempt on it
                this.log.debug('Request failed because Google was not reachable, leaving the login alone.');
                return;
            }
            if (this.cookie.lastRequestReturnedNoLocations) {
                //Google answered without locations. See EMPTY_RESPONSES_BEFORE_LOGIN: a single one of those is
                //not worth a login, only a few in a row are.
                this._emptyResponses += 1;
                if (this._emptyResponses < EMPTY_RESPONSES_BEFORE_LOGIN) {
                    this.log.debug(
                        `Got ${this._emptyResponses} of ${EMPTY_RESPONSES_BEFORE_LOGIN} empty responses in a row, ` +
                            `waiting for the next poll before touching the login.`,
                    );
                    return;
                }
            }
            //the counter restarts after every attempt, so one login is tried per streak of empty responses
            this._emptyResponses = 0;
            await this.tryToGetNewCookies();
        } else {
            this._successFullPolls += 1;
            this._failedLoginAttempts = 0;
            this._emptyResponses = 0;
            await this.setState('info.connection', true, true);
            for (const location of results) {
                const user = new User(location);
                if (user.id) {
                    const oldTS = this._users[user.id]?.timestamp || 0;
                    this._users[user.id] = user; // should I try to merge stuff here? Or is it always completely filled?
                    if (user.timestamp && user.timestamp <= oldTS) {
                        this.log.debug(`Ignoring older or same location data for user ${user.id}`);
                        continue;
                    }
                    await this.fillIntoObjects(user);
                    await this.notifyPlaces(user);
                    await this.checkFences(user);
                    await this.checkHome(user);
                }
            }
        }
    }

    private async fillIntoObjects(user: User): Promise<void> {
        try {
            if (user.id) {
                const basepath = `users.${user.id}`;
                const deviceObj = {
                    _id: basepath,
                    type: 'device',
                    common: {
                        name: user.name || user.id,
                    },
                    native: {},
                };
                await this.setObjectNotExistsAsync(basepath, deviceObj as ioBroker.SettableDeviceObject);

                if (user.photoURL) {
                    await this.setObjectNotExistsAsync(`${basepath}.photoURL`, {
                        type: 'state',
                        common: {
                            name: 'Photo URL',
                            type: 'string',
                            read: true,
                            write: false,
                            role: 'text.url',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.photoURL`, { val: user.photoURL, ts: user.timestamp, ack: true });
                }

                if (user.name) {
                    await this.setObjectNotExistsAsync(`${basepath}.name`, {
                        type: 'state',
                        common: {
                            name: 'Name',
                            type: 'string',
                            read: true,
                            write: false,
                            role: 'text',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.name`, { val: user.name, ts: user.timestamp, ack: true });
                }

                if (user.lat) {
                    await this.setObjectNotExistsAsync(`${basepath}.lat`, {
                        type: 'state',
                        common: {
                            name: 'Latitude',
                            type: 'number',
                            read: true,
                            write: false,
                            role: 'value.gps.latitude',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.lat`, { val: user.lat, ts: user.timestamp, ack: true });
                }

                if (user.long) {
                    await this.setObjectNotExistsAsync(`${basepath}.long`, {
                        type: 'state',
                        common: {
                            name: 'Longitude',
                            type: 'number',
                            read: true,
                            write: false,
                            role: 'value.gps.longitude',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.long`, { val: user.long, ts: user.timestamp, ack: true });
                }

                if (user.address) {
                    await this.setObjectNotExistsAsync(`${basepath}.address`, {
                        type: 'state',
                        common: {
                            name: 'Address',
                            type: 'string',
                            read: true,
                            write: false,
                            role: 'text',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.address`, { val: user.address, ts: user.timestamp, ack: true });
                }

                if (user.battery !== undefined) {
                    await this.setObjectNotExistsAsync(`${basepath}.battery`, {
                        type: 'state',
                        common: {
                            name: 'Battery Level',
                            type: 'number',
                            read: true,
                            write: false,
                            role: 'value.battery',
                            unit: '%',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.battery`, { val: user.battery, ts: user.timestamp, ack: true });
                }

                if (user.accuracy !== undefined) {
                    await this.setObjectNotExistsAsync(`${basepath}.accuracy`, {
                        type: 'state',
                        common: {
                            name: 'Accuracy',
                            type: 'number',
                            read: true,
                            write: false,
                            role: 'value.gps.accuracy',
                            unit: 'm',
                        },
                        native: {},
                    });
                    await this.setState(`${basepath}.accuracy`, { val: user.accuracy, ts: user.timestamp, ack: true });
                }
            }
        } catch (e) {
            this.log.error(`Could not parse user location data: ${(e as Error).message}`);
        }
    }

    private async notifyPlaces(user: User): Promise<void> {
        if (this.config.placesInstance && user.id && user.lat && user.long) {
            await this.sendToAsync(this.config.placesInstance, {
                user: user.name,
                latitude: user.lat,
                longitude: user.long,
                timestamp: user.timestamp || Date.now(),
                address: user.address,
            });
        }
    }

    private async checkFences(user: User): Promise<void> {
        for (const fence of this.fences) {
            if (fence.valid && fence.user === user.id) {
                const inside = fence.isInsideFence(user);
                await this.setStateChangedAsync(`fences.${fence.fenceId}`, {
                    val: inside,
                    ts: user.timestamp,
                    ack: true,
                });
            }
        }
    }

    /**
     * Update whether a person is at home.
     *
     * @param user - person with a new location
     */
    private async checkHome(user: User): Promise<void> {
        if (!this._home || !user.id || !user.lat || !user.long) {
            return;
        }
        const basepath = `users.${user.id}`;
        let previous = this._presence[user.id];
        if (!previous) {
            //first location since the start, continue with what was known before
            const [atHome, lastArrival, lastDeparture] = await Promise.all(
                PRESENCE_STATES.map(async id => (await this.getStateAsync(`${basepath}.${id}`))?.val ?? null),
            );
            previous = {
                present: typeof atHome === 'boolean' ? atHome : null,
                lastArrival: Number(lastArrival) || null,
                lastDeparture: Number(lastDeparture) || null,
            };
            await this.createPresenceStates(basepath);
        }
        const ts = user.timestamp || Date.now();
        const presence = updatePresence(previous, this._home.isInsideFence(user), ts);
        this._presence[user.id] = presence;
        await this.setStateChangedAsync(`${basepath}.atHome`, { val: presence.present, ts, ack: true });
        await this.setStateChangedAsync(`${basepath}.lastArrival`, { val: presence.lastArrival, ts, ack: true });
        await this.setStateChangedAsync(`${basepath}.lastDeparture`, { val: presence.lastDeparture, ts, ack: true });
    }

    private async createPresenceStates(basepath: string): Promise<void> {
        await this.setObjectNotExistsAsync(`${basepath}.atHome`, {
            type: 'state',
            common: { name: 'At home', type: 'boolean', read: true, write: false, role: 'sensor.presence' },
            native: {},
        });
        await this.setObjectNotExistsAsync(`${basepath}.lastArrival`, {
            type: 'state',
            common: { name: 'Last arrival at home', type: 'number', read: true, write: false, role: 'date' },
            native: {},
        });
        await this.setObjectNotExistsAsync(`${basepath}.lastDeparture`, {
            type: 'state',
            common: { name: 'Last departure from home', type: 'number', read: true, write: false, role: 'date' },
            native: {},
        });
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param callback - Callback function
     */
    private async onUnload(callback: () => void): Promise<void> {
        this._stopped = true;
        try {
            // Here you must clear all timeouts or intervals that may still be active
            // clearTimeout(timeout1);
            // clearTimeout(timeout2);
            // ...
            // clearInterval(interval1);
            if (this._pollTimeout) {
                clearTimeout(this._pollTimeout);
            }
            await this.cookie.stop();
            callback();
        } catch (error) {
            this.log.error(`Error during unloading: ${(error as Error).message}`);
            callback();
        }
    }

    // If you need to react to object changes, uncomment the following block and the corresponding line in the constructor.
    // You also need to subscribe to the objects with `this.subscribeObjects`, similar to `this.subscribeStates`.
    // /**
    //  * Is called if a subscribed object changes
    //  */
    // private onObjectChange(id: string, obj: ioBroker.Object | null | undefined): void {
    //     if (obj) {
    //         // The object was changed
    //         this.log.info(`object ${id} changed: ${JSON.stringify(obj)}`);
    //     } else {
    //         // The object was deleted
    //         this.log.info(`object ${id} deleted`);
    //     }
    // }

    /**
     * Is called if a subscribed state changes
     *
     * @param id - State ID
     * @param state - State object
     */
    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (id.endsWith('info.currentCookies') && state && !state.ack) {
            if (state.val === '') {
                this.log.info('Current cookies state was cleared, trying to obtain new cookies.');
                this._successFullPolls = 0;
                this._emptyResponses = 0;
                this.cookie.readCookieFromString(''); //clear old cookie
                await this.loginByUser(false);
            } else {
                this.log.info(
                    'Current cookies state was changed from outside the adapter, updating internal cookie store.',
                );
                this.cookie.readCookieFromString(state.val as string);
                //a fresh cookie from outside deserves a clean slate, otherwise an older streak of empty
                //responses could still trigger a login on the very next poll
                this._emptyResponses = 0;
                this._failedLoginAttempts = 0;
                this._lastLoginAttempt = 0;
                this.cookie.allowPasswordLogin();
                if (this.cookie.isValid()) {
                    await this.sendRequest();
                }
            }
        } else if (id.endsWith('info.forceRefreshWithBrowser') && state && !state.ack) {
            this.log.info('Force refresh in browser state was triggered, trying to obtain new cookies.');
            await this.cookie.refreshCookieWithBrowser();
            if (this.cookie.isValid()) {
                await this.sendRequest();
            }
            await this.setState('info.forceRefreshWithBrowser', false, true);
        }
    }

    /**
     * Some message was sent to this instance over message box. Used by email, pushover, text2speech, ...
     * Using this method requires "common.messagebox" property to be set to true in io-package.json
     *
     * @param obj - message object
     */
    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (typeof obj !== 'object' || !obj?.command) {
            return;
        }
        //the settings ask for the state every second or so, that would flood the log
        if (obj.command !== 'remoteLogin' || (obj.message as RemoteAction | undefined)?.action !== 'state') {
            this.log.debug(`Received ${obj.command} message`);
        }
        let answer: object | string;
        try {
            switch (obj.command) {
                case 'help':
                    answer = { help: HELP, commands: COMMANDS };
                    break;
                case 'getLocation':
                    answer = this.getLocation(obj.message?.person);
                    break;
                case 'getPersons':
                    answer = this.getPersons();
                    break;
                case 'getFences':
                    answer = getHomeOptions(
                        this.fences,
                        (await this.getForeignObjectAsync('system.config'))?.common.language,
                    );
                    break;
                case 'getHealth':
                    answer = getHealthFindings({
                        loggedIn: this._loggedIn,
                        canLogin: this.cookie.canLogin(),
                        passwordLoginStopped: this.cookie.isPasswordLoginStopped(),
                        failedLogins: this._failedLoginAttempts,
                    });
                    break;
                case 'getRemoteLoginUrl':
                    answer = await this.getRemoteLoginUrl();
                    break;
                case 'remoteLogin':
                    answer = await this.remoteLogin(obj.message, obj.from);
                    break;
                case 'getUsers':
                    answer = Object.values(this._users).map(user => ({ value: user.id, label: user.name || user.id }));
                    break;
                default:
                    answer = { error: `Unknown command: ${obj.command}`, reason: 'NOT_SUPPORTED' };
            }
        } catch (e) {
            this.log.warn(`Error processing ${obj.command} message: ${(e as Error).message}`);
            answer = { error: (e as Error).message };
        }
        if (obj.callback) {
            this.sendTo(obj.from, obj.command, answer, obj.callback);
        }
    }

    /**
     * Address of the page for the login in the settings, relative to admin.
     *
     * @returns address with the instance and the language of the system
     */
    private async getRemoteLoginUrl(): Promise<string> {
        const systemConfig = await this.getForeignObjectAsync('system.config');
        const language = systemConfig?.common.language || 'en';
        return `adapter/${this.name}/remote.html?instance=${this.instance}&lang=${language}`;
    }

    /**
     * Operate the login browser from the settings. Everything goes through messages instead of states, because the
     * typed text can be a password.
     *
     * @param message - action of the user. "start" begins a login, "cancel" ends it, "state" changes nothing.
     * @param from - sender of the message
     * @returns what the page in the settings has to show
     */
    private async remoteLogin(message: RemoteAction | undefined, from: string): Promise<object> {
        if (!/^system\.adapter\.admin\.\d+$/.test(from)) {
            return { error: 'The login can only be operated in the settings of the instance.', reason: 'NOT_ALLOWED' };
        }
        const remote = this.cookie.remote;
        let error: string | undefined;
        switch (message?.action) {
            case undefined:
            case 'state':
                break;
            case 'start':
                //takes minutes, the page asks for the state meanwhile
                void this.loginByUser(true);
                break;
            case 'cancel':
                remote.cancel();
                break;
            default:
                try {
                    await remote.execute(message as RemoteAction);
                } catch (e) {
                    error = (e as Error).message;
                    this.log.debug(`Could not operate the login browser: ${error}`);
                }
        }

        let image: string | undefined;
        try {
            image = await remote.screenshot();
        } catch (e) {
            //happens while a new page loads, the next one will work
            this.log.debug(`No picture of the login browser: ${(e as Error).message}`);
        }
        let phase = 'idle';
        if (remote.isActive()) {
            phase = 'waiting';
        } else if (this._userLoginRunning || this.cookie.isBrowserRunning()) {
            phase = 'running';
        }
        return {
            phase,
            image,
            error,
            result: this._userLoginResult,
            loggedIn: this._loggedIn,
            canLogin: this.cookie.canLogin(),
        };
    }

    /**
     * Answer the command getPersons.
     *
     * @returns all persons and whether they are at home or an error
     */
    private getPersons(): object {
        const users = Object.values(this._users);
        if (!users.length) {
            return { error: 'No locations received from Google yet.', reason: 'NOT_CONNECTED' };
        }
        const unknown: Presence = { present: null, lastArrival: null, lastDeparture: null };
        return {
            persons: users.map(user => ({
                id: user.id,
                name: user.name || user.id,
                kind: 'person',
                ...(this._presence[user.id!] || unknown),
                ts: user.timestamp,
            })),
            ...(this._home ? {} : { hint: 'No home is configured, so it is unknown who is at home.' }),
        };
    }

    /**
     * Answer the command getLocation.
     *
     * @param person - id or name of the person
     * @returns last known location or an error
     */
    private getLocation(person: unknown): object {
        const user = findPerson(Object.values(this._users), person);
        if ('error' in user) {
            return user;
        }
        if (!user.lat || !user.long) {
            return { error: `The location of ${user.name || user.id} is not known.`, reason: 'NOT_FOUND' };
        }
        return {
            id: user.id,
            name: user.name || user.id,
            lat: user.lat,
            lon: user.long,
            accuracy: user.accuracy,
            ts: user.timestamp,
            //home applies to everybody, the other geofences only to their own person
            place: [...this.fences, ...(this._home ? [this._home] : [])].find(
                fence => (fence.user === user.id || fence === this._home) && fence.isInsideFence(user),
            )?.name,
            address: user.address,
            battery: user.battery,
        };
    }
}
//if (require.main !== module) {
// Export the constructor in compact mode
//module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new GoogleSharedlocations2(options);
//} else {
// otherwise start the instance directly
(() => new GoogleSharedlocations2())();
//}
