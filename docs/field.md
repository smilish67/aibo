# T4.3 휴대폰 확인

[검증표](verification.md) · [운영](operations.md)

**아직 남은 판정은 실제 휴대폰의 5G Tailscale 경로입니다.** 화면 크기를 맞춘 Chromium과 사설 테스트 노드로 음성·승인·오르카를 시험할 수 있습니다. 이 결과로 기기 주사율, 실제 마이크, 이동통신망을 판정할 수는 없습니다.

## 후보 빌드

기준 브랜치 `smilish67/aibo-ux`에서 실행합니다. Node.js 22.17 이상, Git, Chromium headless shell, Docker Compose와 실행 중인 음성 워커가 필요합니다. 저장소에 캐릭터나 런타임을 복사하지 않습니다.

```sh
git fetch origin smilish67/aibo-ux-field
npm ci
npx playwright install --only-shell chromium
npm run preview:mobile
```

[빌드 스크립트](../scripts/mobile-preview.sh)는 현재 커밋과 [고정된 모바일 후보](../deploy/mobile-candidate.txt)의 `apps/mobile`만 임시 폴더에 풀고 새로 설치합니다. 형 검사와 브라우저 시험이 모두 끝나면 `.cache/mobile-preview`에 정적 파일을 배치합니다. 두 커밋은 `.cache/mobile-build.txt`에 기록합니다.

일반 개발 서버에 미리보기를 함께 올리려면 [모바일 오버레이](../deploy/mobile-preview.yml)를 마지막에 적용하고 Core를 다시 만듭니다. 커밋과 DB는 변경되지 않습니다. 기존 GPU 설정을 쓰고 있다면 그 오버레이도 유지합니다.

```sh
docker compose -f deploy/docker-compose.yml -f deploy/mobile-preview.yml up -d --build --wait
```

