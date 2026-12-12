# 아이보에서 계정 없이 대화하기

## 설치와 사용

1. Windows x64의 **모델 연결**에서 **이 PC에서 바로 시작**을 연다. 인터넷으로 약 1.13GB를 내려받는다. 디스크 여유 공간 1.2GB 이상이 필요하고, 대화 전 메모리 여유 3GB 이상을 권장한다. Windows Visual C++ x64 런타임이 필요할 수 있다.
2. 제공처와 사용 조건을 확인한 뒤 **다운로드 및 설치**를 누른다. **설치 취소**를 누르면 진행 중인 다운로드를 중단하고 임시 폴더를 정리한다. 최초 실행이나 앱 업데이트만으로 모델을 내려받지 않는다.
3. 연결 목록에 **Qwen3 · 이 PC**가 생기면 제작소에서 원하는 캐릭터의 모델로 선택한다. **연결 확인**은 파일을 검사한다. 실제 대화 요청을 보내면 모델이 실행된다.
4. 사용을 끝내려면 해당 캐릭터에 다른 연결을 지정하고 모델 연결 목록에서 삭제를 선택한다. **연결 삭제**를 확인하면 설치한 모델과 실행 파일이 함께 삭제되고, 이전 대화 기록은 남는다. 답변 생성이나 연결 확인 중이면 종료될 때까지 기다린다.

설치가 끝난 뒤 설정 저장에 실패했다면 **설치 확인 및 다시 연결**로 기존 파일을 확인할 수 있다. **남은 설치 파일 정리**를 누르면 연결이 없는 설치 파일을 지울 수 있다. 설치 폴더에 모르는 파일이나 링크가 있으면 자동 삭제를 중지한다.

이 연결의 언어 모델은 이 컴퓨터에서 작동한다. 다른 캐릭터가 사용하는 서버, 선택한 작업 도구, 협업 기능의 데이터 처리는 각 설정을 따른다. 작은 모델은 사실이나 숫자를 잘못 답할 수 있다. 검증 중 방문 장소를 정확히 답하면서도 ‘이번 주말’을 ‘지난 주말’로 바꾼 사례가 있었다. 중요한 일정이나 금액은 원문과 대조하는 것이 안전하다. 대화가 길어지면 오래된 대화부터 제외한다. 최신 요청이나 캐릭터 설정 자체가 너무 길면 내용을 짧게 나누도록 안내한다.

## 이미 내려받은 파일로 설치

다른 PC에서 원본을 받은 경우 **받아 둔 설치 파일 사용**을 펼치고 **폴더 선택 및 설치**를 누른다. 아래 파일 네 개가 있는 폴더를 지정한다. ZIP은 풀지 않고 고지문은 저장할 때 파일명만 바꾼다. 브라우저로 저장한 HTML이나 줄바꿈이 달라진 파일은 검증을 통과하지 못한다.

