# Aibo (아이보) 엔지니어링 핸드오버 통합 기술 명세서

**버전:** v1.0 (Handover Ready)

**작성일:** 2026-12-18

**대상:** 개발팀 및 AI 코딩 에이전트 (추측 없이 바로 구현 착수 가능한 기준 문서)

**제품명 / 개인 인스턴스:** Aibo (아이보) / Amadeus (아마데우스)

## 1. 핵심 아키텍처 원칙 및 라이선스 정책

### 1.1 Clean-Room 단일 MIT 모노레포 원칙

Aibo는 외부 풀스택 앱(Plane, Buzz, AFFiNE 서버)을 통째로 포크하거나 복제하지 않는다. **중복 로그인·무거운 컨테이너·AGPL-3.0 전염을 제거**하고, 검증된 핵심 엔진 2개만 재사용하며 업무 모듈은 Plane과 Buzz(슬랙)의 도메인 구조·UX 패턴을 훼손 없이 **Clean-Room 방식으로 자체 네이티브 구현**한다.

| 영역 | 채택 전략 | 라이선스 경계 | 업스트림 정책 | 
| ----- | ----- | ----- | ----- | 
| `Aibo Core` (백엔드·DB·WS·MCP) | 자체 구현 (TypeScript) | 순수 MIT | 자체 관리 | 
| `Voice / AI Worker` (STT·TTS·립싱크) | 자체 구현 (Python GPU) | 순수 MIT | 자체 관리 | 
| `Desktop / Mobile Shell` (Orca 기반) | **하드 포크** (호스트 쉘) | Orca 원본 라이선스 호환성 배포 전 최종 확인 | 독자 진화 (터미널 코어 버그만 cherry-pick) | 
| `Canvas / Page Engine` (BlockSuite) | **독립 패키지 임베드** | MIT | 마이너 버전 선택적 업데이트 | 
| `Issues` (Plane 모델) · `Channels` (Buzz/Slack 모델) | **Clean-Room 네이티브 내장** (도메인·UX 그대로 차용) | 순수 MIT (외부 코드 복사 금지) | 외부 Plane/Slack은 선택적 동기화 어댑터(MCP/API) | 
| `Live2D Cubism SDK` 및 `.moc3` 모델 | **런타임 외부 마운트** (`/data/characters/`) | 독점 라이선스 (Git 레포 포함 엄격 금지) | 사용자 런타임 장착 | 

> **배포 전 체크:** 오픈소스 공개 시 Orca 호스트 쉘의 원본 라이선스 조항과 Live2D Cubism SDK 재배포 제한 규정을 최종 검토한다.

### 1.2 모노레포 디렉토리 구조

```
aibo/
├── apps/
│   ├── core/                  # TypeScript (Fastify/Hono + Drizzle ORM + WS Hub + MCP Host)
│   ├── voice-worker/          # Python (FastAPI + STT/TTS GPU + Phoneme/Expression JSON Stream)
│   ├── desktop/               # Orca 호스트 포크 (멀티탭 쉘 + BlockSuite 1번 탭 + 우측 아마데우스)
│   └── mobile/                # 모바일 앱/PWA (Live2D 60fps 렌더 + 비서 HUD + Orca 모바일 터미널)
├── packages/
│   ├── protocol/              # 공유 TypeScript 타입 & Zod 스키마 (WS, Anchor, Canvas 3-Hook, Manifest)
│   ├── canvas-bridge/         # BlockSuite 커스텀 블록(4종 카드) + 3-Hook 브리지
│   └── adapters/              # 선택적 외부 연동 (google-workspace, plane-sync, slack-sync)
├── deploy/
│   ├── docker-compose.yml     # aibo-core + aibo-voice-worker + postgres (+ 선택적 tailscale)
│   └── .env.example
└── docs/
    └── AIBO-HANDOVER-SPEC.md

```

### 1.3 네트워크 및 배포 토폴로지

* **Server-First Docker 스택:** `docker compose up -d` 한 번으로 `aibo-core`, `aibo-voice-worker`, `postgres` 3개 컨테이너가 기동된다. (초경량 개인 환경은 SQLite 모드 옵션 지원.)

* **Tailscale 사설망:** 포트포워딩이나 퍼블릭 인그레스 없이 홈서버와 데스크톱·모바일이 Tailscale VPN으로 직결된다. 모든 WebSocket/WebRTC/HTTP 통신은 Tailscale 내부 IP 또는 MagicDNS로 라우팅된다.

