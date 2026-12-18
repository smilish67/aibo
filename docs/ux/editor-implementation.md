# 아이보 문서 편집기 구현 및 검증

2026-12-18 · `packages/canvas-bridge` · [AFFiNE 동작 45개](research/affine.md) · [조사 원문](research/affine-sources.md)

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
| AF-07 | 완료 문법과 클릭 해제를 확인했다. 읽기 전용은 업스트림 체크 변경 방지를 사용한다. |
| AF-08 | Tab과 Shift+Tab으로 실제 하위 문단 생성과 해제를 확인했다. |
| AF-09 | 한국어 명령과 영문 별칭을 등록했다. /table과 /code 검색, 실행 및 입력 제거를 확인했다. |
| AF-10 | Enter로 명령을 실행했다. 끝에서 순환과 하위 메뉴별 Esc는 미검증이다. |
| AF-11 | 선택 범위에 Ctrl+B, I, U, E를 각각 두 번 눌러 적용과 해제를 확인했다. |
| AF-12 | 핸들 옆 추가 버튼으로 다음 문단에 입력했다. 읽기 전용에서는 버튼을 만들지 않는다. |
| AF-13 | 핸들 클릭, Esc, 재선택 후 Enter와 새 문단 입력을 확인했다. |
| AF-14 | 실제 포인터 드래그로 첫 문단을 마지막 아래로 옮기고 실행 취소와 다시 실행을 확인했다. |
| AF-15 | 원래 중첩 드래그 코드를 사용한다. 목록 오른쪽에 놓는 경우는 미검증이다. |
| AF-16 | Ctrl+K로 잘못된 주소 거부, 유효 주소 연결, Markdown 출력과 재선택 후 같은 키로 링크 해제를 확인했다. |
| AF-17 | @ 검색, 참조 삽입, 클릭, 접근 목록에서 제거한 후 재클릭 차단을 확인했다. 대괄호 입력과 코드 내 차단은 미검증이다. |
| AF-18 | 검색어에서 새 캔버스를 고르고 호스트가 반환한 ID로 참조를 넣었다. 실제 문서 저장은 호스트 범위다. |
| AF-19 | 픽스처의 버튼과 Alt+S를 확인했다. 휴지통과 전역 단축키 제약은 호스트가 담당한다. |
| AF-20 | 공유 노트를 캔버스에서 고친 뒤 페이지에서 같은 본문을 확인했다. |
| AF-21 | N과 클릭으로 즉시 입력 가능한 캔버스 전용 노트를 만들었다. 크기 지정 드래그는 미검증이다. |
| AF-22 | 캔버스 전용 노트의 페이지 표시와 본문 순서를 확인했다. 고급 표시 플래그는 기본값인 꺼짐이다. |
| AF-23 | 알림에서 실행 취소 후 다시 표시하고 목차를 여는 동작을 확인했다. |
| AF-24 | 기본 도형 도구의 클릭과 영역 드래그로 도형을 추가하고 복원했다. |
| AF-25 | C로 연결선을 끌어 추가하고 다시 불러왔다. Shift 각도와 두 도형의 스냅 판정은 미검증이다. |
| AF-26 | 확대와 축소, 백분율 클릭으로 100% 복귀를 확인했다. 상하한은 미검증이다. |
| AF-27 | 화면 맞춤과 이동은 네이티브 도구를 사용한다. 잠금 전환과 멀리 있는 항목 기준은 미검증이다. |
| AF-28 | 나가는 참조 목록을 제공한다. 역참조 집계와 패널은 호스트가 맡는다. |
| AF-29 | 문서 ID 열기를 제공한다. 역링크의 블록별 위치 이동은 구현하지 않았다. |
| AF-30 | 데이터베이스 행 속성 및 역참조는 제공하지 않는다. |
| AF-31 | 다른 문서를 본문에 넣어 동시 편집하는 임베드는 제공하지 않는다. |
| AF-32 | 본문 다음에 실제 파일을 첨부했다. 취소와 크기 초과 시 빈 문단을 유지하도록 처리했다. |
| AF-33 | 32 MiB를 1바이트 초과한 파일을 업로드 전에 차단하고 안내를 확인했다. 네트워크 오류의 재전송 UI는 제공하지 않는다. |
| AF-34 | 이름 변경 후 txt 확장자를 유지한 실제 다운로드를 확인했다. Esc와 인용 형태는 미검증이다. |
| AF-35 | 원래 노트 분할 위젯을 등록했다. 고급 표시 모드는 활성화하지 않았다. |
| AF-36 | F로 도형을 포함하는 프레임을 만들었다. 이동 시 포함 관계 변경은 미검증이다. |
| AF-37 | 기본 삭제와 그룹 해제 명령을 제공한다. 포함 도형의 보존 차이는 미검증이다. |
| AF-38 | 프레임 도구 모음과 표면 참조 블록을 등록했다. 프레임의 페이지 삽입은 미검증이다. |
| AF-39 | 캔버스에서 실제 프레임 목록을 열었다. 더블클릭 맞춤은 미검증이며 페이지에는 프레임 목록이 없다. |
| AF-40 | 기본 목록 조작을 사용한다. 다중 선택 정렬과 발표 순서는 미검증이다. |
| AF-41 | 프레임이 있는 문서에서 전체 화면 발표, 없을 때 안내 문구를 확인했다. 선택 프레임에서 바로 시작하는 경우는 미검증이다. |
| AF-42 | 프레임 두 장에서 첫 장의 왼쪽 이동 제한, 오른쪽 키로 다음 장 이동, 1/2와 2/2 표시, Esc 종료를 확인했다. |
| AF-43 | 두 보기에서 HTML, Markdown, 원본 바이트 API가 같다. 공유 메뉴, PNG와 인쇄는 제공하지 않는다. |
| AF-44 | 호스트 제목과 본문을 HTML 및 Markdown에 반영하고, 제목의 HTML 태그가 실행되지 않도록 이스케이프했다. Markdown ZIP에 이미지 자산을 넣는 경로를 확인했다. 문서 제목에 따른 파일 이름은 호스트가 정한다. |
| AF-45 | Markdown 변환을 확인했다. 복사 권한과 성공·오류 안내는 호스트 범위다. |

