# 아이보 데스크톱 배포

사용자는 ZIP 전체를 풀고 운영체제에 맞는 아이보 실행 파일을 엽니다. Windows에서는 설치 스크립트로 현재 사용자의 앱 폴더와 바로가기를 만들 수도 있습니다. 실행에 별도의 Node.js 설치가 필요하지 않습니다.

## Windows에서 확인하고 설치하기

1. ZIP을 받으면 PowerShell에서 `Get-FileHash .\Aibo-0.1.0-win32-x64.zip -Algorithm SHA256`을 실행합니다. 버전에 맞춰 파일명을 바꾸고 신뢰할 수 있는 배포처에서 받은 `.zip.sha256`의 첫 번째 값과 비교합니다.
2. 새 폴더에 압축을 풉니다. `Aibo.exe`, `aibo-package.json`, `install-windows.ps1`이 있는 폴더에서 아래 명령을 실행해 파일을 확인합니다.

   ```powershell
   .\install-windows.ps1 -CheckOnly
   ```

3. 설치 없이 사용하려면 `Aibo.exe`를 엽니다. 설치하거나 업데이트하려면 사용 중인 아이보를 완전히 종료한 뒤 같은 폴더에서 아래 명령을 실행합니다.

   ```powershell
   .\install-windows.ps1
   ```

4. 설치된 아이보는 바탕화면이나 시작 메뉴에서 실행합니다. 설치 과정에서 앱을 실행하거나 로그인 시 자동 실행을 등록하지 않습니다.

설치하거나 검사할 때는 압축을 푼 뒤 실행하기 전의 폴더를 사용하세요. Windows에서 아이보를 실행하면 Electron이 `debug.log` 같은 파일을 남길 수 있습니다. 폴더에 목록 외의 파일이 있다는 안내가 뜨면 원래 ZIP을 다른 빈 폴더에 풀어 그 안에서 다시 실행하세요. 사용자 프로필을 지울 필요가 없습니다.

현재 빌드는 Windows 코드 서명을 포함하지 않습니다. 체크섬은 받은 파일의 변경 여부를 확인하는 데 쓰입니다. ZIP과 체크섬이 함께 바뀌면 배포자를 확인할 수 없습니다. 출처를 확인할 수 없거나 Windows에서 스크립트 실행을 허용하지 않는다면 설치를 중단하세요. 설치 스크립트는 PowerShell 실행 정책을 변경하지 않습니다.

### 업데이트와 복구

설치 대상은 `%LOCALAPPDATA%\Programs\Aibo`입니다. Windows PowerShell 5.1 이상에서 설치할 수 있습니다. `-CheckOnly`는 패키지의 필수 파일, 경로, 크기와 SHA-256을 확인합니다. 목록에 없는 파일이나 링크, 재분석 지점이 추가된 폴더도 거부합니다. 실행 중인 프로세스 확인과 설치 경로 접근은 실제 설치 단계에서만 수행합니다.

설치 시에는 목록에 있는 파일만 임시 폴더에 복사해 재검사합니다. 기존 아이보 폴더는 같은 위치의 `Aibo.backup-날짜-시간-식별자`로 보관합니다. 다른 프로그램의 같은 이름 바로가기나 확인되지 않은 기존 설치 폴더가 있으면 설치를 멈춥니다. 교체 또는 바로가기 생성에 실패하면 기존 설치 복구를 시도합니다.

이전 실행 파일을 다시 쓰려면 아이보를 종료하고 현재 설치 폴더의 이름을 바꾼 뒤 백업 폴더의 이름을 `Aibo`로 되돌립니다. 백업 대상은 설치된 프로그램 파일입니다. 별도 보관 중인 대화 기록과 작업 자료의 버전은 복구되지 않습니다.

## Linux에서 확인하기

데스크톱에서 실행하기 전에 ZIP과 체크섬을 같은 폴더에 받아 다음과 같이 확인합니다.

```sh
sha256sum -c Aibo-0.1.0-linux-x64.zip.sha256
unzip Aibo-0.1.0-linux-x64.zip
cd Aibo-0.1.0-linux-x64
./Aibo
```

압축 해제 도구가 실행 권한을 유지하지 않았다면 `unzip`을 사용해 다시 풉니다. Chromium 샌드박스를 초기화할 수 없다고 나온다면 해당 배포판의 사용자 네임스페이스 설정과 패키지 요구 사항을 먼저 확인합니다.

## 개발자가 배포본 만들기

저장소 루트에서 Node.js 22.17 이상과 npm을 사용합니다. 아래 명령은 프로덕션 빌드 후 각각의 배포본을 만듭니다.

```sh
npm ci
npm run package -- --platform=win32 --arch=x64
npm run package -- --platform=linux --arch=x64
```

