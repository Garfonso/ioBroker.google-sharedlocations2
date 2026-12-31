"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updatePresence = updatePresence;
/**
 * Update the presence of a person with a new location.
 *
 * @param previous - presence before
 * @param present - whether the new location is at home
 * @param timestamp - time of the new location
 * @returns presence now. Coming and going is only noticed if it was known before where the person was.
 */
function updatePresence(previous, present, timestamp) {
    const changed = previous.present !== null && previous.present !== present;
    return {
        present,
        lastArrival: changed && present ? timestamp : previous.lastArrival,
        lastDeparture: changed && !present ? timestamp : previous.lastDeparture,
    };
}
//# sourceMappingURL=presence.js.map