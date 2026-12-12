# 아이보의 마이크 입력

## 시작하기

설정의 **음성 입력**에서 말하는 언어와 인식 방식을 선택한다. 기본 언어는 한국어다. 장치 찾기를 누르면 장치 목록을 확인할 때만 마이크가 열린다. 마이크 버튼을 누른 뒤 짧게 말하고 잠시 멈추면 인식한 문장을 받는다. 연속 듣기는 직접 시작하고 같은 버튼으로 끝낸다. 답변을 준비하거나 읽어 주는 동안에는 실제 미디어 트랙이 닫힌다.

오인식과 누락이 생길 수 있다. 특히 이름, 금액, 날짜와 실행 지시는 초안에서 확인하는 방식이 적합하다. 음성 인식이 로컬에서 끝나더라도 사용자가 대화에 적용한 모델에 따라 전송된 글은 외부에서 처리될 수 있다.

### 이미 설치한 Amadeus 사용

Windows에서 기존 Amadeus 음성 연결을 승인한 경우 **Amadeus · 이 PC**를 선택한다. 기존 CPU 인식기를 재사용하므로 모델을 추가로 받지 않아도 된다. [연결 방법과 실행 범위](../amadeus/SPEECH.md)를 확인할 수 있다.

### Windows x64 간편 설치

**Windows 간편 설치**를 선택하고 **다운로드 및 설치**를 누른다. 한국어 권장 Small은 약 199MB, 경량 Base는 약 69MB를 내려받는다. Windows x64용 CPU 실행 파일을 사용하며 Visual C++ x64 런타임이 필요할 수 있다. 인터넷은 설치 파일을 가져올 때만 사용한다. 설치 중 취소하거나 검증이 실패하면 임시 디렉터리를 정리하고 기존 연결 설정을 유지한다.

설치 위치는 아이보 데이터 폴더 안의 `hearing/windows-b5907-small` 또는 `hearing/windows-b5907-base`다. 연결 해제는 설정에서 사용을 중지하며 설치 파일은 보존한다. 용량을 돌려받으려면 연결을 해제하고 앱을 닫은 뒤 해당 설치 폴더를 제거한다. 다른 프로그램이나 그 데이터에는 영향을 주지 않는다.

### 이미 내려받은 파일로 설치

Windows x64에서 **Windows 간편 설치**와 원하는 모델을 선택한다. **받아 둔 설치 파일 사용**을 펼쳐 **폴더 선택 및 설치**를 누른다. [실행기 ZIP](https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip)을 풀지 않고 `whisper-bin-x64.zip`으로 둔 폴더에 선택한 모델 파일을 함께 둔다.

| 선택한 모델 | 원본 파일 |
| --- | --- |
| Small | [ggml-small-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin) |
| Base | [ggml-base-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin) |

이 방법은 `hearing:install`의 기존 요청에 `cache: true`만 추가한다. 운영체제의 폴더 선택 창에서 확인한 파일을 복사하면서 인터넷 설치와 동일하게 크기와 SHA-256을 검사한다. 오류가 나면 자동 다운로드 없이 중단한다. 원본 파일은 보존한다. [대화 모델 설치 원본](../providers/ONDEVICE.md)과 같은 폴더에 두어도 된다. 이미 설치된 모델이 있다면 해당 설치본을 검증해 다시 연결한다.

### 직접 선택

