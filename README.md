<p align="center"><img src="brand/aibo.png" alt="" width="78"></p>
<h1 align="center">아이보 · Aibo</h1>
<p align="center">오늘 할 일을 정하고, 근거를 찾아주고, 맡긴 일의 결과를 챙기는 캐릭터 비서</p>
<p align="center">
  <a href="https://github.com/smilish67/aibo/releases/download/v0.1.0/Aibo-0.1.0-win32-x64.zip">Windows x64</a> ·
  <a href="https://github.com/smilish67/aibo/releases/download/v0.1.0/Aibo-0.1.0-linux-x64.zip">Linux x64</a> ·
  <a href="https://github.com/smilish67/aibo/releases/tag/v0.1.0">체크섬과 변경 사항</a> ·
  <a href="docs/workspace.md">사용 안내</a> ·
  <a href="LICENSE">MIT</a>
</p>

![모리에게 이야기하고 캐릭터에 파일을 건넬 수 있는 첫 화면](docs/previews/home.png)

아이보는 [Orca](https://github.com/stablyai/orca)에서 출발한 개인용 데스크톱 작업실입니다. 모리에게 일정을 맡기고, 루루와 글을 쓰고, 토리에게 검토를 부탁해 보세요. 직접 만든 캐릭터에게도 각자의 말투, 목소리, 기억, 보관함과 도구를 줄 수 있습니다.

## 처음 열기

[배포 페이지](https://github.com/smilish67/aibo/releases/tag/v0.1.0)에서 운영체제에 맞는 ZIP과 `.sha256`을 받아 [체크섬을 확인](docs/packaging.md)하고 새 폴더에 전부 풀어 주세요. 첫 배포는 코드 서명이 없습니다.

- **Windows**에서 `Aibo.exe`를 엽니다. 바로가기가 필요하면 같은 폴더에서 PowerShell로 `.\install-windows.ps1 -CheckOnly`를 실행하고 확인 후 `.\install-windows.ps1`을 실행합니다.
- **Linux**에서 압축을 푼 폴더로 이동해 `./Aibo`를 실행합니다. 데스크톱과 Chromium 샌드박스를 지원하는 일반 사용자 환경이 필요합니다.

기본 도우미는 계정 없이 명령, 일정, 개인 티켓, 서재, 파일 발췌와 정리를 처리합니다. 자유 대화와 글 생성은 **설정 → 모델 연결**에서 사용할 모델을 선택하세요. 모델 가중치와 개인 아바타는 배포 파일에 들어 있지 않습니다.

## 발표를 준비한다면

1. 모리에게 `/할일 금요일까지 독서 모임 발표 자료 마무리`를 보냅니다. 계산된 마감일과 프로젝트를 확인하고 저장합니다.
2. 오른쪽 캐릭터에 발표 원고를 놓습니다. 원본은 제자리에 두고 모리의 보관함에 사본을 만듭니다.
3. **Ctrl+K**로 ‘발표’를 찾아 서재 노트, 원고, 티켓을 골라 봅니다. **자료 미리보기**로 인용문을 살피고 **협업 초안**으로 넘깁니다.
4. **협업 작업실**에서 초안 작성과 검토를 맡깁니다. 중간 결과를 고쳐서 다음 캐릭터에게 전달할 수 있습니다.
5. **오늘**에서 빈 시간을 추천받거나, **일정 → 시간표**에 티켓을 끌어다 놓습니다. 작업 시간을 잡아도 금요일 마감은 유지됩니다.

다른 화면에서 **Ctrl+J**를 누르면 곁에 아이보가 열립니다. `/도움`으로 현재 캐릭터가 할 수 있는 일을 확인하세요.

![개인용 할 일 보드와 같은 화면에서 대화하기](docs/previews/assistant.png)

## 나에게 맞추기

| 하고 싶은 일                                     | 시작할 곳                                                                                                                          |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| 외형, 표정, 말투와 목소리 정하기                 | [캐릭터 제작소](docs/characters.md) · [음성 입력](src/main/hearing/HEARING.md)                                                     |
| 오늘 볼 항목과 작업 시간, 알림, 비서의 권한 설정 | [작업실과 비서 설정](docs/workspace.md)                                                                                            |
| 일주일 계획 세우기                               | [개인 티켓과 Plane](docs/tasks.md) · [달력 가져오기](docs/calendar-import.md)                                                      |
| 기억한 결정의 근거 찾기                          | [지식 서재와 Makara](docs/knowledge.md) · [자료 묶기](docs/evidence.md)                                                            |
| 기존 기록 이어 보기                              | [Sekai에서 가져오기](docs/sekai.md) · [활동 기록과 Planetarium](docs/activity.md)                                                  |
| 보관한 파일을 분류하고 이전 버전 복원            | [캐릭터 보관함](src/main/workroom/ORCA.md) · [이미지에서 글자 읽기](src/main/vision/README.md)                                     |
| 다른 도구에 일 맡기기                            | [MCP 연결](docs/connectors.md) · [공개 웹과 Windows 창](src/main/surfaces/ORCA.md) · [프로젝트 살펴보기](src/main/project/ORCA.md) |
| 이 PC에서 모델 실행하기                          | [대화 모델](src/main/providers/ONDEVICE.md) · [기존 Amadeus 설치 연결](src/main/amadeus/SPEECH.md)                                 |

![캐릭터 제작소에서 외형과 표정을 고르는 모습](docs/previews/studio.png)

### 데이터와 권한

로컬 보관함과 대화는 사용자 프로필에 저장됩니다. 같은 OS 계정을 공유할 때는 보관함을 별도의 보안 경계로 간주하지 마세요. 모델에 보낸 대화와 첨부, 서비스에 직접 전송한 내용은 해당 제공자가 처리합니다. **설정 → 비서 설정**에서 조회 범위를 조정하세요. 모델의 도구 제안과 다른 캐릭터의 대화 검색은 기본으로 꺼져 있습니다.

Plane, Makara, Sekai와 Planetarium은 선택 연결입니다. 아이보의 티켓, 서재, 활동 기록은 독립적으로 작동합니다. 웹은 승인한 공개 HTTPS 문서를 읽고, Windows PC 제어는 메모장과 계산기에서 지원하는 동작으로 제한합니다. 외부 실행 파일은 사용자 계정 권한으로 실행될 수 있으므로 출처와 동작을 확인한 뒤 등록하세요.

## 개발하기

Node.js 22.17 이상과 npm이 필요합니다. [아이보의 역할](docs/role.md), [Orca 구조와 포크 범위](docs/orca-study.md), [배포 절차](docs/packaging.md)를 먼저 읽을 수 있습니다.

```sh
git clone --branch aibo https://github.com/smilish67/aibo.git
cd aibo
npm ci
npm run check
npm start
```

`npm start`는 실제 앱을 엽니다. 화면을 띄우지 않고 테스트할 때는 [검증 방법](docs/testing.md)에 따라 임시 프로필을 사용하세요. 배포 파일은 `npm run package -- --platform=win32 --arch=x64` 또는 `npm run package -- --platform=linux --arch=x64`로 만들 수 있습니다.

## 라이선스

[MIT](LICENSE) · Copyright © 2026 Lovecast Inc. 및 Aibo 기여자. 외부 라이브러리, 글꼴, 사용자 설치 런타임과 선택 연동의 조건은 [고지](NOTICE.md)를 참조하세요. 화면 예시는 기본 캐릭터와 가상 자료를 사용합니다.