## 2. 통합 데이터베이스 스키마 (단일 로그인 · 단일 DB)

단일 계정(`users`)으로 캔버스, 이슈, 채널, 전역 앱, 아르카디아, 캐릭터제작소에 모두 접근한다. 초기 권한 모델은 `owner | member | guest` 3단계로 단순화한다.

### 2.1 워크스페이스 · 프로젝트 · 탭 · 세션 앵커

* `users (id, email, name, avatar_url, password_hash, created_at)`

* `workspaces (id, name, slug, created_at)`

* `workspace_members (workspace_id, user_id, role)`

* `projects (id, workspace_id, key_prefix, name, description, archived_at)` — 예: `key_prefix = 'DR'`

* `project_tab_spaces (id, project_id, user_id, tabs_json, active_tab_id, updated_at)` — 프로젝트별 격리 탭 상태 영속화

* `session_anchors (id, project_id, title, goal_prompt, color_accent, owned_tab_ids_json, status, created_at, closed_at)`

  * `status`: `active | waiting_approval | waiting_2fa | completed | archived`

### 2.2 Plane 호환 이슈 모듈 (Clean-Room Native)

Plane/Linear의 도메인 구조와 단축키·뷰 밀도를 그대로 보존한다.

* `issue_states (id, project_id, name, state_group, color, position)`

  * `state_group`: `backlog | unstarted | started | completed | cancelled` (기본 5그룹 고정)

* `cycles (id, project_id, name, start_date, end_date, status)`

* `modules (id, project_id, name, description, lead_id)`

* `labels (id, project_id, name, color)`

* `issues (id, project_id, sequence_id, issue_key, title, description_md, state_id, priority, assignee_id, reporter_id, cycle_id, module_id, due_date, created_at, updated_at)`

  * `issue_key`: `DR-24` 형식 자동 채번

  * `priority`: `urgent | high | medium | low | none`

* `issue_labels (issue_id, label_id)`

* `issue_comments (id, issue_id, author_id, author_type, body_md, created_at)` — `author_type`: `user | aibo`

### 2.3 Buzz / Slack 호환 채널 모듈 (Clean-Room Native)

기본 슬랙 채널 경험을 90% 이상 동일하게 제공한다.

* `channels (id, workspace_id, project_id_nullable, name, kind, topic, created_by, created_at)`

  * `kind`: `public | private | dm | group_dm`

* `channel_members (channel_id, user_id, role, notify_level, joined_at)`

* `messages (id, channel_id, parent_message_id_nullable, author_id, author_type, content_md, is_pinned, linked_issue_id_nullable, created_at, edited_at, deleted_at)`

  * `parent_message_id`: NULL이면 메인 채널 메시지, 값이 있으면 스레드 답글

* `message_reactions (message_id, user_id, emoji, created_at)` — 복합 PK `(message_id, user_id, emoji)`

* `attachments (id, message_id_nullable, project_id_nullable, filename, mime_type, size_bytes, storage_path, created_at)`

* `read_cursors (user_id, channel_id, last_read_message_id, unread_count, updated_at)`

**채널 UX 필수 구현 요건 (품질 기준):**

1. **낙관적 업데이트(Optimistic UI):** 전송 즉시 임시 `client_msg_id`로 화면에 표시 후 서버 ACK로 교체.

2. **역방향 커서 페이지네이션:** 스크롤 상단 도달 시 `before_message_id` 기반 로드, 읽음 커서 정확히 동기화.

3. **멘션 및 네이티브 전환:** `@사용자` 및 `@아마데우스` 자동완성, 이미지/파일 인라인 프리뷰, 메시지 우클릭 메뉴에서 **원클릭 이슈 생성(`DR-xx`)** 및 **보드 참조 카드 추가** 지원.

4. **전문 검색:** Postgres `tsvector`(또는 SQLite FTS5) 기반 채널/스레드/이슈 통합 검색(`⌘K`).

### 2.4 캐릭터 · 전역 앱 · 아르카디아

* `characters (id, name, handle, model_mount_path, tts_voice_id, tts_config_json, persona_prompt, emotion_map_json, is_active)`

* `global_apps (id, slug, name, source_artifact_id_nullable, manifest_json, cron_expr, enabled, last_run_at, last_status)`

* `global_app_kv (app_id, key, value_json, updated_at)`

