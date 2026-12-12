# 보관함 이미지의 한국어 문자 인식

메인 프로세스에서 사용자가 직접 고른 PNG·JPEG의 바이트를 `readKoreanImage(bytes, signal?)`에 전달한다. 결과는 `{ text, language, partial }`이다. 사용자가 확인한 뒤 원할 때만 저장하거나 대화에 첨부한다. 경로, URL, 화면, 클립보드를 입력으로 받지 않는다.

Windows 데스크톱에서 고정된 Windows PowerShell 스크립트가 표준 입력으로 전달된 이미지 한 장을 메모리에서 디코딩한다. Windows.Media.Ocr 한국어 로컬 엔진만 사용한다. 지원되지 않는 운영체제나 한국어 문자 인식 기능이 없는 경우 한국어로 안내한다. 언어팩 설치, 설정 변경, 네트워크 요청, 원본 수정이나 인식 결과 저장은 수행하지 않는다. 결과에는 잘못 인식한 문자나 비밀 정보가 있을 수 있다.

입력은 8MiB 이하, 각 변이 최대 4,096픽셀이며 총 1,200만 화소 이하인 단일 프레임이다. OS에서 받는 더 낮은 크기 제한이 있다면 이를 따른다. 한 번에 한 장만 처리한다. 인식 제한 시간은 25초, 최대 결과 길이는 12,000자이며 잘린 결과는 `partial`이 참이다.

일반 검사에는 이미지 크기·형식·결과 검증과 미지원 환경 안내가 포함된다. 아래 선택 검사는 WSL에서 합성한 두 줄의 PNG 한 장만 표준 입력으로 보내 한국어 인식 결과를 확인한다. 이 검사는 Windows의 한국어 OCR 기능, WSL의 WenQuanYi Zen Hei 테스트 글꼴과 설치된 PDF 처리 패키지의 선택적 캔버스 의존성을 사용한다.

```sh
ORCA_BACKGROUND_LAUNCH=1 DISABLE_SYSTEM_FONTS_LOAD=1 AIBO_WINDOWS_OCR_SMOKE=1 xvfb-run -a ./node_modules/.bin/tsx --test tests/vision-ocr.test.ts
```
