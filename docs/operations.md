# 아이보 운영과 연결 설정

[처음 열기](../README.md) · [검증표](verification.md) · [5G 시험](field.md)

## 한 서버에서 사용하기

항상 이 브랜치의 저장소 루트에서 Compose를 실행합니다. 기본 `compose.yaml`이 [기본 스택](../deploy/docker-compose.yml)을 포함합니다. Core만 `127.0.0.1:4310`에 연결되며 PostgreSQL과 음성 워커에는 호스트 포트가 없습니다.

```sh
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:4310/health
docker compose exec -T aibo-voice-worker python -c 'import json,urllib.request as u; print(json.load(u.urlopen("http://127.0.0.1:8000/health"))["ready"])'
```

Core의 `status=ok`는 DB와 마이그레이션을 확인합니다. 음성 준비 여부는 별도입니다. 워커의 `ready`가 거짓이면 텍스트로 작업할 수 있습니다. 외부 모델이나 Google을 연결하지 않아도 보드·채널·이슈를 사용할 수 있습니다.

- **PC 앱**은 Core의 화면을 표시합니다. Windows x64 압축 파일은 서명되지 않았습니다. 전체를 풀고 `Aibo.exe`를 여세요. `--aibo-check` 옵션은 임시 사용자 프로필에서 로그인 화면을 확인한 뒤 종료합니다. [빌드·배포와 프로필](../apps/desktop/native/README.md)에 자세한 동작이 있습니다.
- **첫 사용자**가 기기 운영자입니다. 브라우저 워커와 오르카 연결 전에 본인이 첫 계정을 만드는 것이 중요합니다. 계정마다 개인 워크스페이스가 생기고, 초대는 회원 식별자와 역할을 확인한 뒤 진행합니다.
- **데이터**는 `postgres`, `db-auth`, `app-data`, `characters`, `voice-cache`에 나뉩니다. DB와 파일·아르카디아·시크릿을 같은 시점으로 백업합니다. 외부 바인드 마운트와 환경 파일은 별도로 보관합니다. 일반 정지와 재개에는 `docker compose stop`, `docker compose start --wait`를 사용합니다. 볼륨 삭제 옵션은 데이터를 지웁니다.
- **업데이트** 전에 로그인 인증을 마치세요. Core가 재시작되면 대기하던 2FA 콜백은 폐기되므로 다시 요청해야 합니다. 변경한 뒤 같은 Compose 파일 조합으로 `docker compose up -d --build --wait`를 실행합니다.

## 환경 파일

신규 설치에서만 다음을 실행합니다. 이미 설정된 `.env`가 있으면 해당 파일에 필요한 값만 더합니다.

```sh
test -f .env || (umask 077 && cp deploy/.env.example .env)
```

[예시](../deploy/.env.example)는 저장소 루트의 `.env`에 넣을 키를 보여 줍니다. 비밀값은 저장소, 이슈, 채팅, 테스트 로그에 남기지 마세요. `docker compose config --quiet`로 값 출력 없이 구성을 검사합니다. 기존 `COMPOSE_FILE`이 있다면 선택한 오버레이를 유지하세요. 명령행에 `-f`를 지정할 경우 필요한 모든 파일을 순서대로 나열합니다.

### 네트워크와 로그인

기본 로컬 주소는 `http://127.0.0.1:4310`입니다. 브라우저 주소와 Core의 `PUBLIC_ORIGIN`에 프로토콜·호스트·포트가 일치해야 합니다. 내부 전용 HTTPS로 연결한다면 [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)와 개인망 접근 정책을 먼저 확인하세요. 연결 주소에는 경로나 쿼리를 붙이지 않습니다. Windows 앱도 같은 개인망 주소를 `AIBO_CORE_ORIGIN`으로 지정합니다. 이 설정에서 로컬 주소로 연 화면은 로그인이 거부될 수 있습니다. 공인 포트나 Funnel은 사용하지 않습니다.

하나의 Core가 세션, WebSocket, 대기 중인 승인과 기기별 인증을 관리합니다. 읽기와 가역적 쓰기는 각각 Tier 0과 Tier 1이며 내부 쓰기의 알림을 받습니다. Tier 2 작업은 본인이 대상을 확인하고 승인해야 합니다. 오프라인에는 일부 텍스트 지시만 대기열에 들어갑니다. 승인, 인증 코드, 첨부 전송과 터미널 입력은 연결된 상태에서만 처리합니다. [인증과 요청 규약](../apps/core/src/security/README.md)을 참고하세요.

### Google Calendar와 Drive

