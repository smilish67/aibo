# Running Aibo and connecting services

[First start](../README.md) · [What was tested](verification.md) · [The 5G test](field.md)

## One server

Always run Compose from the root of this repository. The default `compose.yaml` includes the [basic stack](../deploy/docker-compose.yml). Only Core is bound, to `127.0.0.1:4310`. PostgreSQL and the voice worker have no port on the host.

```sh
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:4310/health
docker compose exec -T aibo-voice-worker python -c 'import json,urllib.request as u; print(json.load(u.urlopen("http://127.0.0.1:8000/health"))["ready"])'
```

`status=ok` means that the database and its migrations are fine. The voice is a separate matter: if the worker's `ready` is false, you can still work in text. The board, channels and issues work without an external model and without Google.

- **The PC app** shows the screens of this Core. The ZIP for Windows x64 isn't signed. Unpack all of it and open `Aibo.exe`. With `--aibo-check` it opens the sign-in screen in a temporary profile and quits. [Building, releasing and profiles](../apps/desktop/native/README.md) has the details.
- **The first user** is the operator of the machine. Make the first account yourself before you connect a browser worker or Orca. Every account gets a personal workspace, and an invitation checks the member and their role.
- **The language** is chosen in each browser, on the sign-in screen or under Settings. A browser that hasn't chosen gets English. Set `AIBO_LANGUAGE` to `ko`, `ja` or `zh` to give new visitors another one.
- **Data** is kept in `postgres`, `db-auth`, `app-data`, `characters` and `voice-cache`. Back up the database, the files, Arcadia and the secrets at the same moment. Keep bind mounts and environment files separately. Stop and start with `docker compose stop` and `docker compose start --wait`. Options that delete volumes delete your data.
- **Before an update** finish any sign-in that is under way. A restart of Core drops waiting 2FA requests, and they have to be made again. Then run `docker compose up -d --build --wait` with the same set of Compose files.

## The environment file

Only for a new installation. If you already have a `.env`, add only the values you need to it.

```sh
test -f .env || (umask 077 && cp deploy/.env.example .env)
```

The [example](../deploy/.env.example) shows the keys that go into `.env` at the root of the repository. Never leave a secret in the repository, an issue, a chat or a test log. `docker compose config --quiet` checks the setup without printing values. If you have a `COMPOSE_FILE`, keep the overlays you chose. When you use `-f` on the command line, list every file you need, in order.

### Network and sign-in

The local address is `http://127.0.0.1:4310`. The protocol, host and port in the browser have to match `PUBLIC_ORIGIN` of Core. If you connect over HTTPS in a private network, look first at [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) and at who may reach that network. Don't add a path or a query to the address. The Windows app gets the same private address in `AIBO_CORE_ORIGIN`. With this setting, a screen opened at the local address may be refused at sign-in. Public ports and Funnel are not used.

One Core manages sessions, WebSockets, waiting approvals and the devices. Reading is tier 0 and reversible writing is tier 1, with a notice for writes inside the workspace. For tier 2 the person looks at the target and approves it. Offline, only some text requests are queued. Approvals, codes, uploads and terminal input work only while connected. See [authentication and requests](../apps/core/src/security/README.md).

### Google Calendar and Drive

