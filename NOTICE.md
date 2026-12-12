# 아이보 저작권 및 외부 구성 요소

아이보의 [소스 저장소](https://github.com/smilish67/aibo)에서 배포 버전에 해당하는 태그와 함께 이 고지를 확인할 수 있습니다.

## 아이보와 Orca

- Copyright (c) 2026 Lovecast Inc.
- Copyright (c) 2026 Aibo contributors
- 아이보 코드와 자체 제작 기본 캐릭터, 앱 그림에는 함께 제공하는 [MIT 사용 조건](LICENSE)이 적용됩니다.
- [Orca v1.4.304](https://github.com/stablyai/orca/tree/v1.4.304)에서 시작한 독립 포크입니다. [기준 커밋 및 파일 대조표](https://github.com/smilish67/aibo/blob/v0.1.0/docs/orca-modules.json)와 [재사용 범위](https://github.com/smilish67/aibo/blob/v0.1.0/docs/orca-study.md)를 공개합니다.

## 함께 배포하는 구성 요소

각 구성 요소에는 원 저작권자와 라이선스의 조건이 적용됩니다. 프로그램을 다시 배포할 때 해당 고지와 원문을 함께 보존하세요.

- Electron 배포본의 `LICENSE`와 `LICENSES.chromium.html`에는 Electron, Chromium 및 관련 구성 요소 고지가 들어 있습니다.
- 앱의 `out/THIRD-PARTY.txt`에는 프로덕션 빌드의 npm 패키지, 글꼴, PDF.js 데이터, 네이티브 캔버스 바이너리와 의존성 고지가 들어 있습니다. 네이티브 구성의 [목록과 수집 기준](https://github.com/smilish67/aibo/tree/v0.1.0/notices/native)도 제공합니다.
- 본문과 UI는 Manrope, Noto Sans KR을 사용합니다. PDF 표시용 Liberation Sans 2.1.5 네 가지 서체는 변경 없이 포함합니다. 출처와 SIL Open Font License 1.1 원문은 [글꼴 고지](https://github.com/smilish67/aibo/blob/v0.1.0/notices/liberation/LICENSE.txt)와 배포 파일의 `node_modules/pdfjs-dist/standard_fonts/LICENSE_LIBERATION`에 있습니다.

## 사용자가 직접 연결하는 항목

- Live2D Cubism Core, Cubism용 표시 어댑터, 다른 사람이 만든 아바타와 음성, 언어 모델 가중치, Amadeus, ACP 프로그램은 이 배포본에 포함되지 않습니다. 외부 파일, 서비스와 실행 파일은 해당 권리자가 허용한 범위에서 사용하세요. 아이보의 MIT 라이선스는 그 파일의 재배포 허가를 제공하지 않습니다.
- Live2D 관련 기능을 활성화하거나 포함해 배포할 계획이라면 [SDK 안내](https://docs.live2d.com/en/cubism-sdk-manual/cubism-sdk-for-web/), [Open Software License](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html), [Proprietary Software License](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html) 및 추가 모델을 불러오는 제품에 적용되는 조건을 확인하세요.
- 아이보의 티켓 화면과 REST 클라이언트는 독립 구현입니다. [Plane 서버](https://github.com/makeplane/plane)의 [AGPL 사용 조건](https://github.com/makeplane/plane/blob/master/LICENSE.txt)은 서버 프로젝트에서 확인할 수 있습니다. 아이보는 이용자가 선택한 서버에 [공개 API](https://developers.plane.so/api-reference/introduction)로 요청합니다. Plane, Makara, Makara Sekai와 Planetarium의 서버나 프런트엔드 소스는 포함하지 않습니다.
- 로컬 대화 모델 및 음성 인식을 별도 설치하는 경우 설치 화면과 다운로드 원본에서 각 모델과 실행기의 조건을 확인하세요.
