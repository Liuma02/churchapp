# Version 0.3: sound from phones

23 December 2026. **Phone sound has not been tried on a real phone.** The owner has confirmed the picture from the
Android app, an Android browser and an iPhone browser with version 0.2.

## What changed

- Phones send their microphone with the picture, from the browser page and the Android app, over Wi-Fi or the cable.
- Every phone has a strip in the mixer. Phones paired before the update get one too.
- **Only when on screen** lets a phone be heard only while its picture is live.
- **Sound timing** in Cameras moves one phone's sound against its picture, up to 0.3 s either way.
- New phone screens in both: full-screen picture, live status and time, and buttons for microphone, stop, flip and
  settings, upright or sideways.
- A new recorder. The one built into Chromium started sound and picture up to 0.2 s apart, by a different amount each time.
- Windows is asked to keep the screen on while the output, a recording, the virtual camera or a phone is in use.

## Results

| Check | Result |
| --- | --- |
| Unit and database tests | 254 of 254 passed |
| End-to-end tests, packaged program | 53 of 58 passed in the full run. One failed, three after it in the same file did not run, one was skipped |
| The file that failed, repeated | 8 of 8 passed, three times |
| Android app | Builds, unit tests passed, installs over 0.2 (same signature). **Never run by Claude** |

Middle value of picture after sound, in recordings made by the packaged program:

| Route | Difference |
| --- | --- |
| Simulated phone, Wi-Fi route | 6 ms |
| Simulated phone, cable route | 9 ms, picture first |
| Sound timing set to +200 ms | Sound moved 175 ms |

Across earlier runs the middle value stayed within 35 ms. While sound is on, both are held 60 to 350 ms so that they
match, usually 60 to 120 ms here. Without phone sound, the picture is not held.

Recordings held 20 to 30 pictures a second on this computer.

## Not explained, or not tested

- The Sound timing control had no effect in one test run. It worked every time in the runs since.
  The cause was not found.
- The Bible search test that failed typed a new search in the same moment as the one before it was opening. It may be
  possible to lose a search that way.
- The first flash after a cut to a film can be recorded about a second out.
- The skipped test turns the second display off and on. It was last run, and passed, with version 0.2.
- The simulated phone is Microsoft Edge on this computer, with a test picture and tone. Real lenses and microphones add
  delays that differ by phone. Sound timing is there to correct them.
- A real USB connection, and anything as long as a service.

## Correction to earlier figures

The tests used to measure recordings by playing them in the program's window. Chromium slows a window that is covered, so
the figures were too low, once as low as 1 picture a second for a file that really held 29. Every picture is now decoded.

## Not part of this work

The Bible opening animation was added to the project at 11:03 on the same day by someone else. It is included in the
packaged program, and its three end-to-end tests pass.
