<p align="right"><b>English</b> · <a href="README.ko.md">한국어</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh.md">简体中文</a></p>

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/hero.en.phone.svg">
  <img src="docs/brand/hero.en.svg" width="100%" alt="Aibo. On this world line, the screen talks back.">
</picture>

<h3 align="center">A PC app where you talk with a character on your screen and get work done together.</h3>

<p align="center">
  <a href="https://github.com/smilish67/aibo/releases/latest"><img src="docs/brand/get.en.svg" height="50" alt="Download for Windows"></a>
</p>
<p align="center">Open source · Free · <a href="#example-character">Unofficial fan work · no profit from the example character</a></p>

<!-- DEMO: when the video is ready, swap the <picture> below for it.
  With sound: edit this file on github.com and drop an mp4 into it (10 MB at most, H.264). Leave the user-attachments address that appears on a line of its own, with an empty line before and after, and it plays. An mp4 kept in the repository does not.
  Without sound, playing by itself: save it as docs/brand/demo.webp and show it with <img>. -->
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/look.phone.webp">
  <img src="docs/brand/look.webp" width="100%" alt="A character stands at the right of a PC screen and answers in a speech bubble. On an iPhone in front, the same character fills the screen and speaks with subtitles.">
</picture>

<p align="center"><sub>The maker's own PC and iPhone. The character was added separately; the project and the talk are for testing. Screens are in Korean for now.</sub></p>

## Say it, and this happens

There is no chat window. Call, and the answer comes in voice and subtitles. You can cut in at any time.

### “Compare subscription payment services for me”

The research unfolds across the canvas like a map. You see what was found, what was dropped and why. Then it folds into one document with the conclusion first.

<!-- PICTURE research.wide.webp (2024×820), research.webp (960×880): put a map that is still growing at the left. -->
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/research.webp">
  <img src="docs/brand/research.wide.webp" width="100%" alt="A research document on the canvas, and a comparison of payment services that opens with its conclusion.">
</picture>

### “Show my deadlines as a timeline”

If the screen you need doesn't exist, Aibo makes it on the spot. Your real issues are in it, so changing a status there changes the issue. Reshape it by talking.

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/view.webp">
  <img src="docs/brand/view.wide.webp" width="100%" alt="A timeline of deadlines made by Aibo, next to the issue list with the same issues.">
</picture>

### “Push it when you're done”

Long jobs go to coding agents such as AGY or Codex while the two of you keep talking. Before anything that can't be undone, Aibo asks.

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/permit.webp">
  <img src="docs/brand/permit.wide.webp" width="100%" alt="AGY, Codex and a terminal to hand work to. Next to them Aibo asks whether to push to the remote repository and shows the command.">
</picture>

### “Show comparisons as a table first”

Aibo learns your taste from what you say and what you fix. When it isn't sure, it asks one question the next morning. Memories are Markdown files on your PC: read them, edit them, delete them.

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/memory.webp">
  <img src="docs/brand/memory.wide.webp" width="100%" alt="A list of memories sorted into decisions, tastes, lessons and facts. Next to it Aibo asks whether to always do it this way.">
</picture>

### “Order this from that shop”

Aibo works the web page for you. It uses other Windows programs the same way, without bringing their windows to the front. You see where its hand goes and can stop it at any time. It asks before every order or message. Logging in stays with you.

<!-- PICTURE web.wide.webp (2024×820), web.webp (960×880): Aibo's hand waits at the order button of a test shop, and Aibo asks beside it.
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/web.webp">
  <img src="docs/brand/web.wide.webp" width="100%" alt="Aibo's hand waits at the order button of a shop page. Next to it Aibo asks whether to order.">
</picture> -->

### “I'm heading out”

The same conversation goes on from your iPhone's home screen. Check issues, pick up work running on the PC, and answer what Aibo asks.

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/phone.webp">
  <img src="docs/brand/phone.wide.webp" width="100%" alt="Four iPhone screens: what needs you today, the character speaking with subtitles, the issue list, and a map of the project.">
</picture>

## Get started

