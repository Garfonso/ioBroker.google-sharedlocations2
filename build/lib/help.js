"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HELP = exports.COMMANDS = void 0;
/** The commands onMessage answers. `write`: it changes something. `standard`: it follows the shared catalog. */
exports.COMMANDS = [
    { command: 'help', write: false },
    { command: 'getLocation', write: false, standard: 'presence.getLocation' },
    { command: 'getPersons', write: false, standard: 'presence.getPersons' },
    { command: 'getHealth', write: false },
    { command: 'getFences', write: false },
    { command: 'getRemoteLoginUrl', write: false },
    { command: 'remoteLogin', write: true },
    { command: 'getUsers', write: false },
];
/** Description of the adapter for AI agents and authors of scripts, see the message "help" in the ioBroker docs. */
exports.HELP = `ioBroker.google-sharedlocations2: reads the locations that people share with a Google account in
Google Maps. An agent can ask where a person is and who is at home. It cannot change anything at Google.

Commands (sendTo google-sharedlocations2.0):
- getLocation {person}: last known location of a person; person = id or name (string, a part of the name is enough);
  answer {id, name, lat, lon, accuracy?, ts, place?, address?, battery?}: accuracy in meters, ts = time of the location
  in ms since 1970, place = name of the geofence the person is in or home, battery of the phone in percent;
  or {error, reason, candidates?} with reason BAD_REQUEST, NOT_CONNECTED, NOT_FOUND or AMBIGUOUS
- getPersons {}: who is at home; answer {persons: [{id, name, kind: 'person', present, lastArrival, lastDeparture, ts}],
  hint?}: present = true at home, false away, null not known; times in ms since 1970, null if not known;
  ts = time of the location this is based on; hint if no home is configured, then present is always null;
  or {error, reason: 'NOT_CONNECTED'} before the first locations arrived
- getHealth {}: problems with the Google login that the user has to repair; answer
  [{check, severity, lens, title, message}] with title and message as {en, de, ...}, an empty list if all is fine
- help {}: this text; answer {help, commands}
- getUsers, getFences, getRemoteLoginUrl, remoteLogin: for the settings, not for agents

The commands getLocation and getPersons follow the shared catalog of sendTo commands (presence.getLocation,
presence.getPersons).

States (google-sharedlocations2.0.*):
- users.<id>.lat, long, accuracy, address, battery, name: the same data as states
- users.<id>.atHome, lastArrival, lastDeparture: the same as in getPersons, only if a home is configured
- fences.<id>: true while the person of this geofence is inside

How to talk to the user:
- Locations of people are private. Tell them only to the user who asks, and never send them to somebody else or
  another service without an explicit request.
- Prefer the place or the address over coordinates. Say how old the location is if ts is more than some minutes ago.
- Use names instead of ids. If the answer is AMBIGUOUS, ask which of the candidates is meant.`;
//# sourceMappingURL=help.js.map