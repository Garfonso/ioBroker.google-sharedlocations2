import { expect } from 'chai';
import { Fence } from './Fence';
import { createSystemHome, getHomeOptions, SYSTEM_HOME } from './home';
import type { User } from './User';

describe('home', () => {
    const at = (lat: number): User => ({ id: '1', lat, long: 10 }) as User;

    it('uses the location of the system, also if it is a string', () => {
        for (const latitude of [50, '50', '50,0']) {
            const home = createSystemHome({ latitude, longitude: '10' }, 200);
            expect(home?.isInsideFence(at(50.001))).to.equal(true); //111 m
            expect(home?.isInsideFence(at(50.003))).to.equal(false); //333 m
        }
    });

    it('uses 100 m if there is no radius', () => {
        for (const radius of [undefined, null, 0, '', 'x']) {
            expect(createSystemHome({ latitude: 50, longitude: 10 }, radius)?.radius).to.equal(100);
        }
    });

    it('has no home if the system has no location', () => {
        for (const location of [undefined, {}, { latitude: '', longitude: '' }, { latitude: 50 }]) {
            expect(createSystemHome(location, 100)).to.equal(undefined);
        }
    });

    it('offers no home, the system and all geofences', () => {
        const options = getHomeOptions([new Fence('Work', 1, 1, 1, '1', 'work')], 'de');
        expect(options.map(option => option.value)).to.deep.equal(['', SYSTEM_HOME, 'work']);
        expect(options[0].label).to.equal('nicht eingerichtet');
        expect(getHomeOptions([], undefined)[0].label).to.equal('not configured');
    });
});
