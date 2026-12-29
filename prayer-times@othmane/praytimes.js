// Offline prayer-time calculations based on the standard astronomical method
// popularized by PrayTimes.org (Hamid Zarrabi-Zadeh, MIT license).
// No network access or external binaries are used.

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const dtr = deg => deg * DEG2RAD;
const rtd = rad => rad * RAD2DEG;
const fix = deg => ((deg % 360) + 360) % 360;
const fixHour = hour => ((hour % 24) + 24) % 24;

export const PRAYER_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const ALERT_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

export const METHODS = {
    MWL:     {label: 'Muslim World League (18° / 17°)', fajr: 18, isha: 17},
    ISNA:    {label: 'ISNA (15° / 15°)', fajr: 15, isha: 15},
    EGYPT:   {label: 'Egyptian General Authority (19.5° / 17.5°)', fajr: 19.5, isha: 17.5},
    MAKKAH:  {label: 'Umm al-Qura, Makkah (18.5° / +90 min)', fajr: 18.5, ishaMinutes: 90},
    KARACHI: {label: 'University of Karachi (18° / 18°)', fajr: 18, isha: 18},
    TEHRAN:  {label: 'Institute of Geophysics, Tehran (17.7° / 14°)', fajr: 17.7, isha: 14},
    TURKEY:  {label: 'Diyanet, Turkey (18° / 17°)', fajr: 18, isha: 17},
    JAFARI:  {label: 'Jafari / Shia Ithna Ashari (16° / 14°)', fajr: 16, isha: 14},
    CUSTOM:  {label: 'Custom angles', fajr: null, isha: null},
};

// Julian day number at 0h of the given Gregorian calendar date.
function julianDate(year, month, day) {
    let y = year;
    let m = month;
    if (m <= 2) {
        y -= 1;
        m += 12;
    }
    const A = Math.floor(y / 100);
    const B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) +
        Math.floor(30.6001 * (m + 1)) + day + B - 1524.5;
}

// Sun declination (degrees) and equation of time (hours) for a Julian date.
function sunPosition(jd) {
    const D = jd - 2451545.0;
    const g = fix(357.529 + 0.98560028 * D);
    const q = fix(280.459 + 0.98564736 * D);
    const L = fix(q + 1.915 * Math.sin(dtr(g)) + 0.020 * Math.sin(dtr(2 * g)));
    const e = 23.439 - 0.00000036 * D;

    const decl = rtd(Math.asin(Math.sin(dtr(e)) * Math.sin(dtr(L))));
    const ra = fixHour(rtd(Math.atan2(
        Math.cos(dtr(e)) * Math.sin(dtr(L)), Math.cos(dtr(L)))) / 15);
    let eqt = q / 15 - ra;
    if (eqt < -12)
        eqt += 24;
    else if (eqt > 12)
        eqt -= 24;

    return {decl, eqt};
}

// Hour angle (hours from solar noon) at which the sun reaches altitudeDeg.
// Returns null when the sun never reaches that altitude on that day.
function hourAngleForAltitude(altitudeDeg, declDeg, latDeg) {
    const denom = Math.cos(dtr(declDeg)) * Math.cos(dtr(latDeg));
    if (Math.abs(denom) < 1e-9)
        return null;
    const cosH = (Math.sin(dtr(altitudeDeg)) -
        Math.sin(dtr(declDeg)) * Math.sin(dtr(latDeg))) / denom;
    if (cosH < -1 || cosH > 1)
        return null;
    return rtd(Math.acos(cosH)) / 15;
}

// Sun altitude at which the shadow length equals factor times the object height.
function asrAltitude(declDeg, latDeg, school) {
    const factor = school === 'hanafi' ? 2 : 1;
    const zenithDistance = Math.abs(latDeg - declDeg);
    return rtd(Math.atan(1 / (factor + Math.tan(dtr(zenithDistance)))));
}

function hoursToDate(year, month, day, hours) {
    if (hours === null || !Number.isFinite(hours))
        return null;
    const date = new Date(year, month - 1, day, 0, 0, 0, 0);
    date.setMinutes(Math.round(hours * 60));
    return date;
}

/**
 * Compute prayer times for one local calendar day.
 * Returns a map of prayer key -> local Date (or null when unreachable).
 */
