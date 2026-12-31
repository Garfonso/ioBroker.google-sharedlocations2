import { expect } from 'chai';
import { updatePresence } from './presence';

describe('updatePresence', () => {
    const unknown = { present: null, lastArrival: null, lastDeparture: null };

    it('does not invent an arrival for the first location', () => {
        expect(updatePresence(unknown, true, 5)).to.deep.equal({ ...unknown, present: true });
    });

    it('remembers when somebody came and left', () => {
        const away = updatePresence({ ...unknown, present: true }, false, 10);
        expect(away).to.deep.equal({ present: false, lastArrival: null, lastDeparture: 10 });
        const back = updatePresence(away, true, 20);
        expect(back).to.deep.equal({ present: true, lastArrival: 20, lastDeparture: 10 });
        expect(updatePresence(back, true, 30)).to.deep.equal(back);
    });
});
