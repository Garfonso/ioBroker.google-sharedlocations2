import { expect } from 'chai';
import { RemoteControl } from './RemoteControl';

describe('RemoteControl', () => {
    function create(url = 'https://accounts.google.com/v3/signin'): {
        remote: RemoteControl;
        done: string[];
        page: any;
    } {
        const done: string[] = [];
        const page = {
            url: () => url,
            viewport: () => ({ width: 801, height: 601 }),
            screenshot: () => Promise.resolve('abc'),
            mouse: { click: (x: number, y: number) => Promise.resolve(done.push(`click ${x} ${y}`)) },
            keyboard: {
                type: (text: string) => Promise.resolve(done.push(`type ${text}`)),
                press: (key: string) => Promise.resolve(done.push(`key ${key}`)),
            },
        };
        const remote = new RemoteControl();
        remote.begin(page as any, 60);
        return { remote, done, page };
    }

    it('operates the browser in the given order', async () => {
        const { remote, done } = create();
        await Promise.all([
            remote.execute({ action: 'click', x: 0.5, y: 2 }),
            remote.execute({ action: 'type', text: 'secret' }),
            remote.execute({ action: 'key', key: 'Enter' }),
        ]);
        expect(done).to.deep.equal(['click 400 600', 'type secret', 'key Enter']);
        expect(await remote.screenshot()).to.equal('data:image/jpeg;base64,abc');
    }).timeout(5000);

    it('does nothing outside of the Google login', async () => {
        const { remote, done } = create('https://myaccount.google.com/');
        expect(await remote.execute({ action: 'type', text: 'x' })).to.equal(false);
        expect(await remote.screenshot()).to.equal(undefined);
        expect(done).to.deep.equal([]);
    });

    it('does nothing after the end or a cancel', async () => {
        const ended = create();
        ended.remote.end();
        expect(await ended.remote.execute({ action: 'type', text: 'x' })).to.equal(false);
        const cancelled = create();
        cancelled.remote.cancel();
        expect(await cancelled.remote.execute({ action: 'type', text: 'x' })).to.equal(false);
        expect([...ended.done, ...cancelled.done]).to.deep.equal([]);
    });

    it('refuses unknown actions and keys', async () => {
        const { remote, done } = create();
        for (const input of [{ action: 'goto' }, { action: 'key', key: 'F12' }, { action: 'click', x: 'a' }]) {
            await remote.execute(input).then(
                () => expect.fail('must be refused'),
                e => expect(e).to.be.instanceOf(Error),
            );
        }
        expect(done).to.deep.equal([]);
    });
});
