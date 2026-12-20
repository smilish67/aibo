# Plane 커뮤니티 이슈 화면 적용 기록

2026-12-18 · Aibo contributors · [검수표](research/plane.md) · [동작별 근거](research/plane-sources.md) · [사용 범위](upstream.md)

## 출처와 변경

[makeplane/plane 공개 웹 코드](https://github.com/makeplane/plane/tree/488355438d88a82de8a806e7e19c5eef295124df/apps/web)의 `488355438d88a82de8a806e7e19c5eef295124df` 버전을 사용했다. 아래 각 파일 머리말에 원문 고지와 고정 링크, 변경 주체와 일자, 변경 내용을 남겼다. 배포 시 저장소 차원의 라이선스와 대응 소스 제공 절차를 함께 적용해야 한다.

> Copyright (c) 2023-present Plane Software, Inc. and contributors
>
> SPDX-License-Identifier: AGPL-3.0-only
>
> See the LICENSE file for details.

| Aibo 파일 | 가져온 부분과 변경 범위 | 검토한 원본 |
|---|---|---|
| [sheet.tsx](../../packages/work-ui/src/plane/sheet.tsx) | 원본 useTableKeyboardNavigation의 행 탐색과 셀 인덱스 계산을 이식했다. 네이티브 선택기, Space, Aibo 필드를 추가했다. | [hooks/use-table-keyboard-navigation.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/hooks/use-table-keyboard-navigation.tsx) · [spreadsheet/spreadsheet-table.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/spreadsheet/spreadsheet-table.tsx) · [spreadsheet/issue-row.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/spreadsheet/issue-row.tsx) |
| [model.ts](../../packages/work-ui/src/plane/model.ts) | calculateIdentifierWidth, 중간 순번 계산과 펼친 행 저장 로직을 이식했다. 계정별 키와 두 축의 변경값을 계산한다. | [issue-layouts/utils.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/utils.tsx) · [list/expanded-issues-storage.ts](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/expanded-issues-storage.ts) |
| [commands.tsx](../../packages/work-ui/src/plane/commands.tsx) | 단축키 시퀀스와 작업별 명령 분기를 React 수명 주기에 맞게 고쳤다. 한글 조합을 보호하고 기존 Core 검색을 호출한다. | [core/shortcut-handler.ts](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/power-k/core/shortcut-handler.ts) · [work-item/commands.ts](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/power-k/ui/pages/context-based/work-item/commands.ts) |
| [list.tsx](../../packages/work-ui/src/plane/list.tsx) | 목록의 재귀 펼침 제한과 칸반의 그룹·보조 그룹 간 이동, 삭제 대상 분기를 옮겼다. 브라우저 드래그 이벤트를 사용한다. | [list/block.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/block.tsx) · [list/block-root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/block-root.tsx) · [kanban/base-kanban-root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/base-kanban-root.tsx) · [kanban/kanban-group.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/kanban-group.tsx) · [kanban/kanban-delete-drop-zone.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/kanban-delete-drop-zone.tsx) · [issue-layouts/utils.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/utils.tsx) |
| [create.tsx](../../packages/work-ui/src/plane/create.tsx) | 빠른 입력, 제목 검증, 취소 분기, 연속 작성, 성공 알림 동작을 제어형 입력과 Core 요청으로 재구성했다. | [quick-add/root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/root.tsx) · [form/root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/form/root.tsx) · [form/list.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/form/list.tsx) · [issue-modal/base.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/base.tsx) · [issue-modal/form.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/form.tsx) · [components/title-input.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/components/title-input.tsx) · [issues/confirm-issue-discard.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/confirm-issue-discard.tsx) · [issues/create-issue-toast-action-items.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/create-issue-toast-action-items.tsx) |
| [detail.tsx](../../packages/work-ui/src/plane/detail.tsx) | 미리보기 방식과 닫기, 제목 지연 저장, 구독과 이력 탭의 순서·작성칸 배치를 재구성했다. | [peek-overview/view.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/peek-overview/view.tsx) · [peek-overview/header.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/peek-overview/header.tsx) · [issues/title-input.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/title-input.tsx) · [issue-detail/main-content.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/main-content.tsx) · [issue-detail/subscription.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/subscription.tsx) · [issue-activity/root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/issue-activity/root.tsx) |
| [toolbar.tsx](../../packages/work-ui/src/plane/toolbar.tsx) | 레이아웃과 표시 속성, 두 축의 상호 배제, 정렬 방향, 보기 저장 분기를 한국어 메뉴로 옮겼다. | [header/layout-selection.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/layout-selection.tsx) · [display-filters/order-by.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/order-by.tsx) · [display-filters/group-by.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/group-by.tsx) · [display-filters/sub-group-by.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/sub-group-by.tsx) · [display-filters/display-properties.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/display-properties.tsx) · [views/form.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/views/form.tsx) |
| [schedule.tsx](../../packages/work-ui/src/plane/schedule.tsx) | 달력의 날짜 이동 검증과 간트 조작 조건을 옮겼다. 날짜 그리기와 포인터 캡처는 Aibo 구현이다. | [calendar/day-tile.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/calendar/day-tile.tsx) · [calendar/utils.ts](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/calendar/utils.ts) · [gantt/base-gantt-root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/gantt/base-gantt-root.tsx) |
| [project.tsx](../../packages/work-ui/src/plane/project.tsx) | 식별자 자동 동기화 전환, 접수 탐색·처리 후 이동, 보류와 중복 선택을 Aibo 권한과 트랜잭션에 연결했다. | [create/root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/projects/create/root.tsx) · [create/common-attributes.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/project/create/common-attributes.tsx) · [project/form.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/project/form.tsx) · [content/inbox-issue-header.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/content/inbox-issue-header.tsx) · [sidebar/root.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/sidebar/root.tsx) · [modals/snooze-issue-modal.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/modals/snooze-issue-modal.tsx) · [modals/select-duplicate.tsx](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/inbox/modals/select-duplicate.tsx) |

원본과 코드가 가장 많이 일치하는 부분은 표의 키보드 훅과 식별자 너비 계산이다. 나머지는 위 파일의 상태 전이, 검증, 배치와 입력 처리를 부분적으로 이식했다. MobX 저장소, Next 라우터, Plane 서버, 원격 자산, 상용 모듈을 포함하지 않는다. [화면 진입점](../../packages/work-ui/src/issues.tsx), context, properties, markdown, drafts, recovery, text-save, trash, 범위가 한정된 style.css, Core, 테스트는 Aibo에서 작성했다. 기존 React, lucide-react, Zod, SQL 연결과 Playwright를 사용한다. 패키지와 잠금 파일의 변경은 없다.

## 데이터와 권한

- [issues.ts](../../apps/core/src/work/issues.ts)는 기존 이슈 ID, 프로젝트별 채번, 상태 그룹, 댓글과 `issue:changed` 경로를 유지한다. 첫 담당자를 기존 `assigneeId`에도 기록한다. [plane-details.ts](../../apps/core/src/work/plane-details.ts)는 라벨과 담당자를 최대 400건씩 묶어 읽고 부모 순환, 잘못된 날짜와 타 프로젝트 참조를 거부한다. 이력에는 본문, URL, 첨부 내용과 제목의 과거 원문을 남기지 않는다.
- [plane-projects.ts](../../apps/core/src/work/plane-projects.ts)는 기존 워크스페이스 안에 `issue-catalog`, 프로젝트 안에 `issue-settings`, `issue-views`, `issue-intake`를 추가한다. 로그인한 Aibo 사용자와 멤버십을 매 요청에서 확인한다. 게스트는 읽기 전용이다. 프로젝트 관리자 역할은 워크스페이스 소유자에 대응한다. 접수 검토와 설정 변경은 소유자에게 한정한다. 보기 갱신은 잠금 해제 상태와 작성자를 함께 검사한다.
- 코디네이터가 제공한 `006_issue_tools.sql`과 제목 길이 255 계약을 사용한다. 개인 보기, 작성 중인 댓글과 이슈 초안, 펼침 상태, 미리보기와 현재 조건은 이 브라우저의 localStorage에 계정·워크스페이스·조회 범위별로 저장한다. 이슈 초안은 실제 대상 프로젝트를 키로 사용한다. 전체 워크스페이스와 해당 프로젝트 양쪽에서 같은 초안을 열 수 있다. 이전 버전에서 전체 범위에 저장한 초안도 현재 접근 가능한 프로젝트에 한해 표시한다. 저장 공간을 공유하는 기기에서 이 데이터는 암호화되지 않으며 다른 기기로 동기화되지 않는다.
- 링크는 사용자 정보가 없는 HTTP(S) 주소로 제한한다. 관련 이슈는 단방향이다. 첨부는 기존 파일 업로드 후 같은 프로젝트의 파일만 연결한다. 비공개 채널 첨부는 제외한다. 업로드와 연결은 별도 요청이므로 연결 실패 시 파일은 프로젝트에 남을 수 있다. 본문과 댓글은 아래의 Markdown 범위를 지원한다.

## PL13–17 본문과 댓글 편집

2026-12-18 Aibo contributors가 위 표의 Plane 커뮤니티 버전과 대조했다. [생성 양식](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/form.tsx#L389-L415)에서 제목 바로 아래에 본문을 쓰고 [상세](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/main-content.tsx#L151-L188)에서 불러오기 실패 시 재시도한다. [이력](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/issue-activity/root.tsx#L104-L143)과 [댓글 분기](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-detail/issue-activity/activity-comment-root.tsx)처럼 변경 기록과 댓글을 나누고 정렬 순서에 따라 입력칸을 옮긴다. 이 배치와 읽기 전용 조건은 기존 이식본을 유지했다. 이번에 추가한 [편집기와 표시 코드](../../packages/work-ui/src/plane/markdown.tsx), [스타일](../../packages/work-ui/src/plane/style.css), [상세 저장 연결](../../packages/work-ui/src/plane/detail.tsx)은 Aibo에서 작성했다. 원본의 HTML 편집기 코드와 에셋은 가져오지 않았다. 동시 편집, 본문 버전 복원, 댓글 수정·답글, 외부 미리보기는 지원하지 않는다.

- 본문과 댓글은 기존 `descriptionMd`와 `bodyMd`를 사용한다. 선택한 범위에 굵게·기울임·취소선·코드를 적용하거나 선택한 줄의 목록·인용을 전환한다. 본문에는 소제목 버튼도 있다. Ctrl/⌘ B·I, 검색 Ctrl/⌘ K와 저장·등록 Ctrl/⌘ Enter를 유지한다. 목록에서 Enter는 번호를 늘리거나 미완료 항목을 이어 쓴다. 빈 항목에서는 목록을 끝내고 Shift+Enter는 줄만 바꾼다.
- 읽을 때 제목, 중첩 목록, 인용, 코드 블록, 표와 강조를 HTML 요소로 표시한다. 표와 긴 코드만 자체적으로 가로 스크롤한다. 권한이 있는 사용자가 본문 할 일을 누르면 해당 표시 한 글자만 바꿔 기존 충돌 검사와 저장 경로로 보낸다. 미저장 변경이 있거나 보관·게스트 상태이면 바꿀 수 없다. 게시된 댓글의 할 일은 읽기 전용이다.
- 명시적으로 적은 사용자 정보 없는 HTTP(S) 링크만 기본 링크로 연다. 주소 자동 변환과 참조 링크 해석을 끄고 HTML, 이미지와 지원하지 않는 링크는 글자로 표시한다. 이슈 첨부는 기존 인증 경로에 파일 이름을 지정해 내려받는다. 기존 외부 연결은 그대로 둔다.
- 잠금 파일에 있던 MIT 패키지 `mdast-util-from-markdown@2.1.0`, `mdast-util-gfm-table@2.0.1`, `mdast-util-gfm-task-list-item@2.0.1`, `mdast-util-gfm-strikethrough@2.0.1`, `micromark-extension-gfm-table@2.1.2`, `micromark-extension-gfm-task-list-item@2.1.0`, `micromark-extension-gfm-strikethrough@2.1.0`을 편집·표시할 때 동적으로 불러온다. `@types/mdast@4.0.4`는 타입 전용이다. 파서를 불러오지 못하면 원문 입력과 읽기를 유지한다. 직접 의존성 등록은 통합 담당자가 관리한다.

## 첫 독립 검수에서 발견된 결함과 수정

2026-12-18 독립 검수에서 `50412072`의 §6 ③이 X로 판정됐다. 수정 전 브라우저에서 빈 작성 창, 받은 편지함 왕복, 표 초점, 보드 중복 클릭의 네 회귀 검사가 실패하는 것을 확인했다. 아래는 이 브랜치에서 고친 범위다. 통합 재검수는 별도로 필요하다.

| 검수 번호 | 원인과 수정 | 재검증 |
|---|---|---|
| 1 | 한 번이라도 입력했는지를 보던 조건을 제거했다. [drafts.ts](../../packages/work-ui/src/plane/drafts.ts)가 공백, 기본 속성, 원래 입력값을 비교한다. 빈 상태로 돌아오면 즉시 닫고 의미 있는 변경만 기기에 저장한다. | C → Esc, x → Backspace → Esc, 공백 입력 후 닫기에서 작성 창과 초안 버튼이 모두 사라진다. 내용이 있으면 실행 취소가 가능하다. |
| 2 | 빠른 추가의 제목을 사용자 입력으로 유지한다. 검색 결과 이동 직전에 현재 편집기의 저장을 끝내며 실패하면 폼에 남는다. 수정 초안은 원래 ID와 변경 전 속성을 보관해 변경분만 PATCH한다. 초안 목록에 개별 삭제와 실행 취소를 추가했다. | 빠른 추가 → 전체 작성 → Esc → 다시 열기 → 본문 작성 → Ctrl K → 대화 이동 → 복원, 용량 부족 후 재시도, 수정 중 새로고침과 범위 전환 후 기존 ID 유지, 작성 중인 댓글 복구를 확인했다. |
| 3 | 최초 검수 당시에는 삭제 승인 ID 전달 오류가 있었다. | 사용자 결정에 따라 일반 삭제를 즉시 실행하고 휴지통에서 되돌리는 동작으로 교체했다. |
| 4 | 기존 onBoard 콜백은 완료 결과를 반환하지 않는다. 데스크톱에서는 [detail.tsx](../../packages/work-ui/src/plane/detail.tsx)가 같은 프로젝트 보드 API의 응답까지 기다리고 반환된 카드 ID를 셸 onOpen에 전달한다. 진행 중에는 재클릭을 막고 성공 후 화면이 남아 있으면 기존 카드를 열도록 전환한다. | 첫 요청을 지연한 뒤 실패 응답을 주어 재클릭 차단과 재시도를 확인했다. 새 프로젝트 목록 갱신, 셸 이동과 서버 중복 제거는 통합 담당자 범위다. |
| 5 | 공유 링크의 주소 유지와 새로고침은 셸 담당 범위다. | 이번 브랜치에서는 변경·검증하지 않았다. |
| 6 | 표에서 연 상세를 닫을 때 셀 자체로 초점을 복구한다. | Tab 진입 후 Space와 Enter 각각에서 Esc 직후 ↓로 다음 행, ↑로 원래 행에 이동했다. |

## 2차 독립 검수에 대한 수정과 경계

`7a07e9a8`의 2차 검수에서 닫힌 선택기의 Esc와 승인 후 재탐색이 §6 ③을 위반했다. 아래는 Plane에서 고친 사항과 이번 브랜치에서 재현한 조건이다. 셸·Buzz 변경과 전체 조립본의 독립 판정은 포함하지 않는다.

| 번호 | 수정 | 회귀 검사 |
|---|---|---|
| 1 | 닫힌 선택기에서 Esc를 셸에 전달한다. 열린 팝오버, 편집 중인 텍스트와 빠른 입력은 해당 조작을 먼저 끝낸다. | 실제 Tab으로 상태 필터에 초점을 맞춘 뒤 Esc 한 번으로 보드 복귀. 상세 제목에서 Esc 후에는 같은 상세가 남고 다음 Esc로 행에 복귀. |
| 2 | 클릭 캡처와 Esc, 검색 이동에서 초안을 먼저 보관한다. 저장 실패 시 전환을 막고 입력과 오류를 함께 보여 준다. 강제로 화면이 교체되면 [recovery.ts](../../packages/work-ui/src/plane/recovery.ts)를 사용해 로그인별로 복구한다. | Shift+Tab → Esc, 레일 버튼의 클릭과 Enter, 저장 공간 오류와 재시도, 셸 강제 교체를 검사했다. 일반 초안 키 쓰기와 sessionStorage 접근을 함께 막은 상태에서 새로고침 후 이어 썼다. |
| 3 | [text-save.ts](../../packages/work-ui/src/plane/text-save.ts)가 제목·본문별로 저장을 직렬화한다. 상세가 닫혀도 저장 중 들어온 마지막 입력을 이어 보낸다. Core는 같은 트랜잭션에서 선택적 `expected`의 기기와 해당 필드 원문을 확인해 로그인 변경은 403, 충돌은 409로 거절한다. | 첫 요청을 보류한 상태에서 입력과 상세 닫기 후 PATCH 두 건을 확인했다. 별도 검사에서는 첫 응답을 보류한 동안 다른 요청으로 같은 제목을 변경했다. 두 번째 PATCH 거부 후 새로고침·취소·실행 취소로 내 입력을 복원했다. 본문 충돌은 현재 값을 확인하고 적용하는 경로도 검증했다. |
| 4 | 이전에는 승인 후 같은 항목을 재탐색해야 했다. 사용자 결정에 따라 일반 사용자 삭제의 승인 경로와 콜백 전체를 제거했다. | 아래 휴지통 검사에서 삭제 후 승인 대기열이 비어 있고 현재 화면에서 복원되는지 확인했다. |
| 5 | `Props.onFocusChange`는 사용자가 다른 상세를 열거나 닫을 때 ID 또는 빈 값을 보낸다. 최초 링크 해석, 보기 모드 변경, 화면 해제는 알리지 않는다. | A로 진입 → 닫기 → B 열기 → 중앙 창 → 전체 페이지에서 콜백이 빈 값과 B만 보냄을 확인했다. 이 브랜치에서는 URL 갱신과 새로고침 전달을 브라우저 어댑터가 맡는다. 통합 셸이 연결되면 같은 테스트가 실제 링크 진입과 새로고침도 검사한다. |

- 복구 데이터는 암호화되지 않는다. sessionStorage에 접근할 수 없으면 localStorage를 사용한다. 둘 다 기록할 수 없으면 현재 창의 메모리에서만 복구할 수 있다. 두 저장소 모두 차단된 상황에서 프로세스가 종료되면 보존을 보장할 수 없다.
- 충돌한 상세 편집은 자동 재전송하지 않는다. 본인과 다른 사용자가 작성한 텍스트를 자동으로 병합하지 않는다. 네트워크 오류나 권한 변경으로 서버 저장에 실패하면 재진입 후 현재 내용을 확인해야 한다.


## 사용자 삭제와 휴지통 API 인계

2026-12-18 사용자 정정에 따라 일반 사용자의 이슈·라벨·사이클·모듈 삭제는 Tier 1이다. [Core](../../apps/core/src/work/plane-trash.ts)는 권한을 검사하고 기존 Tier 1 알림을 보낸다. 이슈 메뉴의 삭제, 초점이 있는 행에서 Delete, 칸반에서 휴지통에 놓기가 바로 실행된다. 확인창·승인·받은 편지함 이동이 없다. 실행 취소 버튼과 Ctrl/⌘ Z를 지원하며 작성 중인 텍스트에는 단축키를 적용하지 않는다. 관리 창의 라벨·사이클·모듈도 같은 창에서 실행 취소할 수 있다. [휴지통](../../packages/work-ui/src/plane/trash.tsx)은 이슈 도구 모음에서 열며 프로젝트 선택과 제목·키·유형 검색을 제공한다.

모든 경로는 `/api/workspaces/:workspaceId` 아래에 있다. 소유자·구성원이 같은 프로젝트에서 복원할 수 있다. 게스트와 권한이 철회된 사용자는 목록 및 변경 요청에서 403을 받는다. 허용되지 않은 프로젝트나 다른 프로젝트의 휴지통 ID는 404다. 별도 영구 삭제 API, 만료 작업과 자동 비우기는 없다. 에이전트 작업과 기존 Tier 2 보안 가드·검사는 그대로 유지한다.

| 요청 | 결과와 소비 규칙 |
|---|---|
| `DELETE /issues/:issueId` | `{id, trashId}`를 반환한다. 기존 이슈에 삭제별 식별자를 지정하고 활성 조회에서 제외한다. 이미 삭제된 이슈는 404다. |
| `DELETE /projects/:projectId/{labels,cycles,modules}/:id` | `{id, trashId}`를 반환한다. 항목 원본과 연결을 한 트랜잭션에서 휴지통에 옮긴다. 두 삭제 요청은 쿼리 매개변수를 받지 않는다. |
| `GET /projects/:projectId/trash` | 삭제 시각 내림차순 배열이다. 행은 `{id,projectId,kind,targetId,label,actorId,deletedAt}`이며 id가 복원용 trashId다. kind는 issues, labels, cycles, modules 중 하나다. 원문 스냅숏은 반환하지 않는다. |
| `POST /projects/:projectId/trash/:trashId/restore` | 빈 본문 또는 `{}`로 호출한다. 성공 시 `{id,trashId,kind,skipped}`를 반환한다. 한 번 소비한 ID로 재시도해도 404다. 동명 항목은 409 `trash_name_conflict`로 거부하고 원본을 휴지통에 유지한다. skipped는 후속 수정이나 탈퇴 등으로 복원하지 않은 연결 수다. |

- 이슈 ID, 키, 보관 상태, 하위 이슈, 구독, 댓글, 변경 기록, 파일, 대화와 관련 이슈 연결을 보존한다. 하위 이슈는 활성 목록에 남고 숨겨진 부모와 관계 ID는 제외한다. 숨겨진 관계는 다른 속성을 편집해도 복원된다. 순환 검사는 원래 계층까지 추적한다.
- SQLite에서는 쓰기 트랜잭션을 직렬화하고 PostgreSQL 경로에서는 프로젝트를 먼저 잠근다. 수정 전에 권한과 대상을 다시 검사한다. 사이클·모듈·라벨 필드에 대한 명시적 PATCH는 이전 복원 대상에서 해당 연결만 제외한다. 다른 항목을 지정했다가 다시 비워도 이전 연결이 살아나지 않는다. 휴지통의 이슈까지 포함해 연결을 관리하므로 이슈와 분류의 복원 순서에 의존하지 않는다.
- 이 작업 트리에서는 코디네이터가 제공한 `008_work_trash.sql`과 잠금 파일을 사용해 검증했다. 두 파일의 커밋은 코디네이터가 담당한다. 활성 이슈 조회는 `active_issues`를 사용하며 SQLite 갱신 트리거가 다시 색인하는 숨은 행은 별도로 제거한다. 이슈 변경은 `issue:changed`, 분류 변경은 통합 프로토콜에 `project:changed`가 있을 때 해당 이벤트로 전달한다. 공통 검색·보드·어시스턴트·Buzz에서 삭제 중인 항목이 보이지 않는지 통합 담당자가 조립본에서 재검증해야 한다.
- Core에서 게스트·권한 철회·다른 공간·다른 프로젝트 차단, 이미 소비한 실행 취소, 동시 복원 두 건 중 한 건만 성공, 세 분류의 이름 충돌과 후속 편집, 첨부 외의 이슈 관계와 대화 재승격 시 ID 보존을 검증했다. 데스크톱에서 파일 내용·댓글·이력 복원, 새로고침, 두 프로젝트 간 이동과 키보드 조작을 확인했다. 네트워크 503과 지연은 브라우저에서 유도했다. 320×568 터치 화면도 삭제·실행 취소·휴지통 복원을 거쳤다. 이 브랜치의 셸은 Tier 1 알림을 따로 표시한다. 실행 취소가 해당 알림에 가리지 않도록 배치하고 버튼 중앙의 즉시 클릭 가능 여부를 브라우저에서 검사했다.

## 조작별 범위

아래의 ‘브라우저’는 [데스크톱 테스트](../../tests/acceptance/work/plane.test.mjs)나 [모바일 테스트](../../tests/acceptance/work/plane-mobile.mjs)에서 단언하거나 실제로 거친 경로다. ‘Core’는 [격리된 API 테스트](../../apps/core/test/plane.test.ts)다. 코드 확인만 한 부분과 외부 통합이 남은 부분을 구분했다.

| ID | 구현 | 확인 범위와 차이 |
|---|---|---|
| PL01 | 목록 행에서 미리보기를 열고 선택 행을 강조한다. | 브라우저에서 한 건으로 열고 화면을 캡처했다. |
| PL02 | 측면, 중앙 창, 전체 화면과 별도 상세 페이지 상태가 있다. | 브라우저에서 같은 ID로 네 방식을 전환했다. 페이지는 작업 영역 내부의 상태다. |
| PL03 | Esc가 열린 메뉴와 입력을 우선 처리하고 닫을 때 원래 행에 초점을 돌린다. | 제목 Esc 후 상세 유지, 행 초점 복귀와 닫힌 상태 필터에서 Esc 한 번으로 보드 복귀를 확인했다. |
| PL04 | 행에서 상태와 우선순위를 직접 바꾸며 게스트와 보관된 항목의 편집을 막는다. | T2.1, 데스크톱과 모바일 게스트의 읽기 전용 상태, Core 보관 후 쓰기 거부를 확인했다. |
| PL05 | 깊이 3에서 펼침 대신 해당 이슈를 연다. | 4단계 자식이 있는 브라우저 사례. 자식은 필터와 일치하면 독립 행에도 보인다. |
| PL06 | 이슈·그룹·깊이 조합으로 최근 100개 펼침을 보관한다. | 새로 고침 후 복원을 검증했다. 같은 항목의 다른 그룹 키는 코드 확인. |
| PL07 | 그룹의 빠른 추가가 제목에 초점을 두고 그룹 속성을 채운다. Enter 제출, Esc와 바깥 클릭 닫기, 전체 양식 전환을 제공한다. | 빈 값과 제출, Shift+Tab 후 Esc, 레일 클릭과 키보드 이동 시 복구를 확인했다. |
| PL08 | 제목의 공백, 255자와 256자 경계를 검사한다. | 브라우저와 Core 검증. 계약과 같은 문자열 길이 단위다. |
| PL09 | 별도 확인 없이 변경분을 기기 초안으로 저장한다. 실행 취소, 초안 삭제와 이어쓰기를 제공한다. | 일반 초안과 대체 저장소에서 복원했다. 저장 공간 오류 시 화면 유지와 재시도도 검증했다. |
| PL10 | 연속 작성은 프로젝트를 유지하고 제목에 다시 초점을 둔다. | 브라우저에서 연속·일반 작성을 거쳤다. Aibo의 단일 이슈 유형만 지원한다. |
| PL11 | 알림에서 링크와 식별번호를 복사하고 새 탭으로 연다. | 클립보드를 격리한 브라우저에서 두 값과 새 탭 대상 URL을 확인했다. 상세 변경 콜백은 브라우저 어댑터로 검사했다. 실제 셸의 `/?workspace=…&issue=…` 복원은 통합 검증이 남았다. |
| PL12 | 사본의 제목에 ‘사본 · ’을 붙여 생성 양식을 연다. | 브라우저에서 취소 후 원본 건수를 확인했다. 이력과 댓글은 복제하지 않는다. |
| PL13 | 제목은 글자 수를 표시하고 본문과 함께 750ms 지연 또는 초점 이동 시 저장한다. | 제목과 본문 단축키, 저장 중 닫기와 연속 입력, 다른 요청과의 충돌 보존 및 명시적인 적용을 검사했다. Core에서 보관 후 쓰기 거부를 확인했다. |
| PL14 | 본문 로딩, 실패, 다시 시도를 분리한다. | 브라우저에서 본문 요청을 한 번 차단해 복구를 확인했다. |
| PL15 | 구독 전환을 계정별로 저장하고 구독 필터에 반영한다. | 브라우저에서 구독과 해제를 거쳤다. 새 알림 전송 서비스는 없다. |
| PL16 | 전체·변경 기록·댓글별로 이력을 나누고 허용된 경우에 댓글 입력을 표시한다. 작성 중인 댓글은 전체·프로젝트 보기에서 같은 이슈에 연결된다. | 브라우저에서 탭 전환, 상세 재진입 후 댓글 복원과 등록을 확인했다. |
| PL17 | 최신순에는 입력칸을 위에, 오래된 순에는 아래에 둔다. | 브라우저에서 정렬을 전환하고 양쪽 순서에서 작성칸과 댓글의 DOM 순서를 검사했다. |
| PL18 | Ctrl/⌘ K는 입력 중에도 명령 검색을 전환한다. 문자 명령은 편집·한글 조합 중 멈춘다. | 브라우저에서 Ctrl K와 기존 검색 결과 이동을 확인했다. macOS 실기기는 미검증. |
| PL19 | N 다음 I 또는 C로 작성한다. Esc와 1.2초 제한이 시퀀스를 해제한다. | 브라우저에서 취소와 재시도를 확인했다. J/K 탐색과 V 전환도 유지했다. |
| PL20 | 상세의 S와 P로 상태와 우선순위를 선택하면 닫힌다. | 브라우저에서 두 변경 후 상세에 반영됨을 확인했다. |
| PL21 | A는 담당자를 여러 명 고를 수 있게 열어 두고 I는 자신을 토글한다. | 브라우저에서 A 열기와 I 배정, 복수 담당자 이동을 확인했다. |
| PL22 | 목록, 칸반, 달력, 표, 간트 전환과 선택 표시를 제공한다. | 브라우저에서 다섯 레이아웃을 모두 열었다. |
| PL23 | 표시 설정에서 속성을 연달아 전환한다. 사이클과 모듈을 끈 프로젝트에서는 해당 그룹과 속성을 숨긴다. | 브라우저에서 속성 두 개를 전환하고 모듈이 빠짐을 확인했다. 전체 범위는 켜진 프로젝트의 값을 합친다. |
| PL24 | 조건 접기, 개별 삭제와 초기화를 제공한다. | 브라우저에서 상태와 우선순위를 결합했다. 속성당 한 값이며 서로 다른 속성은 AND다. |
| PL25 | 목록은 그룹을 해제할 수 있고 칸반은 최소 한 축을 유지한다. | 브라우저에서 그룹 전환, 해제 제한은 코드 확인. |
| PL26 | 칸반은 같은 기준을 두 축에 넣지 못하게 하고 보조 축만 해제할 수 있다. | 브라우저에서 상태와 우선순위 설정 및 해제. |
| PL27 | 자동 정렬 간 방향을 보존하고 수동 정렬에서는 방향을 숨긴다. | 브라우저에서 마감일, 생성일, 수동 순서로 전환했다. 순번은 이슈별로 공유한다. |
| PL28 | 목록에서는 빈 그룹을 기본으로 숨긴다. 칸반은 데스크톱의 빈 열을 유지하고 표시 선택을 레이아웃별로 기억한다. | 브라우저에서 빈 그룹을 숨기고 예정 열을 접었다 다시 열었다. |
| PL29 | 칸반에서 두 축의 변경을 한 PATCH로 저장한다. | 실제 드래그 후 응답의 상태와 우선순위를 확인했다. |
| PL30 | 출발 담당자만 빼고 도착 담당자를 중복 없이 합친다. | 격리 사용자 세 명으로 이동 후 두 담당자 ID를 비교했다. |
| PL31 | 작성자가 어느 축에든 있거나 읽기 전용이면 이동하지 못한다. | 브라우저에서 작성자 주축과 게스트를 확인했다. 보조 축 제한은 코드 확인. |
| PL32 | 칸반에서 끌어 휴지통에 놓거나 메뉴와 Delete 키로 즉시 삭제한다. 보관 상태와 휴지통은 별개다. | 실제 드래그, Ctrl Z, 클릭, 시간 제한 없는 휴지통 복원, 추가 확인과 승인 대기 0건을 검사했다. |
| PL33 | 개인 보기와 프로젝트 공유 보기에 조건과 레이아웃을 저장하고 바로 선택한다. | 브라우저에서 다시 연 보드, Core에서 구성원의 공유 보기 생성을 확인했다. |
| PL34 | 소유자만 갱신·잠금 해제할 수 있다. 잠기면 레이아웃과 표시 설정을 숨긴다. | 브라우저의 세 계정과 Core 권한 검사. 타인의 갱신은 카탈로그를 새로 불러올 때 확인한다. |
| PL35 | 목록·표에서 다중 선택 체크박스를 두지 않고 간트의 일괄 편집도 제공하지 않는다. | 공개판의 부재 조건으로 코드와 화면을 확인했다. |
| PL36 | 표에서 방향키, Enter와 Space를 처리한다. | 브라우저에서 가로·세로 초점, Enter와 Space로 상세 진입 후 Esc로 셀에 복귀해 탐색을 계속했다. |
| PL37 | 월·주 달력에서 마감일을 옮기고 시작일 전이면 거부한다. | 브라우저에서 앞선 날짜 거부와 이동 성공, Core에서 범위 검증. |
| PL38 | 간트에서 막대와 양 끝을 포인터나 좌우 키로 이동하며 수동 정렬에서만 행을 끌 수 있다. | 브라우저에서 세 손잡이의 응답 날짜를 검증했다. 행 재정렬과 키 조작은 코드 확인. |
| PL39 | 영문·숫자 이름에서 최대 10자 식별자를 제안하고 직접 편집한 뒤 자동 갱신을 멈춘다. | 브라우저에서 자동 제안과 수동 수정 후 유지 확인. 영문이 없는 경우 직접 입력한다. |
| PL40 | 일반 설정에서 영문 대문자화, 기호와 앞자리 숫자 제거, 중복 오류를 처리한다. | 브라우저에서 기존 프로젝트와 겹치는 입력을 차단했다. 기존 이슈 키 변경은 코디네이터의 셸·Core 통합 범위다. |
| PL41 | 비활성 접수 화면에서는 관리자만 기능 설정으로 이동할 수 있다. | 브라우저에서 관리자 활성화, Core에서 비활성 접근과 구성원 설정 거부를 확인했다. |
| PL42 | 미처리·종료별 첫 건을 열고 위아래 키로 순환한다. 입력과 열린 창이 우선한다. | 브라우저에서 양 끝 순환과 종료 건수를 확인했다. |
| PL43 | 관리자의 수락은 기존 제목과 본문을 채워 생성과 동시에 처리한다. 거절은 확정 후 처리하고 다음 또는 이전 건으로 이동한다. | 브라우저에서 구성원 거부와 관리자 처리, Core에서 실패 시 롤백과 이중 처리 방지를 확인했다. |
| PL44 | 프로젝트 시간대 기준 내일부터 보류할 수 있고 해제와 실행 취소를 제공한다. | 브라우저에서 보류와 실행 취소, Core에서 날짜 검증과 해제. 만료는 조회할 때 계산한다. |
| PL45 | 같은 프로젝트의 이슈 한 건을 검색해 중복으로 연결하고 창을 닫는다. | 브라우저에서 처리 완료, Core에서 다른 프로젝트 ID 거부를 확인했다. |

## 실행과 증거

2026-12-18 로컬 작업 트리에서 `npm ci` 후 실행했다. 로그인, 권한, 파일과 이슈 요청은 격리한 실제 Aibo Core와 임시 SQLite를 사용했다. Vite로 데스크톱 배포본을 빌드하고 외부 요청을 차단한 헤드리스 Chromium으로 조작했다. 원본 Plane 서비스, 사용자 환경, 외부 모델과 음성 서비스에는 연결하지 않았다.

```sh
npm run verify
npm run build -w @aibo/desktop
npm run test:work
PLANE_SHOTS=/tmp/aibo-ux-1218/qa/plane node --import tsx --test --test-concurrency=1 tests/acceptance/work/plane.test.mjs tests/acceptance/work/plane-mobile.mjs
WORK_BROWSER=1 WORK_SHOTS=/tmp/aibo-ux-1218/qa/plane node_modules/.bin/tsx --test apps/core/test/work.test.ts
node --import tsx --test --test-concurrency=1 tests/acceptance/desktop/{desktop,delegate}.test.mjs
```

| 범위 | 결과 |
|---|---|
| 계약·타입·단위 및 통합 | 계약 19개 일치, 타입 검사 통과, 84/84 통과 |
| 9절 T2.1, T2.2 | 5/5 통과. 인증된 SQLite에서 이슈 생성 16.4ms, 상태 변경 12.8ms, 필터 4.4ms, 댓글 8.1ms. 각각 100ms 이내였다. 단일 실행의 결과이며 대규모 부하 수치는 아니다. |
| Plane 추가 검사 | 21/21 통과. 데스크톱 브라우저 20건과 모바일 1건을 포함한다. 브라우저 저장 용량 부족, 클립보드, 본문 통신 장애와 첫 보드 등록의 지연·503 응답을 테스트 안에서 대체하거나 유도했다. |
| 기존 업무 컴포넌트 | 5/5 통과. 데스크톱과 축소 화면, 테스트용 보안 구성 사용. |
| 데스크톱 연계 | 두 파일의 9/9 통과. 프로젝트 탭 격리, 전역 화면 전환, 위임, 검색·실시간 참조, 다른 프로젝트 참조 거부와 기존 딥 링크를 포함한다. |

스크린샷은 `/tmp/aibo-ux-1218/qa/plane/`에 두었다. `empty-1920.png`, `create-1920.png`, `single-1920.png`, `peek-1920.png`, `detail-1920.png`에서 빈 상태와 단일 이슈의 흐름을 볼 수 있다. `list-1366.png`, `kanban-1366.png`, `sheet-1366.png`는 좁은 데스크톱에서 우측 패널을 유지한다. `assignment-1620.png`, `calendar-1620.png`, `gantt-1620.png`, `intake-1620.png`는 배정, 일정과 접수 화면이다. `mobile-{create,detail,single,board}-390.png`는 390×844 터치 에뮬레이션이다. `mobile-{single,create,undo}-320.png`에서 320×568 단일 이슈, 작성과 초안 실행 취소를 확인할 수 있다. `draft-undo-1620.png`는 데스크톱의 초안 저장 결과다. `edit-conflict-1620.png`는 동시 편집 충돌, `mobile-guest-390.png`는 게스트 상세다. `trash-undo-1620.png`, `project-trash-1620.png`, `mobile-trash-undo-320.png`, `mobile-trash-320.png`에서 실행 취소와 프로젝트 휴지통을 확인할 수 있다.

이 브랜치의 모바일 셸은 미리보기 스크립트와 같은 로컬 커밋 `ba8f51d245bc161eff77f730357f8e977254349e`에서 임시 디렉터리로 꺼내 현재 업무 UI와 빌드했다. 모바일은 탭과 속성 편집, 별도 게스트 로그인에서 읽기 전용 상세와 쓰기 거부를 검증했다. 칸반과 달력의 HTML 드래그는 데스크톱에서 검증했다. PostgreSQL, 모바일 실기기, 실제 클립보드, 원본 Plane과의 픽셀 비교, 전체 통합 브랜치는 검증하지 않았다. Vite는 큰 청크 경고를 출력했다.

## 이전 작업 트리의 UX-RULES 자체 점검

| 번호 | 판정 | 근거 |
|---|---|---|
| 1 | O | 에이전트 산출물·앵커·규칙을 수동 생성하는 UI를 추가하지 않았다. |
| 2 | O | 제품 화면은 카탈로그와 이슈 응답을 사용한다. 테스트용 데이터는 테스트 안에서만 생성한다. |
| 3 | O | 빠른 입력을 제공한다. 보관·복원·보류에는 실행 취소를 둔다. PL09는 최신 지시에 따라 확인창을 없애고 자동 저장과 실행 취소로 바꿨다. PL32는 즉시 휴지통으로 이동하고 실행 취소와 영속 복원을 제공한다. PL43의 거절에는 확인 단계를 유지한다. |
| 4 | O | 새 탭 종류, 실행 스트립, 캔버스 체크박스, 모바일 카드 꽂기를 추가하지 않았다. 업무 화면에서 우측 패널을 유지하고 Esc로 복귀한다. |
| 5 | X | 이 작업 트리에 `tests/e2e/ux-rules.spec.ts`가 없다. 변경 없이 전체 실행하고 독립 검수하는 단계는 통합 담당자에게 남아 있다. |

이 점검은 담당 경로에 한정된다. 이전 통합 트리의 동결 검사는 독립 검수에서 통과했으나 수정본의 동결 검사와 독립 재검수는 남아 있다.

## PL13–17 재검증과 §6 자체 점검

2026-12-18 기준 `7b1f9482`에서 위 변경을 적용했다. `npm ci --prefer-offline --no-fund --no-audit` 후 `npm run verify`에서 동결 계약 22개, 타입 검사와 테스트 103건이 통과했다. `npm run build`에서 원본 UX 검사도 통과했다. Vite의 큰 청크와 Zod 주석 경고가 있었다. esbuild의 import 목록에서 편집기의 정적 런타임 의존성은 React, JSX 런타임과 lucide-react이며 파서 관련 7개는 동적 import임을 확인했다.

```sh
PLANE_SHOTS=/tmp/aibo-ux-1218/qa/pl8 node --import tsx --test --test-concurrency=1 --test-name-pattern='Plane Markdown|keyboard creation|authenticated peer|첫 댓글 저장|drain outstanding|a peer update between' tests/acceptance/work/plane.test.mjs tests/acceptance/desktop/deep-links.test.mjs
```

위 검사 7건이 통과했다. 임시 SQLite와 로컬 Core, 외부 요청을 막은 헤드리스 Chromium에서 단일 이슈를 작성한 뒤 선택 방향, 목록 이어쓰기와 해제, 코드 안 줄바꿈, 중첩 할 일 저장, 이력 정렬, 댓글 복구와 충돌 처리, 보관·게스트 제한을 검사했다. 첨부를 클릭해 실제 다운로드 이름과 바이트도 검증했다. 데스크톱 1366×820과 모바일 후보 `820157a2`의 390×844, 320×568 터치 에뮬레이션을 사용했다. 모바일에서 등록한 댓글을 같은 계정의 데스크톱에서 확인했다. `/tmp/aibo-ux-1218/qa/pl8`에 `markdown-1366.png`, `markdown-mobile-390.png`, `markdown-comment-390.png`, `markdown-comment-320.png`와 실행 기록을 보관했다. 한글 조합은 합성 이벤트로 검사했다. 링크의 클릭과 Enter는 문서 안에서 이동을 차단해 검사했다. 실제 외부 사이트, Electron 창 처리, 물리 키보드·휴대전화는 검증하지 않았다.

| §6 | 판정 | 근거 |
|---|---|---|
| 1 | O | 이슈 본문과 댓글만 다루며 에이전트 객체 생성 UI를 추가하지 않았다. |
| 2 | O | 검사용 문장과 주소는 테스트에만 있다. |
| 3 | O | 같은 입력칸과 저장 경로를 사용한다. 추가 확인 단계가 없다. |
| 4 | O | 할 일 상태는 이슈 안에만 표시한다. 캔버스와 셸을 변경하지 않았다. |
| 5 | O | 동결한 `tests/e2e/ux-rules.spec.ts`를 변경 없이 전체 실행했다. |

독립 검수와 패키지 메타데이터 통합은 코디네이터가 담당한다.

## PL13–17 키보드 후속 검증

2026-12-18 Aibo contributors가 `11eb4fa6`의 본문·댓글 편집기와 할 일 표시를 수정했다. 위의 Plane 커뮤니티 상세·이력 배치와 권한 조건을 유지했다. 두 수정은 Aibo의 기존 textarea와 저장 처리에 적용했고 추가로 가져온 코드나 의존성은 없다.

- 서식 버튼, Ctrl/⌘ B·I, Enter로 목록을 이어 쓰거나 끝내는 동작을 브라우저의 입력 기록에 넣었다. 텍스트를 추가하거나 지운 뒤에도 서식과 일반 입력을 구분해 취소하고 다시 실행할 수 있다. 한글 조합 중에는 단축키 처리를 건너뛴다. Chromium에서 `execCommand('insertText')`를 사용한다. 이 API가 없는 환경에서는 기존 `setRangeText` 대체 경로로 입력할 수 있지만 서식 변경의 실행 취소는 보장하지 않는다.
- 본문 할 일을 저장하는 동안 `aria-disabled`로 대기 상태를 표시하고 중복 변경을 막는다. 체크박스를 탭 순서에 유지하고 저장 완료 시 초점을 이동시키지 않는다. 같은 항목에서 다시 Space를 누르거나 저장 중 Tab으로 다음 항목에 이동할 수 있다. 게스트, 보관, 게시된 댓글과 충돌 복구 중에는 편집을 차단한다.

격리된 로컬 Core와 SQLite에서 `npm ci --prefer-offline --no-fund --no-audit`, `npm run verify`(계약 22개, 타입 검사, 103/103), `npm run build`(동결 UX 1/1), 아래 헤드리스 Chromium 검사 8/8이 통과했다. 1366×820에서 일반 입력, 서식, 목록 이어쓰기·종료, 실행 취소와 재실행 뒤 자동 저장, 댓글 복구, 저장 중 연타와 초점 이동 및 충돌 응답 409를 확인했다. 390×844에서 같은 할 일의 두 번 전환과 댓글 서식 취소·재실행, 320×568에서 인용 취소·재실행을 확인했다. 모바일은 터치 에뮬레이션이며 한글 조합은 Chromium 입력 프로토콜과 합성 이벤트를 사용했다. Meta 조합은 Linux Chromium에서 검사했다. macOS·휴대전화 실기기와 실제 한글 입력기는 미검증이다.

```sh
PLANE_SHOTS=/tmp/aibo-ux-1218/qa/pl9 node --import tsx --test --test-concurrency=1 --test-name-pattern='Plane keyboard|Plane Markdown|keyboard creation|authenticated peer|drain outstanding|첫 댓글 저장' tests/acceptance/work/plane.test.mjs tests/acceptance/desktop/deep-links.test.mjs
```

§6 자체 판정은 ① O 에이전트 객체 생성 변경 없음, ② O 예시 프리셋 없음, ③ O 추가 단계 없음, ④ O 폐지된 UI 변경 없음, ⑤ O 원본 UX 전체 통과다. 실행 기록과 `task-pending-1366.png`, `markdown-mobile-390.png`, `markdown-comment-320.png`는 `/tmp/aibo-ux-1218/qa/pl9`에 있다.