* `arcadia_notes (id, project_id_nullable, source_transcript_id, content_md, status, created_at)` — Append-Only

* `arcadia_morning_questions (id, pattern_summary, proposed_rule_md, evidence_transcript_ids_json, status, shown_date)` — `status`: `pending | accepted | dismissed`

## 3. 데스크톱 UX / UI 구현 명세 (Orca 호스트 포크 + BlockSuite)

### 3.1 레이아웃 골격

1. **좌측 레일 (접기 시 50px 미니 아이콘 레일):**

   * 최상단: 통합 검색 버튼 (`⌘K`)

   * 전역 레이어: `📥 받은 편지함`, `📋 이슈 (Plane 뷰)`, `💬 채널 (Buzz 뷰)`, `🧠 아르카디아`, `🧩 전역 앱`, `🎭 캐릭터제작소`

   * 하단: 접이식 프로젝트 트리 (프로젝트 전환 시 중앙 탭 바 전체 교체)

2. **중앙 스테이지 — 두 가지 모드:**

   * **프로젝트 탭 모드 (Model 1 격리 공간):** 각 프로젝트는 독립된 탭 배열(`projectTabs[projectId]`)을 가진다. 프로젝트 전환 시 기존 프로젝트 탭은 백그라운드에 유지된다. 드문 크로스 프로젝트 병렬 작업은 새 창(`⌘N`)으로 해결한다.

   * **전역 뷰 100% 전환 모드:** 좌측 레일에서 `이슈`, `채널`, `아르카디아`, `전역 앱`, `캐릭터제작소` 클릭 시 모달을 띄우지 않고 중앙 스테이지만 100% 전환한다 (`ESC`로 직전 프로젝트 탭 복귀). 기본은 **전체 워크스페이스 뷰**이며 상단 1-클릭 필터로 현재 프로젝트만 좁힐 수 있다.

3. **우측 상시 패널 (`✦ 아마데우스`):**

   * 중앙 스테이지가 무엇이든 **항상 고정 표시**된다.

   * 상단에 Live2D 미니 포트레이트(토글 가능)와 `함께 보는 화면` + `참조된 보드 오브젝트` 컨텍스트 칩을 표시한다.

### 3.2 탭 규칙 및 폐지된 요소

* **1번 탭 고정:** `⊞ 보드` (BlockSuite Edgeless/Page 캔버스)는 항상 각 프로젝트의 첫 번째 고정 탭이다.

* **허용되는 탭 유형:** 실시간 인터랙티브 표면만 허용 — `⊞ 보드`, `🌐 웹 브라우저`, `📄 파일/미디어 뷰어`, 온디맨드 `>_ 터미널`, `🖥️ 원격 VM`.

* **명시적 폐지 (구현 금지):** 독립 `± Diff` 탭, 하단 고정 실행 스트립, 캔버스 카드 위 와이어프레임 체크박스(`☑`). 변경점 비교는 파일 뷰어 내부의 선택적 토글(`변경점 보기`)로만 제공한다.

* **자유 탭 vs 앵커 소유 탭:**

  * 탭 바의 `+`로 여는 자유 탭(웹/터미널)은 캔버스에 카드를 만들지 않는다. 필요 시 주소창의 `📌 보드에 링크 카드로 저장`으로만 선택 고정한다.

  * 세션 앵커(`✦`)가 연 탭은 앵커의 `color_accent` 상단 바가 표시되고, 앵커 카드와 양방향 하이라이트되며, 앵커 완료 시 원클릭으로 관련 탭을 일괄 닫기할 수 있다.

### 3.3 캔버스 4종 카드 온톨로지 (BlockSuite)

| 카드 유형 | 역할 | 다중선택 및 아마데우스 연동 | 
| ----- | ----- | ----- | 
| 자료 카드 | 업로드 파일, 노트, 선택 고정된 웹 링크 | BlockSuite 네이티브 러버밴드 드래그 / `Shift+Click` 다중선택 → 플로팅 `[✦ 아마데우스에 묻기]` | 
| 외부 라이브 참조 | 네이티브 이슈(`DR-24`), 채널 스레드, Google Drive 문서 | 실시간 상태 배지 동기화, 클릭 시 중앙 스테이지 해당 뷰로 딥링크 이동 | 
| 세션 앵커 (`✦`) | 목표 지향 AI 작업 세션 전용 | 소유 탭 색상 연결, 진행 상태·승인 대기 표시, 탭 일괄 정리 | 
| 산출물 · 아티팩트 | AI/사용자 생성 문서, 자막, 반복 도구 | 프리뷰 탭 연결 및 **원클릭 전역 앱 승격** 버튼 | 