export function computePrayerTimes({
    lat,
    lon,
    date = new Date(),
    method = 'MWL',
    fajrAngle = 18,
    ishaAngle = 17,
    asrSchool = 'standard',
    highLatRule = 'seventh',
}) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const tz = -new Date(year, month - 1, day, 12).getTimezoneOffset() / 60;
    const jd0 = julianDate(year, month, day);

    const preset = METHODS[method] ?? METHODS.MWL;
    const fajrDeg = preset.fajr ?? fajrAngle;
    const ishaMinutes = preset.ishaMinutes ?? null;
    const ishaDeg = preset.isha ?? ishaAngle;

    const ctx = {jd0, lat, lon, tz};

    const timeForAltitude = (altitudeDeg, guessHours, direction) => {
        const {decl, eqt} = sunPosition(jd0 + guessHours / 24);
        const noon = 12 + tz - lon / 15 - eqt;
        const angleHours = hourAngleForAltitude(altitudeDeg, decl, lat);
        if (angleHours === null)
            return null;
        return direction === 'before' ? noon - angleHours : noon + angleHours;
    };

    // Iterate a few times so each sun position is evaluated near its own time.
    let t = {fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 19};
    for (let i = 0; i < 3; i++) {
        const next = {};
        next.fajr = timeForAltitude(-fajrDeg, t.fajr, 'before');
        next.sunrise = timeForAltitude(-0.833, t.sunrise, 'before');
        next.dhuhr = 12 + tz - lon / 15 - sunPosition(jd0 + t.dhuhr / 24).eqt;
        const asrDecl = sunPosition(jd0 + t.asr / 24).decl;
        next.asr = timeForAltitude(asrAltitude(asrDecl, lat, asrSchool), t.asr, 'after');
        next.maghrib = timeForAltitude(-0.833, t.maghrib, 'after');
        next.isha = ishaMinutes !== null
            ? (next.maghrib !== null ? next.maghrib + ishaMinutes / 60 : null)
            : timeForAltitude(-ishaDeg, t.isha, 'after');
        t = next;
    }

    // High-latitude fallback when the sun never reaches the Fajr/Isha angle.
    if ((t.fajr === null || t.isha === null) && highLatRule !== 'angle' &&
        t.sunrise !== null && t.maghrib !== null) {
        const night = (t.sunrise + 24) - t.maghrib;
        const fraction = highLatRule === 'middle' ? 0.5 : 1 / 7;
        if (t.fajr === null)
            t.fajr = t.sunrise - night * fraction;
        if (t.isha === null && ishaMinutes === null)
            t.isha = t.maghrib + night * fraction;
    }

    const result = {};
    for (const key of PRAYER_KEYS)
        result[key] = hoursToDate(year, month, day, t[key]);
    return result;
}

export function formatTime(date, use24h = true) {
    if (!date)
        return '--:--';
    let hour = date.getHours();
    const minute = String(date.getMinutes()).padStart(2, '0');
    if (use24h)
        return `${String(hour).padStart(2, '0')}:${minute}`;
    const suffix = hour < 12 ? ' AM' : ' PM';
    hour = hour % 12 || 12;
    return `${hour}:${minute}${suffix}`;
}

// Expand a leading '~' in a user-supplied path. `homeDir` is passed in by
// the caller (GLib.get_home_dir()) so this module stays UI/process agnostic.
export function expandPath(path, homeDir) {
    const trimmed = (path ?? '').trim();
    if (!trimmed)
        return null;
    if (trimmed === '~')
        return homeDir;
    if (trimmed.startsWith('~/'))
        return `${homeDir}/${trimmed.slice(2)}`;
    return trimmed;
}

// Read the calculation settings from a Gio.Settings-like object and compute
// prayer times. Shared by extension.js and prefs.js to avoid duplicated code.
export function computeFromSettings(settings, date = new Date()) {
    return computePrayerTimes({
        lat: settings.get_double('latitude'),
        lon: settings.get_double('longitude'),
        date,
        method: settings.get_string('method'),
        fajrAngle: settings.get_double('fajr-angle'),
        ishaAngle: settings.get_double('isha-angle'),
        asrSchool: settings.get_string('asr-school'),
        highLatRule: settings.get_string('high-lat-rule'),
    });
}

// Resolve the effective 24h preference. `systemClockFormat` is the value of
// org.gnome.desktop.interface clock-format ('24h' or '12h').
export function is24HourFormat(format, systemClockFormat) {
    if (format === '24h')
        return true;
    if (format === '12h')
        return false;
    return systemClockFormat === '24h';
}

export function formatCountdown(milliseconds) {
    const total = Math.max(0, Math.floor(milliseconds / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours > 0)
        return `${hours}h ${String(minutes).padStart(2, '0')}m`;
    if (minutes > 0)
        return `${minutes}m`;
    return `${seconds}s`;
}
