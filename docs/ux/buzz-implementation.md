# 채널 구현 및 검수 기록

2026-12-18 · `smilish67/aibo-ux-buzz` · 공유 마이그레이션 기준 `4d2ad895`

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
| `chat/sidebar.tsx` | [MoveToSubmenu.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/MoveToSubmenu.tsx), [ChannelReadMenuItem.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelReadMenuItem.tsx), [ChannelInventory.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelInventory.tsx), [SidebarCardResize.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/SidebarCardResize.tsx) | 즐겨찾기와 작업공간의 배타적 배치, 읽음 토글, 숨긴 DM 필터, 미확인까지 펼치기를 기기 설정으로 변경 |
| `chat/activity.tsx` | [InboxFilters.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxFilters.tsx), [InboxPage.tsx](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/inbox/InboxPage.tsx) | 유형·발신자 필터와 반응 탭의 조건 초기화, 빈 상태를 서버 페이지에 연결 |
| `chat/style.css` | [Messages.module.css](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/Messages.module.css) | 최신으로 이동 효과, 미확인 경계, 답글 인용을 Aibo 범위와 컨테이너 쿼리에 적용 |

작업공간에서 시작하는 메뉴와 채널 폼, 표시 설정, 검색 단축키, 목록 탐색, 다운로드의 동작은 S02·S04·S05·S07, M06·M12, T01·T05·T06, N01·N05·N06, X01–X05와 비교했다. `chat/dialogs.tsx`, `chat/context.ts`, `chat/markdown.tsx`, Core 라우트와 테스트는 Aibo에 맞춰 작성했다. 마크다운은 React 텍스트 노드와 HTTP(S) 링크로 렌더링한다. HTML 실행이나 원격 이미지 로드는 없다.

## 저장과 권한

- 공유 `005_conversations.sql`은 코디네이터가 제공했다. 채널의 `is_solo`, `archived_at`과 메시지의 `reply_to_id`, `shared_to_channel`을 사용한다. 기존 네 종류 대화와 다섯 종류 프로젝트 탭은 그대로다.
- 워크스페이스 경로 아래 `GET /channels`와 `GET /channels/:channelId`에 최근 글과 읽은 시각, 참여자 수, 보관·Solo·알림·쓰기 상태를 추가했다. `POST /channels`는 본인만 들어가는 프로젝트 비공개 채널에 `isSolo`를 허용한다. 개설자는 `PATCH /channels/:channelId`에서 `archived`를 전환한다. 보관 중 글·반응·이슈 전환·파일 추가를 거부하고 권한 회수는 허용한다.
- `POST /channels/:channelId/messages`에서 `replyToId`는 같은 채널·원글의 살아 있는 답글인지 확인한다. 채널에 공유하는 직접 답글은 `sharedToChannel`로 표시해 메시지 하나를 두 화면에서 조회한다. 멤버 초대는 개설자의 `inviteIds` 선택과 전송을 한 트랜잭션으로 처리한다. DM과 Solo의 참여자를 이 경로로 늘릴 수 없다.
- `POST /channels/:channelId/messages/:id/restore`는 삭제 후 30초 안에 현재 권한, 원글 생존 여부와 본인 작성 여부를 확인한다. 복원은 전송이나 위임을 다시 실행하지 않는다. 파일은 업로드 전과 저장 직전에 접근 권한을 확인하고 표시 시에도 기존 채널별 다운로드 권한 검사를 거친다.
- `GET /channel-activity`는 서버의 `visible` 조건을 메시지와 반응 양쪽에 적용한다. `projectId`, `channelId`, `sender`, `kind`, `unread`, `q`, `offset`으로 60건씩 조회한다. 대화 안의 부분 문자열 검색은 LIKE 이스케이프를 사용하고 기존 통합 검색은 FTS를 유지한다. 전송자 이름 기반 멘션은 동명이인을 구분하지 못한다.
- 초안, 답글 대상 ID, 준비된 파일 메타데이터, 표시·분류·집중·수동 미확인·구독 설정은 같은 출처의 기기 저장소에 사용자와 워크스페이스별로 분리한다. 초안은 채널과 원글 ID도 구분한다. 인증 정보로 보이는 문자열은 저장소에 쓰지 않고 현재 창의 메모리에서만 유지한다. 모든 비밀을 식별하는 보장은 없다. 파일 바이트, 업로드 실패 항목, 전송 대기열은 브라우저 재시작 후 복구하지 않는다. 서버의 미사용 임시 파일 정리는 기존 정책을 따른다.
- 비공개 대화의 이슈·보드 제목은 기존 비공개 대체 문구를 쓴다. 전달은 본문 없이 `/?workspace=<workspaceId>&thread=<messageId>` 링크를 전송한다. 수신자의 접근 권한을 바꾸지 않는다. 데스크톱 URL 처리는 코디네이터의 별도 작업이다.