1. Follow [Google's guide for web servers](https://developers.google.com/identity/protocols/oauth2/web-server) and make a web client that may use Calendar and Drive. The redirect address to register is `<PUBLIC_ORIGIN>/api/google/callback`.
2. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI`. A long-lived key of its own in `GOOGLE_TOKEN_KEY` is recommended. Changing it means connecting again. `AIBO_TIMEZONE` sets the time zone; the Compose files use `Asia/Seoul` when it is missing.
3. Restart Core, sign in to Aibo in the browser with the same account and connect Google in the **Inbox**. A PC app that is connected to a server opens the consent page in the system browser. If you aren't signed in there, sign in to Aibo and press **Connect a Google account** in the inbox. Stay in one browser session from start to end. Then the PC goes back to the inbox and the phone to its briefing.

Aibo gets to read calendar events and the metadata of Drive. In the inbox you choose today, tomorrow, this week or next week, in the time zone of the server. If you change the account, answers that are still on their way for the old one are thrown away. Try it with “check my calendar for today” or “show my recent documents”. If it says that the connection has expired, connect again. Passing with test responses doesn't create a real consent.

A Drive reference pinned to a board stores only the id of the document. Its name, address and time are read with the Google permission of whoever looks at the board. A file outside the recent list is checked by its id, and if it may not be opened you see a plain title. Pinning changes no sharing at Google. Titles and addresses in the old format are ignored when read and removed when the card is moved.

### The model for talking, requests and files

- `AIBO_MODEL_URL` is the **full endpoint** that takes chat completions, over HTTPS or at a supported local address. Set `AIBO_MODEL` and, if needed, `AIBO_MODEL_KEY`. Inside a container `127.0.0.1` is that container itself.
- The server has to support function calls and tool results. AGY on a PC exchanges structured calls in a session of its own. The host checks the name and arguments of a tool, the permission before it runs and what was saved. A model that can only talk can answer, but changes nothing without a tool call.
- The model can receive your request, the active character, confirmed rules, the recent conversation and the material the work needs. Personal files, private conversations and the calendar are allowed one by one through [sharing an original](ux/companion.md#how-far-an-original-is-shared). The search for secrets is only a second line of defence. Don't paste credentials into a conversation.
- What a tool read stays with the model that works on the same request. What was asked for before the original arrived and what you picked on the screen yourself are kept apart. A calendar or Drive range that is added after reading an original needs a new yes. An AGY session that received an original is closed when that work ends, and the text isn't carried into the next request. For how long an external model keeps data, see that service.
- When the terminals are listed, the model refers to a shell of this work area by its number. Core checks that the number comes from the same request and that the session is still valid. The Orca CLI is limited to the worktree of this folder and the number of its terminals. No command is typed into a shell automatically.
- Of text files that their owner has chosen, up to 24 at a time, at most 800 characters are taken from the first 8 KiB of each. With `AIBO_MODEL_FILE_CONTEXT=1`, shared files of the project can go to the model. By default the permission is checked before an excerpt is sent. This setting alone never sends a personal file.
- For a review the model makes a personal report from what it may see. Only the review that belongs to what you gave away is marked as done. The state of the original issue changes only when you ask for that.

### Orca and the web

Have the Orca CLI and Node.js on the host. On Linux the CLI is called `orca-ide`. If needed, set `ORCA_CLI_COMMAND` to the path of the program. Try it first with a worktree made for testing.

```sh
npm ci
npm run relay -- --list
npm run relay -- --project PROJECT_ID --worktree path:/absolute/worktree
```

Put the project id from the second command and the real path of the worktree into the third. A relay only handles the Orca sessions it opened itself. `git status` sends a request to read in the connected project. Ordinary commands in a terminal run with the rights of the host account, so look at what you approve. When you are done, stop the relay with Ctrl+C. It reads its secret from the local Compose volume.

An ordinary **web browser** or **remote VM** tab only works if the site allows being shown in a frame. The server's own worker is used only for HTTPS origins that the operator manages and listed in `AIBO_BROWSER_ORIGINS`. Another port is another origin. Ask Aibo to open an address, or choose the device for approval under **Worker** in a web tab that belongs to a session. Cookies of the tab in which you sign in and of the server's browser are kept apart. For 2FA there has to be exactly one visible field with `autocomplete="one-time-code"` at the same origin. Approve it on the chosen device and enter it within 120 seconds; it is used once. Check in the service itself whether the sign-in worked.

### Characters and voices

The `characters` volume, or a folder given in `CHARACTER_DIR`, is mounted at `/data/characters/`. Put only scripts you trust into `runtime/`. The files have to match the manifest in [chapter 5 of the specification](AIBO-HANDOVER-SPEC.md).

```text
/data/characters/
  runtime/
    pixi.min.js
    live2dcubismcore.min.js
    pixi-live2d-display-cubism4.min.js
  <handle>/
    manifest.json
    model3.json
    … model, textures, motions, expressions
```

This was tested with Pixi 6. Uploading a ZIP and making a character active happens on the screen. For a voice on the GPU see [the worker's setup](../apps/voice-worker/README.md). To read an existing CUDA setup for Python 3.12 on Linux with weights you have checked, set absolute paths in `VOICE_SITE_PACKAGES` and `VOICE_MODELS_HOST_DIR` and add [the mounts](../deploy/voice-mounted.yml). The folders inside are `whisper-turbo` and `kurisu`. `VOICE_TTS_SPEAKER_MAP` maps the voice of a character to a local speaker.

```sh
docker compose -f deploy/docker-compose.yml -f deploy/voice-mounted.yml up -d --build --wait
```

If you need a new GPU image, start from the [example](../apps/voice-worker/docker-compose.gpu.example.yml). Weights and SDKs are in neither the source nor the ZIP.

### Apps and personal memory

- **Artifacts → repeating tools** reads the public manifests from `GET /api/workspaces/:workspaceId/apps/catalog`. Only tools registered in Core can be promoted. The **watchdog for API costs** looks every five minutes. The owner puts the total of the day into `PUT /api/workspaces/:workspaceId/apps/:id/spend`. Without it the app says that there is no data. See [the format and an MCP example](../apps/core/src/apps/README.md).
- **Arcadia** keeps a folder for every person in `/data/arcadia/<workspaceId>/<userId>/`, Markdown that belongs in the backup. After three in the morning it goes through the journal of everybody who worked with Aibo the day before. That is two questions to the model for each of them, more after a long absence, and none for whoever did nothing. If several Cores share the database and the files, each night is done by one of them. When the allowance of the model is used up, the night waits until there is some again. See [how it works](arcadia.md) and [storage](../apps/core/src/arcadia/README.md).