### 3.4 90% 릴레이 · 10% Takeover · 액티브 스포트라이팅

* **90% 릴레이:** 사용자가 아마데우스에게 지시하면 서버 워커가 브라우저·터미널·API를 대리 실행한다.

* **10% Takeover:** 로그인·2FA·직접 수정이 필요할 때 아마데우스가 대상 탭을 열거나 **50/50 분할 화면**으로 전환해 제어권을 넘기고, 완료 후 사용자가 `[제어권 반환]`을 누르면 작업을 재개한다.

* **액티브 스포트라이팅:** 아마데우스가 답변·작업 중 특정 카드, 이슈, 채널 메시지를 언급할 때 클라이언트에 `aibo:spotlight` 이벤트를 보내 해당 탭/뷰로 자동 전환하고 대상 요소를 2.5초간 하이라이트한다.

## 4. 모바일 UX / UI 구현 명세 (Live2D 스테이지 + 비서 HUD)

모바일은 데스크톱의 축소판이 아니다. "살아 움직이는 아마데우스와 음성으로 소통하는 개인 비서"를 첫 화면으로 둔다.

### 4.1 하단 4탭 정보구조

1. **`✦ 아이보` (홈 · Live2D 캐릭터 스테이지):**

   * **중앙 풀스크린:** 로컬 캐시된 Live2D 모델 60fps 렌더링 + 음성 발화 시 하단 영화 자막 스타일 캡션.

   * **상단 슬림 HUD:** 캐릭터 얼굴을 가리지 않는 상단 바에 **Google Calendar 다음 일정 1줄** + 긴급 확인 배지(2FA·승인 건수)만 표시.

   * **하단 플로팅 음성 캡슐:** `[• 대기 중 | 🎙️ 음성 대화 시작 | 💬 텍스트 오버레이]` (텍스트 입력은 필요 시 반투명 오버레이로 전환, 사진·링크·메모는 채팅/음성으로 바로 보드에 넘김 — 별도 "카드 꽂기" 버튼 금지).

   * **위로 끌어올리는 '오늘 · 주간 브리핑 서랍' (Pull-Up Sheet):** 오늘 할 일, 주간 Google Calendar 일정, Google Drive 최근 문서, **네이티브 6자리 2FA 서버 주입 카드**, 원탭 이슈/QA 승인 카드, **1일 1회 아르카디아 아침 질문 카드**.

2. **`💬 업무` (채널 · 이슈):**

   * 상단 세그먼트 전환: `💬 채널 (Buzz 뷰)` | `📋 이슈 (Plane 뷰)`.

   * 채널 스레드 답장, 이슈 상태 원탭 전환, `[✦ 아이보에게 위임]` 버튼 제공.

3. **`🧩 전역 앱` (Aibo Core 데몬 런처):**

   * 승격된 전역 앱 카드 목록 + 각 앱 클릭 시 실시간 지표·임계치 슬라이더·즉시 실행이 가능한 **바텀시트**.

4. **`📂 프로젝트` (보드 열람 · 오르카 터미널):**

   * 상단 세그먼트 전환: `📄 보드 열람` | `>_ 오르카 터미널`.

   * **보드 열람:** BlockSuite **읽기 전용 페이지(문서) 뷰**만 제공. 모바일 6인치 화면에서의 조악한 캔버스 직접 편집을 막고, 문서 하단의 `[✦ 아이보에게 수정 요청]`으로 위임한다.

   * **오르카 터미널:** Orca Mobile의 원격 세션 전환, 퀵키 바(`Ctrl+C`, `Tab`, `↑`, `↓`), 명령 입력 컨트롤을 그대로 연결한다.

## 5. 캐릭터제작소 (Character Studio) 명세

### 5.1 캐릭터 패키지 구조 (런타임 마운트)

Git 저장소 밖의 볼륨(`/data/characters/<handle>/`)에 배치한다.