## 항목별 범위

검증 열의 B1–B7은 `tests/acceptance/work/buzz.test.mjs`에 선언한 일곱 여정 순서다. W는 기존 `npm run test:work`, C는 `apps/core/test/buzz.test.ts`와 기존 Core 업무 테스트, R은 `WORK_BROWSER=1`의 공용 뷰 테스트, D는 데스크톱 T3.2 두 사례다. ‘코드’는 구현 경로만 확인했다는 뜻이다.

| ID | 구현과 차이 | 검증 |
|---|---|---|
| BZ-01 | 채널·DM·그룹 DM·Solo를 구분한다. Solo의 수신자는 프로젝트의 아마데우스 한 명이다. | B5·B6·C |
| BZ-02 | 조회가 끝나고 더 읽을 기록이 없을 때 채널 시작 정보와 첫 글 안내를 표시한다. 쓰기 불가 시 작성 안내를 뺀다. | B1·B5 |
| BZ-03 | 같은 날·작성자·채널에서 5분 이내 일반 글을 묶고 시각은 호버와 포커스로 확인한다. | B1, 날짜 경계는 코드 |
| BZ-04 | 입장 시 읽음 기준을 고정한다. 읽은 기록이 없는 잘린 첫 페이지에서는 경계를 추정하지 않는다. | B3·W·C |
| BZ-05 | 위를 읽는 중 받은 새 글 수를 표시하고 최신 글 이동 시 초기화한다. 역방향 페이지 추가 시 보던 글을 유지한다. | B3·W |
| BZ-06 | Mod+L로 스레드 우선 작성란에 복귀한다. 터미널과 열린 대화상자는 제외한다. | B1 |
| BZ-07 | Enter 전송, Shift+Enter 줄바꿈, 목록 이어 쓰기, Mod+Enter 및 전송 설정을 지원한다. | B1·B5·W |
| BZ-08 | 한글 조합, 키 코드 229, 반복 전송을 차단한다. | W, 반복은 코드 |
| BZ-09 | 공백·업로드 중에는 전송하지 않는다. 파일만 보내면 파일명을 본문으로 사용한다. | B2, 파일 단독은 코드 |
| BZ-10 | 미가입자와 기록 공개를 알린다. 개설자가 선택할 때만 전송과 함께 초대한다. | B6·C |
| BZ-11 | 아마데우스를 명시적으로 위임한다. 개인 에이전트 소유권·자동 가입·가입 취소 모델은 없다. | W·D |
| BZ-12 | DM에서 다른 사람은 초대하지 않는다. 아마데우스는 보내기 전에 선택하며 DM 이력 접근 권한을 추가하지 않는다. | B6·C |
| BZ-13 | 선택·드롭·이미지 붙여넣기, 파일별 상태·제거·재시도와 이미지 확대를 제공한다. 8개, 개별 32 MiB 한도다. | B2·C, 붙여넣기는 코드 |
| BZ-14 | 호버·포커스·보조 클릭·터치 메뉴에서 답글, 반응, 링크, 전달, 이슈·보드·위임에 접근한다. | B1·B2·B4·W, 외부 링크 열기는 미검증 |
| BZ-15 | 참여자별 반응 합산·내 반응 토글, 호버·포커스 이름을 제공한다. | W·C, 이름 표시는 코드 |
| BZ-16 | 빈 작성란 ↑, 행 이동, R, T 또는 →, U, E를 지원한다. | B1·B6 |
| BZ-17 | 동일 브라우저 창 사이의 초안 충돌은 불러오기나 유지 전까지 전송을 차단한다. 기기 간 동기화는 없다. | B4 |
| BZ-18 | 지정한 오른쪽 패널을 기본으로 열며 초점을 이동한다. 원본 기본값인 대화 위 배치는 선택 가능하다. | B1·W |
| BZ-19 | 최근 참여자, 답글 수, 미확인, 첫 답글 초안, 실제 위임 요청 중 대기를 표시한다. 외부 에이전트별 상태는 없다. | B1·C, 대기는 코드 |
| BZ-20 | 지정 답글의 상대·발췌·취소를 표시하고 사라진 대상에는 전송할 수 없다. | B1·C |
| BZ-21 | 채널의 직접 답글만 양쪽에 공유한다. 대상 지정 또는 초안 제거 때 공유 선택을 해제한다. | B1·C |
| BZ-22 | 배치 변경 시 같은 작성란, 대상과 초안을 유지한다. | B1 |
| BZ-23 | 대화 위·본문·오른쪽 위치를 새 스레드에 적용한다. 프로젝트 탭은 생성하지 않는다. | B1, 기본 설정 변경은 코드 |
| BZ-24 | 활동 페이지 밖에 있는 첫 미확인 답글도 Core에서 찾아 그 위치에 경계를 고정한다. 중간 기록이 비면 별도로 불러온다. 채널 단위 읽음 커서를 사용하므로 스레드별 읽음 상태는 따로 보존하지 않는다. | B7·C |
| BZ-25 | 기기별 구독 해제 시 스레드 필터와 일반 답글 알림에서 제외한다. 메뉴에서 다시 구독할 수 있다. | B7, 알림 억제는 코드 |
| BZ-26 | 끌기와 대화 설정에서 즐겨찾기·작업공간 중 한 곳으로 옮기고 분류를 해제한다. | B3·B5 |
| BZ-27 | 하단을 끌거나 화살표로 조절하고 가려진 미확인 대화까지 펼친다. | B6 |
| BZ-28 | 전체 목록을 유지하고 Esc 또는 목록으로 버튼으로 돌아간다. 좁은 화면에서는 선택 후 서랍을 닫는다. | B6·B4 |
| BZ-29 | 이름·최신순, 미확인 우선·전용, 활동 기간과 필터 밖 전체 목록을 제공한다. | B6, 기간은 코드 |
| BZ-30 | 수동 미확인과 서버 읽음 처리를 구분한다. 수동 표시는 이 기기에 남는다. | B6·W |
| BZ-31 | 데스크톱 Mod+K는 통합 검색, Mod+T는 대화 전체, Mod+F는 현재 대화다. 사람·아마데우스를 구분하며 별도 워크플로 작성자는 없다. | W·B2·C |
| BZ-32 | 전체·스레드·멘션·DM·반응과 발신자·미확인을 조합한다. 반응은 내 글에 달린 항목이다. | B3·C |
| BZ-33 | 조회 실패·재시도, 모두 읽음, 필터에 맞는 결과 없음을 구분한다. | B3, 실패는 코드 |
| BZ-34 | 참여 중인 대화의 직접 멘션은 음소거를 통과한다. 열람 중 알림은 설정으로 조절한다. | B3 |
| BZ-35 | 채널 화면을 연 동안 현재 범위 안의 앱 알림은 해당 글·답글로 이동한다. 다른 커뮤니티의 OS 알림은 지원하지 않는다. | B3, 알림 클릭은 코드 |
| BZ-36 | 조밀하게 표시하면 폭 선택을 숨긴다. 기본 모드에서 넓게·좁게를 선택한다. | B5 |
| BZ-37 | 자동 목록, 도구, 서식 단축키를 끌 수 있다. 켠 상태도 마크다운 원문과 선택 미리보기 방식이다. | B2·B5 |
| BZ-38 | 집중 시간과 종료 시각, 조기 종료를 지원한다. 사이드바에는 Solo를 남기며 플러그인 영역은 없다. | B3, 자동 만료는 코드 |
| BZ-39 | 집중 중 일반 대화 알림을 보류해 재생하지 않는다. 대화 검색은 유지한다. | B3, 알림 억제는 코드 |
| BZ-40 | 공개 참여, 비공개 초대, 개설자 정보 수정·보관·복구를 제공한다. 공개 미가입자도 기존 Aibo 권한으로 글을 쓸 수 있다. | B5·B6·C |
| BZ-41 | DM의 읽은 대화 숨김과 새 글 재노출을 기기 설정으로 제공한다. 상대 계정 보관 상태는 Core에 없다. | 코드 |
| BZ-42 | 고정 목록·검색·해제, 빈 상태·재시도를 제공한다. Solo에서는 메뉴와 서버 고정을 막는다. | B2·B5·C |
| BZ-43 | 권한 확인 후 브라우저 다운로드와 이미지 확대를 제공한다. OS 저장본 추적·폴더 열기·재실행은 없다. | B2·C |
| BZ-44 | 동일 요청 ID 재전송, 실패·결과 미확인 구분, 오래되거나 거부된 요청의 재시도 제한을 적용한다. 미확인 글 제거는 영향 안내 후 인라인에서 선택한다. | R·C, 24시간 경과는 코드 |
| BZ-45 | 사이드바에 미확인 대화 수를 표시한다. macOS Dock과 연결 상태별 OS 배지는 범위 밖이다. | B3, OS 미검증 |

