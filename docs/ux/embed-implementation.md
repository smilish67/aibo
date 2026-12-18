# AF-31 · 본문에서 연결한 페이지 편집

2026-12-18 · `packages/canvas-bridge` · [인수 기준](research/affine.md)

## 동작과 호스트 경계

1. 페이지 보기에서 호스트가 선택한 문서 ID로 `handle.insertDocumentCard?.(targetId)`를 호출한다. 현재 선택을 포함하는 노트의 직계 블록 바로 뒤에 `affine:embed-linked-doc`을 넣는다. 선택이 없으면 첫 페이지 노트 끝에 넣는다. 원문 문단은 보존한다.
2. 제목을 누르면 호스트의 `onOpenDocument`가 실행된다. **포함하여 편집**을 누르면 같은 위치에 `affine:embed-synced-doc`을 넣고 기존 블록을 지운다. **카드로 보기**는 반대로 동작한다. 각 전환은 한 번에 실행 취소할 수 있다. 원본처럼 블록 ID가 바뀐다. 대상 ID와 캡션, 페이지 참조 매개변수를 유지한다.
3. 호스트는 `mountLinkedPage(element, targetId, signal)`에서 접근 권한을 다시 확인하고 별도의 편집기를 `nested: true`로 장착한다. 대상 문서의 권한, 저장, 초안, 원격 동기화는 호스트가 관리한다. 장착이 끝나면 Promise를 이행한다. 실패하면 거부하여 카드 안에서 재시도할 수 있게 한다. 신호가 취소되면 진행 중인 로드와 구독을 정리하고 늦게 생성된 핸들도 폐기한다. `element.closest('[data-block-id]')`는 장착 기간 내내 해당 카드다.
4. `documents`와 `setDocuments`에 현재 접근 가능한 문서만 전달한다. 자기 자신, 목록에서 빠진 대상, 블록·도형·데이터베이스 행·일부 좌표 참조는 펼치지 않는다. 읽기 전용, 중첩 문서, 미리보기, 캔버스에서는 기존 포함 블록도 간단한 카드로 표시한다. 마운트나 열기 콜백이 없으면 해당 버튼을 숨긴다.
5. 한 페이지에서 화면과 교차하는 카드 중 최대 두 개만 동시에 장착한다. 추가 카드의 **문서 표시**를 누르면 그 카드에 우선권을 준다. 스크롤로 화면에서 벗어나거나 탭을 숨기거나 보기 전환, 권한 회수, 블록 제거, 카드 복귀, 편집기 폐기가 일어나면 신호를 취소한다. 자식의 본문과 파일은 부모의 Yjs 상태, 검색 텍스트, HTML·Markdown 내보내기에 들어가지 않는다. 내보내기는 현재 허용된 제목 또는 접근 불가 안내를 텍스트로 담는다.

## 원본 및 변경 기록

Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. AFFiNE 및 BlockSuite 기여자. [원본 고지와 MIT 전문](../../packages/canvas-bridge/editor/AFFiNE-LICENSE.txt)을 유지한다. 2026-12-18에 아래 동작을 적용했다. 외부 패키지 버전은 기존 잠금 파일을 따른다.