```
{
  "handle": "amadeus",
  "displayName": "아마데우스",
  "live2d": {
    "modelJsonPath": "/data/characters/amadeus/model3.json",
    "idleMotion": "Idle",
    "lipSyncParam": "ParamMouthOpenY"
  },
  "voice": {
    "provider": "local-tts",
    "voiceId": "kurisu_v1",
    "speed": 1.0,
    "pitch": 0.0
  },
  "personaPrompt": "직설적이고 논리적인 페어 빌더이자 개인 비서...",
  "emotionMap": {
    "neutral": { "expression": "exp_normal", "motion": "Idle" },
    "thinking": { "expression": "exp_think", "motion": "TapHead" },
    "alert": { "expression": "exp_serious", "motion": "Shake" },
    "happy": { "expression": "exp_smile", "motion": "Nod" }
  }
}

```

### 5.2 캐릭터제작소 화면 흐름

1. **모델 등록:** 로컬 폴더 마운트 또는 ZIP 업로드(서버 `/data/characters/`에 저장, Git 미포함) → Live2D 프리뷰 자동 로드.

2. **음성 · 성격 설정:** TTS 화자 선택, 샘플 문장 발화 테스트(실시간 립싱크 확인), 시스템 프롬프트 편집.

3. **감정 매핑:** `neutral / thinking / alert / happy / apologetic` 5개 기본 상태에 모델 표정·모션 연결.

4. **활성 장착:** `[활성 캐릭터로 지정]` 클릭 시 데스크톱 우측 미니 포트레이트와 모바일 홈 스테이지에 WebSocket으로 즉시 반영.

## 6. 실시간 프로토콜 및 보안 계약

### 6.1 BlockSuite ↔ Aibo 3-Hook 브리지 (`packages/canvas-bridge`)

```
// Canvas → Aibo Core
type CanvasToAiboEvent =
  | { type: 'canvas:selection_changed'; projectId: string; blockIds: string[]; summaries: string[] }
  | { type: 'canvas:ask_amadeus'; projectId: string; blockIds: string[]; prompt?: string }
  | { type: 'canvas:promote_artifact'; projectId: string; blockId: string };

// Aibo Core → Canvas
type AiboToCanvasEvent =
  | { type: 'aibo:spotlight'; projectId: string; tabId: string; blockId?: string; durationMs: number }
  | { type: 'aibo:insert_card'; projectId: string; cardType: 'material' | 'live_ref' | 'anchor' | 'artifact'; payload: Record<string, unknown> };

```

### 6.2 Live2D · 음성 스트리밍 프로토콜 (Tailscale 최적화)

서버에서 영상을 인코딩해 보내지 않는다. 서버는 **오디오 청크 + 경량 JSON 제어 프레임**만 전송하고, 클라이언트가 로컬 Live2D 모델을 60fps로 렌더링한다.

```
{
  "type": "voice:frame",
  "sessionId": "sess_01",
  "seq": 42,
  "tsMs": 1340,
  "rms": 0.64,
  "viseme": "AA",
  "emotion": "thinking",
  "captionDelta": "스테이징 배포 전 2FA 코드가 "
}

```

### 6.3 네이티브 2FA 서버 직접 주입 보안 플로우

1. 원격 브라우저 워커가 2FA 화면 감지 → `Aibo Core`가 `challenge_id` 발급 (TTL **120초**, 단발성).

2. 모바일 상단 HUD 및 데스크톱 받은 편지함에 `auth:2fa_required` 푸시.

3. 사용자가 6자리 코드 입력 → Tailscale 암호화 채널로 `POST /api/auth/2fa/{challenge_id}` 전송.

4. `Aibo Core`가 TTL·기기 일치 검증 후 원격 브라우저 워커 DOM에 직접 주입하고, **코드 평문을 메모리에서 즉시 파기(로그 기록 금지)**.

5. 타임아웃(120초 초과) 시 챌린지 자동 폐기 및 세션 앵커를 `waiting_2fa` 일시정지 상태로 전환.

### 6.4 실행 권한 경계표 (자동 실행 vs 승인 필수)

| 등급 | 허용 작업 예시 | 실행 정책 | 
| ----- | ----- | ----- | 
| **Tier 0 (읽기)** | Google Calendar/Drive 조회, 이슈·채널·보드 읽기, `git status`, 로그 조회 | **즉시 자동 실행** | 
| **Tier 1 (가역적 내부 쓰기)** | 보드 카드 추가, 이슈 상태 변경, 메모/초안 작성, 로컬 테스트 실행 | **자동 실행 + 알림** | 
| **Tier 2 (외부·파괴·인증)** | 2FA 주입, 프로덕션 배포, `git push --force`, 파일 영구 삭제, 외부 이메일·전체 공지 발송 | **승인 큐 필수 (모바일/데스크톱 원탭 승인 전 실행 차단)** | 