| 대상    | 실행 파일  | 조건                                                  |
| ------- | ---------- | ----------------------------------------------------- |
| Windows | `Aibo.exe` | 64비트 Windows. 실행 폴더에 선택 설치용 스크립트 포함 |
| Linux   | `Aibo`     | glibc 환경. ZIP을 풀 때 실행 권한 유지                |
| macOS   | `Aibo.app` | macOS 빌드 호스트 필요. 아래 별도 절차 참고           |

대상을 생략하면 빌드 머신의 운영체제와 CPU를 사용합니다. 허용하는 아키텍처는 `x64`와 `arm64`입니다. Windows x64와 Linux x64는 패키지 생성, 파일 검사, 숨김 창 실행과 재시작을 확인했습니다. ARM64와 macOS는 실제 장치에서 별도로 확인해야 합니다. Linux에서는 Chromium 샌드박스를 지원하는 시스템 구성이 필요합니다.

버전 0.1.0 Windows x64 예시에서는 `artifacts/`에 다음 세 항목이 생깁니다.

- `Aibo-0.1.0-win32-x64/`에 실행 파일과 앱 리소스, 파일별 SHA-256 목록인 `aibo-package.json`이 있습니다.
- `Aibo-0.1.0-win32-x64.zip`에는 실행 폴더 전체가 들어갑니다.
- `Aibo-0.1.0-win32-x64.zip.sha256`에는 ZIP의 SHA-256과 파일명이 들어갑니다.

동일한 버전을 다시 만들면 이전 결과는 출력 폴더의 숨겨진 `.previous-Aibo-…` 폴더로 옮깁니다. 배포할 때는 해당 버전의 ZIP과 체크섬만 선택하세요.

### 캐시와 독립 검증

`--cache`로 지정한 경로에 공식 Electron ZIP과 검증한 npm 모듈을 저장합니다. 첫 빌드가 끝난 뒤 같은 캐시로 다시 패키징할 때 `--offline`을 추가하면 누락되거나 손상된 파일을 네트워크로 가져오지 않습니다. 이 옵션은 패키징 단계에 적용됩니다.

```sh
npm run package -- --platform=win32 --arch=x64 --cache=../aibo-cache
node scripts/package.mjs --platform=win32 --arch=x64 --cache=../aibo-cache --offline
```

기존 빌드 결과로 따로 검증할 때는 `node scripts/package.mjs --from=../fixture/out --artifacts=../fixture/releases`처럼 입력과 출력 디렉터리를 지정합니다. 출력은 입력 폴더 밖에 둡니다.

- Electron은 `package-lock.json`이 고정한 npm 패키지의 `checksums.json`을 사용합니다. `@electron/get`이 공식 GitHub 릴리스에서 받은 플랫폼별 ZIP을 풀기 전에 SHA-256을 확인합니다.
- PDF 미리보기에 필요한 `pdfjs-dist`, `@napi-rs/canvas`, 대상 플랫폼 전용 바인딩은 잠금 파일의 npm SHA-512와 대조합니다. 바인딩의 PE, ELF 또는 Mach-O 헤더에서 CPU 형식도 확인합니다.
- 앱은 `resources/app`에 최소 `package.json`, `LICENSE`, `NOTICE.md`, 프로덕션 `out`, 필요한 런타임 모듈만 담습니다. macOS에서는 `Aibo.app/Contents/Resources/app`에 담습니다. `out/THIRD-PARTY.txt`와 Electron, Chromium 고지 파일을 유지합니다.
- PDF 기본 글꼴 중 Liberation Sans 네 파일은 저장소의 2.1.5 원본 해시와 대조하고 SIL OFL 원문을 함께 설치합니다. [네이티브 바인딩 검사](../notices/native/README.md)는 대상별 SBOM과 실제 바이너리를 대조합니다.
- 빌드 폴더에 알 수 없는 파일, 링크, 개발용 인라인 소스 맵 또는 모듈 목록의 절대 경로가 있으면 중단합니다. 사용자 데이터, 로컬 모델, 개발용 설치 폴더는 복사 대상에서 제외됩니다.
- Windows 실행 파일의 아이콘과 제품 정보는 `resedit`으로 작성합니다. 별도 서명을 추가한다면 서명 이후의 파일로 목록과 ZIP, 체크섬을 다시 만들어야 합니다.

### macOS 개발용 빌드

macOS에서 `npm run package -- --platform=darwin --arch=arm64`를 실행합니다. Intel 대상은 `--arch=x64`를 지정합니다. 시스템의 `plutil`, `sips`, `iconutil`, `codesign`, `ditto`를 사용해 앱 이름과 아이콘을 설정하고 로컬 임시 서명을 검증한 뒤 압축합니다. 외부 배포용 Developer ID 서명과 Apple 공증은 별도로 진행해야 합니다.
