# 원본 기능을 아이보에 통합하는 기준

2026년 12월 18일 사용자가 v1 명세의 단일 MIT 조건을 해제했다. 실제 제품의 편집과 협업 경험을 우선하고 편입한 코드의 조건에 따라 공개한다. 이 변경은 기존 버전의 라이선스, 계정, 권한 경계, 보드 카드와 탭 규칙을 바꾸지 않는다. 원본과 대조한 범위는 별도로 기록한다.

| 대상 | 확인할 소스 | 적용 범위 |
| --- | --- | --- |
| 채널 | [Buzz](https://github.com/block/buzz/tree/a4f78b5056330fb97883df6591cac2cc6e2c1dc3)와 [Buzz App](https://github.com/block/buzz-app/tree/2ecd784879b0f5cfadf6aef8688822404c5395dd) | 데스크톱 대화 화면은 후자에 있다. Apache-2.0과 NOTICE, 파일별 고지 및 수정 내역을 유지한다. 별도 데이터 릴레이는 도입하지 않는다. |
| 이슈 | [Plane](https://github.com/makeplane/plane/tree/488355438d88a82de8a806e7e19c5eef295124df) | 커뮤니티 버전의 이슈 처리 기능을 검토한다. 편입하는 코드의 [AGPL-3.0-only 표기](https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/COPYRIGHT.txt)와 저작권을 유지한다. 이 코드를 통합한 제품은 같은 조건으로 해당 버전의 전체 소스, 빌드 방법과 고지를 제공한다. 비공개 패키지는 제외한다. |
| 문서와 캔버스 | [AFFiNE](https://github.com/toeverything/AFFiNE/tree/133be91a5d7131b8a5126e94f2b1ff5278b06bb3)와 [BlockSuite](https://www.npmjs.com/package/@blocksuite/affine/v/0.22.4) | BlockSuite 0.22.4 편집기를 사용한다. AFFiNE은 [경로별 조건](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/LICENSE)을 적용한다. backend, common/native, 별도 권리의 로고와 콘텐츠는 제외한다. |

코드 편입 시 원본 파일의 정확한 URL과 커밋, 로컬 경로, 원본 고지, 변경 일자와 내용, 외부 패키지를 남긴다. 동작만 참고한 경우에도 근거를 분리한다. 원본의 기여자 표기와 사용자 데이터는 제품 설명과 예시 데이터를 채울 목적으로 재사용하지 않는다. 배포 시점의 실제 포함 항목으로 소스 제공과 고지 범위를 검사한다.

## 검증

같은 작업을 시작해서 끝내는 과정, 키보드만 사용하는 경로, 빈 화면과 항목 하나, 긴 콘텐츠, 화면 크기 변경, 오류와 복구, 재로그인과 데이터 보존을 기록한다. UI에 표시된 동작은 실제 계정 권한을 지키고 워크스페이스 안의 동일한 데이터에 반영되어야 한다. 원격 문서 원본, 개인별 권한, 승인 및 접근 철회는 기존 계약을 유지한다. 검증되지 않은 기능을 동등한 것으로 산정하지 않는다.

## 화면 검수용 apple-design

[Peilin Wu의 apple-design-skill](https://github.com/dickwu/apple-design-skill/tree/eb3fb3a0dccdd957c53a48a28c258cd9163d942b/plugin/skills/apple-design)에서 커밋 `eb3fb3a0dccdd957c53a48a28c258cd9163d942b`의 `plugin/skills/apple-design/`과 [MIT 라이선스](https://github.com/dickwu/apple-design-skill/blob/eb3fb3a0dccdd957c53a48a28c258cd9163d942b/LICENSE)만 [프로젝트 스킬](../../.agents/skills/apple-design/SKILL.md)에 보존한다. Apple의 원문 페이지 모음과 설치 프로그램은 포함하지 않는다. 아이보 화면에는 [UX 규칙](../UX-RULES.md)을 우선 적용한다. PC와 모바일에서 접근성, 읽기 순서, 키보드와 터치, 투명도 감소, 실행 중과 실패 후 동작을 확인한다.
