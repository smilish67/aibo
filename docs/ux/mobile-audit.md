# 아이보 모바일 현장 후보 검수

2026-12-20 · Core 및 공용 패키지는 이 브랜치와 동일한 소스로 검증 · 모바일 원본 [ba8f51d245bc161eff77f730357f8e977254349e](https://github.com/smilish67/aibo/tree/ba8f51d245bc161eff77f730357f8e977254349e/apps/mobile)

기준 브랜치에는 모바일 패키지 정보만 있었다. 코디네이터 승인으로 후보의 진입점, 빌드 설정, 패키지 정보, 서비스 워커, 에셋, 라이선스, 기존 시험과 소스를 복원했다. 아래 검수는 현장 브랜치용이다. 기기 인수와 통합은 별도다.

## 실제로 재현한 문제와 변경

| 시작과 조작 | 후보에서 관찰한 현상 | 변경 후 확인 |
| --- | --- | --- |
| 홈 원고 작성 → 브리핑 → 이슈 → 홈 → 업무 | 원고가 비었다. | 프로젝트별 원고가 남고 같은 이슈를 다시 읽는다. 스레드 답장 초안도 다른 탭을 거쳐 돌아온다. |
| 프로젝트 한 개, 문서 한 개에서 Enter로 열기 | 카드에 있는 8,192자까지만 읽을 수 있었다. | 읽기 전용 BlockSuite 페이지의 상세에서 권한을 확인하는 문서 API로 마지막 문장까지 읽는다. 수정 요청에는 카드 하나가 참조된다. |
| 두 번째 원격 세션 선택 → 명령 작성 → 보드 → 터미널 | 첫 세션으로 바뀌고 입력이 사라졌다. | 같은 세션과 미전송 명령을 복원한다. 선택한 세션이 사라지면 새 대상을 직접 고를 때까지 명령 입력이 없다. |
| 업무에서 현재 프로젝트만 보기 → 상단에서 프로젝트 변경 | 필터가 이전 프로젝트를 계속 가리켰다. | 업무는 전체 작업공간으로 돌아간다. 현재 프로젝트만 보기를 누르면 새 프로젝트의 빈 목록을 확인할 수 있다. |

홈 원고, 첨부, 터미널 입력과 선택은 로그인한 작업공간의 메모리에만 둔다. 로그아웃 후 로그인하면 홈 원고는 비고 서버에 저장된 자료는 남는다. 오프라인에서 명시적으로 전송한 지시는 공용 클라이언트의 기존 대기열을 쓴다.

## 검수 범위

[브라우저 시험](../../apps/mobile/test/journeys.test.ts)은 프로덕션 모바일 번들, 루프백 Core와 실제 세션 쿠키, WS, 메모리 SQLite, 임시 저장소와 두 임시 계정을 사용한다. Chromium 터치 에뮬레이션 320 × 568에서 키보드와 탭을 함께 썼다. 별도 PWA와 업무 시험은 390 × 844도 다뤘다. 화면, 오디오, 동영상과 추적 파일을 수집하지 않았다.

- **T1.2, T1.3, T4.3** · 음성 서비스 미연결 시 채팅 목록이 접힌 홈에서 텍스트로 시작했다. 서비스 준비 응답과 마이크 권한 거부는 모의 처리했다. 조합 중 Enter와 Esc 이벤트를 합성했다. Arrow Up으로 브리핑을 열고 Esc로 닫았다. Google 미설정 상태에서도 로컬 이슈를 열었다. WS 단절 중 보낸 메모가 복구 후 한 건만 저장됐다. 홈에서 작업을 시작해 앵커를 만들고 긴급 확인에서 인증 승인과 6자리 제출을 수행했다. Core의 실제 일회용 요청을 사용했고 브라우저 주입 대상은 시험 콜백이었다.
- **T2.1, T2.2, T3.2** · 첫 파일 업로드와 지연된 보드 조회에 각각 503을 한 번 주입했다. 원고와 첨부를 유지해 재시도하고 저장한 자료로 이동해 강조를 확인했다. 다운로드 바이트가 일치했고 다른 프로젝트의 같은 파일 ID는 404였다. 외부 계정의 문서 조회는 403이었다. 게스트로 등록한 뒤 공유 보드에서 비공개 스레드 본문과 수정 요청, 터미널 입력이 노출되지 않았다. 소유자는 같은 본문을 읽었다.
- **결과 이동** · 프로젝트가 없는 새 계정과 기존 계정에서 각각 실제 채널을 만들었다. WS와 HTTP에서 같은 응답이 와도 결과는 한 번만 보였다. 채널을 열어 첫 메시지를 쓰고 보낸 내용을 확인했다. 여러 대상의 검증을 위해 별도 시험에서는 HTTP 응답에 `links` 목록을 주입했다. 이슈, 비공개 스레드, 문서, 보고서 제목, 보드 카드, 다른 프로젝트의 읽기 전용 보드로 이동했다. 없는 채널, 스레드, 프로젝트와 잘못된 ID를 숨겼다. 보고서의 표와 강조를 보존하고 외부 이미지를 자동으로 요청하지 않았다.
- **첫 프로젝트** · 처음 채널을 만들고 남긴 답변과 초안을 첫 프로젝트에서 이어 본다. 프로젝트 생성 답변이 늦으면 그사이에 적은 문장을 우선한다. 두 번째 프로젝트에는 첫 대화와 초안이 표시되지 않는다. 서버가 생성 작업을 마친 직후 HTTP 응답만 유실한 경우를 재현했다. 원문을 Enter로 다시 보내거나 새 초안을 쓰는 중 ‘다시 보내기’를 눌러도 기존 워크스페이스 주소와 요청 번호를 쓴다. 두 경우 모두 프로젝트는 한 개만 남는다. 이 복구 정보는 현재 로그인한 창 안에서 보존한다.
- **재시도와 초안** · 오프라인 요청의 재전송을 403으로 한 번 거절했다. 사용자가 다시 시도할 때 처음 요청의 식별자를 유지했다. 그동안 작성한 글은 남고, 음성으로 받아쓴 내용도 전송 전 검토할 수 있다.
- **T4.3 터미널** · 릴레이 미연결 오류에서 다시 시도한 후 실제 Core 릴레이와 페어링된 모의 호스트에 명령 및 Ctrl+C, Tab, ↑, ↓를 전달했다. 거절한 작업은 호스트에 도달하지 않았고 승인한 작업은 한 번 도달했다. 운영체제 셸 명령은 실행하지 않았다.
- **T5.1** · 비어 있는 전역 앱에서 시작해 이슈 완료율 도구를 대화로 생성하고 데스크톱 승격 단계는 Core 훅으로 수행했다. 모바일에서 직접 점검한 값이 브리핑의 이슈 완료 전 0%에서 완료 후 100%로 바뀌었다. 예약 실행과 비용 도구의 슬라이더는 이 시험 범위 밖이다.

## 실행과 판정

저장소 루트에서 Node 22.17.0을 사용했다. 외부 서비스와 캡처 설정 없이 재현하는 명령은 다음과 같다.

```sh
npm ci --no-audit --no-fund
npm run build -w @aibo/canvas-bridge -w @aibo/desktop
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 npm run build -w @aibo/mobile
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 npm run verify
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 npm run test:ux
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 node --import tsx --test --test-concurrency=1 apps/mobile/test/*.test.ts
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 node --import tsx --test --test-concurrency=1 tests/acceptance/work/plane-mobile.mjs
node_modules/.bin/tsc --noEmit --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --allowImportingTsExtensions --resolveJsonModule --types node,vite/client --strict --skipLibCheck apps/mobile/test/journeys.test.ts
env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 npm run test:cross
```

모바일 빌드와 형 검사를 통과했다. 모바일 시험 결과는 집계 19건으로, 세부 여정 16건과 이를 묶는 상위 시험 한 건, 390px 홈과 PWA 오프라인 재시작 두 건을 포함한다. 음성 인식과 실제 장치 성능은 이 수치에 포함하지 않는다. [UX 규칙 6절](../UX-RULES.md)의 독립 검수와 아래 실기기 인수는 별도로 관리한다.

## 원본과 차이, 남은 검수

[후보의 대응표](../../apps/mobile/README.md)와 [MIT 고지](../../apps/mobile/public/ORCA-LICENSE.txt)를 유지했다. Lovecast Inc. © 2026 [Orca 4bc25c26e](https://github.com/smilish67/aibo/tree/4bc25c26e6925c18d440acee96522eb1917e4468/mobile/src)의 키 반복, 생성 잠금, 키 목록을 대조했다. 후보의 `src/orca/`는 그대로이며 `src/terminal.tsx`가 세션별 입력을 보존한다. 텍스트 출력과 네 개의 키를 지원한다.

[Buzz ThreadPanel](https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ThreadPanel.tsx), [Plane peek](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/peek-overview/view.tsx), [AFFiNE 문서 모드](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/view-extensions/editor-view/doc-mode-service.ts)는 대상 유지와 모드 동작을 참고했다. 외부 코드를 새로 편입하지 않았다. 기존 공용 [채널](buzz-implementation.md), [이슈](plane-implementation.md), [문서](editor-implementation.md) 컴포넌트를 사용했다. 문서 상세는 서버의 전체 일반 텍스트를 보여 주며 서식, 임베드와 캔버스 도형을 재현하지 않는다.

T4.1–T4.3 실기기 인수에는 실제 5G와 Tailscale, 소프트웨어 키보드, 외부 모델과 런타임, 음성 입출력 및 발화 중 60fps 측정, 실제 원격 브라우저 인증과 만료, Google 계정 재인증, 페어링된 오르카가 필요하다. 이 검수에서 실서비스 자격 증명, GPU 또는 실사용 계정을 쓰지 않았다.
