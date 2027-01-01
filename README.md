# Production Studio

A Windows 11 desktop application for church production: a complete local King James Bible with the Apocrypha, presentations,
cameras (USB, built in, and phones), scenes, graphics, sound, recording, and a separate output for the
projector. Everything runs on this computer. Phones connect over your own Wi-Fi or a cable, never the internet.

![Bible workspace with John 3:16 live](docs/screenshots/bible-live.png)

## Install

Run `release\Production Studio Setup 0.3.6.exe`. The installer is not code-signed, so Windows SmartScreen
warns the first time; choose **More info**, then **Run anyway**. To try it without installing, run
`release\win-unpacked\Production Studio.exe`. The first start takes a few seconds longer because the Bible is
imported.

## Use

| Task | How |
| --- | --- |
| Find a verse | `Ctrl+K`, type `jn 3 16`, `Enter` |
| Find words | `Ctrl+K`, type `faith without works`. Quotation marks force an exact phrase |
| Select | Click. `Shift`-click for a passage, `Ctrl`-click to add verses, arrow keys to move |
| Project | `Ctrl+Enter`, or double-click a verse, slide or queue item |
| Next, previous, clear | `Page Down`, `Page Up`, `F8` |
| Add to the open presentation | `Ctrl+Shift+A` |

Projecting one verse lets **Next** continue with the verse after it. Longer passages are split into slides
between verses. Shortcuts can be changed in Settings.

### Video

| Task | How |
| --- | --- |
| Add a camera | **Cameras**, **Add camera**, or pair a phone (below) |
| Put it on screen | **Production**: make a scene, click it to preview, then **Cut** or **Fade** |
| Zoom a camera | **Production**, **Camera** (also in **Cameras**). Click a spot to zoom to it, drag a box around an area, or use − and +. **Whole picture** goes back |
| Follow a person | **Production**, **Camera**, **Follow a person**, then click them. − and + change how close. Clicking elsewhere or **Stop following** ends it |
| Scripture over video | **Production**, **Over the picture**. Drag its place in **Settings, Scripture size** |
| Scripture larger or smaller | − and + at the bottom of the window, or **Settings, Scripture size** |
| Book name, verse text or numbers larger or smaller | **Settings, Scripture size**, the three sliders under the first |
| Fonts, backgrounds, designs, position | **Settings, Themes**: duplicate a theme, then change it |
| Names, titles, tickers, logos, countdowns | **Graphics** |
| Record | `Ctrl+Shift+R`. Files are MP4; the folder is in **Settings, Data and backup** |
| Use the picture in Zoom, Teams or OBS | **Production**, **Virtual camera**. OBS Studio must be installed, because its camera driver is used. Picture only |

### A phone as a camera

1. In **Cameras**, turn on **Phone cameras**. If Windows Firewall asks, choose **Allow**.
2. Choose **Pair a phone** and scan the code. Phone and computer must be on the same Wi-Fi.
3. **iPhone:** opens in Safari. **Android:** use Chrome, or the Studio Camera app
   (`release\Studio Camera 0.3.0.apk`). The browser warns about the certificate, because this computer makes its
   own. Continue past it, then allow the camera and the microphone.

The phone's sound arrives with its picture, and has its own strip in **Audio**. Tap **Mic on** on the phone to turn it
off. Choose **Only when on screen** on the strip to hear a phone only while its picture is live. If lips and words
do not match, move **Sound timing** for that phone in **Cameras**. **Listen** is off at first, because a phone near
the loudspeakers can howl.

An Android phone can use a cable instead: turn on USB debugging and choose **Connect by USB**. This needs Android
platform tools on the computer.

With a second display connected, the output opens there full screen. With one display it opens in a window.

## Documents

- [DEVELOPMENT.md](DEVELOPMENT.md): set up, build, test, import a dataset
- [ARCHITECTURE.md](ARCHITECTURE.md): processes, databases, security, phones, video
- [PHASE_PLAN.md](PHASE_PLAN.md): the phases and their state
- [PHONE_SOUND_REPORT.md](PHONE_SOUND_REPORT.md): version 0.3, phone sound and sync
- [PHASE_2_REPORT.md](PHASE_2_REPORT.md): version 0.2, what was tested and what was not
- [PHASE_1_REPORT.md](PHASE_1_REPORT.md): what was tested, results, limitations

Scripture source and licence: [resources/bible/LICENCE.txt](resources/bible/LICENCE.txt).
