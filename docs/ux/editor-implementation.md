# 아이보 문서 편집기 구현 및 검증

2026-12-18 · `packages/canvas-bridge` · [AFFiNE 동작 45개](research/affine.md) · [조사 원문](research/affine-sources.md)

> 아래는 편집기 단독 구현 시점의 기록이다. 통합판에서 AF-28~30의 [역링크와 출처 이동](reference-implementation.md), AF-31의 [포함 편집](embed-implementation.md), AF-43·45의 [공유와 출력](../../tests/acceptance/desktop/documents.test.mjs)을 추가했다. [현재 동작과 한계](verification.md)를 먼저 확인한다.

## 호스트 연동

`@aibo/canvas-bridge`에서 `mountDocument`와 `DocumentOptions`, `DocumentHandle`, `DocumentMode`, `DocumentChoice`, `MountDocument`를 가져온다. 기존 `mountBoard`와 네 종류의 카드 및 세 가지 브리지 훅은 그대로 둔다. 문서 안의 할 일 목록은 보드 카드 선택과 별개다.

```ts
import { mountDocument, type DocumentOptions } from '@aibo/canvas-bridge'

async function attach(container: HTMLElement, options: DocumentOptions) {
  const handle = await mountDocument(container, options)
  return {
    view: handle.setMode,
    merge: handle.apply,
    read: handle.snapshot,
    dispose: handle.destroy
  }
}
```

- DOM에 연결되고 높이가 정해진 컨테이너를 사용한다. 그리드와 플렉스에서는 `min-height: 0`으로 내부 스크롤 공간을 확보한다. 가까운 상위 요소의 `data-theme` 또는 `color-scheme`을 따른다.
- 로그인, 프로젝트 권한, 문서 ID, 제목, 새 문서와 복제, 휴지통, 모드 버튼, Alt+S, 저장과 재시도는 호스트가 담당한다. 권한이 사라지거나 프로젝트를 바꿀 때 기존 핸들을 폐기한다. 권한 수준을 바꿀 때는 알맞은 `readOnly` 값으로 다시 마운트한다. 비동기 마운트가 뒤늦게 끝나면 그 핸들도 폐기한다.
- `snapshot`에는 Yjs v1 전체 상태를 바이트 배열로 넘긴다. 비어 있을 때만 `initialText`를 줄별 일반 문단으로 만든다. 새 문서의 공통 초기 상태는 일회용 Y.Doc의 클라이언트 번호 0으로 만든다. 같은 미저장 문서를 여는 클라이언트끼리는 같은 초기 텍스트를 사용한다. 각 편집 세션은 별도의 임의 번호를 쓴다.
- 페이지와 캔버스는 하나의 실제 Y.Doc, Store, 실행 취소 기록을 유지한다. `setMode`는 뷰만 교체한다. 양쪽에서 보이는 노트와 캔버스 전용 노트를 원래 표시 속성으로 구별한다. `insertText`는 첫 페이지 노트 끝에 문단을 추가한다. 제목에서 Enter로 나눈 뒷부분은 `focusStart(뒷부분)`, 아래 화살표는 `focusStart()`로 전달한다. 제목 입력 중 IME 조합 판정도 호스트가 맡는다.
- `onChange(data, plainText)`는 로컬 트랜잭션을 마이크로태스크 단위로 묶어 호출한다. 스냅샷에는 그림, 표, 링크와 배치도 포함된다. 텍스트는 검색과 요약에 쓸 수 있는 발췌용이다. 같은 문서의 원격 전체 상태만 `apply`에 넘긴다. 임시 문서에서 의존성, 블록 종류, 루트, 표면 및 순환 여부를 검사한다. 원격 병합과 렌더링 중 자동 높이 조정은 저장 콜백을 부르지 않는다. 스냅샷은 인증 수단이 아니며 다른 프로젝트 데이터의 전달을 막는 책임은 호스트에 있다.
- 복제에는 기존 `snapshot().data`를 새 ID로 마운트한다. 저장본으로 되돌리려면 그 버전을 다시 마운트한다. `apply`는 병합이므로 기존 편집을 삭제하지 않는다. 저장과 닫기가 같은 이벤트에서 일어나면 `destroy()` 전에 `snapshot()`으로 마지막 상태를 읽는다.
- `putBlob(id, blob)`은 파일을 저장할 때까지 기다리고 `getBlob(id)`은 파일 또는 null을 반환한다. 키는 BlockSuite SHA-256 URL 안전 Base64이며 끝의 패딩을 보존한다. Core에 맞춘 파일당 상한은 32 MiB이다. 호스트 콜백을 생략하면 마운트 세션의 메모리만 사용한다. 파일을 문서 바이트에 담지 않으므로 복제본에서도 같은 프로젝트 파일에 접근할 수 있어야 한다.
- `documents`와 `setDocuments`에는 접근 가능한 문서만 넣는다. 현재 문서의 `{ id, title }`도 함께 전달하면 HTML과 Markdown에 그 제목을 사용한다. 제목 변경 때 다시 호출해도 편집기 바이트는 변하지 않는다. `onCreateDocument(title, mode)`는 저장 후 ID와 제목을 반환한다. `onOpenDocument`는 현재 허용 목록에 있는 선택에만 호출된다. `references()`는 표 셀과 노트를 포함한 본문 참조 ID를 중복 없이 반환한다. 역참조 조회와 권한 재검사는 호스트가 맡는다.
- `markdown()`, `html()`은 본문 변환 문자열이다. `exportFile('markdown' | 'html')`은 본문 파일 또는 상대 경로 자산을 포함한 ZIP Blob을 반환한다. 다운로드 이름과 클립보드 권한 처리는 호스트가 맡는다. 자유 배치 전체를 보존하려면 Yjs 상태와 파일을 함께 저장한다.

