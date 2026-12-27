<p align="center"><img src="assets/images/icon.png" width="96" alt=""></p>

# Warmraum

Control the smart thermostats on your FRITZ!Box from your phone, and warm several rooms with one tap. For iOS and Android.

[![CI](https://github.com/aminnoura/warmraum/actions/workflows/ci.yml/badge.svg)](https://github.com/aminnoura/warmraum/actions/workflows/ci.yml)

> [!IMPORTANT]
> **This is an unofficial, private project.** It is not made, endorsed or supported by the maker of FRITZ!Box. FRITZ! and FRITZ!Box are trademarks of their owner and are used here only to say what the app works with.

<p align="center">
  <img src="docs/1-rooms.png" width="30%" alt="Home screen in demo mode with quick actions, a group for the whole home and the first room">
  <img src="docs/2-boost.png" width="30%" alt="Boost running in every room, with its end time and a cancel button">
  <img src="docs/3-scenes.png" width="30%" alt="Scenes such as Warm Up All, Boost All and Eco / Away">
</p>

<p align="center"><sub>Demo mode with made-up rooms.</sub></p>

## Features

- **Rooms:** see the current and target temperature, and set it between 8 and 28 °C.
- **Boost:** open the valves fully for a chosen time, with the end time shown. Cancel at any time to restore the previous temperatures.
- **Groups and scenes:** control several rooms together, or set up your own presets for the morning or bedtime.
- **Window mode:** pause heating while you air a room.
- **Room settings:** give rooms their own names, comfort temperatures and limits.
- **At home or away:** uses your Wi-Fi first and switches to your MyFRITZ! address when you're out.
- **Warnings** for low batteries and unreachable thermostats.
- **Backup:** export and import groups, scenes and room settings.
- **Demo mode:** try everything without a FRITZ!Box.

## Connect your FRITZ!Box

1. Pair your thermostats with the FRITZ!Box as usual.
2. On the FRITZ!Box, go to **System → FRITZ!Box Users** and create a separate user for the app. Give it only the **Smart Home** right.
3. In the app, enter that user name and password. The local address is normally `http://fritz.box`.
4. To use the app away from home, turn on internet access for the FRITZ!Box and enter your `https://….myfritz.net` address. A WireGuard connection to your FRITZ!Box also works, and doesn't need that access.

It needs FRITZ!OS 7.24 or newer, and should work with radiator thermostats that support the FRITZ!Box Smart Home interface (AHA). It was developed with FRITZ!Smart Thermo 302.

## Privacy and security

- The app talks only to your FRITZ!Box. It has no account, server or tracking.
- Your login is kept in the phone's secure storage (Keychain on iOS, Keystore on Android).
- At home, the app uses plain HTTP, as `http://fritz.box` does in a browser. The password itself isn't sent, only a response calculated from it, but others on your Wi-Fi could read the rest of the traffic.
- Away from home, use only an `https://` address.

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or newer. The app uses [Expo](https://expo.dev) SDK 58, React Native and TypeScript.

```bash
git clone https://github.com/aminnoura/warmraum.git
cd warmraum
npm ci
```

| Platform | Start | You also need |
| --- | --- | --- |
| **iOS** | `npm run ios` | A Mac with Xcode |
| **Android** | `npm run android` | Android Studio with an emulator or a connected device |

On the first screen, choose **Try Demo Mode First** to start without a FRITZ!Box. To publish your own version, change the name, icon and bundle ID in `app.json`.

### Check your changes

```bash
npm run typecheck
npm run lint
npm test
```

The tests use simulated thermostats and never contact a real FRITZ!Box.

## Project structure

| Path | Contents |
| --- | --- |
| `app/` | Screens: setup, home, groups, scenes, settings, room |
| `src/fritz/` | FRITZ!Box login, commands, response parsing, group and scene logic, demo thermostats |
| `src/store/` | Groups, scenes and room settings, and the stored login |
| `src/hooks/` | Loading rooms and sending commands |
| `src/components/`, `src/theme/` | Shared UI and colours |

## Licence

[MIT](LICENSE)