주소는 [로컬 미리보기](http://127.0.0.1:4310/mobile/)입니다. 이 주소를 **PC**에서 열면 이 PC의 평소 작업공간을 사용합니다. 휴대폰의 `127.0.0.1`은 휴대폰 자신을 가리킵니다.

## 별도 시험 서버

[시험 실행기](../tests/stage/field.mjs)는 `127.0.0.1:4311`에 일회용 Core를 띄웁니다. 메모리 DB와 임시 저장소를 사용하고 캐릭터는 읽기 전용입니다. 일반 계정, 실제 Google, 외부 대화 모델과 운영 DB를 연결하지 않습니다. 별도 실습 페이지가 빈 입력란에서 여섯 자리 숫자를 받은 뒤 지워진 횟수만 집계합니다. Tailscale 설정은 변경하지 않습니다.

기본 Compose 프로젝트 이름 `aibo`, `aibo-aibo-core` 이미지, `aibo_voice` 내부망, `aibo_default`, `aibo_characters` 볼륨과 활성화 가능한 `amadeus`가 필요합니다. 다른 이름을 쓸 때는 `AIBO_STAGE_IMAGE`, `AIBO_VOICE_NETWORK`, `TEST_CHARACTER_VOLUME`, `TEST_CHARACTER`를 확인합니다. 시험용으로 허가된 별도 오르카 워크트리를 사용하세요. 아래 경로는 실제 시험 경로로 바꿉니다.

```sh
npm run field:mobile -- --smoke --worktree path:/absolute/test-tree
```

로컬 예행연습에서 두 세션, 일회성 승인, 입력 후 삭제, 오르카 `pwd`가 성공하면 임시 컨테이너를 닫습니다. `--worktree`를 생략하면 터미널 검증을 건너뜁니다.

## 실제 5G 절차

1. 시험 기기와 서버만 접근 가능한 개인망을 사용합니다. Tailscale 노드 이름과 비어 있는 HTTPS 포트를 확인하세요. 예시 이름과 포트는 실제 환경으로 바꿉니다. 기존 라우팅은 유지합니다.
2. 아래 명령으로 시험 서버를 먼저 준비합니다. 이 시험에서만 쓸 12자 이상의 비밀번호를 터미널에 입력합니다. 시험용 계정 `mobile@example.invalid`, 프로젝트와 이슈 `DR-1`이 만들어집니다. 실행기의 준비 안내를 확인합니다.

```sh
npm run field:mobile -- --origin https://host.example.ts.net:10443 --worktree path:/absolute/test-tree
```

3. 호스트에서 허가받은 경우에만 별도 터미널로 [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)를 실행합니다. Windows에서 Tailscale이 실행된다면 Windows 쪽에서 로컬 주소에 먼저 접근 가능한지 확인하세요. 기존 서비스의 설정은 재설정하지 않습니다.

```sh
tailscale serve status
tailscale serve --https=10443 http://127.0.0.1:4311
```

4. 휴대폰의 Wi-Fi를 끄고 실제 5G와 Tailscale을 확인합니다. `https://host.example.ts.net:10443/mobile/?field=1`에서 시험 계정으로 로그인합니다. 비공개 탭을 사용하면 시험 후 기기 데이터를 분리하기 쉽습니다.
5. 아래 표의 각 동작을 수행합니다. 코드나 계정 정보를 녹화하거나 결과에 첨부하지 마세요.
6. 시험을 마친 뒤 Serve를 실행한 전용 터미널에서 Ctrl+C로 해당 전달을 종료합니다. `tailscale serve status`에서 기존 전달이 그대로인지 확인합니다. 실행기에서 `q`를 입력해 임시 컨테이너와 이번에 연 오르카 세션을 닫고, 휴대폰의 시험 탭도 닫습니다.

| 확인 | 동작과 관찰 |
| --- | --- |
| 음성·화면 | **음성 대화 시작**을 누르고 “지금 남은 이슈를 확인해 주세요”라고 말합니다. 발화와 입 모양, 자막, 응답이 끝난 뒤 DR-1 상세로 이동하는지 봅니다. 홈에서 여러 차례 반복하고 현재 FPS와 발화 중 평균을 기록합니다. 진단 표시는 최근 발화 중 표본 최대 30개만 이 기기에서 계산합니다. |
| 받아쓰기 취소 | 마이크 권한을 묻거나 받아쓰는 중에 **음성 입력 취소**를 누릅니다. 브리핑 열기와 화면 잠금도 각각 시험합니다. 마이크가 꺼지고 돌아온 뒤 이전 문장이 입력되거나 전송되지 않아야 합니다. |
| 승인과 입력 | 홈으로 돌아간 뒤 실행기에서 Enter를 누릅니다. 휴대폰 브리핑에서 **인증 승인**을 누르고 임의의 시험용 숫자 여섯 개를 전송합니다. `s`로 확인하면 입력 후 지운 횟수가 1회 증가하고 세션은 `active`입니다. |
| 입력 중 중단 | 전송 전 휴대폰을 잠근 후 다시 엽니다. 새로 확인한 요청에는 이전 숫자가 남아 있지 않아야 합니다. 전송 중 서랍을 닫았다 열어도 같은 요청은 한 번만 처리되어야 합니다. |
| 120초 만료 | Enter로 새 요청을 보냅니다. 120초 이상 기다려 요청이 사라지는지 확인합니다. `s`를 눌렀을 때 횟수는 그대로이고 세션은 `waiting_2fa`입니다. |
| 오르카 | **프로젝트 → 오르카 터미널 → 새 세션**에서 `pwd`와 `git status --short`를 실행하여 연결한 시험 워크트리의 출력인지 확인합니다. 실습 릴레이는 이 두 줄 명령만 전달합니다. |
| 연결 복구 | Tailscale을 잠시 끊고 `메모: 복구 확인`을 전송합니다. 복구 후 보드에서 한 번만 생성되었는지 확인합니다. |

기기 모델·OS·브라우저, 주사율, 5G 여부, 시험 시각, 두 빌드 커밋, 발화 중 수치와 위 항목별 결과만 남깁니다. 최대값 한 번으로 60fps 대화 성공을 판정하지 않습니다. 실측을 검토하고 9장 기준을 만족한 뒤 모바일 후보를 통합합니다.