## 탭 전환과 데이터 경계

- 호스트가 상위 요소에 `hidden`을 설정하면 편집 뷰와 선택, 본문 단축키, 명령 메뉴와 링크 편집 창을 정리한다. 속성을 제거하면 같은 Store와 실행 취소 기록을 사용해 뷰를 다시 만든다. 별도 `suspend()` 호출은 필요 없다. 문단과 노트의 선택, 커서와 페이지 스크롤은 뷰별로 기억한다. 다른 편집기·입력란·대화상자가 활성 상태이거나 새 입력을 시작하면 포커스를 옮기지 않는다. 숨긴 상태에서도 `apply`는 병합하며 `insertText`와 `focusStart`는 무시한다. CSS의 `display: none`만 변경하는 방식은 관찰하지 않는다. 로그인 해제나 권한 회수에는 계속 `destroy()`를 사용한다.
- 웹 주소는 직접 입력한 외부 HTTP(S) 주소만 허용한다. 상대 경로, 주소의 인증 정보, 현재 앱과 같은 출처, 실행 가능한 URI를 링크로 열지 않는다. 문서 연결은 호스트의 허용 목록을 거치며 파일로 변환할 때에는 표시 가능한 제목만 사용한다. 이미지 붙여넣기와 가져오기는 로컬 파일 또는 내장 래스터 데이터만 처리한다. 미리보기 서버, PDF 프레임과 첨부 파일의 앱 출처 새 창 열기는 비활성화했다.
- 파일 저장 실패 시 `onError`를 호출하고, 사용자가 편집기에서 다시 시도하거나 취소할 수 있다. 호스트는 `putBlob` 호출당 한 번만 전송하고 실패를 반환한다. 별도의 자동 재전송 큐나 재시도 버튼을 두면 취소 뒤에도 전송될 수 있다. 미저장 첨부는 문서에 넣지 않는다. 탭을 숨기거나 모드를 바꾸면 재시도 안내를 닫는다. 실제 저장을 맡은 호스트는 늦은 응답과 권한 변화를 별도로 확인한다.
- 파일을 내보낼 때 이미지와 일반 첨부가 있으면 `index.html` 또는 `index.md`와 함께 ZIP으로 반환한다. 이미지 자산은 `assets/`, 첨부는 `attachments/`에 두고 본문 끝에 첨부 목록을 붙인다. 중복 파일명에는 번호를 붙이고 경로 구분자를 치환한다. 변환 중 자산을 찾지 못하면 오류를 반환한다. 문자열 API는 본문만 반환한다. HTML에는 스크립트와 원격 리소스 로드를 막는 CSP가 포함된다.
- 일반 표와 데이터베이스는 별도 블록이다. `/table`로 단순 표를 만들고 `/database` 또는 `/kanban`으로 데이터베이스를 시작한다. 보기 탭의 + 버튼으로 같은 행에 표와 칸반을 함께 연결할 수 있다. 검색 텍스트에는 행 제목과 열 이름, 선택 값과 일반 속성값을 포함한다. 모든 속성 유형의 서식과 필터 조합을 검증하지는 않았다.

## 빌드 및 재현

루트에서 `npm ci`를 실행하면 패키지의 `prepare`가 Vite로 엔진을 빌드한다. 편집기 소스를 바꾼 뒤에는 `npm run build -w @aibo/canvas-bridge`를 다시 실행한다. `dist/blocksuite.js`와 `dist/editor.js`가 공유 청크를 사용하므로 생성물 전체가 필요하다. 앱은 패키지의 공개 진입점만 사용한다. 편집기를 실제 마운트할 때 동적으로 가져오며 구문 강조 언어도 로컬 청크에서 로드한다. Zod 3 별칭과 필드 초기화 호환 처리는 이 빌드에만 적용한다. `check.mjs`는 AFFiNE 계열과 data-view의 배포 선언을 읽고 로컬 편집기 소스를 검사한다.

```sh
npm ci
npm run verify
npm run build -w @aibo/desktop
AIBO_EDITOR_QA=/tmp/aibo-ux-1218/qa/editor npm run test:desktop
```

