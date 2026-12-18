# AF-29·30 참조 출처와 원문 이동

2026-12-18 · Aibo canvas-bridge · [인수 기준](research/affine.md) · [고정 원문 목록](research/affine-sources.md)

## 호스트에서 사용하는 방법

`packages/canvas-bridge/src/document-types.ts`에 정의한 `ReferenceLocation`은 **출처 문서 안의 위치**다. 호스트는 출처 문서 ID와 함께 보관한다. `targetId`는 그 위치에서 참조한 문서 ID다. `blockId`는 출처에 실제로 저장된 블록 ID다. 제목이나 속성값이 바뀌어도 같은 위치로 갈 수 있다.

| 출처 | blockId | kind | 이동 및 강조 대상 |
| --- | --- | --- | --- |
| 문단과 목록 등 본문 | 본문 블록 | block | 해당 블록 |
| 단순 표의 셀 | 표 블록 | block | 해당 문서를 처음 참조한 셀 |
| 데이터베이스 직속 행의 제목 또는 서식 있는 텍스트 속성 | 행 블록 | database | 행이 속한 데이터베이스 |
| 캔버스 전용 노트 안의 블록 | 출처 블록 | note | 해당 노트 전체 |

`referenceLocations()`는 호출 시점의 Store를 순회한다. 자기 참조는 제외하며 출처 블록과 대상 문서가 같으면 한 번만 반환한다. 따라서 한 행의 제목과 속성에 같은 참조가 있어도 하나로 합치며 같은 대상이 여러 행에 있으면 각 행을 유지한다. 같은 표에서 같은 문서를 가리키는 여러 셀도 첫 위치로 합친다. 노트가 페이지에서도 보이면 일반 페이지 규칙을 따른다. 캔버스 전용 노트 안에 DB가 있으면 노트로 이동하고 행 속성은 유지한다.

호스트는 출처 읽기 권한을 확인한 뒤 출처 문서를 마운트한다. 예를 들어 위치 하나를 열 때는 다음과 같이 호출한다.

```ts
await handle.setMode(location.kind === 'note' ? 'edgeless' : 'page')
const found = await handle.focusReference?.(location)
```

`focusReference`는 현재 마운트된 편집기에서 출처 ID, 대상 ID와 종류를 다시 확인한다. 페이지에서는 스크롤하고 캔버스에서는 노트 경계에 시야를 맞춘다. 2.5초 동안 표시하는 윤곽선은 다음 이동이나 뷰 해제 시 취소한다. 입력 커서와 문서 내용을 변경하지 않는다. 다른 보기, 닫힌 편집기, 잠긴 캔버스, 삭제된 참조, 렌더링되지 않은 대상에는 `false`를 반환한다. 사용자 입력으로 선택자를 구성하지 않는다.

- 위치는 최대 500개다. 빈 ID와 256 UTF-16 단위를 넘거나 유효하지 않은 출처 ID는 건너뛴다. `references()`는 위치 수와 별개로 고유한 나가는 참조 ID를 반환한다.
- 미리보기는 256 UTF-16 단위까지 원문을 잘라 표시한다. 참조 자리에는 ‘문서 참조’를 넣는다. 다른 문서의 제목과 본문은 복사하지 않는다. DB 행은 제목을 우선 사용하며 비어 있으면 참조를 담은 셀을 사용한다.
- 제목 열을 제외하고 이름순으로 정렬한 속성은 최대 50개다. 이름은 128, 값은 512 UTF-16 단위로 제한한다. 제목 외 열이 없으면 `properties`를 생략한다. 날짜와 생성 시각은 BlockSuite 문자열 변환기의 현지 시간대를 따른다. 날짜는 `yyyy-MM-dd`, 다중 선택은 선택 순서의 레이블을 쉼표로 연결한다. 이 문자열은 화면의 날짜 구분자나 색상 태그와 다르게 보일 수 있다.
- 이 인터페이스에는 템플릿 정보와 문서별 접근 권한이 없다. 템플릿 행 제외, 권한 회수 시 출처 숨김, 역참조 저장 및 패널 표시, 다른 문서 열기는 호스트가 담당한다. 이 변경에서 위 동작의 통합은 검증하지 않았다.

## 출처와 변경 사항

AFFiNE 원본은 toeverything 기여자 작성, Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. MIT 조건과 고지는 [기존 라이선스](../../packages/canvas-bridge/editor/AFFiNE-LICENSE.txt)에 보존했다. 아래 두 원문은 커밋 `133be91a5d7131b8a5126e94f2b1ff5278b06bb3`에서 확인했다. 2026-12-18 Aibo 작업자가 이동 대상 선택과 속성 정렬 규칙을 `packages/canvas-bridge/editor/reference-locations.ts`에 적용하고 `editor/links.ts`에서 편집기 생명주기와 핸들에 연결했다. React 패널과 원격 서비스 코드는 복사하지 않았다.

