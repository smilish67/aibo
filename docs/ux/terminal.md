# 터미널과 세션

## 쓰는 방법

탭 줄의 `+`에서 셸이나 에이전트를 고르면 그 작업공간의 폴더에서 열린다. 왼쪽 목록에 이름과 상태가 함께 나온다. 일하는 중인지, 물어볼 것이 있는지, 끝났는지는 프로그램이 스스로 알린 것만 표시한다.

- **탭을 닫아도 세션은 계속된다.** 왼쪽에서 누르면 그 화면이 그대로 돌아온다. 끝내려면 세션 메뉴에서 끝낸다. 오래된 것은 **지난 세션**으로 접힌다.
- **앱을 다시 켜면** 셸은 새로 시작하고, 에이전트는 나누던 대화를 이어서 연다. 폴더에 있던 파일은 그대로다.
- **일하는 세션이 있을 때 앱을 닫으면** 한 번 묻는다. 휴대폰이 연결되어 있으면 창만 닫히고 일은 계속된다.
- **한 세션은 한 곳에서 본다.** 탭, 캔버스에 꺼낸 창, 휴대폰 중 마지막에 연 곳에서 입력한다. 나머지에는 어디서 보고 있는지 나온다.
- 아이보가 세션을 열어도 말 걸기 칸의 초점은 옮기지 않는다. 아이보에게 하던 말이 셸에 들어가면 안 되기 때문이다.

| 키 | 동작 |
| --- | --- |
| Ctrl+C | 고른 글이 있으면 복사하고, 없으면 멈춘다. |
| Ctrl+V, 오른쪽 클릭 | 붙여 넣는다. |
| Ctrl+F | 출력에서 찾는다. |
| Ctrl과 `+`, `-`, `0` | 글자 크기를 바꾼다. |
| Shift+PageUp, PageDown | 지난 출력을 읽는다. 최근 20,000줄까지 남는다. |
| Ctrl+클릭 | 출력에 있는 주소를 웹 탭으로 연다. |

출력은 디스크나 보드에 저장하지 않는다. 셸과 에이전트 자체의 기록은 별개다. 출력에 섞인 링크나 클립보드 명령은 스스로 실행하지 않는다.

## 구조

- 세션은 창이 아니라 앱에 속한다. `native/sessions.cjs`가 프로세스와 화면의 사본을 갖고, 창은 `terminal.cjs`를 거쳐 들여다본다. 휴대폰은 `bridge.cjs`와 Core의 `desktop/work-sessions.ts`를 거쳐 같은 세션을 본다.
- 프로세스를 띄우기 전에 Core가 계정, 작업 폴더, 탭에서 고른 프로그램을 확인하고 `{file, args, cwd, env}`를 정한다. 창은 실행 파일이나 환경 변수를 정할 수 없다.
- 상태는 [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status)로 받는다. 형식이나 한도를 어긴 보고는 통째로 버린다.
- 수신 확인을 받은 만큼만 PTY에서 읽는다. 보이지 않는 세션의 출력도 끝없이 쌓이지 않는다.

## 출처

2026-12-20에 [Orca 2f5fbb386e049c78a6d344535b952dc29abdfdcb](https://github.com/smilish67/aibo/tree/2f5fbb386e049c78a6d344535b952dc29abdfdcb)를 대조했다. Copyright (c) 2026 Lovecast Inc. [MIT 원문](../../apps/desktop/native/ORCA-LICENSE.txt)을 유지한다.

- [xterm-conpty-options.ts](https://github.com/smilish67/aibo/blob/2f5fbb386e049c78a6d344535b952dc29abdfdcb/src/shared/terminal/pty/native-process/xterm-conpty-options.ts)의 Windows 빌드 21376 기준과 WSL을 포함한 ConPTY 설정을 맞췄다.
- `src/main/providers/local-pty/{local-pty-spawn,local-pty-executable-spawn}.ts`와 `src/renderer/src/components/terminal-pane/` 아래의 화면, 종료 안내, 출력 쓰기, 한글 조합 처리는 동작을 대조했다. 데몬 복구, 원격 연결, 분할 관리, 에이전트 전용 채팅은 포함하지 않았다.

`@xterm/*`과 `node-pty`는 MIT이며 고지를 배포본에 함께 넣는다.

## 확인

네이티브 디렉터리에서 실행한다. 임시 홈과 루프백만 있는 네트워크, 보이지 않는 화면에서 돈다.

```sh
npm test
node test/local-tabs.mjs
node test/local-sessions.mjs
node test/local-windows.mjs
node test/local-phone.mjs
```

실제 셸에서 한글을 자모부터 조합해 넣고, 다른 화면에 다녀온 뒤 이어 쓰고, 끝내고, 다시 켠다. 에이전트는 상태를 알리는 시험용 프로그램이다. Windows의 ConPTY와 한글 입력기, 실제 WSL 배포판은 따로 확인해야 한다.