### 6.5 예외 상태 처리 기준

* **Tailscale 연결 끊김:** 상단 상태 배지를 `오프라인 · 재연결 중`으로 전환하고, 지수 백오프(1s → 2s → 5s → 10s)로 자동 재연결. 모바일에서 작성한 지시 메시지는 로컬 대기열에 보관 후 복구 시 전송.

* **Voice Worker 다운:** 음성 캡슐을 자동으로 텍스트 입력 모드로 폴백하고 Live2D는 로컬 `Idle` 루프 유지.

* **Google OAuth 만료:** 상단 HUD에 1줄 재인증 배너 표시, 다른 로컬 기능(이슈·채널·보드·오르카)은 중단 없이 동작.

## 7. 전역 앱 승격 규격 (`manifest.json` + MCP)

반복 실행·백그라운드 감시가 필요한 캔버스 아티팩트는 아래 매니페스트로 `Aibo Core` 데몬에 등록된다.

```
{
  "id": "api-cost-watchdog",
  "name": "API 비용 워치독",
  "version": "1.0.0",
  "schedule": "*/5 * * * *",
  "entrypoint": "./worker.ts",
  "mcpTools": [
    { "name": "get_daily_spend", "description": "오늘 공급자별 API 비용 조회" },
    { "name": "run_cost_check", "description": "즉시 비용 이상 급증 점검 실행" }
  ],
  "mobileSheet": {
    "widgets": [
      { "type": "progress", "key": "spend_ratio", "label": "오늘 누적 사용량" },
      { "type": "slider", "key": "daily_limit_usd", "min": 20, "max": 80, "step": 5 },
      { "type": "action", "tool": "run_cost_check", "label": "지금 즉시 비용 점검 실행" }
    ]
  }
}

```

## 8. 아르카디아 (Arcadia) 4계층 메모리 & 단일 야간 Dreaming

Anthropic Knowledge Wiki 및 Agent Memory 연구 결과를 반영해 **동시 쓰기 유실 방지, 비용 통제, 환각 자가강화 차단**을 구조적으로 강제한다.

### 8.1 4계층 파일시스템 구조 (`/data/arcadia/`)

1. **Layer 1 — `transcripts/YYYY-MM-DD/<session_id>.jsonl` (불변 원본):** 모든 대화·도구 실행 로그의 원천. 야간 검증의 유일한 진실 기준.

2. **Layer 2 — `notes/<scope>/<timestamp>_<id>.md` (Append-Only):** 세션 중 발견된 사실·선호·결정 후보를 기존 파일 덮어쓰기 없이 추가 전용으로 누적.

3. **Layer 3 — `wiki/<room_id>/` (Opt-in Read-Only 마운트):** 반복 조회되는 대형 문서방에만 사용자가 명시적으로 활성화(기본은 직접 검색 유지 — 위키 빌드 비용과 1.77배 비대화 방지).

4. **Layer 4 — `_index.md` (세션 시작 자동 주입):** **엄격한 상한 `<= 200줄` 및 `<= 25KB`** 적용. 검증 완료된 규칙과 핵심 컨텍스트만 압축 보관.

### 8.2 단일 야간 Dreaming 워커 규칙

* **단일 프로세스 락(Mutex):** 매일 새벽 03:00 단 1개의 Dreaming 워커만 실행되어 다중 에이전트 동시 편집으로 인한 라인 손실(\~5%)을 원천 차단한다.

* **원본 대조 검증:** `notes/`의 후보 항목을 `transcripts/` 원본과 대조해 모순·시간 경과 변경(예: 가격·일정 수정)을 보존하며, 검증되지 않은 추론은 승격하지 않는다.

* **1일 1회 아침 역질문:** 동일 패턴이 2\~3회 이상 반복 감지되면 임의로 `_index.md`에 쓰지 않고 `arcadia_morning_questions`에 1건 등록한다. 사용자가 모바일/데스크톱에서 `[규칙으로 저장]`을 승인할 때만 Layer 4에 반영한다.

## 9. 핸드오버용 Epic · Task 분해표 (구현 로드맵)

