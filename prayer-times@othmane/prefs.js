import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gst from 'gi://Gst';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import * as PrayTimes from './praytimes.js';

const METHOD_KEYS = Object.keys(PrayTimes.METHODS);

const DBUS_BUS_NAME = 'org.gnome.shell.extensions.prayer_times';
const DBUS_OBJECT_PATH = '/org/gnome/shell/extensions/prayer_times';
const DBUS_INTERFACE_NAME = 'org.gnome.shell.extensions.prayer_times';

// Translation functions may only be called once the preferences extension is loaded.
const asrSchools = () => [
    {key: 'standard', label: _('Standard (Shafi\'i, Maliki, Hanbali)')},
    {key: 'hanafi', label: _('Hanafi')},
];
const highLatRules = () => [
    {key: 'seventh', label: _('One seventh of the night')},
    {key: 'middle', label: _('Middle of the night')},
    {key: 'angle', label: _('Angle based (skip if unreachable)')},
];
const timeFormats = () => [
    {key: 'system', label: _('Follow system clock')},
    {key: '24h', label: _('24-hour')},
    {key: '12h', label: _('12-hour (AM / PM)')},
];

function addDoubleRow(group, title, key, settings, min, max, digits, step) {
    const row = new Adw.ActionRow({title});
    const spin = Gtk.SpinButton.new_with_range(min, max, step);
    spin.set_digits(digits);
    spin.set_valign(Gtk.Align.CENTER);
    settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(spin);
    row.activatable_widget = spin;
    group.add(row);
    return {row, spin};
}

function addComboRow(group, title, key, settings, items, onChange) {
    const row = new Adw.ComboRow({title});
    const model = Gtk.StringList.new(items.map(item => item.label));
    row.model = model;
    const initial = Math.max(0, items.findIndex(item => item.key === settings.get_string(key)));
    row.set_selected(initial);
    row.connect('notify::selected', () => {
        const selected = items[row.get_selected()];
        if (selected)
            settings.set_string(key, selected.key);
        if (onChange)
            onChange();
    });
    group.add(row);
    return row;
}

