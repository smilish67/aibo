# 로컬 데스크톱 터미널

## 사용 흐름과 보존 범위

프로젝트에서 `+`로 셸이나 에이전트를 직접 고르면 해당 작업 폴더의 터미널 탭에서 입력한다. 다른 탭이나 전역 화면에 갔다 돌아와도 입력 중인 줄, 프로세스와 최근 10,000줄의 스크롤 기록이 남는다. Ctrl+C는 실행 중인 프로그램에 전달한다. 선택한 글은 Ctrl+Shift+C로 복사하고 Ctrl+V로 붙여 넣는다. Shift+PageUp과 Shift+PageDown으로 이전 출력을 읽는다. 출력에 포함된 링크나 클립보드 명령은 실행하지 않는다.

프로세스가 끝나면 마지막 출력과 종료 상태를 보고 같은 탭에서 **다시 실행**할 수 있다. 실행이 거부되거나 실패하면 작업 폴더와 실행 프로그램을 확인하고 재시도한다. 다른 창이 같은 탭을 사용하면 그 창의 입력이나 출력을 공유하지 않는다.

탭을 실제로 닫거나 창을 종료하면 연결도 끝난다. 로그아웃하면 같은 프로필의 다른 창에서도 프로세스와 화면 기록을 정리한다. 닫기 취소나 앱 재시작으로 탭을 복원하면 **실행**을 눌러 새 프로세스를 시작한다. Aibo 터미널은 입출력을 디스크나 보드에 저장하지 않는다. 셸과 에이전트 자체의 기록 설정은 별개다.

## 통합 계약

- 로컬 창에만 `apps/desktop/native/terminal-preload.cjs`를 샌드박스 프리로드에 이어 붙인다. `terminal.cjs`의 `installTerminal(win, origin, resolveLaunch)`를 창당 한 번 호출한다. 반환 함수는 그 창의 모든 세션을 종료한다. `aibo_session` 쿠키 제거 시 자동 종료한다. 별도의 계정 전환 경로가 있다면 전환 전에 반환 함수를 호출한다.
- 메인 프로세스의 비동기 `resolveLaunch({projectId, areaId, tabId})`가 현재 계정의 접근 권한, 작업 폴더와 해당 탭의 사용자 선택을 검사한다. 세 ID는 공유 프로토콜의 Id 형식이다. 허용하면 `{file, args, cwd, env}`를 반환하고 거부하면 예외를 던진다. Windows 셸, WSL 배포판과 경로, 에이전트별 인수, 자식에 허용할 환경 변수는 이 함수가 결정한다. PTY는 주어진 실행 파일과 인수 배열을 직접 사용한다.
- `apps/desktop/src/local-terminal.tsx`의 `LocalTerminal({tab, active, p, areaId, autoStart})`에 프로젝트 ID를 `p`로 전달한다. 새로 선택한 탭에만 `autoStart`를 켠다. 닫기 취소, 재로그인, 기존 탭 복원에서는 끈다. 탭별로 고정된 React 키를 쓰고 전환 시 `active`만 바꾼다. 제거하면 세션도 끝난다.
- `window.aiboTerminal.open(target, cols, rows, receive)`는 해당 연결에 한정된 `write`, `resize`, `ack`, `close`를 반환한다. `ready`, `data`, `exit`, `busy`, `error`, `stopped` 이벤트만 전달한다. 새 연결은 매번 별도 ID를 사용하며 메인 프레임, 창, 로컬 주소와 메시지 형식을 검사한다. xterm이 출력을 처리한 뒤 보낸 수신 확인으로 PTY 읽기 속도를 조절한다.
- 렌더러에 `@xterm/xterm@6.0.0`, `@xterm/addon-fit@0.11.0`, 네이티브 패키지에 `node-pty@1.1.0`이 필요하다. Windows x64 배포본은 `node_modules/node-pty`의 `package.json`, `LICENSE`, 워커를 포함한 `lib/`, `prebuilds/win32-x64/`를 실제 디렉터리 구조대로 보존한다. 번들 ConPTY용 `conpty.node`, `conpty/conpty.dll`, `conpty/OpenConsole.exe`가 필요하다. 패키지별 MIT 고지와 배포 라이선스를 포함한다.

