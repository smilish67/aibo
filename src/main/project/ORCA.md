# 아이보 프로젝트 검토

[Orca v1.4.304](https://github.com/stablyai/orca/tree/v1.4.304)의 다음 원본을 사용한다. Copyright (c) 2026 Lovecast Inc. [MIT 원문](../../../LICENSE).

- `src/shared/file-content/node-bounded-file-reader.ts`의 `readNodeFileHandleWithinLimit`으로 이미 확인한 파일 핸들에서 크기 제한을 지켜 읽는다.
- `src/shared/file-preview/binary-buffer.ts`의 `isBinaryBuffer`로 바이너리를 제외한다.
- `src/shared/file-search/code-search-types.ts`의 검색 결과 형식과 `src/shared/file-search/search-match-line-parts.ts`의 `searchMatchLineParts`를 사용한다. `src/shared/text/surrogate-safe-text-slice.ts`가 검색 결과의 유니코드 문자가 잘리지 않도록 한다.
- `src/shared/source-control/diff/combined-diff-file-tree-width.ts`로 목록과 코드 영역 간 너비 조절 범위와 키보드 이동 폭을 계산한다.

## 읽는 범위

아이보 작업실의 폴더 선택창에서 고른 로컬 프로젝트 하나만 연결한다. 렌더러에서 보낸 경로는 받지 않는다. 폴더를 닫거나 캐릭터·창이 바뀌면 메모리의 파일 목록과 비교본을 버린다. 저장하려면 줄 번호를 클릭하거나 코드를 드래그하고 확인 창에서 발췌문을 검토한다. 이때 보관함에는 상대 경로, 선택 구간과 선택한 줄 전체가 들어간다. 원문과 비교본 이외의 파일 내용은 포함하지 않는다. 저장 후 대화 첨부는 별도로 선택한다.

숨김 파일과 폴더, 링크·하드링크, 다른 볼륨, 내부에 별도로 만든 저장소, 알려진 비밀 파일 이름과 키·인증 문자열 패턴, 바이너리, 주요 의존성·빌드 폴더를 제외한다. 상위 폴더에서 제외한 경로는 하위 폴더에서 다시 허용하지 않는다. 검사 규칙이 모든 민감 정보를 인식하지는 못하므로 저장할 내용을 직접 확인해야 한다. 열린 핸들 및 원래 경로를 대조하고 읽거나 발췌할 때 현재 내용, 적용할 제외 규칙, Git 참조와 인덱스 변경 여부를 다시 확인한다.

UTF-8 소스와 문서 파일을 최대 1,400개, 파일당 192KiB, 합계 12MiB까지 읽는다. 검색 결과는 한 줄당 첫 일치 위치로 최대 150개다. 파일 미리보기는 앞 3,000줄, 발췌는 최대 240줄 및 12,000자다. 전체 프로젝트를 저장하거나 외부로 전송하지 않는다.

## 캐릭터에게 물어보기

선택한 줄을 확인하는 창에서 ‘보관함에 저장’과 ‘물어보기’ 중 하나를 선택할 수 있다. 두 동작 모두 저장 직전에 선택 구간을 다시 검증한다. ‘물어보기’는 화면에서 확인한 상대 경로와 줄 번호, 선택한 본문을 담은 사본을 보관함에 저장하고 대화 초안에 첨부한다. 모델에 보내려면 직접 전송해야 한다.

## 비교 방식

- `isomorphic-git`의 객체와 인덱스 판독기에 읽기 전용 인터페이스만 준다. 지정한 폴더 안의 SHA-1 객체, 인덱스, HEAD와 로컬 브랜치 참조만 읽는다. 외부 Git 명령, 훅, 필터, 전역 설정, 원격 저장소, 터미널을 사용하지 않는다.
- `diff`로 줄 단위 변경을 비교한다. 스테이징 보기에서는 마지막 커밋과 인덱스, 작업 변경 보기에서는 인덱스와 현재 파일을 비교한다. 텍스트 내용으로 판정하므로 실행 비트 변경, 이름 변경 추적과 필터·줄바꿈 변환을 적용한 Git 명령 결과는 다를 수 있다.
- Windows의 CRLF와 LF 차이는 비교 화면에서 본문 변경과 구분한다. 줄바꿈만 바꿔서 기준 파일의 해시와 일치하면 작업 변경 목록에 이를 표시한다. 추가·삭제 줄 수는 LF와 CRLF 차이를 제외하고 센다. 저장 직전 변경 여부는 원본 바이트로 다시 확인한다.
- 연결된 워크트리와 서브모듈의 외부 경로는 따라가지 않는다. 인덱스 v2·v3, 크기가 제한된 개별 객체와 pack 인덱스 v2를 지원한다. 비지원 형식이나 큰 저장소는 일반 폴더로 열어 최초 스냅샷과 새로고침 시점의 텍스트만 비교한다. 읽지 못하는 변경 이전 버전은 표시하지 않는다.

## 검증

`tests/project-snapshot.test.ts`는 직접 생성한 임시 폴더와 개별·압축 객체 바이트로 검사한다. `tests/surfaces-electron.test.ts`에서 격리한 숨은 Electron 창과 임시 프로젝트로 검색, 선택, 비교, 확인 중 파일 변경, 작은 화면 표시를 검사한다.

```sh
ORCA_BACKGROUND_LAUNCH=1 AIBO_SURFACE_SMOKE=1 xvfb-run -a ./node_modules/.bin/tsx --test tests/project*.test.ts tests/surfaces-electron.test.ts
```
