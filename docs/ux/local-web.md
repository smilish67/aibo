# 로컬 데스크톱 웹 탭

## 연결 지점

- 로컬판의 일반 창에만 `apps/desktop/native/web-preload.cjs`를 합친 샌드박스 프리로드를 지정한다. `main.cjs`에서 창마다 첫 로드 전에 `require('./web.cjs').installWeb(win, origin)`을 호출한다. 배포 파일 목록에 `web.cjs`와 합친 프리로드를 넣는다. 서버판, 자체 검사 창과 게스트에는 연결하지 않는다.
- 로컬판 `web` 탭에만 `LocalWeb({ tab, patch, p, active })`를 렌더링한다. `p`는 프로젝트 ID이고 `active`는 프로젝트와 탭 모두 표시 중일 때만 참이다. 탭 ID를 키로 유지하고 닫을 때 마운트를 해제한다. 전역 화면이나 다른 탭으로 이동하면 뷰를 떼고 소리를 끈다. 다시 돌아오면 같은 페이지와 입력 상태를 계속 쓴다.
- 네이티브 뷰는 DOM보다 위에 그려진다. 일반 대화상자, 팝오버, 메뉴, 드래그 중에는 뷰를 떼며 별도 설정창 등 비표준 레이어에는 `data-aibo-web-overlay`를 붙인다. 토스트와 패널 조절 영역을 제외한 실제 웹 영역을 창 배율에 맞춰 배치한다.
- `window.aiboWeb`은 탭마다 임시 ID로 `listen`, `navigate`, `place`, `command`, `close`를 제공한다. 원시 IPC와 이벤트 객체는 넘기지 않는다. 내비게이션과 배치 요청은 해당 창의 최상위 프레임, 출처, `policy.cjs`의 데스크톱 경로를 검사한다.

## 사용 흐름과 보존 범위

주소를 입력하고 Enter를 누르거나 이동 버튼을 누른다. 로컬 개발 주소는 HTTP, 나머지는 HTTPS가 기본이다. Ctrl 또는 Cmd와 L로 주소를 선택하고 Esc로 수정을 취소한다. Alt와 좌우 화살표로 방문 기록을 이동한다. 연결 실패 시 주소를 유지하며 도구 모음에서 다시 시도할 수 있다.

탭에는 호스트 이름과 마지막으로 열린 주소의 출처 및 경로를 저장한다. 인증 응답이 섞일 수 있는 쿼리와 프래그먼트는 자동 저장에서 제외한다. 탭을 닫았다가 복원할 때 이 부분, 방문 기록, 사이트 로그인과 폼 입력은 복원되지 않는다. 주소 복사와 **보드에 링크 카드로 저장**은 사용자가 선택한 경우에만 현재 전체 주소를 사용한다. 보드 쓰기 권한이 있어야 저장 버튼이 보인다.

[Electron의 보안 지침](https://www.electronjs.org/docs/latest/tutorial/security)에 따라 게스트에는 별도 메모리 세션, 샌드박스, 컨텍스트 격리와 웹 보안을 적용한다. 로컬 셸의 쿠키와 요청 헤더를 전달하지 않는다. 게스트의 새 창, 다운로드, 권한 부여와 외부 앱 실행을 허용하지 않는다. HTTP(S) 페이지 및 해당 리소스의 요청에서 호스트 이름과 관계없이 4310, 4317, 현재 Core 포트를 제외한다. 일반 개발 서버의 다른 포트는 사용할 수 있다.

## 원본 대조

2026-12-20 기준 Orca 기반 `smilish67/aibo`의 `2f5fbb386e049c78a6d344535b952dc29abdfdcb`를 사용했다. Copyright (c) 2026 Lovecast Inc. [MIT 원문](../../apps/desktop/public/ORCA-LICENSE.txt)을 유지한다.

- `src/renderer/src/components/browser-pane/assemble-chrome/toolbar/browser-navigation-control-row.tsx`와 `src/shared/browser/navigation/browser-url.ts`의 이동 버튼 순서와 활성화 조건, 로컬 주소 판별을 `apps/desktop/src/local-web.tsx`의 한국어 도구 모음과 주소 처리에 맞게 변형했다. 기존 React와 lucide-react를 쓴다.
- 같은 `assemble-chrome` 아래 `address-bar/BrowserAddressBar.tsx`, `address-bar/use-browser-address-bar-shortcut.ts`, `toolbar/browser-reload-control.tsx`는 동작을 대조했다. 게스트 단축키는 Electron의 입력 이벤트에서 받아 처리한다. 검색 엔진, 주소 추천 기록, 프로필 가져오기, 확장 기능과 우클릭 메뉴는 포함하지 않는다.

## 검증

루트 및 native에서 각각 `npm ci`를 실행한 뒤 native에서 `npm run runtime`으로 지정 버전을 준비한다. 루트에서 다음 명령으로 숨긴 Linux Electron 창을 검증한다.

```sh
cd apps/desktop/native
python3 -c 'import os,subprocess,tempfile
with tempfile.TemporaryDirectory(prefix="aibo-web.",dir="/tmp") as d:
  raise SystemExit(subprocess.run(["unshare","--map-current-user","--net","--keep-caps","bash","-ec","ip link set lo up && exec xvfb-run -a -s \"-screen 0 1280x720x24 -nolisten tcp\" node --test test/web-integration.cjs"],env={"HOME":d,"PATH":os.environ["PATH"],"LANG":"C.UTF-8","TMPDIR":d}).returncode)'
```

`native/test/web-integration.cjs`는 실제 React 컴포넌트, 프리로드, Electron 45.8.2와 프레임 삽입을 거부하는 로컬 웹 서버를 사용한다. 호스트 셸, Core 응답, 탭 저장과 카드 삽입 콜백은 시험용이다. 별도 X 디스플레이와 임시 홈, 루프백 전용 네트워크에서 실행한다.

- 빈 탭 한 개에서 키보드로 개발 주소를 열고 링크를 따라간 뒤 포인터로 앞뒤 이동과 새로고침을 확인했다. 페이지에서 Ctrl+L, 주소 수정 취소, Alt+왼쪽, 복사 또는 직접 선택, 오류 후 재시도, 명시적 고정 한 건을 확인했다.
- 600 × 400에서 비서 영역 위, 1000 × 640에서 패널 조절선 왼쪽까지 표시했다. 메뉴, 대화상자, 별도 레이어, 모의 드래그 중 분리와 복귀, 탭 전환 뒤 입력 보존, 닫은 뒤 게스트 해제를 확인했다.
- 하위 프레임 요청 거부, 게스트의 Node 및 브리지 부재, 쿠키와 전용 헤더 격리, 위치 권한 거부, 팝업과 다운로드 차단, Core 직접 요청 및 리디렉션 차단을 확인했다.

실제 통합 창과 설치 패키지, 외부 사이트, Windows 실행, 고정 UX 테스트와 9절 통합 검수는 별도 확인 대상이다.
