# 핸드오버 검증표

> 이 문서는 첫 핸드오버 당시의 기록입니다. 이후 [통합판 화면과 검증 결과](ux/verification.md), [Windows에서 시작하기](../README.md)를 확인하세요. 휴대폰 앱은 그 뒤에 [새로 만들어](ux/mobile.md) 저장소에 합쳤습니다. T4.3의 후보와 수치는 예전 앱의 것입니다.

2026-12-18 · [제품 명세 9장](AIBO-HANDOVER-SPEC.md) · [운영](operations.md) · [휴대폰 시험 절차](field.md)

**13개 중 12개 작업이 각각의 완료 기준을 시험으로 통과했습니다.** T4.3은 구현과 예행연습까지 진행했습니다. 5G 실기기 결과가 없어 모바일 소스를 합치지 않았습니다. T5.1·T6.1의 모바일 상호작용은 동일한 모바일 후보를 결합한 시험 환경에서 확인했습니다. 제품 전체의 실기기 승인은 열려 있습니다.

## 작업별 판정

| 작업 | 판정 | 검증한 동작과 범위 |
| --- | --- | --- |
| T1.1 | 통과 | Compose에서 Core·PostgreSQL 17·음성 워커 기동. `/health`가 PostgreSQL, 마이그레이션 4개, 프로토콜 1을 보고했습니다. 명세·Zod·DB 등 16개 파일의 해시를 검사했습니다. |
| T1.2 | 통과 | 계정·기기 로그인, 워크스페이스·프로젝트 CRUD, 실제 WebSocket 접속과 재접속, 로그아웃, 오프라인 전송과 탭 사이 중복 억제. [인증](../apps/core/test/security.test.ts) · [오프라인](../apps/core/test/offline.test.ts) |
| T1.3 | 통과 | Google 응답을 시험 데이터로 교체해 PKCE, 토큰 보관·갱신, 오늘·이번 주 일정과 Drive, 재인증을 검사했습니다. Tier 2는 승인 전·거부 후·재사용 시 실행이 막힙니다. 실계정 동의는 별도입니다. |
| T2.1 | 통과 | SQLite·PostgreSQL에서 이슈 채번, 다섯 상태, 전환·필터·댓글을 시험했습니다. 목록·칸반·상세와 키보드 조작은 [브라우저 시험](../tests/acceptance/work/work.test.mjs)에서 확인했습니다. |
| T2.2 | 통과 | 전송 이벤트에서 응답을 기다리지 않고 즉시 표시하고 서버 ACK와 대조합니다. 스레드, 멘션, 리액션, 역방향 스크롤, 읽음, 검색, 권한 해제, 보드 참조와 이슈 승격을 확인했습니다. 0ms는 네트워크 왕복값이 아닌 전송 전 대기 설정입니다. |
| T3.1 | 통과 | 프로젝트별 탭과 복원, 레일 축소, 전역 뷰에서 오른쪽 패널 유지, Esc 복귀. [데스크톱](../tests/acceptance/desktop/desktop.test.mjs) · [Electron](../apps/desktop/native/test/desktop.mjs) |
| T3.2 | 통과 | BlockSuite에서 카드 두 개 드래그 → 질의 → 실제 WS로 2.5초 강조. 이슈·메시지 연결과 상태 배지, 저장한 문서·자막 미리보기, 허용된 도구 승격까지 검사했습니다. [산출물](../tests/acceptance/desktop/artifact.test.mjs) |
| T3.3 | 통과 | 파일 뷰어 안의 변경점 전환, 앵커 색과 소유 탭만 닫기, 로그인 인수와 50/50 분할·반환을 확인했습니다. 일반 웹 프레임과 워커는 서로 쿠키를 넘기지 않습니다. |
| T4.1 | 통과 | 격리한 Tailscale 두 노드와 실제 로컬 GPU에서 한국어 합성·인식·응답을 왕복하고 오디오, `voice:frame`, 자막과 입 모양을 검사했습니다. 녹음 입력은 시험용 합성 음성을 사용했습니다. [네트워크 시험](../tests/stage/tailnet.sh) |
| T4.2 | 통과 | 외부 마운트의 실제 모델을 읽고 제작소에서 매핑·장착 후 데스크톱과 모바일에 렌더링했습니다. 제작소와 오른쪽 초상화에 동시에 그림이 나타나는지, 새로고침과 제작소 재진입 후에도 유지되는지 각 화면의 픽셀과 WebGL 오류를 검사합니다. 모델과 Cubism은 Git과 배포본에서 제외합니다. [마운트](../tests/stage/probe.mjs) · [제작소](../apps/core/test/characters.test.ts) · [동시 표시](../tests/stage/onboard.mjs) |
| T4.3 | **실기기 대기** | 4탭, HUD, 브리핑, 읽기 전용 보드, 끊김 복구, 음성 답변이 끝난 뒤 이슈 상세 이동, 선택 기기 승인, DOM 입력·삭제, 실제 120초 만료, 오르카 `pwd`와 `git status --short`를 예행연습했습니다. 실제 5G Tailscale에서 휴대폰 60fps 대화와 같은 동작을 다시 확인해야 합니다. [후보](https://github.com/smilish67/aibo/tree/820157a20219106429a7c50ea2d13dccc79724fe/apps/mobile) |
| T5.1 | 통과 | 비용 워치독 승격, 예약 실행, 중복 방지, MCP 호출, 모바일 시트에서 한도 50→45 변경과 바로 점검을 확인했습니다. 시각과 정산 자료는 시험 입력입니다. [전역 앱](../tests/acceptance/memory/watchdog.test.mjs) |
| T6.1 | 통과 | 원본과 후보 대조, 동시 실행 잠금, 하루 한 질문, 취소·승인 분리, 승인한 규칙만 반영합니다. 긴 규칙 17개 24,250바이트, 짧은 규칙 220개 중 최신 200줄 유지 확인. 날짜만 앞당기고 실제 파일을 썼습니다. [승인](../tests/acceptance/memory/arcadia.test.mjs) · [저장 상한](../tests/acceptance/memory/limits.test.mjs) |

Drive의 오래된 문서, 권한이 없는 사용자, 응답 지연 중 멤버 제외와 연결 복구도 시험합니다. [권한·응답 검사](../apps/core/test/drive-live.test.ts)는 SQLite와 임시 PostgreSQL을 사용합니다. [데스크톱 표시 검사](../tests/acceptance/desktop/drive.test.mjs)는 승인한 개인별 제목이 카드 이동 때 다른 사람에게 공유되지 않는지 확인합니다.

## 수치 해석

격리 재설치 시험 `92d49e88`에서 인증을 포함하는 루프백 HTTP 요청을 한 번씩 측정했습니다. 서빙 중인 사용자 DB에는 시험 자료를 넣지 않습니다. 요청별로 100ms 이내인지 검사하며 장기 부하 분포나 인터넷 지연을 나타내지 않습니다.

| 저장소 | 생성 | 상태 변경 | 필터 | 댓글 |
| --- | ---: | ---: | ---: | ---: |
| SQLite | 10.14ms | 8.42ms | 4.93ms | 6.37ms |
| PostgreSQL 17 | 19.72ms | 9.51ms | 5.00ms | 5.16ms |

390×844 Chromium에서 같은 외부 모델을 렌더링하고 다중 샘플링을 비교했습니다. 고밀도 화면을 모사한 5.6초 동안 52.47fps에서 57.12fps로 개선됐습니다. 25ms를 넘긴 프레임 간격은 14회에서 4회로 줄었습니다. 일반 배율에서 같은 비교를 두 번 반복한 결과는 58.32·59.54fps와 59.64·60.00fps였습니다.

변경 후 사설망 예행연습에서 가입 → 첫 프로젝트 만들기 → 제작소 장착 → 새로고침 복원부터 직접 시험했습니다. 소프트웨어 그래픽과 시험 마이크에서 GPU 합성 답변이 재생되는 동안 렌더러가 새로 보고한 표본만 집계합니다. 실기기 결과는 아직 없습니다.

| 질의 | 발화 중 1초 표본 수 | 평균 | 입 벌림 계수 최대값 |
| --- | ---: | ---: | ---: |
| 남은 이슈 조회 후 상세 화면으로 이동 | 4 | 60.0fps | 0.857 |
| 일정 요청 후 Google 미연결 안내 | 7 | 60.0fps | 0.745 |

## 반복 검사

Linux의 Node.js 22.17 이상, npm, Git, Docker Compose v2, OpenSSL, Playwright Chromium headless shell을 준비합니다. Windows용 패키지와 데스크톱 호스트 시험은 [네이티브 안내](../apps/desktop/native/README.md)를 참조하세요.

```sh
npm ci
npx playwright install --only-shell chromium
npm run verify:release
```

[검사 스크립트](../scripts/verify-release.sh)는 **커밋된 HEAD**를 임시 복제해 로그인과 계약 검사, 실제 120초 경과, 빌드, 화면 조작, 오디오 변환, 임시 PostgreSQL, 아르카디아 상한, 휴대폰 앱과 교차 검사, 외부망 없는 Python 시험을 차례로 실행합니다. 네이티브 호스트까지 검사하려면 Xvfb와 사용자 네트워크 네임스페이스를 지원하는 환경에서 `AIBO_VERIFY_NATIVE=1 npm run verify:release`를 사용합니다. `npm run verify`는 빠른 계약·형·서버 단위 검사입니다.

### 실제 리소스를 사용하는 별도 시험

[캐릭터와 GPU 장착](operations.md)을 완료한 전용 시험 환경에서 실행합니다. 오르카 선택자는 시험용 워크트리 경로로 바꿉니다. Linux의 `/dev/net/tun`과 컨테이너 내부 가상 네트워크를 사용할 수 있어야 합니다.

```sh
npm run build -w @aibo/mobile
npm run test:stage
AIBO_PREVIEW=1 AIBO_LAB_FULL=1 AIBO_SPEECH_SPOTLIGHT=1 \
  AIBO_ORCA_TEST_WORKTREE=path:/absolute/test-tree npm run test:tailnet
```

임시 Headscale 제어 서버와 Tailscale 노드 두 개가 Docker 내부망에 생성됩니다. 시험 계정과 DB는 임시 Core에만 있습니다. 사용자의 개인망 설정을 변경하지 않습니다. `AIBO_ORCA_TEST_WORKTREE`가 없으면 오르카 시험은 생략됩니다. [별도 휴대폰 시험](field.md)을 완료하기 전에는 T4.3을 통과로 기록하지 않습니다.