`test/editor.html`과 `test/editor-fixture.ts`는 메모리 파일 저장소와 호스트 버튼이 있는 독립 브라우저 픽스처다. `test/editor.test.ts`는 이 HTML을 Vite 프로덕션 번들로 빌드해 Playwright Chromium에 메모리로 제공한다. 다른 요청, CSP 오류, 브라우저 예외, 예상하지 않은 대화상자와 호스트 오류가 발생하면 실패한다. `board`, `canvas`, `readonly`, `text` 쿼리로 초기 상태를 바꿀 수 있다. 운영 DB, 기존 프로필, 실제 사용자 프로젝트가 필요 없다. 직접 열려면 패키지 디렉터리에서 `../../node_modules/.bin/vite --host 127.0.0.1 --port 59159 --strictPort`로 시작하고 [페이지와 보드](http://127.0.0.1:59159/test/editor.html?board) 또는 [읽기 전용 캔버스](http://127.0.0.1:59159/test/editor.html?readonly&canvas)로 접속한다. 생성 콜백과 원격 전달은 테스트용이며 두 브라우저의 편집과 병합에는 실제 엔진을 사용한다.

## 동작별 범위

‘확인’은 이 패키지의 브라우저 테스트 또는 별도 Chromium 조작으로 관찰한 동작에 한한다. ‘제공’은 등록한 업스트림 동작이며 별도 성공 판정이 없다. ‘호스트’는 상위 앱에서 확인할 항목이다.

| ID | 구현과 확인 범위 |
| --- | --- |
| AF-01 | 페이지 또는 캔버스로 시작한다. 기본값, 매번 묻기, 생성 메뉴는 호스트 범위다. |
| AF-02 | 다른 ID에 스냅샷과 파일을 다시 연결한 복제본을 확인했다. 템플릿 관리와 기본값은 호스트가 맡는다. |
| AF-03 | 제목 뒷부분을 첫 문단으로 삽입하고 초점을 이동하는 API를 확인했다. 제목 필드의 실제 분할과 조합 처리는 호스트 범위다. |
| AF-04 | 첫 표시 노트의 문단, 목록, 코드로 이동하며 대상이 없으면 문단을 추가한다. 호스트의 아래 화살표 연결은 미검증이다. |
| AF-05 | Enter로 문단 중간을 나누고 Chromium의 IME 조합 시뮬레이션으로 새 문단 앞에 한글을 넣었다. OS 입력기 조합 중 Enter는 미검증이다. |
| AF-06 | 마크다운 제목 1~6의 변환과 맨 앞 Backspace로 일반 문단 복귀를 확인했다. |
| AF-07 | 완료 문법과 클릭 해제를 확인했다. 읽기 전용은 업스트림의 체크 변경 방지를 사용한다. |
| AF-08 | Tab과 Shift+Tab으로 한 문단과 두 문단의 들여쓰기 및 복귀를 확인했다. 핸들로 선택한 뒤 Shift+↓로 두 번째 블록까지 확장했다. |
| AF-09 | 한국어 명령과 영문 별칭을 제공한다. /table, /code, /database 검색과 실행 후 명령이 본문에서 사라지는 것을 확인했다. |
| AF-10 | 위아래 화살표로 첫 항목과 마지막 항목 사이를 순환했다. 작은 제목에서 Enter로 하위 목록을 열고 Esc로 메뉴가 닫히는 것을 확인했다. 이 버전에서는 Esc 한 번으로 상위 메뉴도 닫힌다. |
| AF-11 | 선택 범위에 Ctrl+B, I, U, E를 각각 두 번 눌러 적용과 해제를 확인했다. |
| AF-12 | 핸들 옆 추가 버튼으로 다음 문단에 입력했다. 읽기 전용에서는 버튼을 만들지 않는다. |
| AF-13 | 핸들 클릭, Esc, 재선택 후 Enter와 새 문단 입력을 확인했다. |
| AF-14 | 실제 포인터 드래그로 첫 문단을 마지막 아래로 옮기고 실행 취소와 다시 실행을 확인했다. |
| AF-15 | 실제 포인터로 문단을 목록 블록 오른쪽 끝에 놓아 첫 자식으로 이동했다. 중첩 위치의 다중 드래그는 별도 검증하지 않았다. |
| AF-16 | Ctrl+K로 잘못된 주소 거부, 유효 주소 연결, Markdown 출력과 같은 키로 링크 해제를 확인했다. 가져오기와 HTML 붙여넣기에서도 상대 링크와 스크립트를 차단했다. |
| AF-17 | @와 [[로 문서를 검색해 참조를 넣고 클릭했다. 접근 목록에서 제거한 후 재클릭과 내보내기에서 원래 제목·ID 노출을 차단했다. 코드 안의 [[ 및 @는 그대로 입력된다. |
| AF-18 | 검색어에서 새 캔버스를 고르고 호스트가 반환한 ID로 참조를 넣었다. 실제 문서 저장은 호스트 범위다. |
| AF-19 | 픽스처의 버튼과 Alt+S를 확인했다. 휴지통과 전역 단축키 제약은 호스트가 담당한다. |
| AF-20 | 공유 노트를 캔버스에서 수정한 뒤 페이지 본문을 확인했다. 헤더 높이가 190px 바뀐 직후의 더블클릭도 같은 노트를 편집한다. |
| AF-21 | N과 클릭 및 영역 드래그로 캔버스 전용 노트를 추가하고 바로 입력했다. 페이지에서 제외되는 것을 확인했다. |
| AF-22 | 캔버스 전용 노트의 페이지 표시와 본문 순서를 확인했다. 고급 표시 플래그는 기본값인 꺼짐이다. |
| AF-23 | 알림에서 실행 취소 후 다시 표시하고 목차를 여는 동작을 확인했다. |
| AF-24 | 기본 도형 도구의 클릭과 영역 드래그로 도형을 추가하고 복원했다. |
| AF-25 | 두 도형을 C로 연결해 양 끝점 ID를 확인했다. Shift로 다시 그리면 수평으로 맞춰지고 끝점이 도형에 붙지 않으며 새 연결선이 선택됐다. 기존 선의 끝점 재조정에는 0.22.4 동작을 유지한다. |
| AF-26 | 확대·축소와 백분율 클릭으로 100% 복귀를 확인했다. 반복 조작에서 10% 하한과 600% 상한을 확인했다. 상한은 별도 Chromium 조작 결과다. |
| AF-27 | H로 이동한 뒤 멀리 추가한 도형과 노트를 화면에 맞췄다. 읽기 전용에서 배율 도구가 숨겨지는 것을 확인했다. 시야 잠금 제어는 별도 검증하지 않았다. |
| AF-28 | 나가는 참조 목록을 제공한다. 역참조 집계와 패널은 호스트가 맡는다. |
| AF-29 | 문서 ID 열기를 제공한다. 역링크의 블록별 위치 이동은 구현하지 않았다. |
| AF-30 | 실제 데이터베이스 표와 칸반에서 같은 행과 속성을 공유한다. 문서 간 역참조에 해당하는 행 속성 조회는 현재 호스트 API에 없어 제공하지 않는다. |
| AF-31 | 다른 문서를 본문에 넣어 동시 편집하는 임베드는 제공하지 않는다. |
| AF-32 | 파일 추가와 이름 표시, 브라우저 파일 선택 취소 시 빈 문단 유지를 확인했다. 도구 모음은 슬래시 명령과 같은 업스트림 동작을 호출한다. |
| AF-33 | 32 MiB를 1바이트 초과하면 전송 전에 한도를 안내한다. 호스트의 저장 실패를 모의해 재시도 후 첨부 생성, 숨김 시 대기 취소를 확인했다. 이미 저장된 파일의 다시 불러오기는 네이티브 명령을 사용하며 재접속은 호스트 범위다. |
| AF-34 | 이름 수정 중 Esc로 취소하고 다시 수정해 Enter로 확정했다. 내려받은 파일과 두 ZIP에 새 이름 및 txt 확장자가 보존됐다. 인용 첨부는 별도로 검증하지 않았다. |
| AF-35 | 기본 페이지 표시 동작과 함께 쓸 수 있도록 두 블록 이상인 노트에 네이티브 분할 도구를 노출했다. 블록 이동, 표시 범위 유지와 새 노트 선택을 확인했다. |
| AF-36 | F로 도형을 감싼 프레임의 제목을 끌어 프레임과 도형이 같은 거리만큼 이동했다. 왼쪽 경계로 도형을 제외하고 다시 끌면 도형이 남는 것도 확인했다. |
| AF-37 | Backspace로 프레임과 내부 도형을 함께 삭제하고 실행 취소로 복원했다. 그룹 해제 시에는 도형이 남았다. |
| AF-38 | 선택한 프레임을 페이지에 삽입하고 실제 표면 참조 블록을 확인했다. 페이지 표시 노트가 전혀 없는 경우는 미검증이다. |
| AF-39 | 캔버스에서 프레임 목록을 열고 더블클릭으로 맞춤 배율이 바뀌었다. 페이지에는 프레임 목록이 없다. |
| AF-40 | 목록에서 Shift로 2·3번을 선택하고 1번 앞으로 드래그했다. 목록과 발표에서 2→3→1 순서를 확인했다. |
| AF-41 | 프레임이 없는 상태에서 안내를 확인했다. 목록에서 마지막 장을 고르고 발표하면 그 장에서 전체 화면이 시작됐다. |
| AF-42 | 세 장의 발표에서 마지막 장을 넘어가지 않았고 화살표 키로 앞뒤 이동 시 제목과 번호가 갱신됐다. Esc로 전체 화면이 종료됐다. |
| AF-43 | 두 보기에서 HTML, Markdown, 원본 바이트 API가 같다. 공유 메뉴, PNG와 인쇄는 제공하지 않는다. |
| AF-44 | 호스트 제목과 본문을 반영하고 제목의 HTML 태그와 Markdown 특수문자를 이스케이프했다. HTML과 Markdown ZIP을 풀어 상대 경로, 원본 이미지와 새 이름의 일반 첨부 바이트를 대조했다. 첨부가 누락되면 두 형식 모두 오류를 반환했다. |
| AF-45 | Markdown 변환을 확인했다. 복사 권한과 성공·오류 안내는 호스트 범위다. |

## 재사용한 소스와 변경점

변경일은 2026-12-18이다. AFFiNE과 BlockSuite 원저자는 TOEVERYTHING PTE. LTD. 및 기여자들이다. 사용한 프런트엔드와 블록 소스는 MIT 적용 부분이다. [원 저작권과 허가 고지](../../packages/canvas-bridge/editor/AFFiNE-LICENSE.txt)를 보존했다. [고정 리비전의 라이선스](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/LICENSE)를 따른다. 백엔드, common/native, 제품 계정, 클라우드 프리뷰, 로고 및 원격 리소스는 가져오지 않았다.

| 파일 | 참조 및 적용 |
| --- | --- |
| `editor/index.ts` | [문서 모드 서비스](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/view-extensions/editor-view/doc-mode-service.ts)를 단일 문서용으로 연결했다. [제목에서 본문 이동](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/fragments/doc-title/src/doc-title.ts#L89-L132)을 외부 입력 필드에서 호출할 수 있게 분리했다. |
| `editor/add-block.ts` | [추가 핸들](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/widgets/drag-handle/src/drag-handle.ts)과 [블록 Enter 처리](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/blocks/note/src/note-keymap.ts#L469-L547)를 0.22.4 핸들과 호스트 포커스에 맞췄다. |
| `editor/links.ts` | [문서 검색과 삽입](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/at-menu-config/services/index.ts)에서 문서 목록과 생성을 호스트 콜백으로 바꿨다. |
| `editor/adapters.ts` | [내보내기](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/hooks/affine/use-export-page.ts)와 [Markdown 가져오기](https://unpkg.com/@blocksuite/affine-widget-linked-doc@0.22.4/src/transformers/markdown.ts)를 한 문서의 슬라이스, 자산, Blob 반환으로 바꿨다. [HTML 변환기](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/html/html.ts)의 제목 문자열 직접 삽입을 우회하고 DOM 텍스트 노드로 직렬화했다. |
| `editor/connector-snap.ts` | [15도 단위 스냅](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/gfx/connector/src/connector-snap.ts)과 [기준점 계산](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/gfx/connector/src/connector-manager.ts#L197-L217)을 0.22.4 도구에 연결했다. 이 버전에 없는 각도 계산은 거리와 방향으로 구현했다. |
| `editor/url.ts`, `editor/adapters.ts` | Aibo에서 허용한 주소만 연결한다. [자산 정리](https://unpkg.com/@blocksuite/store@0.22.4/src/transformer/assets.ts) 전에 맵을 복사하고 [ZIP 생성기](https://unpkg.com/@blocksuite/affine-widget-linked-doc@0.22.4/src/transformers/utils.ts)에 실제 첨부와 이름을 전달한다. |
| `editor/extensions.ts` | [뷰 목록](https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/view.ts)과 [저장소 목록](https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/store.ts)을 기반으로 등록한다. [데이터베이스 뷰](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/view.ts)와 [저장소](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/store.ts)를 포함한다. AI, 원격 임베드 및 두 번째 작업공간을 만드는 기능은 등록하지 않았다. |
| `editor/tools.ts`, `editor/locale.ts`, `editor/theme.ts`, `editor/editor.css` | Aibo 도구 모음과 한국어 명령을 실제 BlockSuite 명령, 선택, 기록, 프레임, 목차, 알림 및 테마 서비스에 연결한다. 하위 도구 일부와 오류 문구에는 영문이 남아 있다. |
| `editor/document.ts`, `src/editor.ts` | 기존 Aibo 문서 팩토리와 로컬 Yjs 저장소를 재사용했다. 일반 보드 모델과 편집기 모델은 문서별로 격리한다. |
| `build.mjs` | [호스트 등록](https://unpkg.com/@blocksuite/std@0.22.4/src/effects.ts) 중복을 막고 [노트 자동 높이](https://unpkg.com/@blocksuite/affine-block-note@0.22.4/src/components/edgeless-note-mask.ts)를 저장에서 제외한다. [이미지 변환](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/adapters/utils.ts), [붙여넣기](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/utils/fetch.ts), [첨부 변환](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/adapters/notion-html.ts)은 내장 래스터 이미지와 로컬 파일을 사용한다. vanilla-extract에는 패키지 기준 스타일 범위를 부여한다. |

`editor/upstream.mjs`는 설치된 0.22.4 소스를 빌드 시점에만 조정한다. 단일 문서에서 사용할 수 없는 링크 문서 변환을 제외하고 블록 변환, 단순 표와 데이터베이스, 코드, 프레임, 발표, 도형, 확대, 파일 등의 메뉴를 한국어로 옮겼다. 데이터베이스를 내보낼 때 행 제목 열의 누락을 보정했다. 슬래시 명령의 파일 선택 취소와 용량 초과 처리, 토스트 재사용, 프리뷰 차단과 링크 검증도 포함한다.

포인터를 누를 때 호스트와 캔버스의 좌표를 다시 읽고 ResizeObserver가 반영한 높이를 즉시 갱신한다. 프레임 생성의 실행 취소 경계를 분리하고 발표 도구가 선택을 지우기 전에 첫 장 ID를 기억한다. 전체 화면 발표 단축키는 해당 뷰에서만 처리한다. 분할 시 기본 선택 처리가 끝난 뒤 새 노트를 선택한다. 아래는 조정 대상의 고정 버전 소스다.

| @blocksuite 패키지 | 소스 |
| --- | --- |
| `affine-block-attachment` | [attachment-block](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/attachment-block.ts) · [components/rename-model](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/components/rename-model.ts) · [configs/slash-menu](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/configs/slash-menu.ts) · [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/configs/toolbar.ts) · [embed](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/embed.ts) · [utils](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/utils.ts) |
| `affine-block-bookmark` | [bookmark-block](https://unpkg.com/@blocksuite/affine-block-bookmark@0.22.4/src/bookmark-block.ts) · [components/bookmark-card](https://unpkg.com/@blocksuite/affine-block-bookmark@0.22.4/src/components/bookmark-card.ts) |
| `affine-block-code` | [code-block](https://unpkg.com/@blocksuite/affine-block-code@0.22.4/src/code-block.ts) · [code-toolbar/components/code-toolbar](https://unpkg.com/@blocksuite/affine-block-code@0.22.4/src/code-toolbar/components/code-toolbar.ts) · [code-toolbar/components/lang-button](https://unpkg.com/@blocksuite/affine-block-code@0.22.4/src/code-toolbar/components/lang-button.ts) · [code-toolbar/config](https://unpkg.com/@blocksuite/affine-block-code@0.22.4/src/code-toolbar/config.ts) |
| `affine-block-database` | [adapters/utils](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/adapters/utils.ts) · [components/title/index](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/components/title/index.ts) · [data-source](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/data-source.ts) · [database-block](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/database-block.ts) · [detail-panel/block-renderer](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/detail-panel/block-renderer.ts) · [properties/created-time/define](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/created-time/define.ts) · [properties/link/cell-renderer](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/link/cell-renderer.ts) · [properties/link/define](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/link/define.ts) · [properties/rich-text/define](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/rich-text/define.ts) · [properties/title/define](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/title/define.ts) · [properties/title/icon](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/properties/title/icon.ts) |
| `affine-block-frame` | [edgeless-toolbar/frame-tool-button](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/edgeless-toolbar/frame-tool-button.ts) · [edgeless-toolbar/presentation-toolbar](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/edgeless-toolbar/presentation-toolbar.ts) · [frame-manager](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-manager.ts) · [frame-tool](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-tool.ts) · [frame-toolbar](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-toolbar.ts) · [present/frame-order-button](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/present/frame-order-button.ts) · [present/navigator-setting-button](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/present/navigator-setting-button.ts) |
| `affine-block-image` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/configs/toolbar.ts) · [utils](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/utils.ts) |
| `affine-block-note` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-note@0.22.4/src/configs/toolbar.ts) |
| `affine-block-root` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/configs/toolbar.ts) · [edgeless/configs/toolbar/misc](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/edgeless/configs/toolbar/misc.ts) · [edgeless/configs/toolbar/more](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/edgeless/configs/toolbar/more.ts) |
| `affine-block-surface-ref` | [components/placeholder](https://unpkg.com/@blocksuite/affine-block-surface-ref@0.22.4/src/components/placeholder.ts) |
| `affine-block-table` | [table-cell](https://unpkg.com/@blocksuite/affine-block-table@0.22.4/src/table-cell.ts) |
| `affine-components` | [link-preview/link](https://unpkg.com/@blocksuite/affine-components@0.22.4/src/link-preview/link.ts) · [toast/toast](https://unpkg.com/@blocksuite/affine-components@0.22.4/src/toast/toast.ts) |
| `affine-fragment-frame-panel` | [body/frame-panel-body](https://unpkg.com/@blocksuite/affine-fragment-frame-panel@0.22.4/src/body/frame-panel-body.ts) · [header/frame-panel-header](https://unpkg.com/@blocksuite/affine-fragment-frame-panel@0.22.4/src/header/frame-panel-header.ts) · [header/frames-setting-menu](https://unpkg.com/@blocksuite/affine-fragment-frame-panel@0.22.4/src/header/frames-setting-menu.ts) |
| `affine-fragment-outline` | [body/outline-notice](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/body/outline-notice.ts) · [body/outline-panel-body](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/body/outline-panel-body.ts) · [header/outline-panel-header](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/header/outline-panel-header.ts) |
| `affine-gfx-brush` | [toolbar/components/eraser/eraser-tool-button](https://unpkg.com/@blocksuite/affine-gfx-brush@0.22.4/src/toolbar/components/eraser/eraser-tool-button.ts) · [toolbar/components/pen/consts](https://unpkg.com/@blocksuite/affine-gfx-brush@0.22.4/src/toolbar/components/pen/consts.ts) |
| `affine-gfx-connector` | [connector-tool](https://unpkg.com/@blocksuite/affine-gfx-connector@0.22.4/src/connector-tool.ts) · [toolbar/connector-menu](https://unpkg.com/@blocksuite/affine-gfx-connector@0.22.4/src/toolbar/connector-menu.ts) · [toolbar/connector-tool-button](https://unpkg.com/@blocksuite/affine-gfx-connector@0.22.4/src/toolbar/connector-tool-button.ts) |
| `affine-gfx-mindmap` | [toolbar/mindmap-menu](https://unpkg.com/@blocksuite/affine-gfx-mindmap@0.22.4/src/toolbar/mindmap-menu.ts) · [toolbar/mindmap-tool-button](https://unpkg.com/@blocksuite/affine-gfx-mindmap@0.22.4/src/toolbar/mindmap-tool-button.ts) |
| `affine-gfx-note` | [toolbar/note-menu](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-menu.ts) · [toolbar/note-menu-config](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-menu-config.ts) · [toolbar/note-senior-button](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-senior-button.ts) · [toolbar/note-tool-button](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-tool-button.ts) |
| `affine-gfx-pointer` | [quick-tool/default-tool-button](https://unpkg.com/@blocksuite/affine-gfx-pointer@0.22.4/src/quick-tool/default-tool-button.ts) |
| `affine-gfx-shape` | [draggable/shape-menu](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/draggable/shape-menu.ts) · [draggable/shape-tool-button](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/draggable/shape-tool-button.ts) · [toolbar/shape-menu-config](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/toolbar/shape-menu-config.ts) |
| `affine-inline-footnote` | [footnote-node/footnote-node](https://unpkg.com/@blocksuite/affine-inline-footnote@0.22.4/src/footnote-node/footnote-node.ts) |
| `affine-inline-link` | [adapters/html/inline-delta](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/adapters/html/inline-delta.ts) · [adapters/markdown/inline-delta](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/adapters/markdown/inline-delta.ts) · [link-node/affine-link](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/link-node/affine-link.ts) · [link-node/link-popup/link-popup](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/link-node/link-popup/link-popup.ts) |
| `affine-inline-reference` | [adapters/html/inline-delta](https://unpkg.com/@blocksuite/affine-inline-reference@0.22.4/src/adapters/html/inline-delta.ts) · [adapters/markdown/inline-delta](https://unpkg.com/@blocksuite/affine-inline-reference@0.22.4/src/adapters/markdown/inline-delta.ts) |
| `affine-shared` | [utils/file/filesys](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/file/filesys.ts) · [utils/url](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/url.ts) |
| `affine-widget-edgeless-zoom-toolbar` | [zoom-toolbar](https://unpkg.com/@blocksuite/affine-widget-edgeless-zoom-toolbar@0.22.4/src/zoom-toolbar.ts) |
| `affine-widget-note-slicer` | [note-slicer](https://unpkg.com/@blocksuite/affine-widget-note-slicer@0.22.4/src/note-slicer.ts) |
| `affine-widget-toolbar` | [utils](https://unpkg.com/@blocksuite/affine-widget-toolbar@0.22.4/src/utils.ts) |
| `data-view` | [core/common/property-menu](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/common/property-menu.ts) · [core/component/tags/multi-tag-select](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/component/tags/multi-tag-select.ts) · [core/detail/detail](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/detail/detail.ts) · [core/group-by/renderer/number-group](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/group-by/renderer/number-group.ts) · [core/group-by/renderer/select-group](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/group-by/renderer/select-group.ts) · [core/group-by/renderer/string-group](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/group-by/renderer/string-group.ts) · [property-presets/checkbox/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/checkbox/define.ts) · [property-presets/date/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/date/define.ts) · [property-presets/image/cell-renderer](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/image/cell-renderer.ts) · [property-presets/multi-select/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/multi-select/define.ts) · [property-presets/number/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/number/define.ts) · [property-presets/progress/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/progress/define.ts) · [property-presets/select/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/property-presets/select/define.ts) · [view-presets/kanban/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/kanban/define.ts) · [view-presets/kanban/pc/group](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/kanban/pc/group.ts) · [view-presets/kanban/pc/menu](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/kanban/pc/menu.ts) · [view-presets/table/define](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/table/define.ts) · [view-presets/table/pc/group](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/table/pc/group.ts) · [view-presets/table/pc/header/database-header-column](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/table/pc/header/database-header-column.ts) · [view-presets/table/pc/table-view-ui-logic](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/table/pc/table-view-ui-logic.ts) · [view-presets/table/stats/column-stats-column](https://unpkg.com/@blocksuite/data-view@0.22.4/src/view-presets/table/stats/column-stats-column.ts) · [widget-presets/quick-setting-bar/filter/group-panel-view](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/quick-setting-bar/filter/group-panel-view.ts) · [widget-presets/quick-setting-bar/sort/root-panel](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/quick-setting-bar/sort/root-panel.ts) · [widget-presets/tools/presets/search/search](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/tools/presets/search/search.ts) · [widget-presets/tools/presets/table-add-row/add-row](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/tools/presets/table-add-row/add-row.ts) · [widget-presets/tools/presets/view-options/view-options](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/tools/presets/view-options/view-options.ts) · [widget-presets/views-bar/views-view](https://unpkg.com/@blocksuite/data-view@0.22.4/src/widget-presets/views-bar/views-view.ts) |
| `std` | [event/control/pointer](https://unpkg.com/@blocksuite/std@0.22.4/src/event/control/pointer.ts) · [gfx/viewport](https://unpkg.com/@blocksuite/std@0.22.4/src/gfx/viewport.ts) |
| `store` | [adapter/assets](https://unpkg.com/@blocksuite/store@0.22.4/src/adapter/assets.ts) |

## 독립 검수 E1 후속 확인

2026-12-18에 검수 트리 `53f65680`을 별도 경로에 복사하고, 편집기 번들을 바꿔 데스크톱을 다시 빌드했다. 원래 검수 트리와 사용자 프로젝트는 변경하지 않았다. 검수자의 `qa-editor.mjs`, `qa-one.mjs` 중 프로젝트 왕복, `qa-four.mjs`에서 성공한 전송과 첫 클릭, 장문 복귀를 분리한 시나리오를 헤드리스 Chromium에서 실행했다. 별도의 인증이나 실서비스 접근은 없었다. 결과는 `/tmp/aibo-ux-1218/qa/editor-e2/`에 있다.

- **#4 · AF-19, AF-20** — `hidden` 적용 뒤 읽은 스크롤 위치가 0이어서, 표시 중인 뷰에서 위치를 기록한다. 본문 선택의 양 끝을 Yjs 상대 위치로 보관하고, 같은 Store에서 새 편집 뷰를 만들 때 BlockSuite 선택과 브라우저의 방향 있는 범위를 함께 복원한다. 110문단 중 78번째에서 전역 화면으로 갔다가 Esc로 돌아오면 23자와 2715px가 즉시, 1.25초 뒤, 페이지·캔버스 왕복 뒤에도 유지됐다. 프로젝트 왕복은 8자, 독립 픽스처의 상위 요소 숨김 왕복은 8자와 2603px였다. `repro-final.log`, `project-final.log`, `long-return.png`, `1366-selection-restored.png`에서 확인할 수 있다. 별도 테스트에서는 숨긴 동안 원격에서 두 글자를 앞에 넣어도 원래 커서에서 입력이 이어지고, 포커스가 다른 문서에 있으면 그 문서에서만 입력된다. 노트 본문의 역방향 선택도 복원한다. 추가로 세 문단을 거꾸로 선택해 Alt+S로 두 번 전환하고 숨겼다가 복원했다. `multiline.log`와 `1366-multiline.png`에서 같은 세 문단, 2603px, 로컬 변경 0회를 확인할 수 있다. 삭제된 블록, 도형 선택과 데이터베이스 셀 편집 상태는 복원 대상에서 제외한다.
- **#5 · AF-32~34** — 새로고침 뒤 첫 클릭에서 브라우저가 문단에 만든 임시 커서의 지연된 `selectionchange`가 파일 블록 선택을 해제했다. 같은 편집기 안의 네이티브 범위를 먼저 비우고 첨부를 선택한다. 첫 클릭에서 다운로드 버튼 0개가 1개로 바뀌었고 바이트가 원본과 같았다. `base.log`, `repro-final.log`, `attachment-1.png`를 참조한다. 별도 픽스처에서는 파일명 변경 후 다시 마운트하고 첫 클릭에 내려받은 파일의 이름과 내용도 확인했다.
- **#2 중 편집기 범위 · AF-33** — 실패한 파일 하나마다 해당 파일명이 있는 그룹과 다시 시도·취소 버튼을 한 쌍만 표시한다. 다시 시도에 Enter를 누르면 한 번 더 요청하고 취소 뒤 3.2초 동안 호출 횟수가 늘지 않았다. 실패 안내에서 Esc를 누르거나 탭을 숨겨도 대기를 끝낸다. 전송 완료 전에 원래 뷰가 사라지면 돌아온 파일이나 이미지로 블록을 생성하지 않는다. `editor/adapters.ts`의 파일 읽기와 변환 뒤에도 원래 뷰가 남아 있는지 확인한다. 가져오기가 시작돼 이미 반영한 블록을 되돌리지는 않는다. `1366-retry.png`는 메모리 호스트의 실패 화면이다. 서버에 이미 전달된 바이트의 취소나 회수, 호스트의 파일 자동 재시도 제거는 이 패키지에서 처리할 수 없다.
- **#6 · AF-11, AF-27** — `editor/overflow.ts`가 컨테이너 너비에 따라 원래 버튼을 더 보기로 이동한다. 본문에서 Alt+F10으로 도구 모음에 들어가고 방향키와 Home·End로 이동한다. 더 보기에서 ↓ 또는 Enter로 열고 Esc로 닫는다. 포인터로 열고 바깥을 눌러 닫을 수도 있다. 1366px 창의 778px 영역에서 가져오기까지 보인다. 554, 390, 340px에서 도구 모음의 내용 폭이 영역과 일치했다. 340px에서 키보드로 제목 2를 적용했다. 캔버스는 처음 화면에 맞춘 상태에서 폭을 늘리면 배율을 다시 계산한다. 340px에서 시작해 넓히면 36%에서 100%로 바뀌었고, 사용자가 직접 지정한 배율은 다음 크기 변경에도 유지됐다. `single.png`, `page-390.png`, `390-overflow.png`, `canvas-390.png`, `canvas-1366.png`를 참조한다. 복사한 호스트에서 좁은 화면의 문서 편집 알림이 캔버스 도구를 잠시 가렸다. 호스트 알림과 공유·문서 메뉴의 포커스는 상위 앱에서 확인해야 한다. Ctrl+K와 슬래시 팝업이 열려 있으면 첫 바깥 클릭은 팝업을 닫는 데 쓰였다. 프로젝트 전환 후 링크·슬래시·문서 참조 팝업이나 다른 프로젝트의 본문은 보이지 않았다.

`editor/page-position.ts`와 `editor/overflow.ts`는 아이보에서 작성했다. 2026-12-18 기준 BlockSuite 0.22.4(toeverything 기여자, MIT)의 [범위 변환](https://unpkg.com/@blocksuite/std@0.22.4/src/inline/range/range-manager.ts), [텍스트 선택](https://unpkg.com/@blocksuite/std@0.22.4/src/selection/text.ts), [뷰 초기화](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/edgeless/edgeless-root-block.ts), [화면 맞춤](https://unpkg.com/@blocksuite/std@0.22.4/src/gfx/controller.ts), [문서 키 이벤트](https://unpkg.com/@blocksuite/std@0.22.4/src/event/control/keyboard.ts)를 참조했다. 같은 날 `editor/upstream.mjs`에서 [첨부 클릭](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/attachment-block.ts), [첨부 추가](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/utils.ts), [이미지 추가](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/utils.ts)를 위 동작에 맞췄다.

검증 로그는 같은 경로에 있다. `npm ci`, 계약 파일 16개, `npm run verify` 83건과 데스크톱 빌드를 확인했다. `ci.log`, `contracts.log`, `verify.log`, `production.log`, `host-build.log`를 참조한다. Vite는 큰 청크 경고를 냈다. `npm run test:desktop`은 패키지 36건(편집기 29개, 보드 5개, 상위 테스트 2개), 데스크톱 4건, 인수 13건이 통과했다(`desktop.log`). 마지막에 이미지와 파일 읽기 지연 사례를 추가하고 재실행했다. 패키지 36건 통과 뒤 데스크톱 시작 시 프로세스가 종료돼 남은 두 단계를 따로 실행했고 각각 4건, 13건이 통과했다(`desktop-final.log`, `desktop-stages.log`). 호스트 복사본에서도 최종 번들로 4건을 재확인했다. 독립 검수 승인과 동기화 결함의 판정은 별도다.

## 앞선 검증 자료와 남은 통합 확인

- `/tmp/aibo-ux-1218/qa/editor/`에 로그와 실제 브라우저 캡처를 남겼다. `1920-page-board.png`는 보드와 페이지, `1366-page-table-code.png`는 표와 코드, `1366-page-media.png`는 파일, `1366-slash.png`는 명령, `1366-edgeless.png`와 `1366-edgeless-outline.png`는 노트, 그리기 및 목차, `1366-presentation.png`는 발표를 보여준다. `1366-database.png`와 `1366-kanban.png`는 같은 행의 두 보기다. `1366-shift-connector.png`, `1366-frame-page.png`, `1920-frames.png`, `1920-presentation-order.png`는 연결선 각도, 프레임 페이지 삽입, 다중 선택 후 순서와 발표를 보여준다. `1366-long.png`는 100줄 추가 후 페이지 스크롤 위치가 1200px로 복원된 사례다. `1366-page-empty.png`, `390-page-single.png`, `390-edgeless-view.png`는 빈 문서와 좁은 읽기 전용 화면이다.
- 별도 Chromium 확인에서 `offline/index.html`을 로컬 파일로 열었다. `1366-offline.png`에는 압축 해제한 이미지와 첨부 링크가 보인다. 이미지의 원본 너비는 1366px이며 링크에서 `attachments/구간 (1).txt`의 본문을 읽었다. Chromium은 로컬 파일 링크에서 `download` 속성을 무시하고 텍스트를 같은 탭에 표시했다. 편집기 내부 다운로드의 파일명과 두 ZIP의 바이트는 자동 검증한다.
- `npm ci`, `npm run verify`와 데스크톱 빌드를 실행했다. 계약 파일 16개와 테스트 83개가 통과했다. 데스크톱 단독 빌드에는 큰 청크 경고가 있다. 이 브랜치의 기존 데스크톱은 보드만 호출해 문서 편집기가 최종 출력에서 제거된다. 두 진입점을 실제로 쓰는 프로덕션 검증에는 독립 픽스처를 사용했다.
- `npm run test:desktop`에서 패키지 31건(문서 동작 24개 및 기존 보드, 상위 테스트 포함), 데스크톱 4건, 인수 13건이 모두 통과했다. 결과는 `desktop-pass2.log`, `verify-pass2.log`, `production-pass2.log`, `ci-pass2.log`에 있다. T3.2에서 두 카드를 선택해 질의하고 WebSocket으로 초점 이동과 2.5초 강조를 확인했다. 실제 호스트의 저장, 프로젝트 전환, 재접속, 권한 회수 및 운영체제 입력기 조합은 별도 통합 확인이 필요하다.
- UX 규칙 자체 감사 결과는 ① O 에이전트 전용 객체 수동 생성 없음, ② O 운영 예시 데이터 없음, ③ O 불필요한 중간 확인 없음, ④ O 폐지된 UI 없음, ⑤ X 이 작업 브랜치에 `tests/e2e/ux-rules.spec.ts`가 없어 상위 통합 검수 대기다. 독립 승인이나 병합은 수행하지 않았다.
