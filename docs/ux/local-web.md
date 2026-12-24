# Web tabs in the PC app

## Where it is connected

- Only ordinary windows of the local app get the sandboxed preload with `apps/desktop/native/web-preload.cjs` in it. `main.cjs` calls `require('./web.cjs').installWeb(win, origin)` for each window before it loads anything. `web.cjs` and the joined preload belong into the list of files to package. The server edition, windows that check themselves and guest pages don't get it.
- Only a `web` tab of the local app renders `LocalWeb({ tab, patch, p, active })`. `p` is the id of the project, and `active` is true only while both project and tab are shown. The id of the tab is its key, and closing it unmounts it. When you go to a global screen or another tab, the view is taken off and its sound is turned off. When you come back, the same page goes on with what you had typed.
- A native view is drawn above the DOM. It steps aside for dialogs, popovers, menus and dragging. Other layers, such as a settings window of its own, get `data-aibo-web-overlay`. What is left between the bars, without the toast and the handle of the panel, is where the page lies, in the zoom of the window.
- `window.aiboWeb` offers `listen`, `navigate`, `place`, `command` and `close`, with a temporary id for each tab. It never hands over raw IPC or event objects. Requests to go somewhere or to be placed are checked for the top frame of that window, its origin and the desktop paths in `policy.cjs`.

## How you use it and what is kept

Type an address or something to look for and press Enter. Places you have been to appear below while you type. Addresses on this computer use HTTP, all others HTTPS. Ctrl+L goes to the address, Ctrl+F searches the page, Ctrl+T opens a new web tab, Alt with the left or right arrow goes back or forward. A link that opens a new tab becomes a tab of Aibo. If a page can't be reached, the address stays and you can try again.

A tab keeps the title and address of its page. An address with a query may only be a step while you sign in, so it is saved as a whole only after you have stayed there for 4 seconds. Signing in to a site stays on this PC, also after the app starts again. In the menu of the tab, **Take out onto the canvas** puts the living page on the canvas as a window, and **Leave only a link on the canvas** puts its address there as a card.

Following [the security guide of Electron](https://www.electronjs.org/docs/latest/tutorial/security), web tabs open in a profile of their own (`persist:aibo-web`), apart from the windows of Aibo, with sandbox, context isolation and web security on. Cookies and headers of Aibo are never passed on. Only full screen, copying and locking the pointer are allowed; camera, microphone, location and notifications are refused. The small windows some sites need for signing in open as ordinary windows in the same profile. Requests from pages and their parts never reach ports 4310, 4317 and the port Core uses now, whatever the host is called. The other ports of a server you are developing can be used.

## A page in the project folder

An `.html` file of the project folder opens as the page it is, with the scripts, styles and pictures that lie beside it. `apps/core/src/desktop/folder-pages.ts` serves it to this PC alone, under a name for each folder that nobody can guess. Hidden files and everything outside the folder stay closed, and no other site gets anything of it. The address row shows the name of the file.

When one of its files changes the page loads anew by itself, three seconds after the last key, press or turn of the wheel at the earliest. What was typed, ticked and chosen is put back, and the cursor too. Aibo tries a page out under a second name, so what it enters there stays out of sight.

## What it was compared with

`2f5fbb386e049c78a6d344535b952dc29abdfdcb` of `smilish67/aibo`, which is based on Orca, as of 20 December 2026. Copyright (c) 2026 Lovecast Inc. [The MIT licence](../../apps/desktop/public/ORCA-LICENSE.txt) is kept.

- The order of the buttons, when they can be used, and how an address on this computer is recognised come from `src/renderer/src/components/browser-pane/assemble-chrome/toolbar/browser-navigation-control-row.tsx` and `src/shared/browser/navigation/browser-url.ts`, changed for the toolbar in `apps/desktop/src/local-web.tsx`. It uses the React and lucide-react that were already there.
- `address-bar/BrowserAddressBar.tsx`, `address-bar/use-browser-address-bar-shortcut.ts` and `toolbar/browser-reload-control.tsx` under the same `assemble-chrome` were compared for how they behave. Shortcuts inside a page are taken from the input events of Electron. Importing a profile and extensions are not included.

## Checking it

In the folder of the native app run `node test/local-tabs.mjs`, `node test/local-windows.mjs` and `node test/local-pages.mjs`. They open the real app with a temporary home, a network that is only loopback, and a screen nobody sees.

- They open an address from the menu for new tabs, follow a link that opens a new tab, come back from the page with Ctrl+L, leave an address half typed and go to another tab, bring back a closed tab and open a failed page again.
- When a menu opens the page steps aside, and it returns when the menu closes. A page on the canvas and in its tab is one and the same.
- A page has no Node and no way into the app; its location, the address of Core, files and `javascript:` addresses are blocked. After starting the app again you are still signed in to a site.

Sites on the internet and running on Windows have to be checked separately. How Aibo uses these tabs for you is in [Using the web and other programs for you](hands.md).
