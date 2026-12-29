import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gst from 'gi://Gst';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import * as PrayTimes from './praytimes.js';

const ICON_NAME = 'weather-clear-night-symbolic';
const TICK_SECONDS = 15;
const ALERT_WINDOW_MS = 90_000;

const PrayerIndicator = GObject.registerClass(
class PrayerIndicator extends PanelMenu.Button {
    _init(extension, names) {
        super._init(0.5, _('Prayer Times'));
        this._extension = extension;
        this._names = names;

        const box = new St.BoxLayout({style_class: 'prayer-panel-box'});
        this._icon = new St.Icon({
            icon_name: ICON_NAME,
            style_class: 'system-status-icon',
        });
        this._label = new St.Label({
            text: '',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._icon);
        box.add_child(this._label);
        this.add_child(box);

        this._header = new PopupMenu.PopupMenuItem('', {
            reactive: false,
            style_class: 'prayer-menu-header',
        });
        this.menu.addMenuItem(this._header);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._rows = {};
        for (const key of PrayTimes.PRAYER_KEYS) {
            const item = new PopupMenu.PopupMenuItem(this._names[key], {
                reactive: false,
            });
            const timeLabel = new St.Label({
                text: '--:--',
                style_class: 'prayer-time-label',
                x_expand: true,
                x_align: Clutter.ActorAlign.END,
            });
            const right = new St.BoxLayout({x_expand: true});
            right.add_child(timeLabel);
            item.add_child(right);
            this.menu.addMenuItem(item);
            this._rows[key] = {item, timeLabel};
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const settingsItem = new PopupMenu.PopupMenuItem(_('Settings'));
        settingsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settingsItem);

        const refreshItem = new PopupMenu.PopupMenuItem(_('Refresh'));
        refreshItem.connect('activate', () => this._extension.refresh());
        this.menu.addMenuItem(refreshItem);
    }

    update({label, accessibleName, header, times, currentKey, nextKey, use24h}) {
        this._label.text = label;
        this.accessible_name = accessibleName ?? '';
        this._header.label.text = header;

        for (const key of PrayTimes.PRAYER_KEYS) {
            const row = this._rows[key];
            row.timeLabel.text = PrayTimes.formatTime(times[key], use24h);
            row.item.remove_style_class_name('prayer-current');
            row.item.remove_style_class_name('prayer-next');
            if (key === currentKey)
                row.item.add_style_class_name('prayer-current');
            else if (key === nextKey)
                row.item.add_style_class_name('prayer-next');
        }
    }
});

export default class PrayerTimesExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._names = {
            fajr: _('Fajr'),
            sunrise: _('Sunrise'),
            dhuhr: _('Dhuhr'),
            asr: _('Asr'),
            maghrib: _('Maghrib'),
            isha: _('Isha'),
        };
        this._fired = new Map();
        this._notificationSource = null;
        this._player = null;
        this._gstReady = false;

        this._indicator = new PrayerIndicator(this, this._names);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._settingsChangedId = this._settings.connect('changed', () => {
            if (!this._settings.get_boolean('adhan-enabled'))
                this._stopAdhan();
            this.refresh();
        });

        this.refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICK_SECONDS, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._stopAdhan();
        if (this._player) {
            this._player.run_dispose();
            this._player = null;
        }
        if (this._notificationSource) {
            this._notificationSource.destroy();
            this._notificationSource = null;
        }
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._interfaceSettings = null;
        this._settings = null;
        this._fired = null;
    }

    refresh() {
        if (!this._indicator || !this._settings)
            return;

        const lat = this._settings.get_double('latitude');
        const lon = this._settings.get_double('longitude');
        const use24h = this._use24h();
        const now = new Date();

        if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
            Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            this._indicator.update({
                label: _('Set location'),
                accessibleName: _('Configure coordinates in Prayer Times settings'),
                header: _('Invalid coordinates'),
                times: {},
                currentKey: null,
                nextKey: null,
                use24h,
            });
            return;
        }

        const times = this._compute(now);
        let currentKey = null;
        let nextKey = null;
        let nextDate = null;

        for (const key of PrayTimes.ALERT_KEYS) {
            const date = times[key];
            if (!date)
                continue;
            if (date.getTime() <= now.getTime()) {
                currentKey = key;
            } else if (!nextKey) {
                nextKey = key;
                nextDate = date;
            }
        }

        // After the last prayer of the day, count down to tomorrow's Fajr.
        if (!nextKey) {
            const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
            const nextTimes = this._compute(tomorrow);
            nextKey = 'fajr';
            nextDate = nextTimes.fajr;
        }

        const name = this._names[nextKey];
        const showCountdown = this._settings.get_boolean('show-countdown');
        let label;
        if (showCountdown) {
            const remaining = nextDate ? nextDate.getTime() - now.getTime() : 0;
            label = `${name} in ${PrayTimes.formatCountdown(remaining)}`;
        } else {
            label = `${name} ${PrayTimes.formatTime(nextDate, use24h)}`;
        }

        const location = this._settings.get_string('location-name').trim() ||
            `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
        const accessibleName = nextDate
            ? _('%s at %s').format(name, PrayTimes.formatTime(nextDate, use24h))
            : '';

        this._indicator.update({
            label,
            accessibleName,
            header: `${location} · ${now.toLocaleDateString()}`,
            times,
            currentKey,
            nextKey,
            use24h,
        });

        this._checkAlerts(times, now, use24h);
    }

    _compute(date) {
        return PrayTimes.computePrayerTimes({
            lat: this._settings.get_double('latitude'),
            lon: this._settings.get_double('longitude'),
            date,
            method: this._settings.get_string('method'),
            fajrAngle: this._settings.get_double('fajr-angle'),
            ishaAngle: this._settings.get_double('isha-angle'),
            asrSchool: this._settings.get_string('asr-school'),
            highLatRule: this._settings.get_string('high-lat-rule'),
        });
    }

    _use24h() {
        const format = this._settings.get_string('time-format');
        if (format === '24h')
            return true;
        if (format === '12h')
            return false;
        return this._interfaceSettings.get_string('clock-format') === '24h';
    }

    _checkAlerts(times, now, use24h) {
        const leadMinutes = Math.max(0, Math.min(30, this._settings.get_int('notify-lead-minutes')));
        const leadMs = leadMinutes * 60_000;
        const nowMs = now.getTime();

        for (const key of PrayTimes.ALERT_KEYS) {
            const date = times[key];
            if (!date)
                continue;
            const trigger = date.getTime() - leadMs;
            if (nowMs < trigger || nowMs - trigger > ALERT_WINDOW_MS)
                continue;

            const token = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}-${key}`;
            if (this._fired.get(token) === trigger)
                continue;
            this._fired.set(token, trigger);

            if (this._fired.size > 20)
                this._fired.clear();

            this._alert(key, date, use24h);
        }
    }

    _alert(key, date, use24h) {
        const name = this._names[key];
        const time = PrayTimes.formatTime(date, use24h);
        const notify = this._settings.get_boolean('notify');
        const adhanPath = this._expandPath(this._settings.get_string('adhan-file'));
        const adhanOn = this._settings.get_boolean('adhan-enabled') &&
            adhanPath !== null && Gio.File.new_for_path(adhanPath).query_exists(null);

        if (notify)
            this._notify(name, time, adhanOn);

        if (adhanOn)
            this._playAdhan(adhanPath);
    }

    _notify(name, time, adhanPlaying) {
        if (!this._notificationSource) {
            this._notificationSource = new MessageTray.Source({
                title: _('Prayer Times'),
                iconName: ICON_NAME,
            });
            Main.messageTray.add(this._notificationSource);
        }
        const notification = new MessageTray.Notification({
            source: this._notificationSource,
            title: _('%s prayer time').format(name),
            body: _('%s at %s').format(name, time),
            isTransient: false,
        });
        // Let the adhan be the sole sound when it is playing.
        if (!adhanPlaying)
            notification.sound = new MessageTray.Sound(null, 'message-new-instant');
        this._notificationSource.addNotification(notification);
    }

    _expandPath(path) {
        const trimmed = (path ?? '').trim();
        if (!trimmed)
            return null;
        if (trimmed === '~')
            return GLib.get_home_dir();
        if (trimmed.startsWith('~/'))
            return GLib.build_filenamev([GLib.get_home_dir(), trimmed.slice(2)]);
        return trimmed;
    }

    _playAdhan(path) {
        try {
            if (!this._gstReady) {
                Gst.init(null);
                this._gstReady = true;
            }
            if (!this._player) {
                this._player = Gst.ElementFactory.make('playbin', 'prayer-adhan');
                if (!this._player)
                    return;
                this._player.connect('eos', () => this._stopAdhan());
                this._player.connect('error', (_element, error) => {
                    console.error(`Prayer Times: adhan playback failed: ${error.message}`);
                    this._stopAdhan();
                });
            }
            this._stopAdhan();
            this._player.set_property('uri', Gio.File.new_for_path(path).get_uri());
            this._player.set_property(
                'volume', Math.max(0, Math.min(1, this._settings.get_double('adhan-volume'))));
            this._player.set_state(Gst.State.PLAYING);
        } catch (error) {
            console.error(`Prayer Times: cannot play adhan: ${error.message}`);
            this._stopAdhan();
        }
    }

    _stopAdhan() {
        if (this._player)
            this._player.set_state(Gst.State.NULL);
    }

    // Used by preferences for testing alerts.
    testAlert() {
        const use24h = this._use24h();
        this._alert('dhuhr', new Date(), use24h);
    }
}
