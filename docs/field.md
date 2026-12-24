# What to check on a real iPhone

How the app flows is checked automatically in Chromium at the size of an iPhone and in the real Electron. What follows can only be known on a real device, a mobile network and iOS. Nothing here is claimed to work before it has been checked.

An iPhone draws every web app with the engine of Safari. The same tests run in that engine too, and it is worth doing after every change to the phone app or to [views](ux/views.md):

```sh
npx playwright install --with-deps webkit
AIBO_PHONE_ENGINE=webkit npm run test:mobile
AIBO_PHONE_ENGINE=webkit node --import tsx --test tests/acceptance/desktop/alone.test.mjs
```

It has no speaker, no camera and no home screen, and a finger that moves is only imitated there.

## Getting ready

1. Open Aibo on the PC and turn it on under **Settings → Phone**. Tailscale has to use the same account on both devices.
2. Point the camera of the iPhone at the QR code and open it in Safari. Add it to the home screen as the page explains, and from now on open it with that icon.
3. Turn off Wi-Fi and use 5G.

Don't record codes or account details and don't attach them to the results.

## The list

| What                       | How it has to be                                                                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| The app on the home screen | Opens without an address bar. Nothing is hidden by the notch or the bar at the bottom. It doesn't ask to connect again.                              |
| The character              | Breathes and blinks. Its mouth fits when it speaks. The phone doesn't get hot and nothing stutters.                                                  |
| Talking                    | With the microphone on, what you say is written down as you said it. When you cut in, Aibo stops. The microphone goes off when the screen is locked. |
| Sound                      | The next answer can be heard after using the silent switch, earphones, and a phone call.                                                             |
| Pictures                   | Show a picture from the camera and a HEIC picture from the library, and it answers about what is in it.                                              |
| Notifications              | With the app closed, answers and questions arrive as notifications. Touch one and that place opens. None come while you sit at the PC.               |
| Terminal                   | Open a session under Work, type Korean and English, and scroll up. Back at the PC, its screen is as it was.                                          |
| Being cut off              | Say something in flight mode and go back online: it is delivered once and the answer comes.                                                          |
| Moving                     | The conversation and the terminal go on when you change between Wi-Fi and 5G.                                                                        |

Write down only the device, the version of iOS, the time and the result of each line.

## On a server with accounts

To look at a server in Docker together with the GPU voice, use the throw-away test server. It runs at `127.0.0.1:4311` with a database in memory and connects to no real account, no Google and no outside model. Its answers are fixed sentences.

```sh
npm run build -w @aibo/mobile
npm run field:mobile -- --smoke
npm run field:mobile -- --origin https://host.example.ts.net:10443
```

The second line is practice inside the PC, the third is the server you open with the phone. Set a password and it tells you how to go on. Connect the address in another terminal, and when you are done, end it there with Ctrl+C. Addresses you already use aren't touched.

```sh
tailscale serve status
tailscale serve --https=10443 http://127.0.0.1:4311
```

Press Enter and the phone is asked for a code. Send the six digits and look with `s` whether they arrived once. After two minutes the request has to disappear. End it with `q` and all test data is deleted.
