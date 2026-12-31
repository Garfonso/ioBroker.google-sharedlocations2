"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.findPerson = findPerson;
/**
 * Find the person somebody asks for. An exact id or name wins over a part of the name.
 *
 * @param users - all known persons
 * @param query - id or name, upper and lower case do not matter
 * @returns the person or the error to answer with
 */
function findPerson(users, query) {
    const names = (list) => list.map(user => user.name || user.id || '');
    const wanted = typeof query === 'string' || typeof query === 'number' ? String(query).trim().toLowerCase() : '';
    if (!wanted) {
        return { error: 'Parameter "person" is missing: id or name of the person.', reason: 'BAD_REQUEST' };
    }
    if (!users.length) {
        return { error: 'No locations received from Google yet.', reason: 'NOT_CONNECTED' };
    }
    const byId = users.find(user => user.id?.toLowerCase() === wanted);
    if (byId) {
        return byId;
    }
    let matches = users.filter(user => user.name?.toLowerCase() === wanted);
    if (!matches.length) {
        matches = users.filter(user => user.name?.toLowerCase().includes(wanted));
    }
    if (matches.length === 1) {
        return matches[0];
    }
    return matches.length
        ? { error: `Several persons match "${wanted}".`, reason: 'AMBIGUOUS', candidates: names(matches) }
        : { error: `Nobody named "${wanted}" shares a location.`, reason: 'NOT_FOUND', candidates: names(users) };
}
//# sourceMappingURL=persons.js.map