| 근거 | 사용 위치와 변경 |
| --- | --- |
| AFFiNE `133be91a5d7131b8a5126e94f2b1ff5278b06bb3`의 [D13 문서](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/docs-site/components/blocks/link-blocks.md#L3-L7), [E26 전환 조건](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/blocks/embed-doc/src/embed-linked-doc-block/configs/toolbar.ts#L197-L226) | 동작 기준으로 대조했다. `editor/embed.ts`는 자체 문서와 중첩·부분 참조 제한에 호스트 허용 목록 검사를 추가한다. |
| BlockSuite 0.22.4 [EmbedDocStoreExtension](https://unpkg.com/@blocksuite/affine-block-embed-doc@0.22.4/src/store.ts), [연결 스키마](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/linked-doc/linked-doc-schema.ts), [포함 스키마](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/synced-doc/synced-doc-schema.ts) | `editor/extensions.ts`에서 그대로 등록한다. `editor/adapters.ts`에서 내보내기용 복사본에만 제목을 적용한다. |
| [convertToEmbed](https://unpkg.com/@blocksuite/affine-block-embed-doc@0.22.4/src/embed-linked-doc-block/embed-linked-doc-block.ts), [convertToCard](https://unpkg.com/@blocksuite/affine-block-embed-doc@0.22.4/src/embed-synced-doc-block/embed-synced-doc-block.ts), [참조 판정](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/reference.ts), [문서 아이콘](https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/services/doc-display-meta-service.ts) | `editor/embed.ts`와 `editor/editor.css`에서 블록 교체 절차를 옮겼다. 문서 아이콘은 서비스에서 가져온다. 원본 뷰가 사용하는 공동 워크스페이스 조회를 Aibo의 장착 콜백으로 바꾼 Lit 기반 [BlockComponent](https://unpkg.com/@blocksuite/std@0.22.4/src/view/element/block-component.ts) 뷰다. 별칭·카드 스타일 메뉴, 페이지 미리보기 이미지와 캔버스 내 직접 편집은 제공하지 않는다. |
| [UIEventDispatcher](https://unpkg.com/@blocksuite/std@0.22.4/src/event/dispatcher.ts), [RangeManager](https://unpkg.com/@blocksuite/std@0.22.4/src/inline/range/range-manager.ts) | `editor/upstream.mjs`가 빌드할 때 포인터 재진입과 선택 범위를 가장 가까운 편집기로 제한한다. `editor/index.ts`, `editor/overflow.ts`, `editor/page-position.ts`에서 자식 본문 탭 순서, Alt+F10, 커서 복원도 분리한다. |

## 검증

Node 22.17.0에서 `npm ci`를 실행했다. `npm run verify` 83개, 캔버스 패키지 44개가 통과했다. 패키지 결과에 AF-31 브라우저 경로 7개가 포함된다.

`npm ci` 후 `npm run build -w @aibo/canvas-bridge`와 `npm test -w @aibo/canvas-bridge`를 실행한다. 단독 재현은 `node --import tsx --test packages/canvas-bridge/test/embed.test.ts`로 한다. `AIBO_EDITOR_QA`에 출력 디렉터리를 지정하면 `embed-card.png`, `embed-editor.png`, `embed-narrow.png`를 저장한다.

- 1120×768에서 대상 하나를 삽입하고 Enter로 전환한다. 자식 문단을 클릭하고 포인터를 바깥 도구 모음과 문단으로 옮겨도 Enter는 자식에 새 문단을 만든다. 입력 후 Shift+Home과 자식 도구 모음의 굵게를 적용하고 부모 바이트와 저장 횟수가 그대로인지 확인한다. 포인터로 카드에 복귀하고 다시 열어 편집 상태를 확인한다.
- 패키지의 좁은 창 기준인 340×800에서 키보드로 전환 버튼을 실행하고 Tab으로 자식 본문까지 이동한다. 입력 후 Ctrl+Z와 별도 경로의 Alt+F10, Enter로 자식 이력만 되돌린다. 부모의 실행 취소는 전환을 되돌린다.
- 1200×1800에서 포함 블록 다섯 개의 동시 장착 한도와 교체를 검사한다. 차단 대상, 중첩 순환, 범위 선택, 저장본 복원, 접근 회수, 탭과 모드 변경, 삭제, 대기 중 취소, 오류 후 재시도를 별도로 검사한다.
- `test/embed-fixture.ts`는 프로덕션 편집기 번들을 부모와 자식에 각각 장착한다. 호스트 선택기 호출, 접근 목록, 저장과 재로드, 실패와 지연만 메모리에서 모사한다. 네트워크 요청은 로컬 테스트 자산만 Playwright로 응답한다. 실제 데스크톱 선택기, 다중 클라이언트 동기화와 재로그인 후 저장 확인은 통합 검수 범위다.
- 9절 T3.2는 임시 빌드와 SQLite, 격리된 Chromium으로 `tests/acceptance/desktop/desktop.test.mjs`의 해당 네 항목을 실행했다. 두 카드 드래그 선택, 질의, WebSocket 스포트라이트 2,500ms, 이슈 상태와 링크, 채널 응답, 프로젝트 경계가 통과했다. 이 결과는 보드의 회귀 확인에 한정한다.
