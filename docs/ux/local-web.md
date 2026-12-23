# 로컬 데스크톱 웹 탭

## 연결 지점

- 로컬판의 일반 창에만 `apps/desktop/native/web-preload.cjs`를 합친 샌드박스 프리로드를 지정한다. `main.cjs`에서 창마다 첫 로드 전에 `require('./web.cjs').installWeb(win, origin)`을 호출한다. 배포 파일 목록에 `web.cjs`와 합친 프리로드를 넣는다. 서버판, 자체 검사 창과 게스트에는 연결하지 않는다.
- 로컬판 `web` 탭에만 `LocalWeb({ tab, patch, p, active })`를 렌더링한다. `p`는 프로젝트 ID이고 `active`는 프로젝트와 탭 모두 표시 중일 때만 참이다. 탭 ID를 키로 유지하고 닫을 때 마운트를 해제한다. 전역 화면이나 다른 탭으로 이동하면 뷰를 떼고 소리를 끈다. 다시 돌아오면 같은 페이지와 입력 상태를 계속 쓴다.
- 네이티브 뷰는 DOM보다 위에 그려진다. 일반 대화상자, 팝오버, 메뉴, 드래그 중에는 뷰를 떼며 별도 설정창 등 비표준 레이어에는 `data-aibo-web-overlay`를 붙인다. 토스트와 패널 조절 영역을 제외한 실제 웹 영역을 창 배율에 맞춰 배치한다.
- `window.aiboWeb`은 탭마다 임시 ID로 `listen`, `navigate`, `place`, `command`, `close`를 제공한다. 원시 IPC와 이벤트 객체는 넘기지 않는다. 내비게이션과 배치 요청은 해당 창의 최상위 프레임, 출처, `policy.cjs`의 데스크톱 경로를 검사한다.

## 사용 흐름과 보존 범위

주소나 찾을 말을 입력하고 Enter를 누른다. 가 본 곳은 입력하는 동안 아래에 나온다. 로컬 개발 주소는 HTTP, 나머지는 HTTPS가 기본이다. Ctrl+L로 주소를, Ctrl+F로 페이지에서 찾기를 연다. Ctrl+T는 새 웹 탭이다. Alt와 좌우 화살표로 방문 기록을 이동한다. 새 탭으로 열리는 링크는 아이보의 탭이 된다. 연결에 실패하면 주소를 유지하고 다시 시도할 수 있다.

탭에는 페이지 제목과 주소를 저장한다. 로그인 도중에 잠깐 거치는 주소일 수 있어서, 쿼리가 붙은 주소는 4초 동안 머문 뒤에야 전체를 저장한다. 사이트 로그인은 이 PC에 남아 앱을 다시 켜도 이어진다. 탭 메뉴의 **캔버스에 꺼내기**는 살아 있는 페이지를 캔버스의 창으로 놓고, **링크만 캔버스에 남기기**는 주소를 카드로 둔다.

[Electron의 보안 지침](https://www.electronjs.org/docs/latest/tutorial/security)에 따라 웹 탭은 아이보 창과 분리된 전용 프로필(`persist:aibo-web`)에서 샌드박스, 컨텍스트 격리와 웹 보안을 켜고 연다. 아이보의 쿠키와 요청 헤더를 전달하지 않는다. 전체 화면, 복사, 포인터 잠금만 허용하고 카메라, 마이크, 위치, 알림은 거부한다. 로그인에 필요한 작은 창은 같은 프로필의 일반 창으로 열린다. HTTP(S) 페이지 및 해당 리소스의 요청에서 호스트 이름과 관계없이 4310, 4317, 현재 Core 포트를 제외한다. 일반 개발 서버의 다른 포트는 사용할 수 있다.

## 원본 대조

2026-12-20 기준 Orca 기반 `smilish67/aibo`의 `2f5fbb386e049c78a6d344535b952dc29abdfdcb`를 사용했다. Copyright (c) 2026 Lovecast Inc. [MIT 원문](../../apps/desktop/public/ORCA-LICENSE.txt)을 유지한다.

- `src/renderer/src/components/browser-pane/assemble-chrome/toolbar/browser-navigation-control-row.tsx`와 `src/shared/browser/navigation/browser-url.ts`의 이동 버튼 순서와 활성화 조건, 로컬 주소 판별을 `apps/desktop/src/local-web.tsx`의 한국어 도구 모음과 주소 처리에 맞게 변형했다. 기존 React와 lucide-react를 쓴다.
- 같은 `assemble-chrome` 아래 `address-bar/BrowserAddressBar.tsx`, `address-bar/use-browser-address-bar-shortcut.ts`, `toolbar/browser-reload-control.tsx`는 동작을 대조했다. 게스트 단축키는 Electron의 입력 이벤트에서 받아 처리한다. 프로필 가져오기와 확장 기능은 포함하지 않는다.

## 확인

네이티브 디렉터리에서 `node test/local-tabs.mjs`와 `node test/local-windows.mjs`를 실행한다. 임시 홈과 루프백만 있는 네트워크, 보이지 않는 화면에서 실제 앱을 켠다.

- 새 탭 메뉴에서 주소를 열고, 새 탭으로 열리는 링크를 따라가고, 페이지에서 Ctrl+L로 돌아오고, 쓰던 주소를 두고 다른 탭에 다녀온다. 닫은 탭을 되살리고, 실패한 페이지를 다시 연다.
- 메뉴가 열리면 페이지가 물러나고 닫으면 돌아온다. 캔버스에 꺼낸 페이지와 탭은 같은 페이지 하나다.
- 게스트에 Node와 앱의 통로가 없고, 위치 권한과 Core 주소, 파일과 `javascript:` 주소가 막힌다. 앱을 다시 켜도 사이트 로그인이 남는다.

외부 사이트와 Windows 실행은 따로 확인해야 한다. 아이보가 이 탭을 대신 쓰는 것은 [웹과 프로그램을 대신 쓰기](hands.md)에 있다.