## 출처와 변경 이력

2026-12-20에 로컬 `aibo-orca`의 [Orca 2f5fbb386e049c78a6d344535b952dc29abdfdcb](https://github.com/smilish67/aibo/tree/2f5fbb386e049c78a6d344535b952dc29abdfdcb)를 대조했다. Copyright (c) 2026 Lovecast Inc. [MIT 원문](../../apps/desktop/native/ORCA-LICENSE.txt)을 유지한다.

- [xterm-conpty-options.ts](https://github.com/smilish67/aibo/blob/2f5fbb386e049c78a6d344535b952dc29abdfdcb/src/shared/terminal/pty/native-process/xterm-conpty-options.ts)의 Windows 빌드 21376 기준과 WSL 포함 ConPTY 설정을 `apps/desktop/native/terminal.cjs`에 맞췄다. 메인 프로세스가 운영체제 버전을 읽고 렌더러에 xterm 옵션을 전달한다.
- 동작을 대조한 파일은 `src/main/providers/local-pty/{local-pty-spawn,local-pty-executable-spawn}.ts`와 `src/renderer/src/components/terminal-pane/` 아래의 `controller/TerminalPaneSurface.tsx`, `process-exit/TerminalProcessExitOverlay.tsx`, `pty-connection/output/write-pty-output-to-xterm.ts`, `input/ime/terminal-ime-composition-route.ts`다. Aibo의 탭 수명과 권한 경계에 맞춰 로컬 IPC, 한글 조합 완료 직후의 Enter 처리와 종료 안내를 구현했다. Orca의 데몬 복구, 원격 연결, 분할 관리, 에이전트 전용 채팅 및 시스템 ConPTY 대체 경로는 포함하지 않았다.

## 검증과 남은 범위

루트와 네이티브 디렉터리에 의존성을 설치하고 루트에서 `npm run verify`를 실행한다. 네이티브 디렉터리에서 다음과 같이 검사한다.

```sh
npm test
npm run runtime
node test/terminal-electron.cjs
```

- `test/terminal.test.cjs`는 실제 Node CLI를 임시 폴더의 PTY에서 실행해 입출력, 한글, 크기 변경과 종료 코드를 확인한다. IPC 거부, 중복 요청, 작업 폴더 격리, 늦게 도착한 응답, 출력 속도 조절과 종료 경합은 대역으로 검사한다.
- `test/terminal-electron.cjs`는 Linux의 unshare, iproute2, Xvfb, xauth를 사용한다. 임시 홈과 루프백 전용 네트워크에서 GPU를 끄고 숨긴 600 × 400 Electron 창에 실제 컴포넌트 하나를 띄운다. 복원 직후 실행 횟수 0, Enter로 Bash 실행, 입력 중 포인터로 전환·복귀, 한글 조합 직후 Enter, 같은 셸 변수와 실행 횟수 1, Ctrl+C, 폭 조절, 스크롤, 종료 코드 9, 재실행, 새 탭 자동 시작과 쿠키 제거 후 화면 정리를 확인했다. 창과 PTY, 프리로드는 실제이며 상위 탭 UI와 실행 결정 함수는 테스트용이다. 조합은 Chromium 입력 이벤트로 재현했다.
- Windows x64 패키지에서의 ConPTY, 실제 WSL 배포판과 Windows 한글 입력기, 실제 에이전트 실행은 별도 검증이 필요하다. 전체 앱의 프로젝트 선택, 권한 확인과 탭 복원, 동결 UX 검사와 §9 통합 인수는 코디네이터 검수 범위다.
