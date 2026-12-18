// Build-time adaptations to BlockSuite 0.22.4 (toeverything contributors, MIT).
// Modified 2026-12-18. Keys are exact paths under the pinned packages.
// https://unpkg.com/@blocksuite/{package}@0.22.4/src/{file}.ts
// Labels include the default names for new frames. Never translate user text.
// See docs/ux/editor-implementation.md for the pinned paths and behavior changes.
const labels = {
  'affine-block-attachment/src/configs/toolbar': {
    "'Card view'": "'카드 보기'",
    "'Embed view'": "'미리보기'",
    "'Replace attachment'": "'파일 교체'",
    "'Download'": "'다운로드'",
    "'Caption'": "'설명'",
    "'Rename'": "'이름 변경'",
    'aria-label="Rename"': 'aria-label="이름 변경"',
    "'Copy'": "'복사'",
    "'Duplicate'": "'복제'",
    "'Reload'": "'다시 불러오기'",
    "'Delete'": "'삭제'",
    "'Horizontal style'": "'가로형'",
    "'Vertical style'": "'세로형'"
  },
  'affine-block-attachment/src/components/rename-model': {
    'File name cannot be empty': '파일 이름을 입력하세요.'
  },
  'affine-block-attachment/src/utils': {
    'You can only upload files less than ${size}': '파일은 ${size}까지 추가할 수 있습니다.',
    'Download in progress...': '다운로드 중…',
    'Failed to download ${shortName}!': '${shortName} 파일을 다운로드할 수 없습니다.',
    'Downloading ${shortName}': '${shortName} 다운로드 중'
  },
  'affine-block-image/src/configs/toolbar': {
    "'Download'": "'다운로드'",
    "'Caption'": "'설명'",
    "'Copy'": "'복사'",
    "'Duplicate'": "'복제'",
    "'Delete'": "'삭제'",
    "'Turn into card view'": "'카드로 전환'"
  },
  'affine-block-image/src/utils': {
    'You can only upload files less than ${size}': '이미지는 ${size}까지 추가할 수 있습니다.',
    'Download in progress...': '다운로드 중…',
    'Failed to download image!': '이미지를 다운로드할 수 없습니다.',
    'Downloading image...': '이미지 다운로드 중…',
    'Copied image to clipboard': '이미지를 복사했습니다.',
    'Failed to read image size, please try another image':
      '이미지를 읽을 수 없습니다. 다른 이미지를 선택하세요.'
  },
  'affine-block-bookmark/src/components/bookmark-card': {
    'Loading...': '불러오는 중…',
    'Link card': '링크 카드',
    "'Failed to retrieve link information.'": 'url'
  },
  'affine-inline-link/src/link-node/link-popup/link-popup': {
    'Paste or type a link': '링크 입력 또는 붙여넣기',
    'Enter text': '표시할 문구'
  },
  'affine-fragment-outline/src/header/outline-panel-header': {
    'Table of Contents': '목차',
    'Preview Settings': '미리보기 설정',
    'Visibility and sort': '표시 및 정렬'
  },
  'affine-fragment-outline/src/body/outline-panel-body': {
    'Use headings to create a table of contents.': '본문에 제목을 추가하면 목차에 표시됩니다.',
    'Hidden Contents': '숨긴 내용'
  },
  'affine-fragment-outline/src/body/outline-notice': {
    'SOME CONTENTS HIDDEN': '숨긴 내용',
    'Some contents are not visible on edgeless.': '일부 내용은 캔버스에 표시되지 않습니다.',
    'Click here or': '여기 또는',
    'to organize content.': '을 눌러 정리하세요.'
  },
  'affine-fragment-frame-panel/src/body/frame-panel-body': {
    'Add frames to organize and present your Edgeless':
      'F 키를 누르고 영역을 드래그해 발표할 프레임을 만드세요.'
  },
  'affine-fragment-frame-panel/src/header/frame-panel-header': {
    'All frames': '전체 프레임',
    'All Frames Settings': '프레임 설정',
    '>Presentation</span': '>발표</span'
  },
  'affine-block-frame/src/edgeless-toolbar/presentation-toolbar': {
    'You have reached the last frame': '마지막 프레임입니다.',
    'You have reached the first frame': '첫 프레임입니다.',
    'The presentation requires at least 1 frame. You can firstly create a frame.':
      '발표할 프레임을 먼저 추가하세요.',
    "'Previous'": "'이전'",
    "'Next'": "'다음'",
    "'no frame'": "'프레임 없음'",
    'Exit Full Screen': '전체 화면 종료',
    'Enter Full Screen': '전체 화면으로 보기'
  },
  'affine-block-frame/src/frame-tool': { 'Frame $': '프레임 $' },
  'affine-block-frame/src/frame-manager': { 'Frame $': '프레임 $' },
  'affine-block-frame/src/edgeless-toolbar/frame-tool-button': { "'Frame'": "'프레임'" },
  'affine-gfx-pointer/src/quick-tool/default-tool-button': { "'Select'": "'선택'", "'Hand'": "'이동'" },
  'affine-gfx-brush/src/toolbar/components/pen/consts': { "'Pen'": "'펜'", "'Highlighter'": "'형광펜'" },
  'affine-gfx-note/src/toolbar/note-tool-button': { "'Note'": "'노트'" },
  'affine-gfx-note/src/toolbar/note-menu': {
    "'Image'": "'이미지'",
    "'Link'": "'링크'",
    "'File'": "'파일'"
  },
  'affine-gfx-note/src/toolbar/note-menu-config': {
    'Drag/Click to insert Bulleted List': '글머리 기호 목록 추가',
    'Drag/Click to insert Numbered List': '번호 목록 추가',
    'Drag/Click to insert To-do List': '할 일 목록 추가',
    'Drag/Click to insert Text block': '본문 추가',
    'Drag/Click to insert Heading': '제목',
    'Drag/Click to insert Code Block': '코드 블록 추가',
    'Drag/Click to insert Quote': '인용문 추가',
    'A visual divider': '구분선 추가'
  },
  'affine-gfx-mindmap/src/toolbar/mindmap-menu': {
    'Support import of FreeMind,OPML.': 'FreeMind 및 OPML 파일을 가져올 수 있습니다.',
    "'Add media'": "'미디어 추가'",
    "'Edgeless Text'": "'캔버스 텍스트'",
    "'Mind Map'": "'마인드맵'"
  },
  'affine-gfx-shape/src/draggable/shape-menu': { "'General'": "'기본'", "'Scribbled'": "'손그림'" },
  'affine-block-frame/src/frame-toolbar': {
    "'Insert into Page'": "'페이지에 삽입'",
    'Frame inserted into Page.': '페이지에 프레임을 추가했습니다.',
    "'Rename'": "'이름 변경'",
    "'Ungroup'": "'그룹 해제'"
  },
  'affine-block-note/src/configs/toolbar': {
    'Display in Page': '페이지에 표시',
    'Displayed in Page': '페이지에서 숨기기',
    'This note is part of Page Mode. Click to remove it from the page.':
      '페이지에서 이 노트를 숨깁니다.',
    'Note removed from Page Mode': '페이지에서 노트를 숨겼습니다.',
    'Note displayed in Page Mode': '페이지에 노트를 표시했습니다.',
    'Auto height': '자동 높이',
    'Customized height': '높이 지정'
  },
  'affine-widget-edgeless-zoom-toolbar/src/zoom-toolbar': {
    "'Fit to screen'": "'화면에 맞춤'",
    "'Zoom in'": "'확대'",
    "'Zoom out'": "'축소'"
  },
  'affine-gfx-shape/src/draggable/shape-tool-button': { "'Shape'": "'도형'" },
  'affine-gfx-note/src/toolbar/note-senior-button': { "'Note'": "'노트'" },
  'affine-gfx-brush/src/toolbar/components/eraser/eraser-tool-button': { "'Eraser'": "'지우개'" },
  'affine-gfx-connector/src/toolbar/connector-tool-button': { 'getConnectorModeName(mode)': "'연결선'" },
  'affine-gfx-connector/src/toolbar/connector-menu': {
    "'Curve'": "'곡선'",
    "'Straight'": "'직선'",
    "'Elbowed'": "'꺾은선'"
  },
  'affine-gfx-shape/src/toolbar/shape-menu-config': {
    "'Square'": "'사각형'",
    "'Ellipse'": "'타원'",
    "'Triangle'": "'삼각형'",
    "'Diamond'": "'마름모'",
    "'Rounded rectangle'": "'둥근 사각형'"
  },
  'affine-gfx-mindmap/src/toolbar/mindmap-tool-button': { "'Others'": "'기타'" },
  'affine-block-root/src/configs/toolbar': {
    "'Turn into'": "'블록 변환'",
    "label: 'Copy'": "label: '복사'",
    "label: 'Duplicate'": "label: '복제'",
    "label: 'Delete'": "label: '삭제'"
  },
  'affine-block-root/src/edgeless/configs/toolbar/more': {
    "label: 'Delete'": "label: '삭제'",
    "label: 'Copy'": "label: '복사'",
    "label: 'Duplicate'": "label: '복제'"
  }
}

