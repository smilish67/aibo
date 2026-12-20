<p align="center">
  <img src="docs/brand/aibo.svg" width="100%" alt="Aibo — 노을이 지는 작업실, 모니터에 나란히 열린 대화와 원고">
</p>

<h1 align="center">아이보와 함께 쓰는 작업실</h1>

<p align="center">
  좋아하는 캐릭터에게 일을 맡기고, 함께 보던 자료에서 다시 시작하세요.
</p>

<p align="center">
  <a href="docs/ux/desktop-pc.md">데스크톱 시작하기</a>　·　
  <a href="docs/ux/companion.md">아이보에게 말 걸기</a>　·　
  <a href="https://github.com/users/smilish67/projects/7/views/2">진행 보드</a>　·　
  <a href="https://github.com/smilish67/aibo/milestones">마일스톤</a>　·　
  <a href="https://github.com/smilish67/aibo/issues">남은 일</a>
</p>

## “우리 어디까지 했지?”

> [다음 버전에서 검증 중인 경험](https://github.com/smilish67/aibo/milestone/3)입니다. 세션 이어가기와 스레드 요약은 검사를 마친 뒤 이 브랜치에 반영합니다.

어제는 원고를 검토하다가 창을 닫았습니다. 오늘은 파일 이름도, 어느 탭에서 이야기했는지도 가물가물합니다.

아이보에게 물어보세요. 지금 작업공간에서 마지막으로 맡긴 일과 검토 결과를 찾아 줍니다. 보고서를 열면 어떤 원고를 읽었는지, 무엇이 남았는지 확인할 수 있습니다.

> **나**　이어서 검토해 줘.

아이보가 원본을 다시 읽습니다. 대화에는 짧게 답하고, 자세한 내용과 근거는 같은 세션에 새 Markdown 보고서로 남깁니다. 그동안 다른 글을 쓰고 있었다면, 다 쓴 뒤 **결과 보기**를 누르세요. 쓰던 곳에서 커서를 빼앗지 않습니다.

### 한 번 맡겨 보기

| 지금 보고 있는 것 | 이렇게 말해 보세요 | 어디에 남나요? |
| --- | --- | --- |
| 캐릭터에게 건넨 원고 | 이 자료 검토를 맡아 줘 | 홈에서 다시 열 수 있는 개인 보고서와 검토 세션 |
| 채널의 대화 한 줄 | 이거 이슈로 만들어 줘 | 원래 대화로 돌아갈 수 있는 프로젝트 이슈 |
| 이슈의 상세 화면 | 이 이슈 검토를 맡아 줘 | 기한, 댓글, 관련 이슈를 근거로 정리한 다음 단계 |
| 채널의 스레드 | @아이보 이 스레드 질문과 남은 일 정리해 줘 | 함께 읽던 스레드의 답글 |

[첫 문서를 쓰고 채널에서 이슈를 만드는 과정](docs/ux/workflow.md)에서 직접 따라 해 볼 수 있습니다.

## 같은 프로젝트, 각자의 책상

**프로젝트 홈과 문서**는 함께 씁니다. 원고 한 편을 페이지에서 쭉 읽거나, 같은 문서를 캔버스로 열어 자료를 펼쳐 놓을 수 있습니다. [홈과 문서 살펴보기](docs/ux/project-home.md)

**작업공간**마다 폴더나 Git 워크트리, 탭, 세션을 따로 둡니다. 자료 조사에 쓴 웹 탭을 그대로 두고 개발 작업공간의 터미널로 옮겨 가세요. 한 세션에서 연 탭은 같은 색으로 표시되고 함께 닫을 수 있습니다.

**캐릭터**는 대화하고 결과를 안내하는 동료입니다. 아마데우스는 연결할 수 있는 첫 캐릭터입니다. 대화를 맡는 모델인 **브레인**과 터미널마다 쓸 에이전트는 따로 고릅니다. **아르카디아**가 제안한 작업 규칙은 근거를 읽고 직접 저장한 뒤부터 적용됩니다.

## 시작하기

### Windows에서 내 PC로

[Windows x64 로컬판 빌드 안내](apps/desktop/native/README.md#self-contained-windows-local-review-edition)에서 서명되지 않은 테스트용 ZIP을 만드는 방법을 확인하세요. 이미 `Aibo-Local-1.0.0-win32-x64.zip`이 있다면 **전체를 새 폴더에 풀고 `Aibo.exe`**를 엽니다.

1. 이 PC에서 쓸 계정을 만들고 **프로젝트** 옆 `+`를 누릅니다. 이름만 정하면 전용 폴더와 이슈 키가 준비됩니다. 기존 폴더나 Git 저장소도 연결할 수 있습니다.
2. <kbd>Ctrl</kbd> + <kbd>,</kbd>로 설정을 엽니다. AGY가 감지되면 기본 대화 모델은 Gemini Neon (High)입니다. 일반 대화에는 연결된 모델이 필요합니다.
3. <kbd>Ctrl</kbd> + <kbd>T</kbd>로 웹이나 터미널을 엽니다. 작업 세션에 연결하거나 사용할 에이전트를 직접 선택할 수 있습니다.

로컬판은 전용 서버를 `127.0.0.1:4317`에서 자동으로 실행합니다. 자료는 `%APPDATA%\AiboLocalReview`에 남고 마지막 창을 닫으면 서버도 종료됩니다. [이전 버전에서 옮기기와 캐릭터 설정](docs/ux/desktop-pc.md)

<details>
<summary><strong>별도 서버로 운영하기</strong> · Google 연동, 원격 VM, 상시 실행</summary>

Docker Compose v2가 있는 호스트에서 저장소 루트로 이동한 뒤 실행합니다.

```sh
docker compose up -d --build --wait
docker compose ps
curl -f http://127.0.0.1:4310/health
```

[아이보 열기](http://127.0.0.1:4310/)에서 **처음이신가요? 계정 만들기**를 선택하세요. 첫 계정에 호스트 터미널과 브라우저 워커를 연결할 운영 권한이 주어집니다. 다른 기기의 접근을 허용하기 전에 본인 계정을 먼저 만드세요.

이 구성에서는 브라우저를 닫아도 서버가 계속 실행됩니다. `docker compose stop`으로 멈추고 `docker compose start --wait`로 다시 시작합니다. 음성, 예약 점검, 아르카디아도 서버와 함께 멈춥니다. [서버 운영 안내](docs/operations.md)

</details>

<details>
<summary><strong>소스에서 실행하고 검증하기</strong> · Node.js 22.17 이상</summary>

저장소 루트 또는 소스 ZIP의 `aibo` 폴더에서 실행합니다. `DATABASE_URL`을 지정하지 않으면 개발 서버는 SQLite를 사용합니다.

```sh
npm ci
npm run verify
npm run build -w @aibo/canvas-bridge -w @aibo/desktop
npm run dev
```

전체 빌드와 모바일 UX 검사는 고정된 모바일 검수본과 Chromium을 사용합니다. ZIP이나 얕은 복제본에서도 다음 순서로 준비할 수 있습니다.

```sh
npm run prepare:field
npx playwright install chromium --only-shell
npm run build
npm run test:ux
```

검수본은 `tests/field-candidate`에만 풀립니다. `npm run contracts`가 [패키지 경계](docs/interfaces.md)와 [고정 계약](docs/contracts.lock.json)을 확인합니다. [전체 검증 절차](docs/verification.md)

</details>

## 만들고 있는 것

[제품 로드맵](https://github.com/users/smilish67/projects/7)에서 마일스톤별 티켓을 열면 완료 조건과 검증한 버전을 볼 수 있습니다. 실제 기기나 계정이 필요한 항목은 [실환경 검증](https://github.com/users/smilish67/projects/7/views/3)에 모았습니다.

[화면별 지원 범위](docs/ux/verification.md)에는 아직 구현하지 않은 동작도 적어 두었습니다. [모바일 후보](https://github.com/smilish67/aibo/tree/smilish67/aibo-ux-field/apps/mobile)는 [5G 실기기 검증](docs/field.md)을 마칠 때까지 별도 브랜치에서 관리합니다.

기여하실 때는 [제품 명세](docs/AIBO-HANDOVER-SPEC.md), [UX 규칙](docs/UX-RULES.md), [사용 경험과 검수 기준](docs/ux/experience.md)을 함께 읽어 주세요.

---

이 통합판은 [GNU AGPL-3.0-only](LICENSE)로 공개합니다. 이전 MIT 허가와 원본별 고지는 [NOTICE](NOTICE.md)에 보존합니다. [오픈소스 적용 범위](docs/ux/upstream.md)에서 각 프로젝트를 어떻게 활용했는지 확인할 수 있습니다.

캐릭터 모델, Live2D Cubism 런타임, 음성 가중치와 개인 로그인 정보는 배포본에 포함되지 않습니다. 사용 권한이 있는 리소스를 실행 환경에서 따로 연결하세요.
