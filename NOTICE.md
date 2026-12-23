# Aibo · 소스와 저작권

Copyright (c) 2026 Aibo contributors. 2026-12-18부터 이 UX 브랜치의 통합 프로그램을 GNU Affero General Public License version 3 only로 제공합니다. 수정과 재배포 조건 및 무보증 조항은 [LICENSE](LICENSE)에 있습니다. 이전 버전과 아래 구성 요소에는 해당 원본의 고지가 그대로 적용됩니다.

| 부분 | 적용한 소스와 변경 | 보존한 고지 |
| --- | --- | --- |
| Aibo 및 Orca | 오르카 4bc25c26 기반 탭 방문 기록, 패널 폭과 네이티브 창 복원. 호스트 및 어댑터 범위는 [데스크톱 문서](apps/desktop/README.md)에 있습니다. | [기존 MIT](LICENSES/Aibo-Orca-MIT.txt), [Lovecast Inc.](apps/desktop/public/ORCA-LICENSE.txt) |
| 이슈 | [Plane Community](https://github.com/makeplane/plane/tree/488355438d88a82de8a806e7e19c5eef295124df)에서 표의 키보드 이동, 순번과 드래그 등 일부 로직을 아이보 이슈 모델로 이식합니다. | [Plane Software, Inc. and contributors](LICENSES/Plane-COPYRIGHT.txt) · [AGPL-3.0-only](LICENSE) |
| 채널 | [Buzz App](https://github.com/block/buzz-app/tree/2ecd784879b0f5cfadf6aef8688822404c5395dd)의 대화 배치, 멘션, 초안, 첨부 처리 등 일부를 아이보 전송 계층에 맞춰 변경합니다. Buzz 서버는 배포하지 않습니다. | [Apache-2.0](LICENSES/Buzz-App-Apache-2.0.txt) · [원문 NOTICE](LICENSES/Buzz-App-NOTICE.md) |
| 문서 | [AFFiNE](https://github.com/toeverything/AFFiNE/tree/133be91a5d7131b8a5126e94f2b1ff5278b06bb3) 웹 코드의 문서 추가, 제목 이동과 모드 변환 일부를 호스트에 맞게 조정합니다. npm의 BlockSuite 0.22.4 편집기와 빌드 시 적용하는 수정 내역은 `packages/canvas-bridge`에 있습니다. | [경로별 고지](LICENSES/AFFiNE-LICENSE.txt) · [MIT](LICENSES/AFFiNE-MIT.txt) |
| 편집기 테마 | 변경하지 않은 [@toeverything/theme 1.1.23](https://registry.npmjs.org/@toeverything/theme/-/theme-1.1.23.tgz) 배포본을 사용합니다. 배포본 소스맵의 원본 TypeScript와 고지를 소스 ZIP에 포함합니다. | [MPL-2.0](LICENSES/Toeverything-Theme-MPL-2.0.txt) |
| 화면 글꼴 | 변경하지 않은 [Pretendard 1.3.9](https://github.com/orioncactus/pretendard/tree/v1.3.9)의 가변 글꼴 파일 하나를 PC 화면과 아이보가 만든 화면에 사용합니다. | [OFL-1.1](LICENSES/Pretendard-OFL-1.1.txt) |

[통합 기준과 고정 원본](docs/ux/upstream.md)에서 출처와 사용 범위를 확인할 수 있습니다. 파일별 주석과 `docs/ux`의 구현 기록에서 이식한 코드와 동작만 참고한 부분을 구분합니다. 원문 고지에는 원본 앱에서만 사용하는 항목도 있습니다. 제3자의 로고, 캐릭터, 음성 모델 또는 Cubism 런타임을 배포할 권한은 이 고지에서 부여하지 않습니다.

## 실행 중인 버전의 소스 받기

로그인 화면이나 데스크톱 상단의 **소스 코드**에서 해당 빌드의 소스 ZIP을 계정 없이 받습니다. 전체 프로그램, 빌드와 실행 스크립트, 고정한 의존성 목록, 배포 설정 예시와 저작권 고지가 들어 있습니다. 앱의 작업공간, 실제 환경 설정과 런타임 모델은 제외합니다. 배포자가 코드를 바꿨다면 소스와 앱을 함께 다시 빌드하고 같은 화면에서 받을 수 있도록 유지해 주세요. ZIP 안의 [README](README.md)에서 설치 방법을 확인할 수 있습니다.