## 실행 결과와 재현

2026-12-18에 임시 프로필·사용자·저장소와 루프백 Core를 사용했다. 브라우저는 Playwright의 헤드리스 Chromium이다. 아래 집계에는 같은 Core 사례를 다른 DB에서 반복한 결과가 포함된다.

| 명령 또는 대상 | 결과 | 로컬 로그 |
|---|---|---|
| `npm ci`, `npm run build -w @aibo/desktop` | 설치와 빌드 성공. Vite의 큰 청크 경고가 있다. | `ci.log`, `build.log` |
| `npm run verify` | 계약 18개, 타입 검사, 87/87 통과 | `verify.log` |
| `npm run test:work` | §9 T2.2 네 사례와 T2.1 한 사례, 5/5 통과 | `work.log` |
| `BUZZ_SHOTS=$qa node --import tsx --test tests/acceptance/work/buzz.test.mjs` | B1–B7 7/7 통과 | `buzz.log` |
| `WORK_BROWSER=1 WORK_SHOTS=$qa node --import tsx --test apps/core/test/work.test.ts` | SQLite 업무 네 사례와 공용 React 화면 5/5 통과 | `compact.log` |
| `node --import tsx --test --test-name-pattern='@아마데우스\|cross-project issue and thread' tests/acceptance/desktop/desktop.test.mjs` | T3.2 위임 및 다른 프로젝트 참조 거부 2/2 통과 | `desktop.log` |
| `node --import tsx --test --test-concurrency=1 apps/core/test/buzz.test.ts apps/core/test/work.test.ts` | `WORK_TEST_DATABASE_URL`에 일회용 PostgreSQL 17을 지정해 8/8 통과. 종료 후 인스턴스를 제거했다. | `postgres.log` |

