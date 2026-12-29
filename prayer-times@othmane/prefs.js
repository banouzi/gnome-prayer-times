import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gst from 'gi://Gst';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import * as PrayTimes from './praytimes.js';

const METHOD_KEYS = Object.keys(PrayTimes.METHODS);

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

        const volumeRow = new Adw.ActionRow({title: _('Volume')});
        const volume = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 1, 0.05);
        volume.set_valign(Gtk.Align.CENTER);
        volume.set_size_request(160, -1);
        settings.bind('adhan-volume', volume, 'value', Gio.SettingsBindFlags.DEFAULT);
        volumeRow.add_suffix(volume);
        adhanGroup.add(volumeRow);

        const testRow = new Adw.ActionRow({title: _('Test alerts')});
        const testNotify = new Gtk.Button({label: _('Notification'), valign: Gtk.Align.CENTER});
        testNotify.connect('clicked', () => this._testNotification(settings));
        const testAdhan = new Gtk.Button({label: _('Adhan'), valign: Gtk.Align.CENTER});
        testAdhan.connect('clicked', () => this._testAdhan(settings));
        const buttons = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, valign: Gtk.Align.CENTER});
        buttons.append(testNotify);
        buttons.append(testAdhan);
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

    _expandPath(path) {
        const trimmed = (path ?? '').trim();
        if (trimmed === '~')
            return GLib.get_home_dir();
        if (trimmed.startsWith('~/'))
            return GLib.build_filenamev([GLib.get_home_dir(), trimmed.slice(2)]);
        return trimmed;
    }

    _testNotification(settings) {
        const use24h = this._use24h(settings);
        const times = this._compute(settings, new Date());
        const body = _('Asr at %s').format(PrayTimes.formatTime(times.asr, use24h));
        try {
            const proxy = new Gio.DBusProxy({
                g_connection: Gio.bus_get_sync(Gio.BusType.SESSION, null),
                g_name: 'org.freedesktop.Notifications',
                g_object_path: '/org/freedesktop/Notifications',
                g_interface_name: 'org.freedesktop.Notifications',
            });
            proxy.init_sync(null);
            proxy.call_sync('Notify',
                new GLib.Variant('(susssasa{sv}i)',
                    ['Prayer Times', 0, 'weather-clear-night-symbolic',
                        _('Prayer Times test'), body, [], {}, 5000]),
                Gio.DBusCallFlags.NONE, 5000, null);
        } catch (error) {
            console.error(`Prayer Times: test notification failed: ${error.message}`);
        }
    }

    _testAdhan(settings) {
        const path = this._expandPath(settings.get_string('adhan-file'));
        if (!path || !Gio.File.new_for_path(path).query_exists(null))
            return;
        try {
            Gst.init(null);
            const player = Gst.ElementFactory.make('playbin', 'prayer-adhan-test');
            player.set_property('uri', Gio.File.new_for_path(path).get_uri());
            player.set_property('volume', settings.get_double('adhan-volume'));
            player.connect('eos', () => {
                player.set_state(Gst.State.NULL);
                player.run_dispose();
            });
            player.connect('error', () => {
                player.set_state(Gst.State.NULL);
                player.run_dispose();
            });
            player.set_state(Gst.State.PLAYING);
            this._testPlayer = player;
        } catch (error) {
            console.error(`Prayer Times: test adhan failed: ${error.message}`);
        }
    }

    _use24h(settings) {
        const format = settings.get_string('time-format');
        if (format === '24h')
            return true;
        if (format === '12h')
            return false;
        return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
            .get_string('clock-format') === '24h';
    }

    _compute(settings, date) {
        return PrayTimes.computePrayerTimes({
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
        const times = valid ? this._compute(settings, new Date()) : {};
        for (const key of PrayTimes.PRAYER_KEYS)
            this._previewRows[key].label = valid
                ? PrayTimes.formatTime(times[key], use24h)
                : '--:--';
    }
}
