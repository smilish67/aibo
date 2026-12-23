# Aibo on the phone

An app for the home screen of your iPhone. When you open it, the character fills the screen, and when you speak to it, it answers with subtitles. There is no chat window. The work runs on the PC; on the phone you talk, check and let it go on.

## The bar at the bottom

| Place       | What it does                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Today**   | What waits for your answer is at the top. Below come appointments, due dates, finished work and your apps.                                          |
| **Issues**  | Find, make, change state and due date, comment. A checklist in the description is ticked with one touch. You can hand an issue to Aibo right there. |
| **Aibo**    | Talk or type. Show a picture or a PDF and ask about it.                                                                                             |
| **Work**    | See the terminals and agents of the PC as they are and type into them. Open a new one, or go on with a conversation that has ended.                 |
| **Project** | Read the documents, research and views on the canvas.                                                                                               |

Channels, memory, earlier talk and settings are in the menu.

## The canvas becomes something to read

Dragging and zooming cards doesn't belong on a small screen. There are two ways to look instead.

- **Recent** lists what changed, newest first, one line each. Touch one: a document opens in a form that is good to read, research as the steps of its map, a view in the width of the screen.
- **Map** shows at a glance what lies where. Touch something and it opens.

To change something, leave it open and tell Aibo. It knows what you are looking at. Afterwards **Undo** appears at the top for a moment, and one touch takes back everything that request changed.

## The web and programs of the PC

Say “open the ledger and put in yesterday's dinner” from outside, and Aibo does it on the PC. The screen it is looking at appears under its speech bubble; touch it to see it large. With **Do it myself** you go on pressing and writing with your finger. Passwords are typed here by you. When you are done, press **Please go on**. [What it asks](hands.md)

## One place together with the PC

- What you ask on the phone is also shown as subtitles by Aibo on the PC. Only the side that asked makes a sound.
- An iPhone makes sounds only after the screen has been touched once. Until then there are only subtitles.
- When you open the app, the PC gets the voice ready. After a long pause this can take close to a minute. Meanwhile it answers at once with subtitles, and the voice joins in when it is ready.
- A terminal is watched in one place at a time. When you open it on the phone, the PC says so, and it goes back to the PC when you put it down.
- Even if you close the window, the work goes on while a phone is connected. The PC doesn't fall asleep as long as it is plugged in.
- A notification comes only when you are looking at Aibo neither on the PC nor on the phone: when there is an answer, when it needs your OK, or when work you gave away asks something or has ended.

## Connecting

Turn it on under **Settings → Phone** on the PC and point the camera at the QR code. Both devices need [Tailscale](https://tailscale.com/docs/features/tailscale-serve) with the same account. No address is opened to the internet; an HTTPS address is used that works only between your own devices.

- The QR code works once and for 30 minutes. If you come with the address instead, you compare the number on both screens and confirm it on the PC.
- Requests from the phone come in only through a door of their own on the PC. It doesn't open if the account that Tailscale names isn't the account of this PC.
- You can disconnect a phone in the settings at any time. When you turn it off, the address disappears as well.
- What stands in a notification is encrypted so that only that phone can read it.

## With a server

The same app opens on a server where you sign in with an account. The terminals of a PC, notifications and the memory in a folder exist only in the PC app.

## Checking it

`npm run test:mobile` builds the app and checks it in Chromium at the size of an iPhone, from pairing to being offline. How it works together with the PC app is checked by `apps/desktop/native/test/local-phone.mjs` in the real Electron. What only a real iPhone can show is on [a list of its own](../field.md).