| Epic | Task ID | 작업 내용 | 선행 의존성 | 완료 기준 (DoD) | 
| ----- | ----- | ----- | ----- | ----- | 
| **E1. Core & Infra** | T1.1 | `aibo` 모노레포 초기화, `packages/protocol` Zod 스키마, Docker Compose + Postgres 구성 | 없음 | `docker compose up`으로 Core+DB 정상 기동 및 헬스체크 통과 | 
| **E1. Core & Infra** | T1.2 | 단일 로그인(JWT/세션), Workspace·Project CRUD, WebSocket 허브 구현 | T1.1 | 단일 계정 로그인 후 WS 연결·재연결 정상 동작 | 
| **E1. Core & Infra** | T1.3 | Google Calendar · Drive OAuth 연동 및 Tier 0/1/2 권한 가드 구현 | T1.2 | 오늘/주간 일정 조회 및 Tier 2 명령 승인 대기 차단 테스트 통과 | 
| **E2. Native Work** | T2.1 | Plane 호환 이슈 API + 리스트/칸반/상세 뷰 (`DR-xx` 자동 채번, 5상태 그룹, 단축키) | T1.2 | 이슈 생성·상태 전환·필터·댓글이 단일 DB에서 100ms 이내 반영 | 
| **E2. Native Work** | T2.2 | Buzz/Slack 호환 채널 API + WS 실시간 메시징 (스레드, 리액션, 읽음 커서, 낙관적 UI, `@아마데우스`) | T1.2 | 메시지 0ms 낙관적 표시, 스레드 답글, 원클릭 이슈 승격 동작 | 
| **E3. Desktop Shell** | T3.1 | Orca 하드 포크: 좌측 레일(50px 축소), 프로젝트별 격리 탭(`Model 1`), 우측 상시 아마데우스, `ESC` 전역 전환 | T2.1, T2.2 | 프로젝트 전환 시 탭 바 완전 격리, 전역 뷰에서도 우측 패널 유지 | 
| **E3. Desktop Shell** | T3.2 | BlockSuite 1번 탭 임베드 + 4종 카드 블록 + 3-Hook 브리지(다중선택 질의, 액티브 스포트라이팅) | T3.1 | 카드 2개 드래그 선택 → 아마데우스 질의 및 AI 스포트라이팅 자동 이동 동작 | 
| **E3. Desktop Shell** | T3.3 | 세션 앵커 탭 색상 연결·일괄 닫기 + 10% Takeover 50/50 분할 + 파일 뷰어 내 변경점 토글 | T3.2 | 독립 Diff 탭 없이 파일 뷰어 내 토글 동작, Takeover 진입·반환 성공 | 
| **E4. Live2D & Mobile** | T4.1 | `apps/voice-worker` (Python STT/TTS + `voice:frame` 오디오·립싱크·표정 JSON 스트림) | T1.1 | Tailscale 경유 왕복 음성 응답 및 립싱크 JSON 스트리밍 확인 | 
| **E4. Live2D & Mobile** | T4.2 | `캐릭터제작소` UI 및 `/data/characters/` 런타임 마운트 로더 구현 | T4.1 | 외부 마운트 `.moc3` 로드, 보이스·감정 매핑 테스트 및 즉시 장착 성공 | 
| **E4. Live2D & Mobile** | T4.3 | 모바일 4탭 앱: Live2D 홈 + 상단 일정 HUD + 끌어올리는 브리핑 서랍 + 네이티브 6자리 2FA 주입 + 읽기 전용 페이지 뷰 + Orca 모바일 터미널 | T2.2, T4.2 | 5G Tailscale에서 60fps Live2D 대화, 2FA 서버 주입(120초 TTL), 오르카 터미널 명령 실행 검증 | 
| **E5. Global Apps** | T5.1 | 전역 앱 데몬 런타임(크론 스케줄러, KV DB, MCP 도구 자동 노출) + 캔버스 아티팩트 승격 플로우 | T3.2, T4.3 | `API 비용 워치독` 승격 후 백그라운드 실행 및 모바일 바텀시트 제어 성공 | 
| **E6. Arcadia** | T6.1 | 4계층 디렉토리 저장소, 단일 야간 Dreaming 워커(Mutex + 원본 대조), 200줄/25KB 상한 검증, 1일 1회 아침 질문 카드 | T1.2, T4.3 | 야간 실행 후 `_index.md` 상한 준수 및 사용자 승인 시에만 규칙 승격 확인 | 
