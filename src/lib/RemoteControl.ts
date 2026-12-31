import type { KeyInput, Page } from 'puppeteer';
import { isLoginPage } from './loginPage';

/** Keys that can be pressed in the login browser. */
const ALLOWED_KEYS: KeyInput[] = ['Enter', 'Tab', 'Backspace', 'Escape'];
/** Longest text that is typed at once. */
const MAX_TEXT_LENGTH = 500;
/** How long an action may take before the user gets an error. */
const ACTION_TIMEOUT = 15000;
/** Time for the page to react before the next screenshot. */
const REACTION_TIME = 700;

/** Something the user does in the login browser. */
export interface RemoteAction {
    /** What to do */
    action?: unknown;
    /** Horizontal position of a click, 0 = left, 1 = right */
    x?: unknown;
    /** Vertical position of a click, 0 = top, 1 = bottom */
    y?: unknown;
    /** Text to type */
    text?: unknown;
    /** Key to press */
    key?: unknown;
    /** Pixels to scroll, positive = down */
    delta?: unknown;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/**
 * Lets the user operate the invisible login browser by hand, while Google waits for something the adapter can not
 * do on its own. Only works while the browser shows the Google login. After the login the browser would give access
 * to the whole account.
 *
 * Inspired by the remote control of ioBroker.familylink by ipod86 (MIT).
 */
export class RemoteControl {
    private page: Page | null = null;
    private deadline = 0;
    private duration = 0;
    /** Actions and screenshots run one after the other. */
    private queue: Promise<unknown> = Promise.resolve();

    /**
     * Allow the user to operate the browser.
     *
     * @param page - page with the Google login
     * @param seconds - how long to wait for the user, starts again with every action
     */
    begin(page: Page, seconds: number): void {
        this.page = page;
        this.duration = seconds * 1000;
        this.deadline = Date.now() + this.duration;
    }

    /**
     * The browser belongs to the adapter again.
     */
    end(): void {
        this.page = null;
    }

    /**
     * Give up waiting for the user.
     */
    cancel(): void {
        this.deadline = 0;
    }

    /**
     * Whether the browser can be operated right now.
     *
     * @returns true while waiting for the user
     */
    isActive(): boolean {
        return !!this.page && !this.isExpired() && isLoginPage(this.page.url());
    }

    /**
     * Whether the user did not do anything for too long.
     *
     * @returns true if there is no reason to wait any longer
     */
    isExpired(): boolean {
        return Date.now() >= this.deadline;
    }

    /**
     * Picture of the browser.
     *
     * @returns data URL or undefined if the browser can not be operated right now
     */
    async screenshot(): Promise<string | undefined> {
        return this.run(async page => {
            const data = await page.screenshot({ type: 'jpeg', quality: 70, encoding: 'base64' });
            return `data:image/jpeg;base64,${data}`;
        });
    }

    /**
     * Do something in the browser. The text is never logged, it can be a password.
     *
     * @param input - what to do
     * @returns false if the browser can not be operated right now
     */
    async execute(input: RemoteAction): Promise<boolean> {
        const done = await this.run(async page => {
            const view = page.viewport() ?? { width: 800, height: 600 };
            switch (input.action) {
                case 'click':
                    if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) {
                        throw new Error('Position of the click is missing');
                    }
                    await page.mouse.click(
                        clamp(input.x as number, 0, 1) * (view.width - 1),
                        clamp(input.y as number, 0, 1) * (view.height - 1),
                    );
                    break;
                case 'type':
                    if (typeof input.text !== 'string' || !input.text || input.text.length > MAX_TEXT_LENGTH) {
                        throw new Error('Text is missing or too long');
                    }
                    await page.keyboard.type(input.text);
                    break;
                case 'key': {
                    const key = ALLOWED_KEYS.find(allowed => allowed === input.key);
                    if (!key) {
                        throw new Error('Key is not allowed');
                    }
                    await page.keyboard.press(key);
                    break;
                }
                case 'scroll':
                    if (!Number.isFinite(input.delta)) {
                        throw new Error('Distance to scroll is missing');
                    }
                    await page.mouse.move(view.width / 2, view.height / 2);
                    await page.mouse.wheel({ deltaY: clamp(input.delta as number, -view.height, view.height) });
                    break;
                case 'back':
                    await page.goBack({ waitUntil: 'domcontentloaded' });
                    break;
                default:
                    throw new Error('Unknown action');
            }
            this.deadline = Date.now() + this.duration;
            await new Promise(resolve => setTimeout(resolve, REACTION_TIME));
            return true;
        });
        return !!done;
    }

    private run<T>(task: (page: Page) => Promise<T>): Promise<T | undefined> {
        const result = this.queue.then(async () => {
            //check again when it is our turn, the login can be done by now
            if (!this.page || !this.isActive()) {
                return undefined;
            }
            let timer: NodeJS.Timeout | undefined;
            const timeout = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('The login browser does not react')), ACTION_TIMEOUT);
            });
            try {
                return await Promise.race([task(this.page), timeout]);
            } finally {
                clearTimeout(timer);
            }
        });
        this.queue = result.catch(() => undefined);
        return result;
    }
}
