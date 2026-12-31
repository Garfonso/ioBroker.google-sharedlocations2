import type { User } from './User';

/** Answer of a command that failed, as described in the catalog of shared commands. */
export interface CommandError {
    /** Text for a human */
    error: string;
    /** Code for a program */
    reason: string;
    /** Names to choose from */
    candidates?: string[];
}

/**
 * Find the person somebody asks for. An exact id or name wins over a part of the name.
 *
 * @param users - all known persons
 * @param query - id or name, upper and lower case do not matter
 * @returns the person or the error to answer with
 */
export function findPerson(users: User[], query: unknown): User | CommandError {
    const names = (list: User[]): string[] => list.map(user => user.name || user.id || '');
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
