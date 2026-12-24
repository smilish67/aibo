# Getting started on your PC

## The first start

Unpack all of `Aibo-Local-…zip` for Windows and open `Aibo.exe`. There is no sign-in. On the first start the project `My work` opens right away; on a PC you have used before you come back to the screen you left. Aibo keeps using the first account on this PC, so your work stays as it is. Project folders are made in `~/Aibo/<project name>`.

The app starts in English and shows four names at the bottom: English, 한국어, 日本語, 简体中文. Choose one there, or later under **Settings → Language**. It applies to the screens, to your phone and to everything Aibo writes. You can also just say it: “Speak Japanese with me from now on.”

If you used an earlier local edition, save your changes, close every Aibo window and then open the new program. A new version updates the database the first time it opens, so back up the profile while the app is closed if you want to be able to go back. If you open two versions at once, the one that already runs comes to the front.

The app runs a Core of its own with SQLite at `127.0.0.1:4317`. You don't need Docker. When you close the last window, Core and its terminals end too. For scheduled work that has to run all the time, remote VMs and Google, see [running a server](../operations.md).

## A project only needs a name

Press `+` next to **Projects** on the left, type a name and press Enter. Aibo chooses the folder and the key for issues. Under **Advanced options** you can set the key and a description yourself. To use a folder or Git repository you already have, choose it when you make the project.

| What you want                            | Where                                                                                          | What happens                                                                                                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open one document for the whole project  | **Make it the project home** in the document's menu, then click the project's name on the left | You edit one text as a page and as a canvas, for this account on this PC. Take it back and the project opens its board of materials again.                                                   |
| Do something else at the same time       | `+` next to **Work areas** below the project                                                   | A new folder, or one you choose, with tabs and sessions of its own. Shared documents and materials stay the same.                                                                            |
| Do two things in the same code           | **Add work area → Git worktree**                                                               | Makes a branch and a folder from the HEAD of a folder that has at least one commit. You can leave out the name of the branch.                                                                |
| Look something up, run commands          | `+` in the row of tabs                                                                         | Lists the shells and agents on this PC, the web and a new document. In the same field you find open tabs, documents and pages you visited, or open an address. `Ctrl+T` opens a new web tab. |
| Have Aibo use the web or another program | Ask Aibo                                                                                       | It works in the background, so you can go on using the PC. It asks right before it sends, pays or deletes. [What it asks](hands.md)                                                          |
| See again what was done                  | Point at Aibo and press the clock                                                              | What you said, what it did, which pages it saw and which files it changed. Only what is worth reading again stays on the canvas, as a document.                                              |
| Look at issues or channels and come back | The menu on the left, then Esc                                                                 | You return to the tab and the text you were writing. In a channel, write `@Aibo`.                                                                                                            |

If you go to another project or work area while Aibo is still answering, your screen and what you typed stay as they are. **Open work area** in the notice takes you to the card or issue it is about. An answer that arrives after you left a channel opens with **See reply**.

Terminals keep running when you change the work area. After a restart a saved tab starts a new shell. Earlier processes and what an interactive CLI had on its screen don't come back. Files in the folder stay. More in [the project home](project-home.md), [terminals](terminal.md) and [the web](local-web.md).

## The character and the agents

Aibo thinks and works through AGY or Codex on your PC, so install one of them and log in. Aibo looks in the Windows you are signed in to and in your WSL distributions, and connects what it finds: AGY where it is, otherwise Codex. It also finds one you install while Aibo is open: with none connected yet, just come back to the window. In the settings, press **Look again**.

Open **Aibo settings** or press `Ctrl+,`. Everything there applies at once.

- Under **Aibo** you press the agent Aibo talks through, or **Not connected** to turn it off. With AGY the model is Gemini Helium (High) unless you choose another, and a model you chose stays. With Codex you can leave it at **Codex's default**. The list of models comes from the CLI on your PC.
- Aibo checks by itself whether the chosen agent answers. It sends no question and no file of a project. When a login is missing it says so: press **Log in**, or run the command it shows in a terminal of that system and come back. When there is no agent at all, it says how to install one.
- Under **Agent for work** you choose the agent, the system and the model for the longer work that Aibo hands on.
- Under **Character on screen** you choose whether you see the upper body, the full figure or nothing.
- Under **Voice** you check the voices that Windows has, or install the Piper engine under **Import my own voice model** and choose a model of your own. The engine needs Python 3.10 to 3.13 for Windows x64 and the internet. Have the `.onnx` file and its `.onnx.json` ready. Then choose the speaker in the **Character studio**, listen to it and save. Turning speech into text needs an Aibo voice worker on this PC. Give its port under **Speech recognition and a separate voice server**: it is asked at once, and a line says what works.

On your phone, the settings let you change the agent for conversation and its model as well. Installing and logging in stay on the PC.

The microphone stays on once you turn it on. When you stop talking, the sentence is sent, and when you talk over Aibo, Aibo stops. The button shows the whole time that it is on. Sound is only written down on this PC and is not kept. When Aibo is neither in the window nor outside of it, or when you click a password field, the microphone goes off, and it comes back afterwards. If you change the project while a sentence is still being written down, it is not sent but waits in the field.

Under **Voice and subtitles** next to Aibo you choose what Aibo speaks and which subtitles you see. When it speaks another language than the app, you see your own language large and the original small below it. You can also see only one of them, or none. An English or Japanese voice comes with the installed Amadeus voice, the others with a Windows or Piper voice of that language.

The agents use your own account and count against its limits. What you ask, the conversation around it and the material you hand over can go to that provider. A terminal runs real commands with your rights. Only use repositories and models you trust.

## The character studio

If there is a valid `amadeus` package in the character folder of this PC and no character is registered, Amadeus is active at first. What you chose or edited stays. The public ZIP contains no Live2D runtime, no character, no motions and no weights of a voice.

1. With **Import a Live2D folder** you choose a folder that has a `.model3.json`. If there are several models, you pick one. Only the files that the model refers to are copied into a folder of their own, and a setup is written for it. A package that Aibo made comes in with **Add a ZIP**. Your first character is made active at once.
2. Three files move a Live2D character. They belong to Pixi and Live2D under their own terms, so Aibo neither contains nor downloads them. While one is missing, the studio lists them: press **Get** next to each, save the page that opens in your browser with `Ctrl+S`, and give all three to **Add the saved files**. What they are called doesn't matter.
3. With **New character** you make another one from the model you have. Write what you would like under **Create with an agent**, and it suggests a name, a personality, a way of speaking, a first greeting and which expression and motion goes with which feeling. Look at it in the studio before you save.
4. **Make active** puts another character on the screen. The voice is chosen separately. The studio doesn't make motions, a Live2D rig or the weights of a voice.

The folder for characters is `%APPDATA%\AiboLocalReview\core\characters`. **Open character folder** in the studio takes you there. See also [what was checked in the studio](studio.md) and [Windows voices](system-voice.md).