export default class PrayerTimesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(620, 700);
        window.set_title(_('Prayer Times'));

        const locationPage = this._buildLocationPage(settings);
        const calcPage = this._buildCalculationPage(settings);
        const alertsPage = this._buildAlertsPage(settings, window);

        window.add(locationPage);
        window.add(calcPage);
        window.add(alertsPage);

        const updatePreview = () => this._updatePreview(settings);
        settings.connect('changed', updatePreview);
        updatePreview();
    }

    _buildLocationPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Location'),
            icon_name: 'mark-location-symbolic',
        });
        const group = new Adw.PreferencesGroup({
            title: _('Coordinates'),
            description: _('Enter your latitude and longitude manually. Marrakech (31.6342, -7.9999) is set by default.'),
        });

        addDoubleRow(group, _('Latitude'), 'latitude', settings, -90, 90, 4, 0.0001);
        addDoubleRow(group, _('Longitude'), 'longitude', settings, -180, 180, 4, 0.0001);

        const nameRow = new Adw.ActionRow({title: _('Location name')});
        const entry = new Gtk.Entry({valign: Gtk.Align.CENTER, hexpand: true});
        settings.bind('location-name', entry, 'text', Gio.SettingsBindFlags.DEFAULT);
        nameRow.add_suffix(entry);
        nameRow.activatable_widget = entry;
        group.add(nameRow);

        page.add(group);
        page.add(this._buildPreviewGroup(settings));
        return page;
    }

    _buildPreviewGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Today\'s times (preview)'),
            description: _('Updates automatically as you change location or calculation settings.'),
        });
        this._previewRows = {};
        for (const key of PrayTimes.PRAYER_KEYS) {
            const row = new Adw.ActionRow({title: this._prayerName(key)});
            const label = new Gtk.Label({
                label: '--:--',
                valign: Gtk.Align.CENTER,
                css_classes: ['dim-label'],
            });
            row.add_suffix(label);
            group.add(row);
            this._previewRows[key] = label;
        }
        return group;
    }

    _buildCalculationPage(settings) {
        const page = new Adw.PreferencesPage({
            title: _('Calculation'),
            icon_name: 'accessories-calculator-symbolic',
        });
        const group = new Adw.PreferencesGroup({title: _('Calculation method')});

        addComboRow(group, _('Preset'), 'method', settings,
            METHOD_KEYS.map(key => ({key, label: PrayTimes.METHODS[key].label})),
            () => this._syncCustomSensitivity(settings));

        const {row: fajrRow, spin: fajrSpin} =
            addDoubleRow(group, _('Custom Fajr angle (°)'), 'fajr-angle', settings, 5, 25, 1, 0.1);
        const {row: ishaRow, spin: ishaSpin} =
            addDoubleRow(group, _('Custom Isha angle (°)'), 'isha-angle', settings, 5, 25, 1, 0.1);
        this._customRows = [fajrRow, ishaRow];
        this._syncCustomSensitivity(settings);

        addComboRow(group, _('Asr school'), 'asr-school', settings, asrSchools());
        addComboRow(group, _('High-latitude rule'), 'high-lat-rule', settings, highLatRules());
        addComboRow(group, _('Time format'), 'time-format', settings, timeFormats());

        fajrSpin.connect('value-changed', () => this._syncCustomSensitivity(settings));
        ishaSpin.connect('value-changed', () => this._syncCustomSensitivity(settings));
        page.add(group);
        return page;
    }

    _syncCustomSensitivity(settings) {
        const custom = settings.get_string('method') === 'CUSTOM';
        for (const row of this._customRows ?? [])
            row.set_sensitive(custom);
    }

    _buildAlertsPage(settings, window) {
        const page = new Adw.PreferencesPage({
            title: _('Display & Alerts'),
            icon_name: 'preferences-system-notifications-symbolic',
        });

        const displayGroup = new Adw.PreferencesGroup({title: _('Top bar')});
        const countdown = new Adw.SwitchRow({
            title: _('Show countdown'),
            subtitle: _('Show time remaining until the next prayer instead of its time'),
        });
        settings.bind('show-countdown', countdown, 'active', Gio.SettingsBindFlags.DEFAULT);
        displayGroup.add(countdown);
        page.add(displayGroup);

        const notifyGroup = new Adw.PreferencesGroup({title: _('Notifications')});
        const notify = new Adw.SwitchRow({
            title: _('Desktop notifications'),
            subtitle: _('Notify when each prayer begins'),
        });
        settings.bind('notify', notify, 'active', Gio.SettingsBindFlags.DEFAULT);
        notifyGroup.add(notify);

        const leadRow = new Adw.ActionRow({title: _('Notify before prayer (minutes)')});
        const leadSpin = Gtk.SpinButton.new_with_range(0, 30, 1);
        leadSpin.set_valign(Gtk.Align.CENTER);
        leadSpin.set_value(settings.get_int('notify-lead-minutes'));
        leadSpin.connect('value-changed', () =>
            settings.set_int('notify-lead-minutes', leadSpin.get_value_as_int()));
        settings.connect('changed::notify-lead-minutes', () =>
            leadSpin.set_value(settings.get_int('notify-lead-minutes')));
        leadRow.add_suffix(leadSpin);
        leadRow.activatable_widget = leadSpin;
        notifyGroup.add(leadRow);
        page.add(notifyGroup);

        const adhanGroup = new Adw.PreferencesGroup({
            title: _('Adhan'),
            description: _('Play an audio file when the prayer alert fires.'),
        });
        const adhanEnabled = new Adw.SwitchRow({title: _('Play adhan')});
        settings.bind('adhan-enabled', adhanEnabled, 'active', Gio.SettingsBindFlags.DEFAULT);
        adhanGroup.add(adhanEnabled);

        const fileRow = new Adw.ActionRow({title: _('Audio file')});
        const fileEntry = new Gtk.Entry({hexpand: true, valign: Gtk.Align.CENTER});
        settings.bind('adhan-file', fileEntry, 'text', Gio.SettingsBindFlags.DEFAULT);
        const browse = new Gtk.Button({
            label: _('Browse…'),
            valign: Gtk.Align.CENTER,
        });
        browse.connect('clicked', () => this._chooseAdhanFile(settings, window, fileEntry));
        fileRow.add_suffix(fileEntry);
        fileRow.add_suffix(browse);
        adhanGroup.add(fileRow);

        this._settings = settings;
        const volumeRow = new Adw.ActionRow({title: _('Volume')});
        const volume = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 1, 0.05);
        volume.set_valign(Gtk.Align.CENTER);
        volume.set_size_request(160, -1);
        volume.set_value(settings.get_double('adhan-volume'));
        // Gtk.Scale has no 'value' property; the value lives on its adjustment.
        settings.bind('adhan-volume', volume.get_adjustment(), 'value', Gio.SettingsBindFlags.DEFAULT);
        const volumeLabel = new Gtk.Label({
            label: `${Math.round(settings.get_double('adhan-volume') * 100)}%`,
            valign: Gtk.Align.CENTER,
        });
        volumeLabel.set_size_request(42, -1);
        // Live-apply slider drags to the test player immediately; the
        // settings binding above drives the real (extension) player.
        volume.get_adjustment().connect('value-changed', () => {
            const value = Math.max(0, Math.min(1, volume.get_adjustment().value));
            volumeLabel.label = `${Math.round(value * 100)}%`;
            this._applyLocalVolume(value);
        });
        const volumeBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 6,
            valign: Gtk.Align.CENTER,
        });
        volumeBox.append(volume);
        volumeBox.append(volumeLabel);
        volumeRow.add_suffix(volumeBox);
        adhanGroup.add(volumeRow);

        const testRow = new Adw.ActionRow({title: _('Test alerts')});
        const testNotify = new Gtk.Button({label: _('Notification'), valign: Gtk.Align.CENTER});
        testNotify.connect('clicked', () => this._testNotification(settings));
        const testAdhan = new Gtk.Button({label: _('Adhan'), valign: Gtk.Align.CENTER});
        const stopAdhan = new Gtk.Button({label: _('Stop adhan'), valign: Gtk.Align.CENTER});
        this._stopAdhanButton = stopAdhan;
        testAdhan.connect('clicked', () => this._testAdhan(settings));
        stopAdhan.connect('clicked', () => this._stopAdhan());
        window.connect('map', () => this._syncStopButton());
        window.connect('close-request', () => this._stopAdhan());
        const buttons = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, valign: Gtk.Align.CENTER});
        buttons.append(testNotify);
        buttons.append(testAdhan);
        buttons.append(stopAdhan);
        testRow.add_suffix(buttons);
        adhanGroup.add(testRow);

        page.add(adhanGroup);
        return page;
    }

    _chooseAdhanFile(settings, window, entry) {
        const chooser = new Gtk.FileChooserNative({
            title: _('Select adhan audio file'),
            transient_for: window,
            action: Gtk.FileChooserAction.OPEN,
            modal: true,
        });
        const filter = new Gtk.FileFilter({name: _('Audio files')});
        filter.add_mime_type('audio/*');
        chooser.add_filter(filter);

        chooser.connect('response', (_dialog, response) => {
            if (response === Gtk.ResponseType.ACCEPT) {
                const path = chooser.get_file()?.get_path();
                if (path) {
                    const home = GLib.get_home_dir();
                    settings.set_string('adhan-file',
                        path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path);
                }
            }
            chooser.destroy();
        });
        chooser.show();
        this._chooser = chooser;
    }

    // Call the running extension asynchronously if it exposes the D-Bus
    // interface (i.e. after a fresh login loads the new extension.js).
    // Callback receives the first out-arg, or null when unavailable, in
    // which case callers fall back to local playback/notification.
    _callExtension(method, callback) {
        try {
            this._dbusConnection ??= Gio.bus_get_sync(Gio.BusType.SESSION, null);
            this._dbusConnection.call(
                DBUS_BUS_NAME,
                DBUS_OBJECT_PATH,
                DBUS_INTERFACE_NAME,
                method,
                null,
                null,
                Gio.DBusCallFlags.NONE,
                5000,
                null,
                (connection, result) => {
                    try {
                        const unpacked = connection.call_finish(result).deep_unpack();
                        callback(Array.isArray(unpacked) ? (unpacked[0] ?? null) : unpacked);
                    } catch (error) {
                        callback(null);
                    }
                });
        } catch (error) {
            callback(null);
        }
    }

    _syncStopButton() {
        if (!this._stopAdhanButton)
            return;
        this._stopAdhanButton.set_sensitive(!!this._testPlayer);
        this._callExtension('IsAdhanPlaying', playing => {
            if (playing === true)
                this._stopAdhanButton.set_sensitive(true);
        });
    }

    _testNotification(settings) {
        // Prefer the extension's own notification path when available.
        this._callExtension('TestNotification', shown => {
            if (shown === true)
                return;
            // Fallback (extension still running old code): freedesktop Notify.
            try {
                const times = PrayTimes.computeFromSettings(settings, new Date());
                const use24h = this._use24h(settings);
                const connection = this._dbusConnection ??
                    Gio.bus_get_sync(Gio.BusType.SESSION, null);
                this._dbusConnection = connection;
                connection.call(
                    'org.freedesktop.Notifications',
                    '/org/freedesktop/Notifications',
                    'org.freedesktop.Notifications',
                    'Notify',
                    new GLib.Variant('(susssasa{sv}i)',
                        ['Prayer Times', 0, 'weather-clear-night-symbolic',
                            _('Prayer Times test'),
                            _('Asr at %s').format(PrayTimes.formatTime(times.asr, use24h)),
                            [], {}, 5000]),
                    null,
                    Gio.DBusCallFlags.NONE,
                    5000,
                    null,
                    (conn, result) => {
                        try {
                            conn.call_finish(result);
                        } catch (error) {
                            console.error(`Prayer Times: test notification failed: ${error.message}`);
                        }
                    });
            } catch (error) {
                console.error(`Prayer Times: test notification failed: ${error.message}`);
            }
        });
    }

    _testAdhan(settings) {
        // Stop anything already playing (local test or the extension's).
        this._stopAdhan();
        const path = PrayTimes.expandPath(
            settings.get_string('adhan-file'), GLib.get_home_dir());
        if (!path || !Gio.File.new_for_path(path).query_exists(null)) {
            console.error(`Prayer Times: adhan file not found: ${settings.get_string('adhan-file')}`);
            return;
        }
        // Prefer the extension player once its D-Bus API is loaded: the
        // volume slider then drives it via the settings 'changed' handler.
        this._callExtension('TestAdhan', playing => {
            if (playing === true) {
                this._syncStopButton();
                return;
            }
            // Fallback: play locally in the prefs process.
            this._playLocalTestAdhan(settings, path);
        });
    }

    _playLocalTestAdhan(settings, path) {
        try {
            Gst.init(null);
            const player = Gst.ElementFactory.make('playbin', 'prayer-adhan-test');
            if (!player)
                return;
            const bus = player.get_bus();
            bus.add_signal_watch();
            bus.connect('message::eos', () => this._stopLocalPlayer());
            bus.connect('message::error', (_bus, message) => {
                const [error] = message.parse_error();
                console.error(`Prayer Times: test adhan failed: ${error.message}`);
                this._stopLocalPlayer();
            });
            player.set_property('uri', Gio.File.new_for_path(path).get_uri());
            player.set_property('volume',
                Math.max(0, Math.min(1, settings.get_double('adhan-volume'))));
            player.set_state(Gst.State.PLAYING);
            this._testPlayer = player;
            this._testBus = bus;
            this._syncStopButton();
        } catch (error) {
            console.error(`Prayer Times: test adhan failed: ${error.message}`);
            this._stopLocalPlayer();
        }
    }

    _applyLocalVolume(value) {
        if (this._testPlayer) {
            this._testPlayer.set_property(
                'volume', Math.max(0, Math.min(1, value)));
        }
        // The extension's player is driven by the GSettings binding; nothing to do here.
    }

    _stopLocalPlayer() {
        if (this._testPlayer) {
            this._testPlayer.set_state(Gst.State.NULL);
            this._testBus.remove_signal_watch();
            this._testPlayer = null;
            this._testBus = null;
        }
        this._syncStopButton();
    }

    _stopAdhan() {
        this._callExtension('StopAdhan', () => this._syncStopButton());
        if (this._testPlayer)
            this._stopLocalPlayer();
        else
            this._syncStopButton();
    }

    _use24h(settings) {
        this._interfaceSettings ??= new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        return PrayTimes.is24HourFormat(
            settings.get_string('time-format'),
            this._interfaceSettings.get_string('clock-format'));
    }

    _prayerName(key) {
        return {
            fajr: _('Fajr'),
            sunrise: _('Sunrise'),
            dhuhr: _('Dhuhr'),
            asr: _('Asr'),
            maghrib: _('Maghrib'),
            isha: _('Isha'),
        }[key];
    }

    _updatePreview(settings) {
        if (!this._previewRows)
            return;
        const lat = settings.get_double('latitude');
        const lon = settings.get_double('longitude');
        const use24h = this._use24h(settings);
        const valid = Number.isFinite(lat) && Number.isFinite(lon) &&
            Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        const times = valid ? PrayTimes.computeFromSettings(settings, new Date()) : {};
        for (const key of PrayTimes.PRAYER_KEYS)
            this._previewRows[key].label = valid
                ? PrayTimes.formatTime(times[key], use24h)
                : '--:--';
    }
}