- [A13 · bi-directional-link-panel.tsx 307–405](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/block-suite-editor/bi-directional-link-panel.tsx#L307-L405)에서 권한 검사와 문단, DB, 노트 목적지 선택을 확인했다. Aibo에서는 현재 문서의 실제 부모를 찾아 편집기 뷰로 이동한다.
- [A10 · doc-database-backlink-info.tsx 99–172](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/doc-info/views/database-properties/doc-database-backlink-info.tsx#L99-L172)에서 제목 제외, 이름 정렬, 빈 속성 및 템플릿 처리와 원본 DB 연결을 확인했다. Aibo는 읽기용 문자열을 반환한다.

기존 의존성인 toeverything의 BlockSuite 0.22.4(MIT)와 Yjs를 사용했다. DB의 [데이터 소스](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/data-source.ts)와 [셀 문자열 변환](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/view-manager/cell.ts), [뷰 조회](https://unpkg.com/@blocksuite/std@0.22.4/src/view/view-store.ts), [캔버스 시야](https://unpkg.com/@blocksuite/std@0.22.4/src/gfx/viewport.ts), [표 셀](https://unpkg.com/@blocksuite/affine-block-table@0.22.4/src/table-cell.ts)은 설치된 패키지의 구현을 사용한다. [연결 카드](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/linked-doc/linked-doc-schema.ts)와 [동기화 카드](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/synced-doc/synced-doc-schema.ts)는 외부 블록의 `pageId`만 수집하고 하위 순회를 종료한다. AF-31의 등록과 편집은 별도 작업이다.

## 재현과 증거

루트에서 실행한다. Vite 프로덕션 번들을 메모리로 제공하고 Playwright의 격리된 Chromium에서 실행한다.

```sh
npm ci
npm run build -w @aibo/canvas-bridge
npm run verify
AIBO_EDITOR_QA=/tmp/aibo-refs-7fbbad-qa npm test -w @aibo/canvas-bridge
AIBO_EDITOR_QA=/tmp/aibo-refs-7fbbad-qa node --import tsx --test packages/canvas-bridge/test/reference*.test.ts
```

- 루트 검증에서 계약 16개와 테스트 83건을 통과했다. 패키지 전체 37건이 통과했다. 핸드오버 §9 T3.2에서 실제 보드 카드 두 개를 선택하고 질문한 뒤 모의 Core 스포트라이트로 이동하여 2,500ms 강조된 것을 확인했다. 이후 테스트용 출처 버튼 및 임베드 경계 검사를 추가하고 참조 테스트 7건과 양쪽 타입 검사를 다시 통과했다.
- `test/reference-browser.ts`가 기존 `editor.html`을 사용한다. `test/reference.test.ts`에서 빈 상태, 키보드로 @ 입력 후 Enter 선택, 포인터로 참조 열기, 참조 하나가 있는 390×844 읽기 전용 문서의 출처 이동을 검증했다. 패널 대신 테스트 버튼을 Enter와 클릭으로 각각 실행했다. 스크롤, 강조 해제, 잘못된 ID 거부, 501개 참조의 상한과 UTF-16 경계를 확인했다.
- 1366×768에서 /table과 /database로 실제 블록을 만들었다. 셀과 행 값, 먼 캔버스 노트는 네이티브 모델에 테스트 데이터를 넣었다. `test/reference-database.test.ts`에서 제목만 있는 행, 같은 대상을 가리키는 두 행, 날짜·태그·체크박스·서식 텍스트, 속성 수와 길이 제한, 행 삭제 후 이동 거부를 확인했다. 읽기 전용 문단, DB, 노트 이동 전후 스냅샷 바이트가 같고 변경 콜백은 0회였다.
- 두 임베드 타입은 이 빌드에 등록되지 않아 스키마 모양을 모의했다. 하위 블록이나 본문에 접근하면 실패하도록 검사했다. 실제 포함 문서 편집과 통합 UX 감사는 별도다. 이 작업의 베이스에는 `tests/e2e/ux-rules.spec.ts`가 없다.
- 로컬 캡처는 `/tmp/aibo-refs-7fbbad-qa/`의 `reference-390-paragraph.png`, `reference-table.png`, `reference-database.png`, `reference-note.png`에 있다. 로그는 `/tmp/aibo-refs-7fbbad-{verify,suite,both}.log`에 있다.
