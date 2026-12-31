"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HELP = exports.COMMANDS = void 0;
/** The commands onMessage answers. `write`: it changes something. `standard`: it follows the shared catalog. */
exports.COMMANDS = [
    { command: 'help', write: false },
    { command: 'getLocation', write: false, standard: 'presence.getLocation' },
    { command: 'getUsers', write: false },
];
/** Description of the adapter for AI agents and authors of scripts, see the message "help" in the ioBroker docs. */
exports.HELP = `ioBroker.google-sharedlocations2: reads the locations that people share with a Google account in
Google Maps. An agent can ask where a person is. It cannot change anything at Google.

Commands (sendTo google-sharedlocations2.0):
- getLocation {person}: last known location of a person; person = id or name (string, a part of the name is enough);
  answer {id, name, lat, lon, accuracy?, ts, place?, address?, battery?}: accuracy in meters, ts = time of the location
  in ms since 1970, place = name of the geofence the person is in, battery of the phone in percent;
  or {error, reason, candidates?} with reason BAD_REQUEST, NOT_CONNECTED, NOT_FOUND or AMBIGUOUS
- help {}: this text; answer {help, commands}
- getUsers: for the settings, not for agents

The command getLocation follows the shared catalog of sendTo commands (presence.getLocation).

States (google-sharedlocations2.0.*):
- users.<id>.lat, long, accuracy, address, battery, name: the same data as states
- fences.<id>: true while the person of this geofence is inside

How to talk to the user:
- Locations of people are private. Tell them only to the user who asks, and never send them to somebody else or
  another service without an explicit request.
- Prefer the place or the address over coordinates. Say how old the location is if ts is more than some minutes ago.
- Use names instead of ids. If the answer is AMBIGUOUS, ask which of the candidates is meant.`;
//# sourceMappingURL=help.js.map