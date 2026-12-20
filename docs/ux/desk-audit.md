# 아이보 프로젝트 홈과 데스크톱 검수

2026-12-20 · 기준 커밋 `7bd64323`

## 문서함에서 바로 정리하기

자료 보드, 페이지, 캔버스의 **문서함**에서 행의 집 버튼으로 프로젝트 홈을 지정하거나 해제한다. 휴지통 버튼을 누르거나 문서 이름에 초점을 두고 Delete를 누르면 해당 원고를 휴지통으로 옮긴다. 편집 중인 문서는 **문서 메뉴 → 휴지통으로 이동**도 같은 저장 절차를 쓴다. 쓰기 권한이 있어야 이동과 복원이 가능하다.

- 열린 문서의 미저장 내용부터 저장한다. 저장이 실패하면 원고를 유지한다. 다른 문서를 정리해도 쓰던 글을 닫지 않는다.
- 이동한 직후에는 알림에서 **실행 취소**를 누른다. 창을 다시 열었다면 **문서함 → 휴지통 → 복원**을 쓴다. 이전 실행 취소로 이후 삭제를 복원할 수 없다.
- 홈을 휴지통으로 옮기면 자료 보드를 쓴다. 복원하면 기존 지정을 다시 쓴다. 그사이 새 홈을 선택했다면 새 선택이 우선한다. 홈과 즐겨찾기는 계정과 프로젝트별로 같은 브라우저 프로필에서 공유한다.

두 작업공간에서 같은 원고를 열면 이전 공간이 편집기를 넘겨주면서 원래 위치를 잃었다. 돌아올 때 해당 문서와 보기 방식을 다시 연다. 다른 공간의 즐겨찾기 변경도 반영한다. 새로고침한 문서 링크가 이후 처음 여는 작업공간의 홈까지 덮어쓰던 현상은 `desk.tsx`에서 링크를 창당 한 번만 처리해 고쳤다. 원고 이동과 복원은 `documents/workspace.tsx`와 `page.tsx`에서 기존 Core의 버전 검사를 거친다. 보드의 일반 카드 휴지통은 별도 통합 범위다.

## 검수 결과

테스트 경로는 `tests/acceptance/desktop/` 기준이다. 로컬은 임시 프로필, 전용 루프백 네트워크와 Xvfb에서 Linux Electron 45.8.2, 실제 프리로드, 내장 Core와 SQLite를 썼다. 서버판은 헤드리스 Chromium과 격리한 Core 및 SQLite를 썼다. 화면 캡처와 녹화는 하지 않았다.

| 사용자 흐름 | 확인한 결과 | 환경과 테스트 |
| --- | --- | --- |
| 이름으로 프로젝트 생성 → 원고 하나 → 홈 지정 → 두 번째 작업공간 | 제목 Enter로 본문을 쓰고 캔버스에서 더블클릭해 고쳤다. 다른 원고도 생성하고 양쪽에서 다시 열어 본문과 즐겨찾기 두 개를 확인했다. | 양쪽 `desk-audit.test.mjs` |
| 홈을 캔버스로 열고 목록에서 해제·재지정·삭제 → 실행 취소 → Delete → 다른 홈 지정 | 확인창 없이 목록과 편집기에서 사라졌다. 새로고침 후 휴지통에서 복원한 본문과 새 홈을 확인했다. 직접 연 링크를 다시 불러온 뒤 다른 공간의 홈도 확인했다. | 양쪽 `desk-audit.test.mjs` |
| 600×400에서 문서 한 건 삭제 실패 → 재시도 → 다른 창의 복원과 재삭제 | PUT 실패를 모의했다. 원고와 목록이 남았다. 다른 창에서 복원해 재삭제한 뒤 이전 실행 취소는 409로 거절됐다. 최신 휴지통에서 복원했다. 별도 검사에서 저장이 막힌 원고를 보존하고 다른 원고만 정리했다. | 서버판 `desk-audit.test.mjs`, `project-home.test.mjs` |
| 터미널 일부 입력 → 보드 왕복 → 입력 완료 → 종료와 재실행 | 실제 Bash 계산 결과와 종료 코드 9를 확인했다. OpenCode 대신 임시 실행 파일로 모델 인수와 종료 코드 7을 확인했다. 새로고침 후 명시적으로 실행하기 전까지 프로세스를 시작하지 않았다. | 로컬 `desk-audit.test.mjs`, `apps/desktop/native/test/terminal-electron.cjs`. 서버판 `terminal-drafts.test.mjs`는 원격 세션 응답을 모의했다. |
| 웹 주소 입력 → 명시적으로 고정 → 이슈와 Esc → 닫기 취소 | 프레임을 거부하는 루프백 페이지를 네이티브 뷰로 열었다. 이슈에서 돌아오면 주소 초안이 남았다. Esc로 편집을 취소하고 탭을 복원하니 경로까지만 다시 열렸다. | 로컬 `desk-audit.test.mjs`, `apps/desktop/native/test/web-integration.cjs` |
| 보드 파일 추가 → 열기 → 다운로드 → 다시 열기 → 대화로 작업 시작 | 텍스트 파일의 원본 바이트가 일치했다. 같은 파일의 독립 탭과 세션 탭을 열고 제어권 인수·반환, 완료, 관련 탭만 닫기와 실행 취소를 확인했다. | 로컬 `desk-audit.test.mjs`. 내장 작업 시작 문법을 사용했다. |
| 인수 명세 9절 T3.1~3.3 | 프로젝트 탭 격리, 전역 화면과 패널, 두 카드 선택과 질의, 스포트라이트, 파일 안의 비교, 세션 탭 색상과 반반 분할을 확인했다. | 서버판 `desktop.test.mjs`, `areas.test.mjs`, `apps/desktop/test/host.test.ts` |

