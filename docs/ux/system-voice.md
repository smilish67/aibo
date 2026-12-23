# Voices installed in Windows

## What it is for

An adapter inside Core for choosing a voice for each character and listening to it. It registers no path and saves no setting itself. Whoever connects it first checks the rights of the operator and the settings of the Core built into the PC app. It speaks only when a person has chosen a Windows voice and asks to hear it, or when that voice belongs to the character. It is never called by itself because another voice failed.

The screen that uses it stays with the character being edited. If the list is empty or the saved speaker is gone, the text and the old choice stay and can be chosen anew. Listening neither saves nor changes the active character. The caller cancels the signal when the screen is closed, another sentence is asked for, the connection breaks or the app ends.

## The interface, v1

Import it from `apps/core/src/characters/system-voice.ts`. It uses `protocolVersion = 1` and the `Emotion`, `Id` and `VoiceFrame` of `@aibo/protocol`.

```ts
systemVoices(signal?: AbortSignal): Promise<{ name: string; culture: string }[]>
systemSpeak(
  input: { text: string; sessionId: string; emotion: Emotion; name: string; speed: number; pitch: number },
  signal: AbortSignal
): Promise<Response>
pcmVoiceResponse(
  pcm: Buffer,
  input: { text: string; sessionId: string; emotion: Emotion }
): Response
```

- Outside Windows the list is empty. On Windows it holds the System.Speech voices that are switched on and can be told apart by name. The name is compared again right before speaking. The default voice of the system never takes its place.
- The text has 1 to 2048 UTF-16 units and isn't only spaces. A name has 1 to 200. Speed from 0.25 to 4 times and pitch from −24 to 24 semitones become SSML ratios; how much really changes depends on the engine. The text is escaped for XML and read as plain text.
- `pcmVoiceResponse` takes signed PCM16, little-endian, mono at 22,050 Hz, without a WAV header, from 1 sample to 120 seconds. Other local voices can call it too.
- When it is done, `application/x-ndjson` holds one WAV and then frames 40 ms apart. The RMS of the last piece uses the samples that are left. The threshold for silence 0.008 and the gain 3.2 of the existing worker are used. The mouth opens and closes with the volume; `AA` and `SIL` only say whether there is a voice. Subtitles are cut without breaking a character and spread over the whole length; when each word is spoken isn't guessed.
- A wrong request is 400. A missing speaker, a failure, a limit of size or of how many run at once is 503. When cancelled, the reason of the signal is passed on. Neither the text nor the original error is part of an answer.

## How it runs and what was checked

A fixed Windows PowerShell command runs hidden, from its absolute path under `SystemRoot`. Its environment holds only system paths, and it gets UTF-8 JSON on standard input. The list is limited to 64 KiB and 5 seconds, speaking to 5,292,000 bytes and 20 seconds, and two processes at once. The adapter keeps the sound in memory and uses no file, speaker, outside service or model. Windows itself may put a start-up cache of PowerShell and a dictionary for the voice into the profile. Only use voices you trust.

- `node --import tsx --import @aibo/words/test/ko --test apps/core/test/system-voice.test.ts` replaces the process and checks WAV, RMS, subtitles with Korean and emoji, a single speaker, wrong input and cancelling with the real `voiceStream`.
- With Node 22.13.1 on Windows and a temporary profile, two installed voices were found. One Korean sentence was spoken into memory: 38,020 samples, 44 frames, 20 of them with a voice, the last at 1,720 ms. A missing speaker and cancelling while it ran were checked too.
- In headless Chromium the real `playVoice` and the decoder of `OfflineAudioContext` gave the same number of samples and frames and the same subtitles. The answer of the network, the output device and its clock were stand-ins. Real playback, the character, saving, keyboard, pointer and sizes of the screen belong to the whole app.
- No outside code or package was added. It stays under the AGPL-3.0-only of Core.
