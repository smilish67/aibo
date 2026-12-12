# 네이티브 캔버스 고지 재현

[NOTICE.txt](NOTICE.txt)는 `@napi-rs/canvas` 1.2.1의 플랫폼별 바인딩에 공통으로 쓰는 고지다. 구성요소별 소스와 고지 번호를 앞에 두고 같은 내용은 뒤에 한 번씩 싣는다. 라이선스, 저작권, 특허 고지 등 267개 참조에 106개 본문이 대응한다. 이 문서의 외부 저작물에는 각각 해당 고지의 조건이 적용된다.

## 배포 전 검사

저장소 루트에서 프로젝트의 Node.js와 잠금 파일에 지정된 개발 의존성을 사용한다. 아래 명령은 네트워크 없이 설치된 호스트 바인딩을 읽는다. 네이티브 모듈을 로드하거나 실행하지 않는다.

```sh
node scripts/native-notices.mjs
```

다른 운영체제용 패키지를 검증할 때는 실제로 배포할 디렉터리에서 추출한 두 파일을 명시한다. 아래는 Windows x64 대상 예시다.

```sh
node scripts/native-notices.mjs --verify path/to/sbom.cdx.json path/to/skia.win32-x64-msvc.node
```

[검사 스크립트](../../scripts/native-notices.mjs)의 `await nativeNotices()`는 고지 전체와 npm 래퍼 버전을 확인하고 문자열을 반환한다. `await verifyNativeNotices(sbomPath, bindingPath)`는 배포 대상의 CycloneDX 1.6 SBOM과 바인딩을 검증하고 누락이 있으면 예외를 던진다.

- npm 패키지명, 버전, 운영체제와 CPU에 맞는 파일명, 의존성 목록, 바인딩의 실제 SHA-256을 대조한다.
- 라이브러리 143개를 `bom-ref`로 정렬하고 객체 키도 정렬한 JSON의 SHA-256을 검토된 목록과 대조한다. 버전, 라이선스, 저장소 주소, 소스 체크섬 중 하나만 바뀌어도 실패한다.
- Windows 체크아웃의 CRLF를 LF로 맞춘 고지 전체의 SHA-256 및 수록된 모든 `bom-ref`를 대조한다.
- SBOM과 바이너리의 일치만으로 원본의 출처를 증명할 수 없다. [패키징 스크립트](../../scripts/package.mjs)에서 먼저 `package-lock.json`에 고정된 npm 압축 파일의 SHA-512를 검증한다.

지금까지 실제 파일로 대조한 조합은 Windows x64 MSVC와 Linux x64 GNU다. 다른 대상도 해당 대상의 파일로 검사를 통과해야 한다. 이 목록은 빌드 시점과 선택 의존성까지 포함한다. 실행 중에 어떤 코드가 호출되는지는 판별하지 않는다.

## 원본으로 재현

아래 두 명령만 원본을 HTTPS로 읽는다. 첫 번째는 로컬 고지와 재생성 결과를 비교한다. 두 번째는 재생성한 본문이 승인된 SHA-256과 일치할 때만 `notices/native/NOTICE.txt`를 기록한다. 둘 다 `--verify`와 같은 두 경로를 뒤에 지정할 수 있다.

```sh
node scripts/native-notices.mjs --verify-sources
node scripts/native-notices.mjs --collect
```

검증에 쓰는 공개 원본은 다음과 같다.

1. [canvas v1.2.1의 소스](https://github.com/Brooooooklyn/canvas/tree/040880ce4d72e7353319657d816536878fd478f8), [Cargo.lock](https://github.com/Brooooooklyn/canvas/blob/040880ce4d72e7353319657d816536878fd478f8/Cargo.lock), [SBOM 생성 코드](https://github.com/Brooooooklyn/canvas/blob/040880ce4d72e7353319657d816536878fd478f8/scripts/generate-sbom.mjs)를 기준으로 한다. canvas에 연결된 [Skia 커밋](https://github.com/google/skia/tree/37e919d8669ebe4a8912dcef03db14b9b55f70c7)과 [DEPS](https://github.com/google/skia/blob/37e919d8669ebe4a8912dcef03db14b9b55f70c7/DEPS)를 고정했다.
2. crates.io 소스 129개는 각 버전의 `.crate` SHA-256이 SBOM과 Cargo.lock 양쪽에 일치해야 한다. 그 다음 메모리에서 Cargo 선언과 루트 및 하위 고지 파일을 읽는다. 소스 압축 파일을 설치하거나 실행하지 않는다.
3. 작업공간의 `canvas`와 `skia-fontations` 두 패키지는 canvas 소스에 포함된 선언으로 이름과 버전을 확인한다. 두 번째 패키지의 Rust 원본은 Skia에 있다. canvas의 emoji-segmenter 및 Skia의 skcms, etc1 등 보조 고지도 포함한다.
4. Skia의 외부 구성요소 12개는 DEPS의 경로, 저장소 및 Git 커밋을 대조한 뒤 Chromium 또는 Skia의 고정된 원본에서 읽는다. FreeType에는 FTL을 적용하고 버전의 저작권 연도와 IJG 표기를 확인한다. libjpeg-turbo의 어셈블리 파일과 Skia의 Rust 파일은 저작권 및 라이선스가 적힌 머리말만 수록한다.
5. 고지 파일의 줄바꿈과 각 줄의 끝 공백을 정리하고 내용이 같은 본문끼리 번호를 공유한다. 소스의 실제 SHA-256은 이 정리 전에 대조한다. 네트워크 오류, 리디렉션, 검토한 내용과 달라진 원본은 실패로 처리한다.

## 별도 확인한 예외

루트 라이선스 파일이 없는 크레이트 10개는 다음과 같이 보완했다.

- `base64-simd`, `vsimd`, `napi`, `napi-build`, `napi-derive`, `napi-derive-backend`, `napi-sys`, `libavif-sys`는 배포물의 `.cargo_vcs_info.json`에 기록된 커밋에서 상위 프로젝트의 원문을 확인한다.
- `selectors`는 Rust 원본 머리말 및 Cargo의 MPL-2.0 선언을 확인하고 [Mozilla 원문](https://www.mozilla.org/en-US/MPL/2.0/)을 수록한다. `cssparser` 원문의 SHA-256과도 일치한다. `selectors`, `cssparser`, `cssparser-macros`, `dtoa-short`의 정확한 소스 압축 파일을 무료로 받는 링크를 공통 고지 첫 부분에 제공한다.
- `libaom-sys`의 기록된 커밋 `fa13ba0b5c9fad521ac2164ce4a24a97cef0dba5`은 해당 공개 저장소에서 확인되지 않았다. 해당 크레이트의 SHA-256, 저장소, 저자 및 BSD-2-Clause 선언을 확인하고 [같은 프로젝트의 libavif-sys 커밋에 있는 BSD 원문](https://github.com/njaard/libavif-rs/blob/5ecd9ad247e1cbfdfda48b3fa0ffdbbc1d0ee5d1/LICENSE)을 사용했다. 이 파일은 잠금 목록의 `libavif` 0.15.0에 담긴 라이선스와 바이트 단위로 같다. `vendor/` 안의 libaom 및 외부 코드 고지는 해당 크레이트에서 따로 수집한다.

새 버전에서는 전체 목록, 스냅숏 원본, 별도 확인한 예외와 의무 표기를 다시 검토한 뒤에만 스크립트의 고정값과 고지 파일을 함께 갱신한다.