| 같은 폴더에 둘 이름 | 파일 받기 |
| --- | --- |
| `llama-b13171-bin-win-cpu-x64.zip` | [llama.cpp Windows CPU 실행기](https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-win-cpu-x64.zip) |
| `Qwen3-1.7B-Q4_K_M.gguf` | [Unsloth GGUF](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf) |
| `QWEN-LICENSE.txt` | [Qwen 사용 조건 원문](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/90862c4b9d2787eaed51d12237eafdfe7c5f6077/LICENSE) |
| `LLAMA-LICENSE.txt` | [llama.cpp 사용 조건 원문](https://raw.githubusercontent.com/ggml-org/llama.cpp/b13171/LICENSE) |

아이보는 해당 파일만 별도 설치 폴더로 복사하면서 인터넷 설치와 같은 검증을 수행한다. 필요한 원본이 없거나 검사에 실패하면 자동 다운로드 없이 중단한다. 원본을 수정하거나 삭제하지 않으며 선택한 폴더 경로를 연결 설정에 저장하지 않는다. [음성 입력 설치 원본](../hearing/HEARING.md)과 한 폴더에 둘 수 있다.

## 설치 계약과 검증

- `provider:install`은 `{ approved: true, model: 'Qwen3-1.7B-Q4_K_M' }`을 받는다. 선택 인자 `cache: true`를 추가하면 메인 프로세스에서 운영체제의 폴더 선택 창을 연다. 렌더러로부터 경로를 받지 않는다. 설치는 사용자 데이터 폴더 아래 `.aibo-qwen3-1.7b-b13171-download`에서 진행하며 검증한 뒤 `qwen3-1.7b-b13171`로 옮긴다. 연결 설정에는 생성한 ID와 이름, 유형, 모델 ID만 기록한다.
- `provider:device-status`는 지원 여부와 남은 설치 파일, 진행 상황을 반환한다. `provider:cancel-install`로 취소하고, 연결을 등록한 뒤에는 `provider:remove`로 삭제한다. 등록되지 않은 파일은 `provider:clear-install`에 `{ approved: true }`를 전달해 제거한다.
- [download.ts](download.ts)는 지정된 HTTPS 호스트와 제한된 수의 리디렉션만 허용한다. 모든 원본의 크기와 SHA-256을 대조한다. [device-assets.ts](device-assets.ts)의 목록에 있는 실행 파일·라이브러리·고지문만 추출한다. 다운로드 총량은 1,133,163,297바이트다.
- [device-install.ts](device-install.ts)는 매 실행 전에 폴더 구성과 실행 파일, DLL, 라이선스를 검사한다. 앱을 연 뒤 모델을 처음 사용할 때와 파일 식별자·크기·시간의 변경을 감지할 때 모델의 해시를 다시 계산한다.
- [device-inference.ts](device-inference.ts)는 [llama-completion](https://github.com/ggml-org/llama.cpp/blob/b13171/tools/completion/README.md)을 대화 요청마다 한 번 실행한다. `--offline`, `--single-turn`, `--simple-io`, `--no-context-shift`를 지정한다. HTTP 서버를 열지 않는다. 셸이나 대화형 명령 도구를 사용하지 않는다. 모델 실행 폴더는 새 임시 폴더이며 종료 시 정리한다.
- 질문은 프로세스 인수와 환경 변수에서 제외하고 UTF-8 표준 입력 한 줄로 보낸다. 특수 토큰과 줄바꿈을 처리한 Qwen ChatML을 고정 템플릿에 넣는다. 문맥은 최대 8,192토큰이다. 최신 질문과 시스템 지시를 포함해 템플릿 적용 전 이스케이프를 제외한 입력을 7,100바이트로 제한한다. 답변은 출력 조각이 도착하는 대로 표시하고 종료 토큰을 확인한다.
- 협업 중 요청이 겹쳐도 한 번에 한 프로세스만 실행하고 CPU 스레드를 최대 4개 사용한다. 대기 시간을 포함해 요청당 5분의 한도가 있다. 요청 취소와 앱 종료 시 실행 중인 프로세스를 중지하고, 취소된 대기 요청은 시작하지 않는다.

## 구성 요소와 고지

모델 가중치와 실행 파일은 아이보 배포본에 포함하지 않는다. 사용자가 선택하면 아래 공개 파일을 원본 그대로 받아 설치 폴더에 `AIBO-NOTICE.txt`, `QWEN-LICENSE.txt`, `LLAMA-LICENSE.txt`, `LICENSE-LLVM-OpenMP`를 보존한다.

| 원본 | 크기(바이트) | SHA-256 |
| --- | ---: | --- |
| [ggml-org llama.cpp b13171 Windows CPU x64](https://github.com/ggml-org/llama.cpp/releases/tag/b13171) | 25,741,203 | `5d91f747a77f5418ba825ec7f6b7a51c31fdbada720a51ad6ba3c3982525fbef` |
| [Unsloth Qwen3-1.7B Q4_K_M GGUF](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/tree/d7f544eead698dbd1f15126ef60b45a1e1933222) | 1,107,409,472 | `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897` |
| [Qwen Apache-2.0](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/blob/90862c4b9d2787eaed51d12237eafdfe7c5f6077/LICENSE) | 11,544 | `5de36594c10839788a8c589443a8ef9d8b8d17c65a1b5807206ae037fc36c6bd` |
| [llama.cpp MIT](https://github.com/ggml-org/llama.cpp/blob/b13171/LICENSE) | 1,078 | `94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d` |

[Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B)의 저작권은 2025 Alibaba Cloud에 있다. Unsloth에서 GGUF 형식으로 변환한 Q4_K_M 파일을 사용한다. llama.cpp의 저작권은 2023–2026 The ggml authors에 있다.

## 검증 범위

`node_modules/.bin/tsx --test tests/providers*.test.ts`는 실제 모델 다운로드 없이 설치 동의와 상태, 취소·재시도, 설정 복구, 동시 요청과 중단, 입력과 출력, 파일 검증 실패, 삭제 범위, 좁은 창의 UI를 검사한다.

별도의 임시 환경에서 Windows x64용 파일 26개의 설치와 검증, 변조 시 실행 차단, 연결 복원, 삭제를 확인했다. 가상의 한국어 대화 기록을 이용해 Windows x64 CPU에서 위 릴리스의 실행 파일을 한 번 실행하고 아이보의 출력 처리기로 이전 발언을 반영한 한국어 답변을 확인했다. Linux CPU에서는 [동일 릴리스](https://github.com/ggml-org/llama.cpp/releases/tag/b13171)의 `llama-b13171-bin-ubuntu-x64.tar.gz`를 사용해 설치부터 답변 생성과 취소까지 시험했다. Linux 검증 파일의 SHA-256은 `9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b`다. Linux에서 관측한 최대 메모리는 단일 예시에서 약 2.6GiB였다. 속도와 메모리 사용량은 하드웨어와 질문 길이에 따라 달라진다.
