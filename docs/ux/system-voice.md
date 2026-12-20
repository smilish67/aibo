# 아이보 Windows 설치 음성

## 연결 범위

캐릭터별 음성 선택과 미리 듣기를 위한 Core 내부 어댑터다. 이 변경은 경로를 등록하거나 설정을 저장하지 않는다. 연결할 때는 데스크톱 내장 Core의 운영자 권한과 설정을 먼저 확인한다. 사용자가 직접 Windows 음성과 화자를 선택한 뒤 미리 듣기를 요청할 때만 합성한다. 다른 음성 공급자가 실패해도 자동으로 호출하지 않는다.

연결할 화면에서는 사용자가 편집 중인 아마데우스 또는 다른 캐릭터의 설정에 머무른다. 목록이 비어 있거나 저장된 화자가 사라졌다면 입력 문장과 기존 선택을 유지하고 다시 선택할 수 있게 한다. 미리 듣기만으로 저장하거나 활성 캐릭터를 바꾸지 않는다. 화면을 닫거나 다른 문장을 요청할 때, 연결이 끊어질 때, 앱 종료 시에는 호출자가 신호를 취소한다.

## 내부 인터페이스 v1

`apps/core/src/characters/system-voice.ts`에서 가져온다. `@aibo/protocol`의 `protocolVersion = 1`과 기존 `Emotion`, `Id`, `VoiceFrame`을 사용한다.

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

- Windows 외에는 목록이 비어 있다. Windows에서는 활성화된 System.Speech 화자 중 이름으로 구분할 수 있는 항목을 제공한다. 합성 직전에 이름을 다시 대조한다. 시스템 기본 화자로 대체하지 않는다.
- 본문은 공백만 있는 문자열을 제외하고 UTF-16 기준 1~2048자다. 이름은 1~200자다. 속도 0.25~4배와 음높이 −24~24반음을 SSML 비율로 변환한다. 실제 변화는 설치된 엔진에 따라 다르다. 본문은 XML 이스케이프를 적용해 평문으로 읽는다.
- `pcmVoiceResponse`에는 WAV 헤더 없이 22,050 Hz 모노 signed PCM16 little-endian을 전달한다. 1샘플부터 120초까지 허용한다. 다른 로컬 합성기도 이 함수를 호출할 수 있다.
- 합성이 끝나면 `application/x-ndjson`에 WAV 한 건과 40ms 간격의 프레임을 순서대로 담는다. 마지막 구간은 남은 샘플 수로 RMS를 계산한다. 기존 워커의 무음 기준 0.008과 이득 3.2를 적용한다. 입 모양은 음량에 따라 열리고 닫힌다. `AA`와 `SIL`은 발성 여부만 나타낸다. 자막은 글자 묶음을 보존해 전체 길이에 비례하여 나누며 단어별 발음 시각은 추정하지 않는다.
- 잘못된 요청은 400, 화자 누락이나 합성 실패, 용량 또는 동시 실행 제한은 503이다. 취소하면 신호의 사유를 전파한다. 텍스트와 원래 오류를 응답에 넣지 않는다.

## 실행과 검증

고정된 Windows PowerShell 명령을 `SystemRoot` 아래 절대 경로로 숨겨 실행한다. 환경 변수는 시스템 경로만 지정하고 UTF-8 JSON을 표준 입력으로 보낸다. 목록은 최대 64 KiB와 5초, 합성은 최대 5,292,000바이트와 20초, 동시 실행은 두 프로세스로 제한한다. 어댑터는 메모리에서 음성을 처리하며 파일, 스피커, 외부 서비스, 모델을 사용하지 않는다. Windows 자체가 프로필에 PowerShell 시작 캐시와 음성 사전 파일을 만들 수 있다. 설치된 음성 엔진은 운영자가 신뢰하는 로컬 엔진을 사용해야 한다.

- `node --import tsx --test apps/core/test/system-voice.test.ts`에서 합성 프로세스를 모의하고 실제 `voiceStream`으로 WAV, RMS, 한글과 이모지 자막, 단일 화자, 잘못된 입력과 취소를 검사했다.
- 임시 프로필의 Windows Node 22.13.1에서 설치 음성 두 개를 확인했다. 한국어 한 문장을 메모리에 합성해 38,020샘플, 44프레임, 발성 20프레임, 마지막 시각 1,720ms를 확인했다. 없는 화자와 실행 중 취소도 확인했다.
- 헤드리스 Chromium에서 실제 `playVoice`와 `OfflineAudioContext` 디코더로 같은 샘플 수, 프레임 수와 자막 일치를 확인했다. 네트워크 응답과 재생 장치, 재생 시계는 모의했다. 실제 재생, 캐릭터 렌더링, 설정 저장, 키보드와 포인터 조작 및 화면 크기별 검수는 통합 범위다.
- 새 외부 코드와 패키지를 포함하지 않는다. 기존 Core의 AGPL-3.0-only 범위를 유지한다.