## 재사용한 소스와 변경점

변경일은 2026-12-18이다. AFFiNE과 BlockSuite 원저자는 TOEVERYTHING PTE. LTD. 및 기여자들이다. 사용한 프런트엔드와 블록 소스는 MIT 적용 부분이다. [원 저작권과 허가 고지](../../packages/canvas-bridge/editor/AFFiNE-LICENSE.txt)를 보존했다. [고정 리비전의 라이선스](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/LICENSE)를 따른다. 백엔드, common/native, 제품 계정, 클라우드 프리뷰, 로고 및 원격 리소스는 가져오지 않았다.

| 파일 | 참조 및 적용 |
| --- | --- |
| `editor/index.ts` | [문서 모드 서비스](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/view-extensions/editor-view/doc-mode-service.ts)를 단일 문서용으로 연결했다. [제목에서 본문 이동](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/fragments/doc-title/src/doc-title.ts#L89-L132)을 외부 입력 필드에서 호출할 수 있게 분리했다. |
| `editor/add-block.ts` | [추가 핸들](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/widgets/drag-handle/src/drag-handle.ts)과 [블록 Enter 처리](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/blocks/note/src/note-keymap.ts#L469-L547)를 0.22.4 핸들과 호스트 포커스에 맞췄다. |
| `editor/links.ts` | [문서 검색과 삽입](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/at-menu-config/services/index.ts)에서 문서 목록과 생성을 호스트 콜백으로 바꿨다. |
| `editor/adapters.ts` | [내보내기](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/hooks/affine/use-export-page.ts)와 [Markdown 가져오기](https://unpkg.com/@blocksuite/affine-widget-linked-doc@0.22.4/src/transformers/markdown.ts)를 한 문서의 슬라이스, 자산, Blob 반환으로 바꿨다. [HTML 변환기](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/html/html.ts)의 제목 문자열 직접 삽입을 우회하고 DOM 텍스트 노드로 직렬화했다. |
| `editor/extensions.ts` | [뷰 목록](https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/view.ts)과 [저장소 목록](https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/store.ts)을 기반으로 등록한다. AI, 데이터베이스, 원격 임베드 및 두 번째 작업공간을 만드는 기능은 등록하지 않았다. |
| `editor/tools.ts`, `editor/locale.ts`, `editor/theme.ts`, `editor/editor.css` | Aibo 도구 모음과 한국어 명령을 실제 BlockSuite 명령, 선택, 기록, 프레임, 목차, 알림 및 테마 서비스에 연결한다. 하위 도구 일부와 오류 문구에는 영문이 남아 있다. |
| `editor/document.ts`, `src/editor.ts` | 기존 Aibo 문서 팩토리와 로컬 Yjs 저장소를 재사용했다. 일반 보드 모델과 편집기 모델은 문서별로 격리한다. |
| `build.mjs` | [호스트 등록](https://unpkg.com/@blocksuite/std@0.22.4/src/effects.ts) 중복을 막고 [노트 자동 높이](https://unpkg.com/@blocksuite/affine-block-note@0.22.4/src/components/edgeless-note-mask.ts)를 저장에서 제외한다. [이미지 변환](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/adapters/utils.ts), [붙여넣기](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/utils/fetch.ts), [첨부 변환](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/adapters/notion-html.ts)은 내장 래스터 이미지와 로컬 파일을 사용한다. vanilla-extract에는 패키지 기준 스타일 범위를 부여한다. |

`editor/upstream.mjs`는 설치된 0.22.4 소스를 빌드 시점에만 조정한다. 도구 설명과 기본 프레임 이름을 번역하고, 한국어 입력 필드와 폼을 유지한다. 현재 단일 문서에서 사용할 수 없는 데이터베이스 및 링크 문서 변환 항목을 뺀다. 추가로 브라우저 파일 입력 경로, 취소와 용량 초과 처리, 토스트 재사용, 프리뷰 이미지 차단, 링크 프로토콜 검사와 전체 화면 발표 단축키를 조정한다. 아래는 이 파일이 대상으로 삼는 고정 버전의 소스다.

| @blocksuite 패키지 | 소스 |
| --- | --- |
| `affine-block-attachment` | [components/rename-model](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/components/rename-model.ts) · [configs/slash-menu](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/configs/slash-menu.ts) · [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/configs/toolbar.ts) · [utils](https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/utils.ts) |
| `affine-block-bookmark` | [bookmark-block](https://unpkg.com/@blocksuite/affine-block-bookmark@0.22.4/src/bookmark-block.ts) · [components/bookmark-card](https://unpkg.com/@blocksuite/affine-block-bookmark@0.22.4/src/components/bookmark-card.ts) |
| `affine-block-frame` | [edgeless-toolbar/frame-tool-button](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/edgeless-toolbar/frame-tool-button.ts) · [edgeless-toolbar/presentation-toolbar](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/edgeless-toolbar/presentation-toolbar.ts) · [frame-manager](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-manager.ts) · [frame-tool](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-tool.ts) · [frame-toolbar](https://unpkg.com/@blocksuite/affine-block-frame@0.22.4/src/frame-toolbar.ts) |
| `affine-block-image` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/configs/toolbar.ts) · [utils](https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/utils.ts) |
| `affine-block-note` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-note@0.22.4/src/configs/toolbar.ts) |
| `affine-block-root` | [configs/toolbar](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/configs/toolbar.ts) · [edgeless/configs/toolbar/more](https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/edgeless/configs/toolbar/more.ts) |
| `affine-components` | [toast/toast](https://unpkg.com/@blocksuite/affine-components@0.22.4/src/toast/toast.ts) |
| `affine-fragment-frame-panel` | [body/frame-panel-body](https://unpkg.com/@blocksuite/affine-fragment-frame-panel@0.22.4/src/body/frame-panel-body.ts) · [header/frame-panel-header](https://unpkg.com/@blocksuite/affine-fragment-frame-panel@0.22.4/src/header/frame-panel-header.ts) |
| `affine-fragment-outline` | [body/outline-notice](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/body/outline-notice.ts) · [body/outline-panel-body](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/body/outline-panel-body.ts) · [header/outline-panel-header](https://unpkg.com/@blocksuite/affine-fragment-outline@0.22.4/src/header/outline-panel-header.ts) |
| `affine-gfx-brush` | [toolbar/components/eraser/eraser-tool-button](https://unpkg.com/@blocksuite/affine-gfx-brush@0.22.4/src/toolbar/components/eraser/eraser-tool-button.ts) · [toolbar/components/pen/consts](https://unpkg.com/@blocksuite/affine-gfx-brush@0.22.4/src/toolbar/components/pen/consts.ts) |
| `affine-gfx-connector` | [toolbar/connector-menu](https://unpkg.com/@blocksuite/affine-gfx-connector@0.22.4/src/toolbar/connector-menu.ts) · [toolbar/connector-tool-button](https://unpkg.com/@blocksuite/affine-gfx-connector@0.22.4/src/toolbar/connector-tool-button.ts) |
| `affine-gfx-mindmap` | [toolbar/mindmap-menu](https://unpkg.com/@blocksuite/affine-gfx-mindmap@0.22.4/src/toolbar/mindmap-menu.ts) · [toolbar/mindmap-tool-button](https://unpkg.com/@blocksuite/affine-gfx-mindmap@0.22.4/src/toolbar/mindmap-tool-button.ts) |
| `affine-gfx-note` | [toolbar/note-menu](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-menu.ts) · [toolbar/note-menu-config](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-menu-config.ts) · [toolbar/note-senior-button](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-senior-button.ts) · [toolbar/note-tool-button](https://unpkg.com/@blocksuite/affine-gfx-note@0.22.4/src/toolbar/note-tool-button.ts) |
| `affine-gfx-pointer` | [quick-tool/default-tool-button](https://unpkg.com/@blocksuite/affine-gfx-pointer@0.22.4/src/quick-tool/default-tool-button.ts) |
| `affine-gfx-shape` | [draggable/shape-menu](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/draggable/shape-menu.ts) · [draggable/shape-tool-button](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/draggable/shape-tool-button.ts) · [toolbar/shape-menu-config](https://unpkg.com/@blocksuite/affine-gfx-shape@0.22.4/src/toolbar/shape-menu-config.ts) |
| `affine-inline-link` | [adapters/html/inline-delta](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/adapters/html/inline-delta.ts) · [adapters/markdown/inline-delta](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/adapters/markdown/inline-delta.ts) · [link-node/link-popup/link-popup](https://unpkg.com/@blocksuite/affine-inline-link@0.22.4/src/link-node/link-popup/link-popup.ts) |
| `affine-shared` | [utils/file/filesys](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/file/filesys.ts) · [utils/url](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/url.ts) |
| `affine-widget-edgeless-zoom-toolbar` | [zoom-toolbar](https://unpkg.com/@blocksuite/affine-widget-edgeless-zoom-toolbar@0.22.4/src/zoom-toolbar.ts) |

## 검증 자료와 남은 통합 확인

- `/tmp/aibo-ux-1218/qa/editor/`에 로그와 실제 브라우저 캡처를 남겼다. `1920-page-board.png`는 보드와 페이지, `1366-page-table-code.png`는 표와 코드, `1366-page-media.png`는 파일, `1366-slash.png`는 명령, `1366-edgeless.png`와 `1366-edgeless-outline.png`는 노트, 그리기 및 목차, `1366-presentation.png`는 발표를 보여준다. `1366-long.png`는 100줄 추가 후 페이지 스크롤 위치가 1200px로 복원된 사례다. `1366-page-empty.png`, `390-page-single.png`, `390-edgeless-view.png`는 빈 문서와 좁은 읽기 전용 화면이다.
- `npm ci`, `npm run verify`와 데스크톱 빌드를 실행했다. 계약 파일 16개와 테스트 83개가 통과했다. 데스크톱 단독 빌드에는 큰 청크 경고가 있다. 이 브랜치의 기존 데스크톱은 보드만 호출해 문서 편집기가 최종 출력에서 제거된다. 두 진입점을 실제로 쓰는 프로덕션 검증에는 독립 픽스처를 사용했다.
- `npm run test:desktop`에서 패키지 19건(문서 동작 12개 및 기존 보드, 상위 테스트 포함), 데스크톱 4건, 인수 13건이 모두 통과했다. 결과는 `desktop-latest.log`, `verify.log`, `production.log`, `ci.log`에 있다. T3.2에서 두 카드를 선택해 질의하고 WebSocket으로 초점 이동과 2.5초 강조를 확인했다. 실제 호스트의 저장, 프로젝트 전환, 재접속, 권한 회수 및 운영체제 입력기 조합은 별도 통합 확인이 필요하다.
- UX 규칙 자체 감사 결과는 ① O 에이전트 전용 객체 수동 생성 없음, ② O 운영 예시 데이터 없음, ③ O 불필요한 중간 확인 없음, ④ O 폐지된 UI 없음, ⑤ X 이 작업 브랜치에 `tests/e2e/ux-rules.spec.ts`가 없어 상위 통합 검수 대기다. 독립 승인이나 병합은 수행하지 않았다.
