# Prayer Times — GNOME Shell Extension

[![GNOME Shell 50](https://img.shields.io/badge/GNOME%20Shell-50-blue.svg)](https://www.gnome.org/)

A lightweight, fully **offline** GNOME Shell extension that shows the next prayer and a live countdown in the top bar, with the full day's schedule in a dropdown, desktop notifications, and optional adhan playback.

![Prayer Times top-bar indicator and menu](screenshot.png)

![Prayer Times additional view](screenshot-2.png)

## Features

- **Top bar**: moon icon + `Asr in 1h 12m` countdown (or next prayer's clock time)
- **Dropdown menu**: Fajr, Sunrise, Dhuhr, Asr, Maghrib and Isha, with the current and next prayer highlighted, plus quick access to Settings and Refresh
- **Offline calculation**: no API keys, no network requests, no rate limits — solar declination and equation of time computed locally
- **Flexible conventions**: MWL (default), ISNA, Egyptian, Umm al-Qura (Makkah), Karachi, Tehran, Diyanet (Turkey), Jafari, or custom Fajr/Isha angles; Standard (Shafi'i/Maliki/Hanbali) or Hanafi Asr; high-latitude fallback rules; 12h/24h format
- **Alerts**: desktop notifications at prayer time (with optional lead time) and optional adhan audio playback with volume control and test buttons
- **Live preview**: today's computed times update immediately in preferences as you edit coordinates or calculation settings

## Default configuration

| Setting | Default |
|---|---|
| Location | Marrakech — `31.6342, -7.9999` (editable) |
| Calculation method | Muslim World League (Fajr 18°, Isha 17°), Standard Asr |
| Timezone | System timezone (follows DST and Morocco's Ramadan time change automatically) |
| Top bar | Countdown enabled |
| Notifications | Enabled |
| Adhan | Enabled, `~/Downloads/adhan.mp3` (editable) |

## Installation

### From source (GNOME 50)

```bash
git clone https://github.com/banouzi/gnome-prayer-times.git
cd gnome-prayer-times
./install.sh
```

`install.sh` compiles the GSettings schema, packages the extension into a staging directory, installs it with `gnome-extensions install --force`, and enables it.

On **Wayland**, a brand-new extension is only discovered when GNOME Shell starts, so log out and back in once after the first install. Subsequent updates via `./install.sh` can be applied without logging out.

To open preferences:

```bash
gnome-extensions prefs prayer-times@othmane
```

or click the moon icon in the top bar → **Settings**.

To uninstall:

```bash
gnome-extensions disable prayer-times@othmane
gnome-extensions uninstall prayer-times@othmane
```

### From extensions.gnome.org

Once published, install **Prayer Times** from [extensions.gnome.org](https://extensions.gnome.org/) with the GNOME Shell Integration browser extension.

## Supported calculation methods

| Preset | Fajr | Isha |
|---|---|---|
| Muslim World League (default) | 18° | 17° |
| ISNA | 15° | 15° |
| Egyptian General Authority of Survey | 19.5° | 17.5° |
| Umm al-Qura, Makkah | 18.5° | Maghrib + 90 min |
| University of Karachi | 18° | 18° |
| Institute of Geophysics, Tehran | 17.7° | 14° |
| Diyanet, Turkey | 18° | 17° |
| Jafari / Shia Ithna Ashari | 16° | 14° |
| Custom | configurable | configurable |

Sunrise and Maghrib use a sun altitude of −0.833° (refraction + solar radius). At high latitudes where the Fajr or Isha angle is never reached, the configured fallback (one seventh of the night, middle of the night, or skip) is used.

> Prayer times are calculated estimates for daily use. Follow your local mosque or official authority for determination of prayer times.

## Adhan audio

Any audio format supported by GStreamer works (MP3, OGG, WAV, FLAC). On Ubuntu, MP3 decoding is provided by `gstreamer1.0-plugins-good`/`mpg123audiodec`; check with `gst-inspect-1.0 mpg123audiodec`. Use **Browse…** in preferences to pick your own file, and **Notification** / **Adhan** under *Test alerts* to verify both.

## Troubleshooting

Inspect extension logs with:

```bash
journalctl --user -b -f | grep -iE "prayer-times|JS ERROR|Gjs-CRITICAL"
```

If the indicator does not appear right after the first install, log out and back in (Wayland requirement). If the adhan does not play, verify that `adhan-file` points to an existing file and that the corresponding GStreamer decoder plugin is installed.

## Building a release bundle

```bash
./package.sh
```

This produces `prayer-times@othmane.zip`, containing only the files needed by GNOME Shell (no compiled schemas, screenshots, or development files), ready for upload to [extensions.gnome.org](https://extensions.gnome.org/submit/).

Publishing checklist:

1. Confirm `url` in `prayer-times@othmane/metadata.json` points to this repository (EGO sets the version itself, so `metadata.json` carries no `version` key).
2. Run `./package.sh` and upload the generated zip.
3. Upload `screenshot.png` (and optionally `screenshot-2.png`) as extension screenshots on the review page.
4. Confirm the extension description, license, and Shell version (`50`) in the review form.

## License

GPL-2.0-or-later — see [LICENSE](LICENSE).

The offline astronomical calculation in `prayer-times.js` is based on the standard method popularized by [PrayTimes.org](http://praytimes.org/) (Hamid Zarrabi-Zadeh, MIT license), with attribution preserved in the source file.
