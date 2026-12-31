"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_HOME_RADIUS = exports.SYSTEM_HOME = void 0;
exports.getHomeOptions = getHomeOptions;
exports.createSystemHome = createSystemHome;
const Fence_1 = require("./Fence");
/** Value of the setting homeFence for the location in the system settings instead of a geofence. */
exports.SYSTEM_HOME = '@system';
/** Used if no radius is configured, in meters. */
exports.DEFAULT_HOME_RADIUS = 100;
/** Entries for the selection of the home that are not geofences. */
const LABELS = {
    none: {
        en: 'not configured',
        de: 'nicht eingerichtet',
        ru: 'не настроено',
        pt: 'não configurado',
        nl: 'niet ingesteld',
        fr: 'non configuré',
        it: 'non configurato',
        es: 'no configurado',
        pl: 'nie skonfigurowano',
        uk: 'не налаштовано',
        'zh-cn': '未配置',
    },
    system: {
        en: 'Location from the ioBroker system settings',
        de: 'Standort aus den ioBroker-Systemeinstellungen',
        ru: 'Местоположение из системных настроек ioBroker',
        pt: 'Localização das definições do sistema ioBroker',
        nl: 'Locatie uit de ioBroker-systeeminstellingen',
        fr: "Emplacement des paramètres système d'ioBroker",
        it: 'Posizione dalle impostazioni di sistema di ioBroker',
        es: 'Ubicación de la configuración del sistema de ioBroker',
        pl: 'Lokalizacja z ustawień systemowych ioBroker',
        uk: 'Розташування із системних налаштувань ioBroker',
        'zh-cn': 'ioBroker 系统设置中的位置',
    },
};
/**
 * Get the entries for the selection of the home.
 *
 * @param fences - configured geofences
 * @param language - language of the system
 * @returns entries for selectSendTo
 */
function getHomeOptions(fences, language) {
    return [
        { value: '', label: LABELS.none[language || 'en'] || LABELS.none.en },
        { value: exports.SYSTEM_HOME, label: LABELS.system[language || 'en'] || LABELS.system.en },
        ...fences.map(fence => ({ value: fence.fenceId, label: fence.name || fence.fenceId })),
    ];
}
/**
 * Create the home from the location in the system settings.
 *
 * @param location - common part of system.config. The coordinates can be strings there.
 * @param location.latitude - latitude of the system
 * @param location.longitude - longitude of the system
 * @param radius - in meters
 * @returns home or undefined if the system has no location
 */
function createSystemHome(location, radius) {
    const [latitude, longitude] = [location?.latitude, location?.longitude].map(value => parseFloat(String(value ?? '').replace(',', '.')));
    const meters = Number(radius) > 0 ? Number(radius) : exports.DEFAULT_HOME_RADIUS;
    //the home is for everybody, but a geofence is only valid with a user
    const home = new Fence_1.Fence('home', latitude, longitude, meters, '*', exports.SYSTEM_HOME);
    return home.valid ? home : undefined;
}
//# sourceMappingURL=home.js.map