export function adapt(code, id) {
  const path = id.split('/@blocksuite/').at(-1).replace(/\.ts$/, '')
  // These commands require a multi-document AFFiNE workspace and embed schemas.
  // Aibo uses its own authenticated creation flow through the @ menu.
  if (path === 'affine-block-root/src/configs/toolbar')
    code = code.replace('    turnIntoDatabase,\n    turnIntoLinkedDoc,', '')
  if (path === 'affine-block-root/src/edgeless/configs/toolbar/more')
    code = code.replace(/\/\/ Conversions Group[^]*?\/\/ Deleting Group/, '// Deleting Group')
  // Use BlockSuite's native HTML input path on every platform. Release on cancel.
  if (path === 'affine-shared/src/utils/file/filesys')
    return code
      .replace("'showOpenFilePicker' in window &&", 'false &&')
      .replace("'cancel', () => resolve(null)", "'cancel', () => {input.remove(); resolve(null)}")
  if (path === 'affine-shared/src/utils/url')
    return code.replace(
      '// Formatted',
      "if (!url || !ALLOWED_SCHEMES.has(url.protocol.slice(0,-1))) return '';"
    )
  if (path === 'affine-block-bookmark/src/components/bookmark-card')
    code = code.replace(': icon\n', ': false\n').replace('!this.loading && image', 'false')
  if (path === 'affine-block-bookmark/src/bookmark-block')
    return code.replace(
      "window.open(this.link, '_blank')",
      "if(this.link) window.open(this.link, '_blank','noopener,noreferrer')"
    )
  if (path === 'affine-components/src/toast/toast')
    return code.replace('if (!ToastContainer)', 'if (!ToastContainer?.isConnected)')
  if (path === 'affine-block-attachment/src/configs/slash-menu')
    return code
      .replaceAll('await addSiblingAttachmentBlocks(', 'const added = await addSiblingAttachmentBlocks(')
      .replaceAll('if (model.text?.length === 0)', 'if (added.length && model.text?.length === 0)')
  // A pasted Markdown link can survive in the CRDT and later be exported to HTML.
  if (
    path === 'affine-inline-link/src/adapters/html/inline-delta' ||
    path === 'affine-inline-link/src/adapters/markdown/inline-delta'
  )
    return (
      "import { normalizeUrl } from '@blocksuite/affine-shared/utils';\n" +
      code.replace(
        'const link = delta.attributes?.link;',
        "const link = normalizeUrl(delta.attributes?.link ?? '');"
      )
    )
  // Native global shortcuts can lose focus when launched from a host button.
  // Only the active fullscreen presenter owns these keys.
  if (path === 'affine-block-frame/src/edgeless-toolbar/presentation-toolbar')
    code = code
      .replace(
        'this._bindHotKey();',
        `this._bindHotKey();
      const keydown = (event: KeyboardEvent) => {
        if (this.edgelessTool.toolType !== PresentTool ||
            document.fullscreenElement !== this.edgeless.std.get(ViewportElementProvider).viewportElement ||
            event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if(event.key==='Escape') this._exitPresentation();
        else if(event.key==='ArrowRight') this._nextFrame();
        else if(event.key==='ArrowLeft') this._previousFrame();
        else return;
        event.stopPropagation();
        event.preventDefault();
      };
      document.addEventListener('keydown',keydown,true);
      _disposables.add(()=>document.removeEventListener('keydown',keydown,true));`
      )
      .replace(
        'class="edgeless-frame-navigator-stop"',
        'class="edgeless-frame-navigator-stop" aria-label="발표 종료" title="발표 종료 (Esc)"'
      )
  const strings = labels[path]
  if (!strings) return
  for (const [input, output] of Object.entries(strings)) {
    if (!code.includes(input)) throw Error('Unexpected BlockSuite source in ' + path + ' for ' + input)
    code = code.replaceAll(input, output)
  }
  return code
}