1. [Google 웹 서버 OAuth 안내](https://developers.google.com/identity/protocols/oauth2/web-server)에 따라 Calendar와 Drive를 사용할 웹 클라이언트를 준비합니다. 등록할 리디렉션 주소는 `<PUBLIC_ORIGIN>/api/google/callback`입니다.
2. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`를 설정합니다. 별도 장기 암호화 키 `GOOGLE_TOKEN_KEY`도 권장합니다. 토큰 키를 바꾸면 재연결이 필요합니다. 기본 시간대는 `AIBO_TIMEZONE=Asia/Seoul`입니다.
3. Core를 다시 시작한 뒤 브라우저에서 동일한 아이보 계정으로 로그인하고 **받은 편지함**에서 Google을 연결합니다. 서버에 연결한 PC 앱은 동의 화면을 시스템 브라우저에서 엽니다. 브라우저에 로그인하지 않았다면 아이보에 로그인한 뒤 받은 편지함에서 **Google 계정 연결**을 누릅니다. 시작부터 콜백까지 같은 브라우저 세션을 유지합니다. 연결이 끝나면 PC에서는 받은 편지함으로, 모바일 후보에서는 브리핑으로 돌아옵니다.

권한은 Calendar 일정과 Drive 메타데이터 읽기입니다. 받은 편지함에서 오늘, 내일, 이번 주, 다음 주를 고를 수 있습니다. 날짜와 시간은 서버에 설정된 시간대를 따릅니다. 계정을 바꾸면 이전 연결에서 아직 도착하지 않은 조회 결과는 버립니다. `오늘 일정 확인해 줘`, `이번 주 일정 보여 줘`, `최근 문서 보여 줘`로 확인합니다. 만료 안내가 나오면 다시 연결하세요. 테스트용 응답에 통과해도 실제 계정 동의가 생기지는 않습니다.

Drive 참조를 보드에 고정하면 공용 카드에는 문서 식별자만 저장합니다. 이름·주소·수정 시각은 보드를 보는 사람의 Google 권한으로 확인합니다. 최근 문서 목록 밖의 자료도 번호로 확인하고, 열람이 거부되면 일반 제목을 표시합니다. 고정해도 Google의 공유 권한은 바뀌지 않습니다. 이전 형식에 남은 제목과 주소는 읽을 때 무시하고 카드를 옮길 때 제거합니다.

### 대화 모델, 지시와 파일

- `AIBO_MODEL_URL`에는 채팅 완성 요청을 받는 **전체 엔드포인트**를 지정합니다. HTTPS 또는 지원하는 로컬 주소를 사용합니다. `AIBO_MODEL`과 필요 시 `AIBO_MODEL_KEY`를 설정합니다. 컨테이너의 `127.0.0.1`은 해당 컨테이너 자신입니다.
- 모델 서버는 채팅 완성 API의 함수 호출과 도구 결과를 지원해야 합니다. PC에서 선택한 AGY는 전용 세션에서 구조화된 호출을 주고받습니다. 호스트가 도구 이름과 인수, 실행 이전의 권한, 저장 결과를 검사합니다. 대화만 가능한 모델은 답변을 줄 수 있지만 도구 호출 없이 원본을 바꾸지 않습니다.
- 연결한 모델에는 요청, 현재 캐릭터, 승인된 작업 기준, 최근 대화와 해당 작업에 필요한 자료가 제공될 수 있습니다. 개인 파일·비공개 대화·일정은 [원문 공유](ux/companion.md#원문을-공유하는-범위)를 통해 대상별로 허용합니다. 비밀정보 탐지는 보조 수단입니다. 인증정보를 대화에 붙여넣지 마세요.
- 원문을 읽은 도구의 결과는 현재 요청을 처리하는 모델이 이어서 쓸 수 있습니다. 원문을 받기 전에 함께 요청한 조회와 사용자가 화면에서 직접 고른 자료를 구분합니다. 원문을 읽은 뒤 새로 추가되는 일정이나 Drive 범위는 별도로 확인합니다. 원문을 받은 AGY 세션은 그 작업이 끝날 때 닫고, 자료 본문을 다음 부탁에 전달하지 않습니다. 외부 모델의 보관 정책은 해당 서비스를 확인하세요.
- 터미널 목록을 조회하면 모델이 현재 작업공간에서 열 수 있는 셸을 순번으로 참조합니다. Core는 같은 요청에서 받은 순번과 현재 세션의 유효성을 확인합니다. 오르카 CLI 조회는 현재 폴더의 워크트리와 그 터미널 수로 제한합니다. 셸에 명령을 자동 입력하지 않습니다.
- 소유자가 지정한 텍스트 자료는 한 번에 최대 24개, 파일별 첫 8 KiB에서 최대 800자를 발췌합니다. `AIBO_MODEL_FILE_CONTEXT=1`이면 선택한 프로젝트 공용 파일을 모델에 전달할 수 있습니다. 기본값에서는 발췌 전송 전에 파일 권한을 확인합니다. 공용 파일 설정만으로 개인 파일이 전송되지는 않습니다.
- 검토를 맡기면 모델이 현재 접근할 수 있는 자료에서 개인 보고서를 만듭니다. 직접 맡긴 일과 연결된 검토만 완료 처리합니다. 원본 이슈 상태는 요청을 따로 받아 변경합니다.

### 오르카와 웹

호스트에서 Orca CLI와 Node.js를 준비합니다. Linux 기본 CLI 이름은 `orca-ide`입니다. 필요하면 `ORCA_CLI_COMMAND`에 설치된 실행 파일 경로를 지정합니다. 프로젝트별로 전용 시험 워크트리를 먼저 연결해 보세요.

```sh
npm ci
npm run relay -- --list
npm run relay -- --project PROJECT_ID --worktree path:/absolute/worktree
```

두 번째 명령에서 확인한 프로젝트 ID와 실제 워크트리 경로를 마지막 명령에 넣습니다. 실행 중인 릴레이만 자신이 연 오르카 세션을 다룹니다. `git status`는 연결한 프로젝트에서 읽기 요청을 보냅니다. 터미널의 일반 명령은 호스트 계정 권한으로 실행될 수 있어 승인 대상을 확인하세요. 세션을 마친 뒤 릴레이를 Ctrl+C로 종료합니다. 비밀키는 로컬 Compose 볼륨에서 읽습니다.

일반 **웹 브라우저**와 **원격 VM** 탭은 해당 사이트가 프레임 표시를 허용해야 합니다. 서버의 별도 워커는 `AIBO_BROWSER_ORIGINS`에 등록한, 운영자가 관리하는 HTTPS 출처에서만 씁니다. 포트가 다르면 별도 출처입니다. `브라우저 열기: https://example.org/report` 형식으로 열거나 세션 소유 웹 탭의 **워커**에서 본인 인증 기기를 고릅니다. 로그인 화면을 직접 다루는 탭과 서버 브라우저의 쿠키는 분리됩니다. 2FA 대상은 같은 출처의 보이는 `autocomplete="one-time-code"` 필드 한 개입니다. 선택한 기기에서 승인하고 120초 안에 입력하면 한 번만 사용합니다. 로그인 결과는 대상 서비스에서 따로 확인합니다.

### 캐릭터와 음성

기본 `characters` 볼륨이나 `CHARACTER_DIR`에 지정한 외부 폴더를 `/data/characters/`로 마운트합니다. `runtime/`은 운영자가 신뢰하는 스크립트만 설치합니다. 파일 배치는 [명세 5장](AIBO-HANDOVER-SPEC.md)의 매니페스트와 일치해야 합니다.

```text
/data/characters/
  runtime/
    pixi.min.js
    live2dcubismcore.min.js
    pixi-live2d-display-cubism4.min.js
  <handle>/
    manifest.json
    model3.json
    … 모델과 텍스처, 모션, 표정 파일
```

이 조합은 Pixi 6 계열로 시험했습니다. ZIP 모델 업로드와 제작소의 활성화는 화면에서 처리합니다. GPU 음성은 [워커 설정](../apps/voice-worker/README.md)을 참고하세요. 기존 Linux Python 3.12 CUDA 패키지와 검증된 가중치를 그대로 읽으려면 `VOICE_SITE_PACKAGES`와 `VOICE_MODELS_HOST_DIR`에 절대 경로를 지정하고 [마운트 구성](../deploy/voice-mounted.yml)을 추가합니다. 기본 하위 폴더는 `whisper-turbo`와 `kurisu`입니다. `VOICE_TTS_SPEAKER_MAP`은 캐릭터의 음성 식별자와 로컬 화자의 대응표입니다.

```sh
docker compose -f deploy/docker-compose.yml -f deploy/voice-mounted.yml up -d --build --wait
```

새 Python GPU 이미지가 필요하면 [GPU 구성 예시](../apps/voice-worker/docker-compose.gpu.example.yml)를 사용할 수 있습니다. 모델 가중치와 SDK는 소스·PC 압축 파일에 들어가지 않습니다.

### 전역 앱과 개인 기억

- **산출물 → 반복 도구**는 `GET /api/workspaces/:workspaceId/apps/catalog`에서 공개 매니페스트를 읽습니다. Core에 등록된 반복 도구만 승격합니다. **API 비용 워치독**은 5분마다 확인합니다. 소유자가 `PUT /api/workspaces/:workspaceId/apps/:id/spend`에 당일 누계를 넣습니다. 미입력 시에는 자료 없음으로 표시합니다. [정산 형식과 MCP 요청 예시](../apps/core/src/apps/README.md)를 참고하세요.
- **아르카디아**는 `/data/arcadia/<workspaceId>/<userId>/`에서 원본, 추가 전용 노트, 직접 허용한 읽기 전용 위키, 승인된 `_index.md`를 분리합니다. 매일 03시에 한 워커가 원본과 반복 패턴을 대조합니다. 저장 전에는 근거를 보고 건너뛸 수 있습니다. [저장소와 복구](../apps/core/src/arcadia/README.md)를 참고하세요.
