# 아이보 검증 방법

Node.js 22.17 이상에서 저장소 루트를 기준으로 실행합니다. 개발용 패키지 버전은 `package-lock.json`에 고정되어 있습니다. 아래의 숨김 창 검사는 실제 앱 프로필과 분리된 임시 폴더를 만들고 종료 후 지웁니다.

## 소스와 데스크톱

```sh
npm ci
npm run check
node scripts/native-notices.mjs
```

`npm run check`는 타입 검사, 일반 테스트, 프로덕션 빌드를 순서대로 실행합니다. 일반 테스트에서 건너뛴 운영체제·화면 검사는 해당 환경에서 아래와 같이 따로 켤 수 있습니다. 배포 파일은 [패키징 안내](packaging.md)에서 만듭니다.

Linux 데스크톱용 라이브러리와 Xvfb가 설치된 환경에서는 다음과 같이 실행합니다. 실제 사용자 창 대신 가상 디스플레이와 숨김 창을 사용합니다.

```sh
ORCA_BACKGROUND_LAUNCH=1 DISABLE_SYSTEM_FONTS_LOAD=1 \
  AIBO_CONNECTORS_SMOKE=1 AIBO_TASKS_SMOKE=1 AIBO_SURFACE_SMOKE=1 \
  xvfb-run -a npm test

ORCA_BACKGROUND_LAUNCH=1 xvfb-run -a --server-args="-screen 0 1600x1080x24" \
  node scripts/smoke.mjs
```

WSL에서 Windows PowerShell과 한국어 OCR을 사용할 수 있으면 첫 명령에 `AIBO_WINDOWS_OCR_SMOKE=1`도 추가합니다. 순수 Linux에서는 이 검사를 생략하세요. 합성한 PNG 한 장을 Windows 문자 인식기에 보냅니다.

패키지 테스트에서 Linux는 다음과 같이 실행합니다. `AIBO_PROOFS`는 선택 사항입니다. 지정하면 가상 자료로만 구성한 예시 화면을 저장합니다.

```sh
ORCA_BACKGROUND_LAUNCH=1 AIBO_PROOFS="$PWD/.local/proofs" \
  AIBO_EXECUTABLE="$PWD/artifacts/Aibo-0.1.0-linux-x64/Aibo" \
  xvfb-run -a --server-args="-screen 0 1600x1080x24" node scripts/smoke.mjs
```

Windows에서는 압축을 푼 새 폴더에서 먼저 [설치 파일 검증](packaging.md)을 마치세요. 아래는 Node.js, Playwright Core를 사용할 수 있는 Windows PowerShell에서 저장소 루트를 기준으로 실행합니다.

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'
$env:AIBO_EXECUTABLE = (Resolve-Path .\artifacts\Aibo-0.1.0-win32-x64\Aibo.exe).Path
node scripts/smoke.mjs
node scripts/windows-smoke.mjs
```

- `smoke.mjs`는 새 대화, 파일을 캐릭터에게 놓기, 캐릭터 생성, 기억, 협업 검토와 결과 저장, 검색 결과 묶기, 티켓과 일정 연결, 주간 배치, 설정, 미니 창, 재시작과 종료를 검사합니다.
- `windows-smoke.mjs`는 한국어 시스템 음성 합성 결과를 재생 없이 확인합니다. 합성 그림의 글자 인식과 캐릭터 내보내기·다시 불러오기도 확인합니다. 한국어 시스템 음성과 한국어 OCR 팩이 필요합니다.
- `AIBO_TEST_CACHE`에 [대화 모델 설치 자료](../src/main/providers/ONDEVICE.md)와 [음성 인식 실행기 및 Small 모델](../src/main/hearing/HEARING.md)을 함께 모은 폴더를 지정하면 Windows 임시 프로필의 오프라인 설치, 두 차례 대화와 문서 내보내기도 확인합니다. 자료는 테스트에서 자동으로 다운로드하지 않습니다.

## 선택한 설치본과 호환성

- `scripts/rig-smoke.mjs`는 사용 권한이 있는 로컬 파일에 한해 실행하세요. `AIBO_TEST_VRM`에 VRM 1.0 파일을 지정하거나 `AIBO_TEST_LIVE2D`와 `AIBO_TEST_CORE`, `AIBO_TEST_ADAPTER`에 사용자가 설치한 파일을 지정합니다. 기본 캐릭터로 조용히 대체되었을 때 통과하지 않도록 WebGL 그리기 호출을 확인합니다.
- `scripts/amadeus-smoke.mjs`는 신뢰하는 Windows용 Amadeus가 있는 경우에만 `AIBO_CHECK_AMADEUS=1`과 Windows용 `AIBO_EXECUTABLE`을 지정해 실행합니다. 설치 메타데이터, 현재 캐릭터 파일과 런타임을 읽고 임시 아이보 프로필에 복사합니다. 승인 만료 처리, 재실행, 중복 방지 및 음성 연결 해제를 확인합니다. 실제 대화, 마이크 녹음, 음성 모델 추론은 실행하지 않습니다.
- Makara, Plane, Sekai, Planetarium과 MCP 검사는 테스트용 데이터와 모의 응답을 사용합니다. 실제 계정과 서버의 권한, 서버별 버전 차이, 네트워크 상태는 실제 연결 시 따로 확인해야 합니다. 임의의 사용자 창을 대상으로 하는 입력 테스트는 실행하지 않습니다.

## 0.1.0 배포 점검

- Windows x64와 Linux x64에서 패키지를 실행해 종료 후 재시작과 상태 복구를 확인했습니다. macOS 및 ARM 기기에서는 실행을 확인하지 않았습니다.
- 소스 분석은 [기준 커밋에서 재현](orca-study.md)하고, 생성한 두 JSON을 저장소의 결과와 파일 단위로 비교했습니다.
- 두 ZIP의 압축 무결성, SHA-256과 앱 내 라이선스 고지를 확인했습니다. Windows 설치 검사는 배포 목록에 없는 일반 파일이 추가된 사본과 고지 본문이 수정된 사본을 각각 거부했습니다.
