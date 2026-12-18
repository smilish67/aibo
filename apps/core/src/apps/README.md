# 대화에서 만든 점검 도구와 전역 앱

Core에서 `installSecurity` 다음에 `installApps`를 등록한다. 모든 경로 앞에
`/api/workspaces/:workspaceId`를 붙이고 기존 Core 세션을 사용한다. 별도 공개 리스너가 없다.

## 승격

1. 프로젝트 대화에서 원하는 지표, 이름과 주기를 말한다. 아마데우스가 요청으로 도구 정의를 만들고 보드에 배치한다.
   지출, 이슈 완료율, 기한이 있는 미해결 이슈 중 마감일을 넘기지 않은 비율을 지원한다. 일반 보드 쓰기 API는 산출물 생성을 거절한다.
   [manifest.json](./manifest.json)은 지출 계산 정책의 내부 기본값이다. 도구 목록은 빈 상태에서 시작한다.
2. 보드에서 승격을 누르면 캔버스 라우터가 검증한 `canvas:promote_artifact` 이벤트로
   `await ctx.hooks.promote(actor, projectId, blockId)`를 호출한다.
3. Core가 DB에서 해당 프로젝트의 산출물 카드를 다시 읽는다. 서버가 [계산 정책](./checks.ts)으로 재구성한 정의와 모든 속성이 일치해야 한다.
   비용은 [worker.ts](./worker.ts)에서, 이슈 통계는 원본 프로젝트의 현재 이슈에서 계산한다. 업로드 경로나 코드는 로드하지 않는다.
   같은 카드의 재승격은 기존 설정을 유지한다. 워크스페이스별로 슬러그 하나에 앱 하나를 등록한다.

## 모바일과 데스크톱

| 경로 | 동작 |
| --- | --- |
| `GET /apps` | 앱 배열을 반환한다. `?projectId=...`로 원본 프로젝트를 제한한다. |
| `GET /apps/:id/kv` | `{daily_limit_usd,spend_ratio}`를 반환한다. 기본 한도는 50달러다. |
| `PATCH /apps/:id/kv` | `{"daily_limit_usd":35}`처럼 20~80 사이에서 5단위로 변경한다. |
| `POST /apps/:id/tools/get_daily_spend` | 빈 객체로 오늘의 공급자별 비용을 읽는다. Tier 0이다. |
| `POST /apps/:id/tools/run_cost_check` | 빈 객체로 즉시 점검한다. Tier 1이며 실행 상태와 시각을 저장한다. |
| `PATCH /apps/:id` | 승격한 사용자나 소유자가 `{"enabled":false}`로 실행을 중지한다. |
| `PUT /apps/:id/spend` | 워크스페이스 소유자가 당일 누계 전체를 교체한다. |

비용은 소유자가 신뢰하는 정산 자료에서 다음 형태로 입력한다. 날짜는 `AIBO_TIMEZONE`
기준 오늘로 바꾼다. 일별 스냅샷을 다시 입력해도 합산되지 않는다.

```json
{"date":"2026-12-18","providers":{"provider_a":10.25,"provider_b":14.75}}
```

공급자 계정에 직접 접속하거나 결제를 실행하지 않는다. 당일 정산 자료가 없으면
`spend_ratio`는 `null`, 점검 상태는 `no_data`다. 비율은 누계 ÷ 한도이며 1 이상이면
`over_limit`, 미만이면 `ok`다. 앱 목록과 KV는 `app:changed`를 받으면 다시 읽는다.

## 예약 실행과 MCP

Core 시작 시와 이후 매분 크론을 평가한다. 워치독은 5분마다 현재 승격자의 권한으로
점검한다. 권한을 잃거나 원본 프로젝트를 사용할 수 없으면 실행하지 않는다. 같은 분의
중복 실행은 트랜잭션 안에서 마지막 실행 시각으로 차단한다. 기본 시간대는 `Asia/Seoul`이다.

`POST /mcp`는 워크스페이스 전체, `POST /apps/:id/mcp`는 앱 하나의 상태 없는
JSON-RPC 요청을 받는다. `initialize`, `notifications/initialized`, `ping`을 지원한다.
사용 가능한 도구는 현재 권한과 활성 상태로 결정한다. 게스트는 조회만 가능하다.
두 호출 예시는 각각 한 요청으로 보낸다.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
```

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"run_cost_check","arguments":{}}}
```

HTTP와 MCP가 같은 가드를 거친다. 클라이언트가 권한 등급을 지정할 수 없다.
현재 등록된 도구는 읽기와 내부 쓰기만 수행하며 외부 작업이나 인증 도구는 제공하지 않는다.
실행 기록에는 도구명과 결과 상태만 남긴다.