1. **Download.** Unpack the [ZIP for Windows](https://github.com/smilish67/aibo/releases/latest) and open `Aibo.exe`. The app isn't signed, so Windows stops it once. Choose **More info → Run anyway**. The first start can take about a minute.
2. **Log in to an agent.** Install [AGY](https://antigravity.google/docs/getting-started/?tab=cli) (Google) or [Codex](https://github.com/openai/codex) (OpenAI) on your PC and log in. Aibo finds it and connects by itself. Aibo is free. Talking and working use that account's quota.
3. **Say hello.** Aibo starts in English. Korean, Japanese and Chinese are one click away, at the bottom of the first screen. Then type “hi” in the box at the lower right.

<details>
<summary><b>Add a character and a voice</b></summary>
<br>

The download contains no character and no voice. Bring ones that you are allowed to use.

1. In **Character studio**, press **Import a Live2D folder** and choose the folder with your `.model3.json`. If you have no model, there are [official Live2D samples](https://www.live2d.com/en/learn/sample/). Your first character is made active at once.
2. Where the studio lists the files that move the character, press **Get** for each ([`pixi.min.js`](https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js), [`live2dcubismcore.min.js`](https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js), [`pixi-live2d-display-cubism4.min.js`](https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js)), save it with Ctrl+S, then press **Add the saved files**.

For the voice, choose one that is installed in Windows or a [Piper](https://github.com/OHF-Voice/piper1-gpl) voice. The [PC guide](docs/ux/desktop-pc.md) has every step.

</details>

<details>
<summary><b>Open it on your iPhone</b></summary>
<br>

1. Install [Tailscale](https://tailscale.com/download) on the PC and the iPhone, and log in with the same account.
2. Press the phone button at the lower left of Aibo and point the iPhone camera at the QR code.
3. In Safari's share menu, choose **Add to Home Screen**.

Nothing is opened to the internet. Only your own devices can connect. The PC has to stay on.

</details>

<details>
<summary><b>Run it from source</b></summary>
<br>

You need Node 22.17 or newer.

```sh
npm ci
npm run build -w @aibo/canvas-bridge -w @aibo/desktop
npm run dev
```

`npm run verify` checks the code; `npm run test:ux` and `npm run test:mobile` check the screens. For a server with several people, run `docker compose up -d --build --wait` and follow the [operations guide](docs/operations.md). How to build the Windows app is [described here](apps/desktop/native/README.md#self-contained-windows-local-review-edition).

</details>

## What works, what doesn't yet

| Works                                                               | Not yet                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| In English, Korean, Japanese and Chinese, with subtitles            | Talking by **microphone** needs speech recognition, installed separately |
| Use your own Live2D character and voice                             | Other **Windows programs** were only tried with test programs so far     |
| Research, documents, issues, terminals and web in one place         | Not tried on a **real iPhone** yet                                       |
| Makes documents and screens while you go on talking                 | First words usually take **2 to 4 seconds**                              |
| Uses web pages and other programs, asks before what can't be undone | A finished document or screen takes **half a minute to a minute**        |
| Files and memories are stored on your PC                            | No app for **Mac** or **Linux**                                          |

What you say and show goes to the model that you chose (AGY, Codex). The [board](https://github.com/users/smilish67/projects/7/views/2) shows where things stand.

## How it works

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/how.en.phone.svg">
  <img src="docs/brand/how.en.svg" width="100%" alt="You and your iPhone talk with Aibo. Aibo uses the canvas, terminals, the web and its memory.">
</picture>

An Electron app runs its own server (Node, SQLite) on your PC and reaches the models through the CLIs you already have. Aibo keeps one session going and uses the same screens and tools as you. [Direction](docs/direction.md) · [Structure](docs/interfaces.md) · [What was tested](docs/ux/verification.md)

## Example character

Aibo is an open-source app where anyone can use their own character. Aibo is unrelated to Sony’s robot aibo.

> [!IMPORTANT]
> **Unofficial fan work.** The example character Amadeus (Kurisu Makise) from STEINS;GATE is a fan portrayal. It is unaffiliated with MAGES., Nitroplus or any other rights holder and has no licence or endorsement from them.
>
> **No profit.** We make no money from this portrayal through sales, ads or donations.
>
> **The characters belong to their owners.** STEINS;GATE ©MAGES./NITRO PLUS. The licence of this code does not cover the names and characters of the work. No character or voice files are given out here.
>
> **Requests from rights holders.** If a rights holder asks, we will immediately stop using and distributing this character. Development and distribution of Aibo will continue. Please open an [issue](https://github.com/smilish67/aibo/issues).

## Licence and thanks

The program as a whole is [AGPL-3.0](LICENSE). `apps/mobile` and the packages `adapters`, `canvas-bridge`, `client` and `protocol` are MIT. Borrowed code and its notices are in [NOTICE](NOTICE.md).

[Orca](https://github.com/stablyai/orca) · [Plane](https://github.com/makeplane/plane) · [Buzz](https://github.com/block/buzz-app) · [AFFiNE · BlockSuite](https://github.com/toeverything/AFFiNE) · [Pretendard](https://github.com/orioncactus/pretendard)

<p align="center"><sub>1.261213 is the day of the first commit.</sub></p>
