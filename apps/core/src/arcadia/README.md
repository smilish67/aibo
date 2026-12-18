# 아르카디아

Core에 `installSecurity`와 `installArcadia`를 등록한다. 세션을 시작할 때
`await ctx.hooks.context(actor)`로 승인된 개인 규칙을 가져온다. 반환값의 프로젝트
표시를 유지한다. 같은 워크스페이스 안에서도 사용자별로 구분한다.

대화의 각 턴에서 아래 호출을 기다린다. `role`은 `user`, `assistant`, `tool` 중 하나다.
인증 입력, 원시 요청, 도구 인수는 전달하지 않는다. 추가 필드는 저장하지 않고
인증번호나 자격 증명 패턴이 감지된 문장은 전체를 가린다.

```ts
await ctx.hooks.transcript(actor, sessionId, {role, text, projectId})
```

## 저장소

모든 Core 인스턴스가 같은 DB와 같은 영속 볼륨을 사용해야 한다. 개인 루트는
`<DATA_ROOT>/arcadia/<workspaceId>/<userId>/`다. Core 서비스 계정만 쓰도록 설정한다.

- `transcripts/YYYY-MM-DD/<sessionId>.jsonl`에 대화 원본을 추가한다. 기존 줄은 변경하지 않는다.
- `notes/<projectId>/<timestamp>_<id>.md`는 새 파일로만 생성한다. DB의 불변
  `sourceTranscriptId`는 줄바꿈을 포함한 원본 한 줄의 SHA-256이다. 파일의 주석에 날짜,
  세션과 바이트 위치가 들어간다. 파일과 DB를 함께 백업한다. 저장 도중 중단되어
  DB에 연결되지 않은 파일은 규칙의 근거로 사용하지 않는다.
- `wiki/<roomId>/`는 운영자가 읽기 전용으로 마운트하고 해당 사용자가 직접 활성화한다.
  위키는 자동 주입과 규칙 추출에서 제외한다.
- `_index.md`는 승인되고 원본이 검증된 규칙을 최신순으로 최대 200줄, UTF-8 25,000바이트까지
  온전한 줄 단위로 저장한다. 임시 파일을 원자적으로 교체한다. 주입 시에 다시 검증하므로
  이 파일만 직접 수정해도 규칙이 추가되지 않는다.

## 야간 검증과 승인

사용자가 같은 프로젝트에서 “앞으로 한국어로 답변해 줘”를 두 번 말하면 후보가 쌓인다.
짧고 명시적인 선호, 결정, 가격과 일정 문장을 규칙 기반으로 추출한다. 도구와 비서의
발화는 후보로 삼지 않는다. 같은 주제에서 문장이 달라지면 이전 근거를 유지하고
새 문장의 반복 횟수를 다시 센다. 언어, 가격, 일정 키워드와 첫 주제어를 비교하므로
임의의 자연어 바꿔 쓰기와 모순을 모두 판별하지는 못한다.

`AIBO_TIMEZONE`의 매일 03시 00분에 동작한다. 기본값은 `Asia/Seoul`이다.
그 분에 Core가 실행 중이어야 한다. `worker_leases`에서 다음 실행 시각까지 유효한
한 건을 같은 트랜잭션으로 선점한다. PostgreSQL은 멤버십 행을 잠그고 SQLite는
`BEGIN IMMEDIATE`를 사용해 파일 추가, 검증, 승인을 직렬화한다.
원본과 메모가 일치한 반복 패턴 중 하루에 사용자별로 한 건만 질문한다.
`arcadia:question`은 해당 사용자에게만 보낸다. 보류 중이거나 거절된 규칙은 주입하지 않는다.

모든 경로 앞에 `/api/workspaces/:workspaceId/arcadia`를 붙인다.

| 경로 | 동작 |
| --- | --- |
| `GET /notes` | 최근 후보부터 조회한다. `?projectId=...`로 범위를 좁힐 수 있다. |
| `GET /questions` | 날짜 역순으로 질문과 상태, 원본 근거 ID를 조회한다. |
| `POST /questions/:id` | `{"decision":"accept"}`로 저장하거나 `{"decision":"dismiss"}`로 닫는다. 중복 결정 또는 승인 시점의 근거 변경은 409다. |
| `GET /index` | 검증된 `{contentMd}`를 반환한다. |
| `PUT /wiki/:roomId` | `{"enabled":true}`로 개인 문서방 읽기를 허용한다. 기본값은 꺼짐이다. |
| `GET /wiki/:roomId/:name` | 활성화된 방의 `<name>.md` 한 파일을 최대 1MiB까지 읽는다. |

## §9 확인

저장소 루트에서 `npm ci` 후 `npm run verify`를 실행한다. 두 트랙만 확인하려면 아래 명령을 쓴다.

```sh
node_modules/.bin/tsx --test apps/core/test/apps*.test.ts apps/core/test/arcadia*.test.ts
```

`apps-arcadia.test.ts`는 Core 두 프로세스와 실제 인증 모듈로 임시 파일과 SQLite를 공유한다.
PostgreSQL은 테스트 전용 새 DB의 연결 URL을 `AIBO_TRACK_G_TEST_DB`로 지정하고 그 테스트만
실행한다. 이 테스트는 계정, 질문과 예약 실행 임대 기록을 생성하므로 운영 DB에서 실행하지 않는다.
시간과 비용 입력은 모의 값이다. 모바일 바텀시트와 대화 화면에서의 최종 확인은 통합 단계에서 진행한다.
