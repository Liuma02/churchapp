# Version 0.2 report

> Out of date in two places. The owner has since seen a picture from the Android app, an Android browser and an iPhone
> browser. Phones now send sound, see [PHONE_SOUND_REPORT.md](PHONE_SOUND_REPORT.md), which also corrects the recording
> figures below.

23 December 2026. Covers everything after Phase 1; see [PHASE_PLAN.md](PHASE_PLAN.md). **No real phone has been used
yet**, so neither iPhone nor Android is confirmed.

## Test results

| Check | Result |
| --- | --- |
| Strict type check | No errors |
| Unit and integration tests | 236 passed, 0 failed |
| End-to-end tests on the packaged program | 48 passed, 0 failed, 1 left out (next row). 4.3 minutes |
| Losing and regaining the second display | Passed separately, by switching the display off and on in Windows |
| Installer | The final file installed silently to a test folder, first start and the virtual camera passed on that copy, then it was uninstalled |
| Android app | Builds. 5 unit tests passed. **Never run on a phone or emulator** |

## Measured on this computer (Intel Core i3-7020U, 7.9 GB)

| | |
| --- | --- |
| Command to changed output | 2 ms median, 6 ms slowest |
| Recording at 1280×720 | 20 to 25 frames a second, below the 30 aimed for |
| Sound against picture in recordings | Within about 60 ms in the last run, up to 80 ms. The mixer has a delay control |
| Recording kept after the engine crashed | 4.2 of about 5 seconds |
| Simulated phone over WebRTC | 1280×720, 13 to 25 frames a second |
| Simulated phone over the cable route | 1280×720, 14 to 23 frames a second |
| Reconnection after the receiver failed | About 10 seconds |

The simulated phone was Microsoft Edge on the same computer with a test picture. It used the real server, encryption,
pairing, WebRTC and cable protocol, but no Wi-Fi, USB cable, adb or phone camera. Its latency figures say nothing
about a real phone.

## Faults found by testing and fixed

- Opening **Settings, Themes** crashed the interface.
- The virtual camera did not start in the packaged program, because a needed file was left out.
- The lower buttons in the sound mixer were off the page.
- Designs such as frames were hidden behind a background picture.
- Recordings could be empty when the picture was still, and sound drifted from picture.

## Phase 1 limitations now closed

The installer has been run, output recovery has been tested with a real display, both databases can be moved in
Settings, and backups include your own themes.

## Not tested

- iPhone and Android phones, by browser or app, over Wi-Fi or USB.
- Windows Firewall's question, and phones on a network that keeps devices apart, as guest Wi-Fi often does.
- The real webcam and microphone. I did not switch them on without being asked.
- Zoom, Teams or OBS receiving the virtual camera. The test read it back through the same Windows camera device.
- A service-length recording, or long use with several cameras. The longest recording was under a minute.

## Limitations

- iPhone over USB, and a native iPhone app, do not exist. Both need a Mac and an Apple developer account.
- The virtual camera needs OBS Studio installed, and carries no sound.
- Phone cameras send picture only. Use a microphone on the computer.
- Phone latency is an estimate, because the two clocks differ.
- Backups do not include media files or recordings.
- The installer is not signed, and the Android app has a debug signature, so both show warnings.
