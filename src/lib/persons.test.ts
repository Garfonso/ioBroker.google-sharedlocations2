import { expect } from 'chai';
import { findPerson } from './persons';
import type { User } from './User';

describe('findPerson', () => {
    const anna = { id: '1', name: 'Anna' } as User;
    const annaMaria = { id: '2', name: 'Anna Maria' } as User;
    const ben = { id: '3', name: 'Ben Example' } as User;
    const users = [annaMaria, anna, ben];

    it('finds by id, name and part of the name', () => {
        expect(findPerson(users, '2')).to.equal(annaMaria);
        expect(findPerson(users, ' anna ')).to.equal(anna);
        expect(findPerson(users, 'ben')).to.equal(ben);
    });

    it('explains why nobody was found', () => {
        expect(findPerson(users, 'ann')).to.deep.include({ reason: 'AMBIGUOUS', candidates: ['Anna Maria', 'Anna'] });
        expect(findPerson(users, 'carl')).to.deep.include({ reason: 'NOT_FOUND' });
        expect(findPerson(users, undefined)).to.deep.include({ reason: 'BAD_REQUEST' });
        expect(findPerson([], 'anna')).to.deep.include({ reason: 'NOT_CONNECTED' });
    });
});
