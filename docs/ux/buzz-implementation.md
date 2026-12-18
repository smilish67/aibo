# 채널 구현 및 검수 기록

2026-12-18 · `smilish67/aibo-ux-buzz` · 공유 마이그레이션 기준 `4d2ad895` 및 코디네이터 제공 `008_work_trash.sql`

채널은 기존 Aibo 로그인, 워크스페이스, 프로젝트, Core, 소켓을 사용한다. [Buzz 동작 검수표](research/buzz.md)와 [근거 목록](research/buzz-sources.md)의 번호로 범위를 기록했다. 비교 대상은 고정한 소스이며 Buzz 제품이나 외부 릴레이를 실행하지 않았다. 원본과의 동등성을 일괄 판정하지 않는다.

## 원본과 변경 내역

[block/buzz](https://github.com/block/buzz/tree/a4f78b5056330fb97883df6591cac2cc6e2c1dc3)는 제품 설명과 앱 경계를 확인하는 데 사용했다. 아래 코드는 [block/buzz-app](https://github.com/block/buzz-app/tree/2ecd784879b0f5cfadf6aef8688822404c5395dd) `2ecd784879b0f5cfadf6aef8688822404c5395dd`의 프로덕션 파일에서 발췌·수정한 부분이다. 작성자는 Block, Inc.와 Buzz 기여자다. 변경일은 모든 행에 대해 2026-12-18이다. 해당 파일에 별도 개인 저작자 머리말은 없었다.

Apache-2.0 [LICENSE](../../packages/work-ui/src/chat/buzz-app/LICENSE)와 [NOTICE.md](../../packages/work-ui/src/chat/buzz-app/NOTICE.md)는 원문 그대로이며 고정 트리와 Git blob 해시를 대조했다. NOTICE의 Astra 채널 배치 및 원형 출처 표기를 포함한다. 원본에 언급된 폰트, 상표, 배경, 인물 이미지, 에이전트 자산은 가져오지 않았다. 원본의 릴레이 세션, Tauri, 플러그인, 디자인 시스템 의존성은 포함하지 않았다. 기존 React, React DOM, lucide-react, Aibo 프로토콜과 Core의 Zod·Drizzle을 사용하며 추가 패키지는 없다.

로컬 경로는 `packages/work-ui/src/` 기준이다. 파일 머리말에도 원본별 영구 링크와 변경 내역이 있다.

| 로컬 파일 | 원본 파일 | 적용한 부분과 변경 |
|---|---|---|
| `channels.tsx` | [messages.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/notifications/messages.ts) | 알림 조건을 Core 사용자, 대화별 알림 수준과 현재 화면에 연결 |
| `feed.ts` | [ChannelTimeline.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ChannelTimeline.tsx) | 첫 미확인 위치, 최신으로 이동, 도착 집계를 시간 문자열과 DOM 스크롤에 적용 |
| `chat/timeline.tsx` | [message-grouping.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/message-grouping.ts), [JumpToLatestButton.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/JumpToLatestButton.tsx), [ReplySummary.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ReplySummary.tsx), [DeliveryNotice.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/DeliveryNotice.tsx), [delivery.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/delivery.ts) | 5분 묶음, 최신 글 버튼, 참여자 겹침 순서, 전송 실패 제어를 Aibo 행과 한국어에 맞춤 |
| `chat/preferences.ts` | [device-preference.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/device-preference.ts), [state.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/focus/state.ts) | 저장 실패 시 창 안에서 유지하는 설정과 집중 시간 만료를 계정별 JSON 저장소로 확장 |
| `chat/composer.tsx` | [MessageComposer.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageComposer.tsx), [useOutsideMentions.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/useOutsideMentions.tsx) | 입력 조합, 키 처리 순서, 전송 금지 조건, 충돌 선택과 초대 선택을 textarea와 Core API에 연결 |
| `chat/conversation.tsx` | [ChannelTimeline.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ChannelTimeline.tsx), [ThreadPanel.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ThreadPanel.tsx), [pins-panel.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/pins-panel.tsx) | 날짜·미확인 경계, 빈 상태 판정, 답글 대상, 채널 공유 및 고정 목록 상태를 대화 패널에 적용 |
| `chat/message.tsx` | [MessageActionBar.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageActionBar.tsx), [MessageReactions.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageReactions.tsx), [MessageRow.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageRow.tsx) | 반응 참여자 순서, 포커스 이동, 작업 메뉴, 요약 노출을 Aibo 권한과 작업에 연결 |
| `chat/attachments.tsx` | [ComposerAttachments.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerAttachments.tsx) | 파일 상태와 재시도·제거를 개별 multipart 요청과 로컬 미리보기에 연결 |
| `chat/transfers.ts` | [attachment-draft.ts](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/attachment-draft.ts) | 세션이 파일과 전송 작업을 소유하는 방식, 상태 구독과 완료 파일 인계를 계정·워크스페이스·참여 기간별 저장소에 적용 |
| `chat/sidebar.tsx` | [MoveToSubmenu.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/MoveToSubmenu.tsx), [ChannelReadMenuItem.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelReadMenuItem.tsx), [ChannelInventory.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelInventory.tsx), [SidebarCardResize.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/SidebarCardResize.tsx) | 즐겨찾기와 작업공간의 배타적 배치, 읽음 토글, 숨긴 DM 필터, 미확인까지 펼치기를 기기 설정으로 변경 |
| `chat/activity.tsx` | [InboxFilters.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxFilters.tsx), [InboxPage.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxPage.tsx) | 유형·발신자 필터와 반응 탭의 조건 초기화, 빈 상태를 서버 페이지에 연결 |
| `chat/style.css` | [Messages.module.css](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/Messages.module.css) | 최신으로 이동 효과, 미확인 경계, 답글 인용을 Aibo 범위와 컨테이너 쿼리에 적용 |

작업공간에서 시작하는 메뉴와 채널 폼, 표시 설정, 검색 단축키, 목록 탐색, 다운로드의 동작은 S02·S04·S05·S07, M06·M12, T01·T05·T06, N01·N05·N06, X01–X05와 비교했다. `chat/dialogs.tsx`, `chat/context.ts`, `chat/markdown.tsx`, `chat/forward.tsx`, `chat/recovery.ts`, `chat/surface.ts`, Core 라우트와 테스트는 Aibo에 맞춰 작성했다. 2차 검수 대응에서 새로 가져온 외부 소스나 의존성은 없다. 마크다운은 React 텍스트 노드와 HTTP(S) 링크로 렌더링한다. HTML 실행이나 원격 이미지 로드는 없다.

## 저장과 권한

- 공유 `005_conversations.sql`은 코디네이터가 제공했다. 채널의 `is_solo`, `archived_at`과 메시지의 `reply_to_id`, `shared_to_channel`을 사용한다. 기존 네 종류 대화와 다섯 종류 프로젝트 탭은 그대로다.
- 워크스페이스 경로 아래 `GET /channels`와 `GET /channels/:channelId`에 최근 글과 읽은 시각, 참여자 수, 보관·Solo·알림·쓰기 상태를 추가했다. `POST /channels`는 본인만 들어가는 프로젝트 비공개 채널에 `isSolo`를 허용한다. 개설자는 `PATCH /channels/:channelId`에서 `archived`를 전환한다. 보관 중 글·반응·이슈 전환·파일 추가를 거부하고 권한 회수는 허용한다.
- `POST /channels/:channelId/messages`에서 `replyToId`는 같은 채널·원글의 살아 있는 답글인지 확인한다. 채널에 공유하는 직접 답글은 `sharedToChannel`로 표시해 메시지 하나를 두 화면에서 조회한다. 멤버 초대는 개설자의 `inviteIds` 선택과 전송을 한 트랜잭션으로 처리한다. DM과 Solo의 참여자를 이 경로로 늘릴 수 없다.
- `POST /channels/:channelId/messages/:id/restore`는 삭제 후 30초 안에 현재 권한, 원글 생존 여부와 본인 작성 여부를 확인한다. 복원은 전송이나 위임을 다시 실행하지 않는다. 파일은 업로드 전과 저장 직전에 접근 권한을 확인하고 표시 시에도 기존 채널별 다운로드 권한 검사를 거친다.
- `GET /channel-activity`는 서버의 `visible` 조건을 메시지와 반응 양쪽에 적용한다. `projectId`, `channelId`, `sender`, `kind`, `unread`, `q`, `offset`으로 60건씩 조회한다. 대화 안의 부분 문자열 검색은 LIKE 이스케이프를 사용하고 기존 통합 검색은 FTS를 유지한다. 전송자 이름 기반 멘션은 동명이인을 구분하지 못한다.
- 초안, 답글 대상 ID, 준비된 파일 메타데이터, 표시·분류·집중·수동 미확인·구독 설정은 같은 출처의 기기 저장소에 사용자와 워크스페이스별로 분리한다. 초안은 채널과 원글 ID를 구분하며 비공개 대화는 참여 시각도 확인한다. 인증 정보로 보이는 문자열은 저장소에 쓰지 않고 현재 창의 메모리에서만 유지한다. 모든 비밀을 식별하는 보장은 없다. 전송 대기열은 아래의 탭별 복구 경로로 분리했다. 파일 바이트와 미완료 업로드는 새로고침 후 복구하지 않는다. 서버의 미사용 임시 파일 정리는 기존 정책을 따른다.
- 비공개 대화의 이슈·보드 제목은 기존 비공개 대체 문구를 쓴다. 전달은 본문 없이 `/?workspace=<workspaceId>&thread=<messageId>` 링크를 전송한다. 수신자의 접근 권한을 바꾸지 않는다. 데스크톱 URL 처리는 코디네이터의 별도 작업이다.

## 1차 독립 검수 후 변경

`ca60f416`을 대상으로 한 독립 검수의 실사용 항목 1·2·4·5를 수정했다. 재현 절차는 `/tmp/aibo-ux-1218/qa/review-b1/review.md`와 검수 클론의 관찰용 스크립트를 참고했다. Q1–Q9는 `tests/acceptance/work/buzz-recovery.test.mjs`의 실행 순서다. 셸의 공유 링크와 탭 복원, 별도 예약 테스트의 시각 의존성은 이 변경의 대상에서 제외했다.

| 검수 항목 | 변경 내용 | 확인 |
|---|---|---|
| 1. 가려진 작성란 | 컨테이너가 좁을 때 대화 목록을 열면 검색창에 초점을 둔다. 목록 뒤 대화와 전면 스레드 뒤 본문은 `inert`로 처리한다. 가려진 작성란은 전송·드롭·자동 읽음에서 빠진다. 목록의 Ctrl+L은 검색창을 가리키고 Esc는 검색어나 펼친 목록을 먼저 정리한 뒤 목록을 닫고 호출 버튼으로 돌아간다. | Q1에서 560×650, 1920 전환, 한글 입력 후 본문 전송 0건과 미확인 1건, 목록 닫은 뒤 자동 읽음을 확인했다. `drawer-560.png` |
| 2. 원고·첨부 유실 | 선택한 대화와 전송 상태를 현재 창의 계정·워크스페이스에 묶었다. 전송 중인 글, 실패한 글, 스레드 인용 및 첨부 ID를 보존한다. 상태를 바꿔도 새 초안을 덮어쓰지 않는다. 닫힌 스레드의 미전송 답글은 본문에서 열 수 있다. 같은 요청 ID로 재시도하며 HTTP 응답·소켓·기록 조회 중 어느 쪽이 먼저 와도 확인된 요청을 대기열에서 뺀다. | Q2–Q4에서 화면과 대화 전환, 답글, 이력 로딩 실패, 업로드 실패·복구, 저장 뒤 응답 유실, 기존 첨부 ID 재사용과 중복 없는 저장을 확인했다. `retry-560.png` |
| 2. 권한 경계 | 채널 조회의 `viewerId`, `viewerGuest`, `joinedAt`을 사용한다. 대화 목록을 새로 받은 뒤 접근할 수 없는 범위의 전송·초안과 업로드를 정리한다. 프로젝트 필터 밖의 대화는 유지한다. 메시지·파일·읽음 요청의 선택적 `X-Aibo-Viewer`와 `X-Aibo-Joined`는 인증 사용자와 기존 참여 기간이 일치할 때만 요청을 처리하도록 범위를 좁힌다. Core의 세션과 채널 권한 검사는 헤더 유무와 무관하게 적용한다. | Q7–Q9에서 탈퇴 처리·재초대, 다른 계정 로그인, 지연된 이전 요청의 403과 재초대 후 새 요청 성공, 작업공간이 다른 같은 이름의 대화 격리를 확인했다. |
| 4. 보관 대화의 멤버 제외 | 개설자의 멤버 제외 직후에만 30초짜리 일회성 실행 취소 값을 반환한다. Core가 같은 대화, 대상자, 현재 개설자와 워크스페이스 가입 여부를 확인한다. 보관을 유지하면서 이전 알림 설정과 읽음 위치를 복구한다. 보관 중 새 초대, 일반 가입과 글쓰기는 거부한다. | Q5·C에서 실제 실행 취소, 다른 대화·사용자·임의 값·중복 사용 거부 및 복구 뒤 글쓰기 금지를 확인했다. `archive-undo.png` |
| 5. 게스트 읽음 | `POST /channels/:channelId/read`에서 조회 권한을 확인하고 로그인한 사용자 자신의 커서만 기록한다. 화면에서 자동 처리와 대화 메뉴의 명시적 처리를 지원한다. | Q6·C에서 두 대화의 자동·수동 처리, 타인 커서 불변, 비공개 대화 접근 및 글·파일 쓰기 금지를 확인했다. `guest-read.png` |

1차 수정에서는 전송 대기열과 파일 객체를 현재 창의 메모리에서만 유지했다. 2차 수정에서 미전송 글의 복구 범위를 확대했다. 완료된 업로드의 식별자는 초안을 보존할 수 있을 때 초안에 포함된다. 멤버 복구 정보는 해당 Core 프로세스 메모리에만 30초 동안 남는다. 서버 재시작이나 별도 프로세스로 요청을 분산하는 구성에서는 해당 취소가 실패할 수 있다.

## 2차 독립 검수 후 변경

기준 커밋은 `b174bca1`이다. `/tmp/aibo-ux-1218/qa/review-b2/review.md`의 여섯 항목과 `review-p2/review.md`의 7번을 다뤘다. Q10–Q15는 `buzz-recovery.test.mjs` 뒤에 추가한 여섯 여정이다.

| 검수 항목 | 변경 내용 | 확인 |
|---|---|---|
| 1. 전달 대상과 메모 | 창을 열 때마다 받는 대화는 비어 있다. 프로젝트 이름·키와 공개 범위를 표시하고 같은 종류·이름이 겹치면 대화 ID 일부를 덧붙인다. 선택 전에는 편집과 전송을 막는다. 계정·로그인·워크스페이스·원본 대화 참여 기간·글·대상 참여 기간이 일치하는 메모만 복구하고 성공하면 지운다. | Q10은 이름이 같은 두 프로젝트의 비공개·공개 대상과 두 원글을 교차 선택했다. 원문을 읽을 수 없는 사용자의 수신함에 다른 대화의 메모가 없었다. Q14는 전달 창에서 대상 권한을 회수하고 재초대했다. `forward-scope-1366.png` |
| 2. 스레드 주소 | `ChannelsView`의 선택적 `onFocusChange`로 내부 선택·닫기·수동 대화 전환을 보고한다. 첫 조회나 화면 해제는 보고하지 않는다. 호스트가 같은 값을 되돌려도 링크를 다시 조회하지 않는다. 마지막 대화는 탭 안에서 현재 로그인과 참여 기간이 일치할 때만 재선택한다. 이슈 전환 방식은 유지했다. | B4에서 실제 답글 링크, 강제 재장착, Esc, 원글과 답글 선택, 닫기, 다른 대화 선택, 새로고침, 전송을 검사했다. 처음 링크의 답글 ID가 유지됐고 마지막 글은 새 대화에만 저장됐다. `linked-reply-390.png` |
| 3. 전달 응답 유실 | 원글과 대상, 정리한 메모가 같으면 같은 `client_msg_id`로 재시도한다. 응답이 불명확하면 재시도와 내용 변경의 차이를 설명한다. Core가 두 대화를 일정한 순서로 잠근 뒤 원본 접근·참여 기간·원글 생존과 대상 권한을 확인한다. 덧붙인 말은 에이전트 위임을 실행하지 않는다. | Q10은 Core의 200 응답을 브라우저에 전달하기 직전에 끊었다. 새로고침 후 재시도 응답의 ID가 기존 글과 같았고 대상에는 한 건만 남았다. C는 원본 권한 회수, 재초대 후 이전 요청, 원본과 대화 불일치 및 요청 ID 충돌을 검사했다. |
| 4. 실패한 전송 | 일반 초안과 분리한 암호화 대기열에서 본문, 원글·답글 대상, 공유 선택, 첨부 ID와 메타데이터, 전송 요청 ID를 복구한다. 자동 재전송은 없다. 이미 접수한 글은 서버 응답·소켓·이력으로 대조한다. | Q11은 오프라인 글과 첨부, 실패한 답글, 각 작성란의 새 초안을 함께 복구했다. 원래 요청 ID와 첨부 원본 바이트, 성공 뒤 저장 항목 0개를 확인했다. Q13–Q15는 재초대, 같은 계정 새 로그인, 이전 요청 403, 손상된 저장본과 민감한 문자열을 검사했다. `restore-reload.png` |
| 5·6. 키보드와 복사 | 행의 메뉴·수정·직접 복사 창을 Esc로 닫으면 원래 행으로 돌아간다. 복사 거부 때만 선택된 원문이나 링크와 키보드·터치 복사 방법을 표시한다. | Q12의 Shift+F10 → Esc → E → Esc → T, 복사 거부 후 선택 영역 및 정확한 본문·링크 검사. `copy-fallback.png` |
| Plane 검수 7. 우측 패널 | 모든 채널 대화상자의 위치와 최대 크기를 작업 영역과 보이는 화면의 교집합에 맞춰 갱신한다. 좁은 화면은 메뉴 안에서 스크롤한다. 자동완성도 현재 작성란 위 공간으로 제한한다. 답글 공유 체크박스 간격을 줄였다. | Q12는 1366×768에서 행 오른쪽 32px 안쪽을 우클릭하고 560·390·1366 순으로 열린 메뉴를 리사이즈했다. 1366에서 메뉴 오른쪽 1002px, 비서 패널 시작 1010px. Q1은 서랍에서 한글 입력과 숨은 본문 미변경을 확인한다. B4는 390×520 터치 메뉴에서 보드 추가 없이 동작했다. `menu-edge-1366.png`, `forward-560.png`, `menu-390.png` |

### 복구와 접근 권한의 경계

- Core는 인증된 대화 조회에 로그인 구분값과 복구용 키를 포함한다. 매 로그인마다 발급하는 기기 ID를 바탕으로 용도를 분리해 HMAC-SHA-256으로 도출한다. 복구용 키에는 계정·워크스페이스·게스트 여부·프로젝트·대화·비공개 참여 시각을 반영한다. 키와 쿠키는 대기열에 저장하지 않는다. 선택적 `X-Aibo-Login`은 이전 로그인에서 출발한 요청을 거부하기 위한 값이다. 메시지·읽음·첨부 요청은 기존 인증 및 권한 검사를 거친다.
- 같은 탭의 `sessionStorage`에 Web Crypto AES-GCM으로 암호화한 요청을 보관한다. 보관 위치의 식별자와 로그인 구분값은 암호문 밖에 있다. HTTP 요청에 앞서 기록하고 응답을 받기 전 새로고침한 글은 결과 미확인으로 돌린다. 확인·제거된 기록은 지우며 복구 시 24시간이 지난 기록은 버린다. 새 대화 목록을 받아 권한 변화를 확인할 때 해당 범위의 기록을 정리한다. 다른 프로젝트 필터 안의 목록으로는 접근 회수를 판단하지 않는다.
- 미제출 전달 메모는 해당 창의 메모리에만 남긴다. 인증 정보로 판단한 글이나 파일명, 저장소 차단·용량 초과 또는 Web Crypto 사용 불가 시에는 창에서만 유지된다고 표시한다. 아직 업로드 중이거나 업로드가 실패한 파일은 새로고침 후 다시 첨부해야 한다. 브라우저 종료, 저장소 초기화, 암호화가 끝나기 전 탭 종료, 같은 출처에서 실행되는 악성 스크립트로부터의 보호는 보장하지 않는다.
- 활동과 채널의 멘션 필터는 페이지를 자르기 전에 작성란과 동일한 이름 경계를 검사한다. C에서 전자우편, 더 긴 이름의 접두사, 특수문자가 포함된 이름을 SQLite와 PostgreSQL에서 확인했다. 같은 이름을 가진 사람의 구분은 기존 제약으로 남는다.

## 채널과 이슈 연결 및 휴지통

`apps/core/src/work/buzz-links.ts`와 `packages/work-ui/src/chat/issue-link.tsx`는 Aibo의 채널·이슈 권한과 수명 주기에 맞춰 작성했다. 추가로 가져온 외부 코드는 없다. 이번 변경은 코디네이터가 제공한 마이그레이션 008의 `issues.trash_id`를 사용한다. 마이그레이션과 계약 잠금 파일은 이 커밋에 포함하지 않는다.

- 이슈를 만들면 기존처럼 바로 상세를 연다. 이미 연결된 글에서는 생성 항목을 숨긴다. 서버는 같은 글에서 동시에 생성해도 하나만 만들고, 다시 요청하면 기존 이슈를 반환한다. 휴지통에 있으면 409로 거부한다.
- 본문 아래에 이슈 키와 실제 상태 이름·색을 표시한다. 키보드와 포인터로 누를 때 같은 채널의 같은 글이 여전히 같은 활성 이슈와 프로젝트를 가리키는지 확인한다. 일시적인 통신 실패에는 다시 확인 버튼을 제공한다.
- 휴지통에 있으면 버튼을 없애고 권한에 따라 프로젝트 휴지통에서 복원하거나 멤버에게 요청할 수 있다고 안내한다. 권한 밖이거나 보관된 프로젝트의 링크에는 대상 ID·키·상태·프로젝트 이름과 삭제 여부를 노출하지 않는다. 영구 삭제로 외래 키까지 사라진 과거 기록은 원래 이슈를 식별할 수 없다.
- Core는 메시지 목록에 연결이 있을 때만 한 번의 추가 쿼리로 요약을 읽는다. 워크스페이스와 비공개 채널 접근권, 프로젝트 일치를 확인한다. 프로젝트 미지정 채널은 같은 워크스페이스의 활성 프로젝트로 연결할 수 있다. `GET /api/workspaces/:workspaceId/channels/:channelId/issue-links?ids=…`는 해당 채널의 메시지 ID를 최대 100개 받는다. 조회와 생성 시 현재 로그인과 전달된 초대 정보를 대조한다.
- 대화당 한 구독이 `issue:changed`와 재연결 시 `ws:ready`를 처리한다. 같은 글의 본문과 스레드를 합쳐 30ms 내에 모인 요청을 60개씩 보낸다. 이전 응답이 뒤늦게 도착하면 무시한다. 창 너비에 따라 호스트의 좌우 패널이 교체되는 경우에도 대화 메뉴가 작업 영역 안에 남도록 상위 요소 위치 변화를 감지한다.

`tests/acceptance/work/buzz-links.test.mjs`의 L1은 실제 데스크톱 한 건에서 생성·상세 이동·재장착·새로고침·상태 변경·스레드·휴지통·소켓 재연결·복원과 삭제 알림이 빠진 직후의 클릭을 검사한다. L2는 12건을 처음 표시할 때 개별 요청이 없고 재연결 시 한 묶음으로 조회하는지 확인한다. L3는 통신 실패 재시도와 다른 프로젝트 참조 차단을 검사한다. Core 테스트 두 건은 비공개 채널, 멤버 제거, 동시 생성, 다른 워크스페이스·프로젝트 및 보관 상황을 포함한다. B4는 작은 화면에서 실제 소켓으로 상태를 받고 터치로 올바른 이슈를 여는지 확인한다. 대화를 그대로 둔 채 스레드 원문을 이슈로 만드는 검사에서 원문이 답글로도 표시되는 문제를 찾았다(`thread-before.log`). 원문과 답글 갱신을 분리한 뒤 원문에만 연결이 남는 것을 확인했다(`thread-after.log`).

Plane의 변경분이 이 브랜치에 없어 휴지통 이동과 복원만 격리된 테스트 DB에서 수행하고 기존 소켓 이벤트를 발행했다. 상태 변경은 실제 API로 수행했다. Plane의 삭제·실행 취소·휴지통 버튼과 연동한 여정은 통합 검수에 남는다. 관련 화면은 `issue-link-1366.png`, `issue-trash-560.png`, `issue-restored-1920.png`, `issue-compact-320.png`, `issue-compact-390.png`에 기록했다.

## 통합 데스크톱에서 확인한 스레드 동작

2026-12-18 · 기준 `7b1f9482` · `packages/work-ui/src/chat/{conversation.tsx,preferences.ts,style.css}`

고정한 Buzz App의 [안내 D10](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/docs/buzz-help.md#L130-L150), [임시 스레드 T01](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/InlineThreadSheet.tsx#L225-L260), [시트 크기](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerSheet.module.css#L35-L70), [종료 시 초점](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerSheet.tsx#L752-L757), [오른쪽으로 이동 T05](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelsPage.tsx#L2659-L2682), [설정 T06](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/app/AppearanceSettings.tsx#L576-L600)의 동작을 대조했다. 이번 수정은 Aibo의 기존 뷰와 설정 저장소에 구현했다. 추가로 가져온 코드·자산·의존성은 없다.

- 채널에서 답글을 열면 기본적으로 작성란을 덮는 시트가 내용에 맞춰 커진다. 업무 영역 폭이 710px 이하면 대화 영역 전체를 쓴다. 시트 뒤 채널은 비활성 상태로 두고, 오른쪽으로 옮길 때 같은 답글 작성란과 인용 대상을 유지하고 초점을 돌려준다. 배치 설정을 바꿔도 현재 스레드는 그대로다. 기존 설정에 저장된 오른쪽·본문·대화 위 값을 모두 존중한다. 예전 저장본에 기록된 오른쪽 기본값과 명시적 선택을 구분할 방법이 없어 둘 다 유지한다.
- 모든 진입에 시트를 일괄 적용하면 보드 참조에서 원문을 이슈로 만드는 T2.2, 스포트라이트 뒤 원문을 보드에 추가하는 T3.2, 새로고침 뒤 본문과 답글을 각각 재시도하는 Q11이 가려진 본문에서 막혔다. 따라서 저장된 배치가 없고 업무 영역 폭이 920px를 넘을 때 셸에서 전달한 링크와 복원한 주소는 기존 오른쪽 분할로 연다. 내부 답글과 구분하며 아마데우스 영역을 침범하지 않는다. 원본의 다중 스레드 탭과 탭 순서 복원은 지원하지 않는다.
- `buzz-recovery.test.mjs`에서 Playwright 시계를 멈추고 Esc → 행 초점 → Shift → 32ms 진행 → F10 순으로 기존 메뉴 누락을 재현했다. 이제 React가 스레드를 제거하고 본문을 활성화할 때 다른 곳에 초점이 없으면 작성란으로 복귀한다. 뒤늦게 초점을 옮기는 프레임 콜백은 없다. 닫기 버튼 직후 검색창 클릭, 초안 보존, 가려진 본문의 Ctrl+Enter 전송 차단도 확인했다.
- 같은 테스트에서 문서 작성 → 캔버스 → 페이지 → 채널 글 → 이슈 → 원문으로 이동했다. BlockSuite 0.22.4의 `@blocksuite/affine-inline-reference/dist/reference-node/reference-popup/reference-popup.js`가 등록한 전역 `input`의 `flex: 1` 때문에 1440×920에서 공유 체크박스의 실제 상자가 493×13px까지 늘어났다. Buzz의 선택 입력을 고정하고 14×14px와 글자 간격 6px를 확인했다. 320×650에서도 한 줄의 빠른 반응 6개, 반응 검색과 키보드 선택, 작성란 이모지 삽입 및 공유 선택 유지를 확인했다.
- 근거는 `/tmp/aibo-ux-1218/qa/bz8`의 `before-focus.log`, `sheet-regressions.log`, `metrics-before.log`, `metrics-after.log`, `document-return-1440.png`, `document-thread-320.png`, `document-emoji-320.png`, `thread-1920.png`, `split-1920.png`에 있다. 임시 계정과 SQLite Core, 헤드리스 Chromium을 사용했다. 좁은 데스크톱과 공용 뷰의 터치 모사는 모바일 실기 검증과 구분한다. Windows 패키지와 Buzz 원본 앱은 실행하지 않았다.
- `buzz*.test.mjs`, `work.test.mjs`, 데스크톱 `deep-links.test.mjs`를 함께 실행한 프로세스가 31건 통과 후 종료돼 나머지 7건과 12건을 나눠 실행했다. 50건 모두 통과했다. 별도 재실행에서 T3.2 스포트라이트와 키보드·문서 경로 3건도 통과했다. 로그는 각각 `acceptance.log`, `recovery-end.log`, `buzz-work.log`, `recheck.log`다.

## 항목별 범위

검증 열의 B1–B7은 `tests/acceptance/work/buzz.test.mjs`에 선언한 일곱 여정 순서다. W는 기존 `npm run test:work`, C는 `apps/core/test/buzz.test.ts`와 기존 Core 업무 테스트, R은 `WORK_BROWSER=1`의 공용 뷰 테스트, D는 데스크톱 T3.1–T3.3 중 채널 관련 두 사례다. ‘코드’는 구현 경로만 확인했다는 뜻이다.

| ID | 구현과 차이 | 검증 |
|---|---|---|
| BZ-01 | 채널·DM·그룹 DM·Solo를 구분한다. Solo의 수신자는 프로젝트의 아마데우스 한 명이다. | B5·B6·C |
| BZ-02 | 조회가 끝나고 더 읽을 기록이 없을 때 채널 시작 정보와 첫 글 안내를 표시한다. 쓰기 불가 시 작성 안내를 뺀다. | B1·B5 |
| BZ-03 | 같은 날·작성자·채널에서 5분 이내 일반 글을 묶고 시각은 호버와 포커스로 확인한다. | B1, 날짜 경계는 코드 |
| BZ-04 | 입장 시 읽음 기준을 고정한다. 읽은 기록이 없는 잘린 첫 페이지에서는 경계를 추정하지 않는다. | B3·W·C |
| BZ-05 | 위를 읽는 중 받은 새 글 수를 표시하고 최신 글 이동 시 초기화한다. 역방향 페이지 추가 시 보던 글을 유지한다. | B3·W |
| BZ-06 | Mod+L로 스레드 우선 작성란에 복귀한다. 터미널과 열린 대화상자는 제외하며 좁은 목록이 열리면 검색창을 가리킨다. | B1·Q1 |
| BZ-07 | Enter 전송, Shift+Enter 줄바꿈, 목록 이어 쓰기, Mod+Enter 및 전송 설정을 지원한다. | B1·B5·W |
| BZ-08 | 한글 조합, 키 코드 229, 반복 전송을 차단한다. | W, 반복은 코드 |
| BZ-09 | 공백·업로드 중에는 전송하지 않는다. 파일만 보내면 파일명을 본문으로 사용한다. | B2, 파일 단독은 코드 |
| BZ-10 | 미가입자와 기록 공개를 알린다. 개설자가 선택할 때만 전송과 함께 초대한다. | B6·C |
| BZ-11 | 아마데우스를 명시적으로 위임한다. 개인 에이전트 소유권·자동 가입·가입 취소 모델은 없다. | W·D |
| BZ-12 | DM에서 다른 사람은 초대하지 않는다. 아마데우스는 보내기 전에 선택하며 DM 이력 접근 권한을 추가하지 않는다. | B6·C |
| BZ-13 | 선택·드롭·이미지 붙여넣기, 파일별 상태·제거·재시도와 이미지 확대를 제공한다. 8개, 개별 32 MiB 한도다. | B2·Q2·Q4·C, 붙여넣기는 코드 |
| BZ-14 | 호버·포커스·보조 클릭·터치 메뉴에서 답글, 반응, 링크, 전달, 이슈·보드·위임에 접근한다. | B1·B2·B4·Q10·Q12·Q14·L1–L3·C·W, 외부 링크 열기는 미검증 |
| BZ-15 | 참여자별 반응 합산·내 반응 토글, 호버·포커스 이름을 제공한다. | W·C, 이름 표시는 코드 |
| BZ-16 | 빈 작성란 ↑, 행 이동, R, T 또는 →, U, E와 메뉴·수정 취소 후 행 복귀를 지원한다. | B1·B6·Q12 |
| BZ-17 | 동일 브라우저 창 사이의 초안 충돌은 불러오기나 유지 전까지 전송을 차단한다. 기기 간 동기화는 없다. | B4·Q7–Q9·Q11·Q13 |
| BZ-18 | 채널에서는 대화 위에 열고 답글 작성란에 초점을 둔다. 설정이 없는 넓은 화면의 셸 링크는 오른쪽 분할로 연다. 링크의 정확한 답글을 선택하고 수동 이동을 호스트에 알린다. | B1·B4·W |
| BZ-19 | 최근 참여자, 답글 수, 미확인, 첫 답글 초안, 실제 위임 요청 중 대기를 표시한다. 외부 에이전트별 상태는 없다. | B1·C, 대기는 코드 |
| BZ-20 | 지정 답글의 상대·발췌·취소를 표시하고 사라진 대상에는 전송할 수 없다. | B1·Q3·C |
| BZ-21 | 채널의 직접 답글만 양쪽에 공유한다. 대상 지정 또는 초안 제거 때 공유 선택을 해제한다. | B1·C |
| BZ-22 | 배치 변경 시 같은 작성란, 대상과 초안을 유지하고 답글에 초점을 둔다. | B1 |
| BZ-23 | 대화 위·본문·오른쪽 위치를 새 스레드에 적용한다. 프로젝트 탭은 생성하지 않는다. | B1에서 설정 변경과 새로고침 후 오른쪽 배치 확인 |
| BZ-24 | 활동 페이지 밖에 있는 첫 미확인 답글도 Core에서 찾아 그 위치에 경계를 고정한다. 중간 기록이 비면 별도로 불러온다. 채널 단위 읽음 커서를 사용하므로 스레드별 읽음 상태는 따로 보존하지 않는다. | B7·C |
| BZ-25 | 기기별 구독 해제 시 스레드 필터와 일반 답글 알림에서 제외한다. 메뉴에서 다시 구독할 수 있다. | B7, 알림 억제는 코드 |
| BZ-26 | 끌기와 대화 설정에서 즐겨찾기·작업공간 중 한 곳으로 옮기고 분류를 해제한다. | B3·B5 |
| BZ-27 | 하단을 끌거나 화살표로 조절하고 가려진 미확인 대화까지 펼친다. | B6 |
| BZ-28 | 전체 목록을 유지하고 Esc 또는 목록으로 버튼으로 돌아간다. 좁은 화면에서는 선택 후 서랍을 닫는다. | B6·B4·Q1 |
| BZ-29 | 이름·최신순, 미확인 우선·전용, 활동 기간과 필터 밖 전체 목록을 제공한다. | B6, 기간은 코드 |
| BZ-30 | 수동 미확인과 서버 읽음 처리를 구분한다. 수동 표시는 이 기기에 남는다. 게스트의 읽음은 서버에 반영한다. | B6·W·Q6·C |
| BZ-31 | 데스크톱 Mod+K는 통합 검색, Mod+T는 대화 전체, Mod+F는 현재 대화다. 사람·아마데우스를 구분하며 별도 워크플로 작성자는 없다. | W·B2·C |
| BZ-32 | 전체·스레드·멘션·DM·반응과 발신자·미확인을 조합한다. 반응은 내 글에 달린 항목이다. | B3·C |
| BZ-33 | 조회 실패·재시도, 모두 읽음, 필터에 맞는 결과 없음을 구분한다. | B3, 실패는 코드 |
| BZ-34 | 참여 중인 대화의 직접 멘션은 음소거를 통과한다. 열람 중 알림은 설정으로 조절한다. | B3 |
| BZ-35 | 채널 화면을 연 동안 현재 범위 안의 앱 알림은 해당 글·답글로 이동한다. 다른 커뮤니티의 OS 알림은 지원하지 않는다. | B3, 알림 클릭은 코드 |
| BZ-36 | 조밀하게 표시하면 폭 선택을 숨긴다. 기본 모드에서 넓게·좁게를 선택한다. | B5 |
| BZ-37 | 자동 목록, 도구, 서식 단축키를 끌 수 있다. 켠 상태도 마크다운 원문과 선택 미리보기 방식이다. | B2·B5 |
| BZ-38 | 집중 시간과 종료 시각, 조기 종료를 지원한다. 사이드바에는 Solo를 남기며 플러그인 영역은 없다. | B3, 자동 만료는 코드 |
| BZ-39 | 집중 중 일반 대화 알림을 보류해 재생하지 않는다. 대화 검색은 유지한다. | B3, 알림 억제는 코드 |
| BZ-40 | 공개 참여, 비공개 초대, 개설자 정보 수정·보관·복구를 제공한다. 공개 미가입자도 기존 Aibo 권한으로 글을 쓸 수 있다. | B5·B6·Q5·C |
| BZ-41 | DM의 읽은 대화 숨김과 새 글 재노출을 기기 설정으로 제공한다. 상대 계정 보관 상태는 Core에 없다. | 코드 |
| BZ-42 | 고정 목록·검색·해제, 빈 상태·재시도를 제공한다. Solo에서는 메뉴와 서버 고정을 막는다. | B2·B5·C |
| BZ-43 | 권한 확인 후 브라우저 다운로드와 이미지 확대를 제공한다. OS 저장본 추적·폴더 열기·재실행은 없다. | B2·C |
| BZ-44 | 동일 요청 ID 재전송, 실패·결과 미확인 구분, 오래되거나 거부된 요청의 재시도 제한을 적용한다. 미확인 글 제거는 영향 안내 후 인라인에서 선택한다. | Q2–Q4·Q7–Q15·R·C, 24시간 경과는 코드 |
| BZ-45 | 사이드바에 미확인 대화 수를 표시한다. macOS Dock과 연결 상태별 OS 배지는 범위 밖이다. | B3, OS 미검증 |

## 초기 채널 브랜치 실행 결과와 재현

2026-12-18에 임시 프로필·사용자·저장소와 루프백 Core를 사용했다. 브라우저는 Playwright의 헤드리스 Chromium이다. 아래 집계에는 같은 Core 사례를 다른 DB에서 반복한 결과가 포함된다.

| 명령 또는 대상 | 결과 | 로컬 로그 |
|---|---|---|
| `npm ci`, `npm run build -w @aibo/desktop` | 설치와 빌드 성공. Vite의 큰 청크 경고가 있다. | `ci.log`, `build.log` |
| `npm run verify` | 계약 19개, 타입 검사, 93/93 통과 | `verify.log` |
| `npm run test:work` | §9 T2.2 네 사례와 T2.1 한 사례, 5/5 통과. 생성·상태·필터·댓글 10.4·10.1·4.9·9.0ms | `work.log` |
| `BUZZ_SHOTS=$qa node --import tsx --test --test-concurrency=1 tests/acceptance/work/buzz*.test.mjs` | B1–B7, Q1–Q15, L1–L3 합계 25/25 통과. `buzz-compact.mjs`는 B4가 번들로 실행한다. | `buzz.log` |
| `WORK_BROWSER=1 WORK_SHOTS=$qa node --import tsx --test apps/core/test/work.test.ts` | SQLite 업무 네 사례와 공용 React 화면 5/5 통과 | `compact.log` |
| `node --import tsx --test tests/acceptance/desktop/desktop.test.mjs` | T3.1–T3.3 전체 7/7 통과. 채널 위임과 프로젝트 격리 두 사례를 포함한다. | `desktop.log` |
| `node --import tsx --test --test-concurrency=1 apps/core/test/buzz.test.ts apps/core/test/work.test.ts` | `WORK_TEST_DATABASE_URL`에 일회용 PostgreSQL 17을 지정해 14/14 통과. 종료 후 인스턴스를 제거했다. | `postgres.log` |

이번 브라우저 첫 전체 실행에서는 재연결 직후 상태를 받기 전에 삭제를 모사한 시험과 화면 확장 직후 메뉴 위치 검사가 실패했다(`buzz-first.log`). 재연결 조회 응답을 먼저 검증하도록 시험을 고치고, 호스트 패널 배치 변경 시 메뉴 위치를 갱신했다. 수정 후 두 검사를 각각 세 번 반복해 통과했다(`resize-1.log`–`resize-3.log`). 작은 화면의 기존 임시 HTML에서는 브라우저가 로컬 소켓을 차단했다(`compact-check3.log`). 현재 B4는 실제 Core가 내려준 HTML에서 해당 테스트 탭의 진입 스크립트와 스타일만 공용 채널 뷰로 바꾸고 소켓 연결과 상태 갱신을 확인한다.

증거 디렉터리 `qa`는 `/tmp/aibo-ux-1218/qa/buzz-r4`다. 데스크톱 빌드의 빈 대화는 `empty-1920.png`, 한 건은 `single-1920.png`와 `single-1366.png`, 스레드는 `thread-1920.png`다. 한 건일 때 본문 글자 크기가 15px 이상이고 글과 작성란 사이가 60px 미만인지 자동 확인한다. 키보드로 작성란과 메시지를 이동해 반응·스레드·전송을 실행하고, 마우스로 메뉴·끌기·업로드·복구를 검증했다. B7은 대상 지정 답글 61개로 활동 60개와 이력 40개의 페이지 경계를 모두 넘긴다.

`single-390.png`, `thread-390.png`, `long-320.png`는 공용 채널 뷰의 작은 화면이다. 이 브랜치에는 실행 가능한 모바일 셸이 없어 `buzz-compact.mjs`가 같은 인증과 실제 Core·소켓을 사용해 `compact` 모드로 뷰를 장착한다. 링크와 재장착 검사는 이 테스트 호스트에서 브라우저 주소와 호스트 콜백을 연결했다. 390×844 터치와 IME 조합은 브라우저에서 모사했고 320×650에서 긴 한글의 가로 넘침을 확인했다. 파일 드롭과 일부 실패는 합성 이벤트와 요청 차단을 사용했다. 실제 모바일 앱, OS 입력기·다운로드 관리·알림, 외부 에이전트 실행, 다른 기기 동기화와 수신 링크의 데스크톱 최초 진입은 검증하지 않았다.

## UX 규칙 §6 자체 점검

`7b1f9482`에 이번 변경을 적용한 트리에서 담당 영역을 점검했다. `npm run verify`에서 고정 계약 22개 파일과 타입 검사, 테스트 103개가 통과했다. 독립 통합 검수는 별도로 남는다.

| 항목 | 판정 | 근거 |
|---|---|---|
| 1. 에이전트 생성 객체 | O | 산출물·세션 앵커·규칙 수동 생성 UI를 추가하지 않았다. B1에서 버튼 부재를 검사한다. |
| 2. 예시 하드코딩 | O | 채널과 사용자는 세션의 Core 데이터다. 예시 대화와 글은 격리된 테스트에서만 만든다. |
| 3. 불필요한 단계 | O | 가역적 삭제·보관·멤버 제거는 실행 취소를 제공한다. 초대는 공개 범위를 안내하며 결과 미확인 전송 제거는 BZ-44의 인라인 선택을 사용한다. |
| 4. 폐지된 UI | O | 새 탭·실행 스트립·카드 체크박스를 추가하지 않았다. B4에서 작은 화면에 보드 추가·편집 버튼이 없는지 검사한다. |
| 5. 공용 Playwright 전체 | O | `npm run test:ux`에서 규칙과 `tests/e2e/ux-rules.spec.ts`의 고정 해시를 확인하고 원본 데스크톱·모바일 검사를 통과했다. |