신뢰하는 [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) 실행 파일과 [다국어 GGML 모델](https://huggingface.co/ggerganov/whisper.cpp)을 선택한다. 실행 파일 이름은 Windows에서 `whisper-cli.exe`, macOS와 Linux에서 `whisper-cli`다. `.en` 모델은 영어 전용이다. 표준 입력 WAV와 JSON 표준 출력을 지원하는 버전이 필요하다. 인식기는 사용자 계정 권한으로 동작한다. 직접 고른 프로그램과 함께 설치된 라이브러리도 신뢰할 수 있어야 한다.

### 이미 실행 중인 로컬 서버

신뢰하는 이 컴퓨터의 서버만 선택할 수 있다. [whisper.cpp 서버](https://github.com/ggml-org/whisper.cpp/blob/b5907/examples/server/README.md)는 `http://127.0.0.1:8080/inference`를 사용한다. 호환 서버는 `http://127.0.0.1:포트/v1/audio/transcriptions`와 모델 ID를 지정한다. 서버는 직접 시작한 상태여야 한다. 리디렉션, 외부 호스트, 인증 키와 쿼리 문자열은 받지 않는다. 연결한 서버 자체의 보관·전송 정책도 확인해야 한다.

## 구현과 한계

- MediaDevices 호출 직전에 현재 창의 마이크 권한을 요청한다. 녹음이 취소된 뒤 도착한 트랙도 즉시 닫는다. 한 시점에 한 번의 인식 요청만 허용한다.
- `capture.worklet.js`는 16kHz 단일 채널 PCM을 20ms 단위로 전달한다. 입력 장치가 44.1kHz나 48kHz여도 같은 길이로 변환한다. 시작 검출에는 최근 8개 구간의 에너지와 지속 시간, 종료에는 약 0.8초의 무음을 사용한다. 처음 약 0.5초를 유지해 단어 첫 부분을 보존한다. 한 번에 30초가 넘으면 자동 제출을 중단한다.
- 에너지 기반 검출은 말소리와 모든 종류의 음악·환경음을 구분할 수 없다. 기본 초안 검토가 유용하며, 불명확한 음성은 다시 녹음하는 편이 좋다.
- `recognize.ts`에서 메모리의 PCM으로 WAV를 구성한다. CLI에는 `-f - -oj -of -`로 입출력을 연결하고 CPU 모드와 최대 4개 스레드를 사용한다. 인식 요청의 제한 시간은 90초다. 원본 음성·기록·외부 진단 문자열은 설정에 저장하지 않는다.
- 공개 자료를 이용한 검증에서 [한국어 테스트 음성](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-korean-2024-06-24/blob/4eecf29bd7799383116985ee57ec79239dbab8b4/test_wavs/0.wav)과 [영어 테스트 음성](https://github.com/ggml-org/whisper.cpp/blob/b5907/samples/jfk.wav)을 Linux CPU에서 인식했다. Windows x64 CPU에서는 Small 모델에 eSpeak으로 합성한 한국어 WAV를 입력해 정상 종료와 JSON 출력을 확인했다. 합성 음성의 오인식이 많아 실제 음성의 정확도는 판단할 수 없다. 마이크 동작은 합성 신호와 모의 장치로 검사했다.
- `node_modules/.bin/tsx --test tests/hearing*.test.ts`는 모의 입력과 루프백 서버를 이용한다. Playwright Chromium 설치 시 렌더러도 검사한다. 외부 모델 다운로드가 필요 없다.

## 출처와 사용 조건

실행기와 가중치는 배포본에 넣지 않는다. 설치 시 각 파일의 길이와 SHA-256을 검증한다. Windows ZIP에서는 지정한 실행 파일과 DLL 13개만 추출한다. 동일 폴더에 두 소프트웨어의 MIT 고지문을 `LICENSE.txt`로 저장한다. `assets.ts`에 원본 주소, 파일 크기, 해시와 사용 조건을 기록했다.

| 구성 요소 | 공개 원본 | SHA-256 |
| --- | --- | --- |
| whisper.cpp CPU x64 b5907 | [GitHub 릴리스](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) | `ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b` |
| Base Q5_1 | [고정된 GGML 파일](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin) | `422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898` |
| Small Q5_1 | [고정된 GGML 파일](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin) | `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb` |

[whisper.cpp MIT 고지](https://github.com/ggml-org/whisper.cpp/blob/b5907/LICENSE)는 The ggml authors, [Whisper MIT 고지](https://github.com/openai/whisper/blob/main/LICENSE)는 OpenAI의 저작권을 명시한다.
