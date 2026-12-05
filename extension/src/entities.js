// Things in the recognised text that can be acted on: links, emails, QR codes.
//
// No GNOME imports, so it can be unit-tested with node (see ../tests).

const TRIM = /^[("'“‘<[]+|[)"'”’>\].,;:!?]+$/g;
const URL = /^(https?:\/\/\S+|www\.[^\s.]+\.\S+)$/i;
// a bare domain only counts with a common top-level domain, so "file.pdf" isn't a link
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|io|app|dev|gov|edu|co|uk|de|fr|eg|me|ai|tv|info)(\/\S*)?$/i;
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;

/**
 * @param {string} text one word
 * @returns {string | null} the URI it links to: a web address or an email
 */
export function linkOf(text) {
    const t = text.replace(TRIM, '');
    if (EMAIL.test(t))
        return `mailto:${t}`;
    if (/^https?:\/\//i.test(t))
        return URL.test(t) ? t : null;
    if (URL.test(t) || DOMAIN.test(t))
        return `https://${t}`;
    return null;
}

/** @returns {string} at most `n` characters, with an ellipsis when cut */
export function shorten(text, n) {
    const oneLine = text.replace(/\s+/g, ' ').trim();
    return oneLine.length > n ? `${oneLine.slice(0, n - 1).trimEnd()}…` : oneLine;
}

/**
 * @typedef {object} QrInfo what a QR code holds, for people
 * @property {string} label short description, e.g. `Wi-Fi “home”`
 * @property {string} copyText what "Copy" copies
 * @property {string} copyLabel the button's label
 * @property {string} copied the confirmation, e.g. `Copied Wi-Fi password`
 * @property {string | null} uri what "Open" opens, if anything
 */

/**
 * @param {string} data a QR code's contents
 * @returns {QrInfo}
 */
export function describeQr(data) {
    const wifi = /^WIFI:/i.test(data) ? parseWifi(data) : null;
    if (wifi) {
        const name = shorten(wifi.S ?? '', 24);
        return wifi.P
            ? {label: `Wi-Fi “${name}”`, copyText: wifi.P, copyLabel: 'Copy password', copied: 'Copied Wi-Fi password', uri: null}
            : {label: `Wi-Fi “${name}” (open)`, copyText: wifi.S ?? '', copyLabel: 'Copy name', copied: 'Copied Wi-Fi name', uri: null};
    }
    const uri = /^(https?|mailto|tel|geo|sms):/i.test(data.trim()) ? data.trim() : null;
    const label = uri ? shorten(uri.replace(/^(https?:\/\/(www\.)?|mailto:|tel:)/i, ''), 36) : shorten(data, 36);
    return {label, copyText: data, copyLabel: 'Copy', copied: `Copied “${shorten(data, 40)}”`, uri};
}

// WIFI:S:<name>;T:<WPA|WEP|nopass>;P:<password>;H:<hidden>;;  (\ escapes ; , : \ ")
function parseWifi(data) {
    const fields = {};
    const re = /([A-Z]):((?:\\.|[^;])*);/gi;
    for (const [, key, value] of data.slice(5).matchAll(re))
        fields[key.toUpperCase()] = value.replace(/\\(.)/g, '$1');
    return fields;
}
