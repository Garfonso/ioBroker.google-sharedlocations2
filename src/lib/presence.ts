/** Whether a person is at home and since when. Times in ms since 1970, null while not known. */
export interface Presence {
    /** true if the person is at home */
    present: boolean | null;
    /** when the person came home the last time */
    lastArrival: number | null;
    /** when the person left home the last time */
    lastDeparture: number | null;
}

/**
 * Update the presence of a person with a new location.
 *
 * @param previous - presence before
 * @param present - whether the new location is at home
 * @param timestamp - time of the new location
 * @returns presence now. Coming and going is only noticed if it was known before where the person was.
 */
export function updatePresence(previous: Presence, present: boolean, timestamp: number): Presence {
    const changed = previous.present !== null && previous.present !== present;
    return {
        present,
        lastArrival: changed && present ? timestamp : previous.lastArrival,
        lastDeparture: changed && !present ? timestamp : previous.lastDeparture,
    };
}
