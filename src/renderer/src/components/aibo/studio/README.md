# 아이보 앱 제작소

작업 영역의 **앱 제작소**에서 템플릿을 고르거나 HTML 한 파일을 직접 편집합니다. **에이전트에게 맡기기**를 누르면 앱 제작 지침과 요청이 세션에 들어갑니다. 코드를 확인한 뒤 **미리 보기**에서 동작을 확인하고, **저장하고 열기** 또는 **저장하고 홈으로 지정**을 선택하세요.

- 미리 보기에서는 이 영역의 자료가 전달되지 않습니다. 미리 보기에서 넣은 값은 화면을 벗어나면 사라집니다.
- 저장한 앱은 처음 열 때 **실행 권한 검토**를 거칩니다. 연결할 종류를 고르지 않아도 실행할 수 있습니다. 파일이나 세션을 연결하면 제목과 임시 식별자만 전달합니다. 파일 내용과 터미널 입력은 전달하지 않습니다.
- **중지**는 같은 버전을 실행 중인 다른 화면에서도 앱을 멈춥니다. 저장한 앱의 내부 값은 유지합니다. **자료 연결**에서 권한을 줄이거나 해제하면 해당 버전의 내부 값도 지웁니다.
- 다른 탭으로 옮기면 숨겨진 실행 화면을 해제합니다. 앱이 다시 열릴 때 복원할 값은 `aibo.save`로 보관하세요. 예를 들어 **음성 후보 비교**에서는 파일을 다시 선택하면 저장한 평가가 나타납니다.
- **편집**에서 최대 12개 버전의 코드를 확인할 수 있습니다. 이전 코드를 선택하고 저장하면 새 버전이 됩니다. 새 버전에서는 연결 권한을 다시 선택하고 빈 저장소로 시작합니다.
- **템플릿으로 내보내기**는 앱 이름과 코드만 `.aibo.json` 파일에 담습니다. 이름과 코드에 직접 입력한 개인정보가 없는지 공유 전에 확인하세요. 다른 영역에서 **가져오기**로 이 파일을 열 수 있습니다.

## 예시 앱

**직접 만들기**에서 아래 코드를 붙여 넣고 저장합니다. 앱을 열고 **자료 연결**에서 **세션**을 선택하면 해당 영역의 세션을 열 수 있습니다.

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>진행 중인 세션</title>
  </head>
  <body>
    <main></main>
    <script>
      const root = document.querySelector('main')
      function render() {
        const items = window.aibo.list('sessions')
        root.textContent = items.length ? '' : '세션을 연결하거나 새 세션을 시작하세요.'
        for (const item of items) {
          const button = document.createElement('button')
          button.textContent = item.title
          button.onclick = () => window.aibo.open('sessions', item.id)
          root.append(button)
        }
      }
      window.addEventListener('aibochange', render)
      render()
    </script>
  </body>
</html>
```

## 앱에서 사용할 함수

| 호출                  | 동작                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `aibo.list(kind)`     | 현재 버전에 허용된 목록을 `{ id, title }[]`로 돌려줍니다. 연결하지 않은 목록은 비어 있습니다.              |
| `aibo.open(kind, id)` | 사용자가 실제로 누른 동작 한 번에 한 건만 요청할 수 있습니다. 아이보는 현재 권한과 항목을 다시 확인합니다. |
| `aibo.save(value)`    | JSON 값 하나를 이 버전에 저장합니다. 최대 32 KiB입니다.                                                    |
| `aibo.load()`         | 저장값을 반환합니다. 처음에는 `null`입니다.                                                                |

`kind`는 `sessions`, `tickets`, `arcadia`, `files`, `calendar` 중 하나입니다. 목록이 변경되면 `window`에 `aibochange` 이벤트가 발생합니다. CSS에서 `--orca-background`, `--orca-foreground`, `--orca-muted-foreground`, `--orca-border` 등의 테마 색을 사용할 수 있습니다.

HTML 코드 한도는 512 KiB입니다. 인라인 CSS와 자바스크립트를 사용하세요. 데스크톱에서는 각 앱을 별도의 격리된 화면으로 실행하며 외부 통신, 새 창, 다운로드, 기기 권한, 직접적인 브라우저 저장소 접근을 제한합니다. 웹 클라이언트에서는 코드를 편집하고 템플릿을 교환할 수 있으며, 실행은 데스크톱에서 지원합니다.