증거 디렉터리 `qa`는 `/tmp/aibo-ux-1218/qa/buzz`다. 데스크톱 빌드의 빈 대화는 `empty-1920.png`, 한 건은 `single-1920.png`와 `single-1366.png`, 스레드는 `thread-1920.png`다. 한 건일 때 본문 글자 크기가 15px 이상이고 글과 작성란 사이가 60px 미만인지 자동 확인한다. 키보드로 작성란과 메시지를 이동해 반응·스레드·전송을 실행하고, 마우스로 메뉴·끌기·업로드·복구를 검증했다. B7은 대상 지정 답글 61개로 활동 60개와 이력 40개의 페이지 경계를 모두 넘긴다.

`single-390.png`, `thread-390.png`, `long-320.png`는 공용 채널 뷰의 작은 화면이다. 이 브랜치에는 실행 가능한 모바일 셸이 없어 `buzz-compact.mjs`가 같은 인증과 실제 Core·소켓을 사용해 `compact` 모드로 뷰를 장착한다. 390×844 터치와 IME 조합은 브라우저에서 모사했고 320×650에서 긴 한글의 가로 넘침을 확인했다. 파일 드롭과 일부 실패는 합성 이벤트와 요청 차단을 사용했다. 실제 모바일 앱, OS 입력기·다운로드 관리·알림, 외부 에이전트 실행, 다른 기기 동기화와 수신 링크의 데스크톱 최초 진입은 검증하지 않았다.

## UX 규칙 §6 자체 점검

코디네이터가 전달한 `docs/UX-RULES.md`에 대해 이 브랜치의 담당 영역을 점검했다. 독립 검수와 전체 통합 판정은 별도로 남는다.

| 항목 | 판정 | 근거 |
|---|---|---|
| 1. 에이전트 생성 객체 | O | 산출물·세션 앵커·규칙 수동 생성 UI를 추가하지 않았다. B1에서 버튼 부재를 검사한다. |
| 2. 예시 하드코딩 | O | 채널과 사용자는 세션의 Core 데이터다. 예시 대화와 글은 격리된 테스트에서만 만든다. |
| 3. 불필요한 단계 | O | 가역적 삭제·보관·멤버 제거는 실행 취소를 제공한다. 초대는 공개 범위를 안내하며 결과 미확인 전송 제거는 BZ-44의 인라인 선택을 사용한다. |
| 4. 폐지된 UI | O | 새 탭·실행 스트립·카드 체크박스를 추가하지 않았다. B4에서 작은 화면에 보드 추가·편집 버튼이 없는지 검사한다. |
| 5. 공용 Playwright 전체 | X | 이 작업 트리에 `tests/e2e/ux-rules.spec.ts`가 없어 실행하지 못했다. 해당 파일과 셸 통합은 코디네이터 담당이다. |