동결된 UX 규칙 6절을 별도로 대조했다. 에이전트 전용 객체의 수동 생성, 예시 프리셋, 중간 확인, 폐지된 UI를 추가하지 않았다. `npm run test:ux`에서 기존 테스트와 실행기를 그대로 사용했다. 9절과 이 검수의 범위는 표에 적은 흐름에 한정한다.

## 재현과 범위

루트와 `apps/desktop/native`에서 각각 `npm ci`를 실행한다. 네이티브 디렉터리에서 `npm run runtime`으로 Electron을 준비한다. 루트에서 `npm run build -w @aibo/desktop` 후 `node --import tsx --test tests/acceptance/desktop/desk-audit.test.mjs`를 실행하면 서버판 검사가 돈다.

로컬 검사는 같은 테스트 파일을 `node --import tsx tests/acceptance/desktop/desk-audit.test.mjs --local-app <임시 resources/app 경로>`로 실행한다. `apps/desktop/native/make-win.py`의 `add_local`로 임시 디렉터리에 로컬판을 구성하고 기본 호스트 파일과 `aiboLocal: true` 매니페스트를 포함했다. `native/test/packaged.mjs`처럼 Linux용 node-pty 빌드를 임시 앱에 복사했다. `native/test/desktop.sh`와 같은 루프백 전용 unshare와 Xvfb 환경에서 HOME과 TMPDIR은 새 `/tmp/aibo-desk-native.XXXXXXXX` 디렉터리로 지정한다. 테스트는 이 환경을 검사한다.

**후속 수정** · 로컬 웹 주소를 편집하던 탭을 닫고 실행 취소하면 제출 전 주소가 사라지던 문제를 수정했다. 탭을 되살리면 편집 중인 주소를 복구하고 사용자가 Enter를 누를 때까지 새 주소로 이동하지 않는다. 앱을 다시 시작할 때 미제출 주소를 디스크에서 복구하지 않는다. 관련 검사는 `apps/desktop/native/test/local-tabs.mjs`에 있다.

**남은 범위** · 물리 Windows, WSL, 실제 에이전트 계정, 외부 사이트와 원격 VM은 검수하지 않았다. 작업공간 간 인계 시 원고가 돌아오는 것을 확인했다. 보기 방식도 기억하도록 구현했으나 각 공간에서 서로 다른 방식으로 복귀하거나 커서 위치까지 돌아오는지는 확인하지 않았다.

**출처** · [AFFiNE 문서 생성](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/app-sidebar/views/add-page-button/index.tsx), [보기 전환](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/block-suite-mode-switch/index.tsx), [목록의 휴지통 동작](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/page-list/operation-menu-items/move-to-trash.tsx)을 대조했다. 아이보는 삭제 후 실행 취소를 제공한다. AFFiNE 기여자 MIT 고지와 BlockSuite 0.22.4, [기존 편집기](editor-implementation.md), Orca `2f5fbb38`의 [터미널](terminal.md)과 [웹](local-web.md) 고지를 유지했다. 새 외부 코드와 패키지를 편입하지 않았다.
