// Build-time adaptations to BlockSuite 0.22.4 (toeverything contributors, MIT).
// Modified 2026-12-18. Keys are exact paths under the pinned packages.
// https://unpkg.com/@blocksuite/{package}@0.22.4/src/{file}.ts
// Labels include the default names for new frames. Never translate user text.
// See docs/ux/editor-implementation.md for the pinned paths and behavior changes.
const labels = {
  'affine-block-table/src/table-cell': {
    "name: 'Background color'": "name: '배경색'",
    "name: 'Default'": "name: '기본'",
    "name: 'Clear column style'": "name: '열 서식 지우기'",
    "name: 'Clear row style'": "name: '행 서식 지우기'",
    "name: 'Clear row contents'": "name: '행 내용 지우기'",
    "name: 'Clear column contents'": "name: '열 내용 지우기'",
    "name: 'Clear contents'": "name: '내용 지우기'",
    "name: 'Insert Left'": "name: '왼쪽에 열 추가'",
    "name: 'Insert Right'": "name: '오른쪽에 열 추가'",
    "name: 'Insert Above'": "name: '위에 행 추가'",
    "name: 'Insert Below'": "name: '아래에 행 추가'",
    "name: 'Move Up'": "name: '위로 이동'",
    "name: 'Move Down'": "name: '아래로 이동'",
    "name: 'Move Left'": "name: '왼쪽으로 이동'",
    "name: 'Move Right'": "name: '오른쪽으로 이동'",
    "name: 'Copy'": "name: '복사'",
    "name: 'Paste'": "name: '붙여넣기'",
    "name: 'Duplicate'": "name: '복제'",
    "name: 'Delete'": "name: '삭제'"
  },
  'affine-widget-toolbar/src/utils': {
    'aria-label="More menu"': 'aria-label="더 보기"',
    "'More'": "'더 보기'"
  },
  'affine-block-code/src/code-toolbar/components/lang-button': { 'Search for a language': '언어 검색' },
  'affine-block-code/src/code-toolbar/components/code-toolbar': {
    'aria-label="More"': 'aria-label="더 보기"',
    "'More'": "'더 보기'"
  },
  'affine-block-code/src/code-toolbar/config': {
    "'Copy code'": "'코드 복사'",
    "'Caption'": "'설명'",
    "'Wrap'": "'자동 줄바꿈'",
    "'Cancel wrap'": "'자동 줄바꿈 해제'",
    "'Line number'": "'줄 번호 표시'",
    "'Cancel line number'": "'줄 번호 숨기기'",
    "'Duplicate'": "'복제'",
    "'Delete'": "'삭제'"
  },
  'affine-block-code/src/code-block': {
    "'Plain Text'": "'일반 텍스트'",
    "'Copied to clipboard'": "'클립보드에 복사했습니다.'"
  },
  'affine-fragment-frame-panel/src/header/frames-setting-menu': {
    'Preview Settings': '미리보기 설정',
    'Fill Screen': '화면 채우기',
    'Playback Settings': '재생 설정',
    'Dark background': '어두운 배경',
    'Hide toolbar': '도구 모음 숨기기'
  },
  'affine-block-frame/src/present/frame-order-button': { "'Frame Order'": "'프레임 순서'" },
  'affine-block-frame/src/present/navigator-setting-button': {
    "'Settings'": "'설정'",
    'Playback Settings': '재생 설정',
    'Black background': '검은 배경',
    'Hide toolbar': '도구 모음 숨기기',
    'Frame Order': '프레임 순서'
  },
  'data-view/src/core/component/tags/multi-tag-select': { 'Type here...': '값 입력…' },
  'data-view/src/view-presets/table/pc/table-view-ui-logic': { 'New Group': '새 그룹' },
  'affine-block-database/src/components/title/index': { Untitled: '제목 없음' },
  'affine-block-database/src/database-block': {
    "'Database title'": "'데이터베이스 제목'",
    "'Copy'": "'복사'",
    "'Delete Database'": "'데이터베이스 삭제'",
    "'Copied to clipboard'": "'클립보드에 복사했습니다.'"
  },
  'affine-block-database/src/data-source': { "prefix = 'Column'": "prefix = '속성'" },
  'affine-block-database/src/detail-panel/block-renderer': { Untitled: '제목 없음' },
  'data-view/src/core/detail/detail': { 'Add Property': '속성 추가' },
  'data-view/src/core/common/property-menu': { 'Property name': '속성 이름' },
  'data-view/src/widget-presets/tools/presets/search/search': { 'Search...': '검색…' },
  'data-view/src/view-presets/kanban/define': { 'Kanban View': '칸반 보드' },
  'data-view/src/view-presets/table/define': { 'Table View': '표 보기' },
  'data-view/src/widget-presets/tools/presets/table-add-row/add-row': { 'New Record': '새 항목' },
  'data-view/src/view-presets/table/stats/column-stats-column': {
    Calculate: '계산',
    "name: 'None'": "name: '없음'"
  },
  'affine-block-database/src/properties/title/define': { "name: 'Title'": "name: '제목'" },
  'affine-block-database/src/properties/rich-text/define': { "name: 'Text'": "name: '텍스트'" },
  'affine-block-database/src/properties/link/define': { "name: 'Link'": "name: '링크'" },
  'affine-block-database/src/properties/created-time/define': {
    "name: 'Created Time'": "name: '만든 시간'"
  },
  'data-view/src/property-presets/select/define': { "name: 'Select'": "name: '선택'" },
  'data-view/src/property-presets/multi-select/define': { "name: 'Multi-select'": "name: '다중 선택'" },
  'data-view/src/property-presets/number/define': { "name: 'Number'": "name: '숫자'" },
  'data-view/src/property-presets/checkbox/define': { "name: 'Checkbox'": "name: '체크박스'" },
  'data-view/src/property-presets/date/define': { "name: 'Date'": "name: '날짜'" },
  'data-view/src/property-presets/progress/define': { "name: 'Progress'": "name: '진행률'" },
  'data-view/src/core/group-by/renderer/select-group': { Ungroups: '그룹 없음' },
  'data-view/src/core/group-by/renderer/string-group': { Ungroups: '그룹 없음' },
  'data-view/src/core/group-by/renderer/number-group': { Ungroups: '그룹 없음' },
  'data-view/src/view-presets/table/pc/header/database-header-column': {
    "name: 'Number Format'": "name: '숫자 형식'",
    "name: 'Hide In View'": "name: '이 보기에서 숨기기'",
    "name: 'Filter'": "name: '필터'",
    "name: 'Sort Ascending'": "name: '오름차순 정렬'",
    "name: 'Sort Descending'": "name: '내림차순 정렬'",
    "name: 'Insert Left Column'": "name: '왼쪽에 열 삽입'",
    "name: 'Insert Right Column'": "name: '오른쪽에 열 삽입'",
    "name: 'Move Left'": "name: '왼쪽으로 이동'",
    "name: 'Move Right'": "name: '오른쪽으로 이동'",
    "name: 'Duplicate'": "name: '복제'",
    "name: 'Delete'": "name: '삭제'"
  },
  'data-view/src/widget-presets/views-bar/views-view': {
    'Create ${v.model.defaultName}': '${v.model.defaultName} 만들기',
    "placeholder: 'View name'": "placeholder: '보기 이름'",
    "name: 'Edit View'": "name: '보기 편집'",
    "name: 'Move Left'": "name: '왼쪽으로 이동'",
    "name: 'Move Right'": "name: '오른쪽으로 이동'",
    "name: 'Duplicate'": "name: '복제'",
    "name: 'Delete'": "name: '삭제'"
  },
  'data-view/src/widget-presets/tools/presets/view-options/view-options': {
    "placeholder: 'View name'": "placeholder: '보기 이름'",
    "name: 'Properties'": "name: '속성'",
    "name: 'Filter'": "name: '필터'",
    "name: 'Sort'": "name: '정렬'",
    "name: 'Group'": "name: '그룹'",
    "name: 'Layout'": "name: '레이아웃'",
    "name: 'Duplicate'": "name: '복제'",
    "name: 'Delete'": "name: '삭제'"
  },
  'data-view/src/widget-presets/quick-setting-bar/filter/group-panel-view': {
    "name: 'Add filter'": "name: '필터 추가'",
    "name: 'Add filter group'": "name: '필터 그룹 추가'",
    "name: 'And'": "name: '그리고'",
    "name: 'Or'": "name: '또는'",
    "name: 'Duplicate'": "name: '복제'",
    "name: 'Delete'": "name: '삭제'"
  },
  'data-view/src/widget-presets/quick-setting-bar/sort/root-panel': {
    "name: 'Add sort'": "name: '정렬 추가'",
    "name: 'Delete'": "name: '삭제'"
  },
  'data-view/src/view-presets/kanban/pc/menu': {
    "name: 'Expand Card'": "name: '카드 열기'",
    "name: 'Move To'": "name: '이동'",
    "name: 'Insert Before'": "name: '앞에 추가'",
    "name: 'Insert After'": "name: '뒤에 추가'",
    "name: 'Delete Card'": "name: '카드 삭제'"
  },
  'affine-block-surface-ref/src/components/placeholder': {
    'The ${matchedType.name.toLowerCase()} is deleted or not in this doc.':
      '이 문서에서 원본을 찾을 수 없습니다.',
    'The ${matchedType.name.toLowerCase()} is inserted but cannot display in edgeless mode. Switch to page mode to view the block.':
      '페이지 모드에서 삽입한 항목을 볼 수 있습니다.'
  },
  'affine-block-root/src/edgeless/configs/toolbar/misc': {
    "'Lock'": "'잠그기'",
    "'Click to unlock'": "'잠금 해제'",
    "'Release from group'": "'그룹에서 빼기'",
    "'Group'": "'그룹'",
    "'Frame'": "'프레임'",
    "'Align objects'": "'개체 정렬'",
    "'Draw connector'": "'연결선 그리기'"
  },
  'data-view/src/view-presets/table/pc/group': {
    "name: 'Ungroup'": "name: '그룹 해제'",
    "name: 'Delete Cards'": "name: '카드 삭제'",
    'New Record': '새 항목'
  },
  'data-view/src/view-presets/kanban/pc/group': {
    '              Add\n': '              추가\n',
    "name: 'Ungroup'": "name: '그룹 해제'",
    "name: 'Delete Cards'": "name: '카드 삭제'"
  },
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
    'All frames': '프레임',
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
    "'Slicer'": "'노트 나누기'",
    "'Cutting mode'": "'노트 나누기'",
    "'Size'": "'크기'",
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
    "'Group section'": "'그룹 만들기'",
    "'Reload'": "'다시 불러오기'",
    "'Frame section'": "'프레임 만들기'",
    "'Bring to Front'": "'맨 앞으로'",
    "'Bring Forward'": "'앞으로'",
    "'Send Backward'": "'뒤로'",
    "'Send to Back'": "'맨 뒤로'",
    "label: 'Delete'": "label: '삭제'",
    "label: 'Copy'": "label: '복사'",
    "label: 'Duplicate'": "label: '복제'"
  }
}

export function adapt(code, id) {
  const path = id.split('/@blocksuite/').at(-1).replace(/\.ts$/, '')
  // Pointer re-entry must not transfer keyboard ownership from a focused
  // child to its ancestor. The two hosts share one document dispatcher.
  if (path === 'std/src/event/dispatcher')
    return code.replace(
      '!this.host.contains(activeElement)',
      "activeElement.closest('editor-host') !== this.host"
    )
  // A browser range spanning an embed can intersect blocks from two stores.
  // Identical block IDs (e.g. the first paragraph) are common across pages.
  if (path === 'std/src/inline/range/range-manager')
    return code
      .replace('if (!block) return null;', 'if (!block || block.host !== this.std.host) return null;')
      .replace(
        'range.intersectsNode(el) && match(el)',
        'el.host === this.std.host && range.intersectsNode(el) && match(el)'
      )
  // The canvas also keeps an origin for client-to-model conversion. A pure
  // translation of a fixed-size pane never triggers ResizeObserver.
  if (path === 'std/src/gfx/viewport')
    return code
      .replace('.pipe(debounceTime(200))', '')
      .replace(
        '  clearViewportElement() {',
        `
      private readonly _refreshOrigin = () => {
        if(!this._shell) return
        this._cachedBoundingClientRect = this._shell.getBoundingClientRect()
        this._left = this._cachedBoundingClientRect.left
        this._top = this._cachedBoundingClientRect.top
        this._forceCompleteResize()
      }
      clearViewportElement() {
        this._shell?.removeEventListener('pointerdown', this._refreshOrigin, true)`
      )
      .replace(
        'this._resizeObserver.observe(el);',
        `this._resizeObserver.observe(el);
        el.addEventListener('pointerdown',this._refreshOrigin,true);`
      )
  // The host can change height between mounting and pointerdown, long
  // before the next one-second poll. The native dispatcher owns cleanup.
  if (path === 'std/src/event/control/pointer') {
    const anchor = 'this._startPolling();'
    if (!code.includes(anchor)) throw Error('BlockSuite pointer lifecycle changed')
    return code.replace(
      anchor,
      anchor +
        `
      const {host, disposables} = this._dispatcher
      const refresh = () => this._updateRect()
      host.addEventListener('pointerdown',refresh,true)
      disposables.add(()=>host.removeEventListener('pointerdown',refresh,true))`
    )
  }
  if (path === 'affine-inline-footnote/src/footnote-node/footnote-node')
    return (
      "import {webLink} from '#aibo-url';\n" +
      code.replace(
        "window.open(url, '_blank')",
        "if (webLink(url)) window.open(webLink(url), '_blank','noopener,noreferrer')"
      )
    )
  if (path === 'affine-components/src/link-preview/link')
    return (
      "import {webLink} from '#aibo-url';\n" +
      code.replace('const { url } = this;', 'const url = webLink(this.url); if (!url) return null;')
    )
  if (path === 'store/src/adapter/assets')
    return code.replace(
      "return guessExt.at(-1) ?? 'blob';",
      "const suffix=guessExt.at(-1); return /^[a-z0-9]{1,12}$/i.test(suffix ?? '') ? suffix : 'blob';"
    )
  if (path === 'affine-block-frame/src/frame-tool')
    code = code.replace(
      '    this._frame = null;',
      '    this.doc.captureSync();\n    this._frame = null;'
    )
  // The default canvas tool handles the same click and re-selects the
  // original note. Apply the slicer's selection after that event finishes.
  if (path === 'affine-widget-note-slicer/src/note-slicer')
    return code.replace(
      /this\._selection\.set\(\{\s*elements: \[newNoteId\],\s*editing: false,\s*\}\);/,
      `requestAnimationFrame(() => {
        if(this.isConnected && doc.getModelById(newNoteId))
          this._selection.set({elements:[newNoteId],editing:false})
      });`
    )
  // Keep the default page visibility action and make the native slicer
  // available independently for notes with multiple blocks.
  if (path === 'affine-block-note/src/configs/toolbar')
    code = code.replace(
      /length === 1 &&\s*ctx.features.getFlag\('enable_advanced_block_visibility'\)(?=\s*\);\s*},\s*run\(ctx\) \{\s*ctx.std.get\(EdgelessLegacySlotIdentifier\).toggleNoteSlicer)/,
      'length === 1 && ctx.getSurfaceModelsByType(NoteBlockModel)[0].children.length > 1'
    )
  // Row titles are implicit in 0.22.4. The original serializer includes a title
  // cell in every row, but drops its header and shifts the property names left.
  if (path === 'affine-block-database/src/adapters/utils')
    return code.replace(
      'headers: columns,',
      "headers: [columns.find(c=>c.type==='title') ?? { name: '제목',type:'title',id:'title',data:{} }, ...columns.filter(c=>c.type!=='title')],"
    )
  // Preserve the selected frame before setTool() clears the native selection.
  if (path === 'affine-fragment-frame-panel/src/header/frame-panel-header')
    code = code.replace(
      /    setTimeout\(\(\) => \{\s*this\._gfx\.tool\.setTool\(PresentTool,[^]*?\}, 100\);/,
      "    this.dispatchEvent(new CustomEvent('aibo-present', {bubbles:true,composed:true,detail:this._navigatorMode}));"
    )
  // Backport the AFFiNE connector tool's Shift gesture and anchor selection.
  // https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/gfx/connector/src/connector-manager.ts#L197-L217
  if (path === 'affine-gfx-connector/src/connector-tool')
    return (
      `import {resolveConnectorDragPoint} from '#aibo-connector-snap'
            import {getAnchors} from './connector-manager'
            ` +
      code
        .replace(
          'this.findTargetByPoint([e.x, e.y]);',
          'this.findTargetByPoint([e.x,e.y], e.keys.shift || this.gfx.keyboard.shiftKey$.peek());'
        )
        .replace('findTargetByPoint(point: IVec) {', 'findTargetByPoint(point: IVec, shift = false) {')
        .replace(
          'const excludedIds = [];',
          `
        if (shift && this._mode === ConnectorToolMode.Dragging) {
          const { id, position } = _connector.source
          const element = id && this.gfx.getElementById(id)
          const origin = element
            ? position ? element.getRelativePointLocation(position)
                : { anchors: getAnchors(element).map(anchor => anchor.point) }
            : position
          const snap = resolveConnectorDragPoint({ origin, point, shift })
          if (snap.snapped) {
            this._overlay?.clear()
            this.gfx.updateElement(_connector, {target: {position:snap.point}})
            return
          }
        }
        const excludedIds = [];`
        )
    )
  // Do not open an attachment under the application's origin. The file may
  // be active HTML or SVG regardless of the extension and reported MIME type.
  if (path === 'affine-block-attachment/src/attachment-block')
    // Chromium places a caret in the nearest paragraph on the first press
    // after a reload. Its queued selectionchange would undo the block click.
    return code
      .replace(
        'this._selectBlock();',
        `
      const native = document.getSelection()
      if (native?.anchorNode && this.host.contains(native.anchorNode)) native.removeAllRanges()
      this._selectBlock();`
      )
      .replace("window.open(blobUrl, '_blank')", 'this.download()')
  if (path === 'affine-block-attachment/src/embed')
    return code.replace(/  \{\n    name: 'pdf',[^]*?(?=  \{\n    name: 'video',)/, '')
  if (
    path === 'affine-block-database/src/properties/title/icon' ||
    path === 'data-view/src/property-presets/image/cell-renderer'
  )
    return code.replace(
      'return html`<img',
      "if (!/^data:image\\/(?:png|gif|jpeg|webp|avif);base64,/i.test(this.value ?? '')) return null; return html`<img"
    )
  if (path === 'affine-block-database/src/properties/link/cell-renderer')
    return code.replace('href="${linkText}"', 'href="${normalizeUrl(linkText)}"')
  if (path === 'affine-inline-link/src/link-node/affine-link')
    return code
      .replace('href=${this.link}', 'href=${this.link || nothing}')
      .replace('import { css, html }', 'import { css, html, nothing }')
  // These commands require a multi-document AFFiNE workspace and embed schemas.
  // Aibo uses its own authenticated creation flow through the @ menu.
  if (path === 'affine-block-root/src/configs/toolbar')
    code =
      "import {labelFor} from '#aibo-locale';\n" +
      code
        .replace('    turnIntoLinkedDoc,', '')
        .replace("'Create Table'", "'데이터베이스로 변환'")
        .replace('aria-label="Conversions"', 'aria-label="블록 변환"')
        .replace('aria-label=${name}', 'aria-label=${labelFor(name)}')
        .replace('<span class="label">${name}', '<span class="label">${labelFor(name)}')
        .replace('tooltip: name,', 'tooltip: labelFor(name),')
  if (path === 'affine-block-root/src/edgeless/configs/toolbar/more')
    code = code.replace(/\/\/ Conversions Group[^]*?\/\/ Deleting Group/, '// Deleting Group')
  // Wait for BlockSuite's complete attachment command, including image
  // decoding. A detached view must never run focus or selection commands.
  if (path === 'affine-block-attachment/src/utils' || path === 'affine-block-image/src/utils')
    code = attachmentCommands(code, path)
  // Use BlockSuite's native HTML input path on every platform. Release on cancel.
  if (path === 'affine-shared/src/utils/file/filesys')
    return code
      .replace("'showOpenFilePicker' in window &&", 'false &&')
      .replace("'cancel', () => resolve(null)", "'cancel', () => {input.remove(); resolve(null)}")
  if (path === 'affine-shared/src/utils/url')
    return (
      `import { webLink } from '#aibo-url';
      export const normalizeUrl = webLink;
      export const isValidUrl = (value: unknown) => !!webLink(value);
      ` + code.slice(code.indexOf('// https://en.wikipedia.org/wiki/Top-level_domain'))
    )
  if (
    path === 'affine-inline-reference/src/adapters/markdown/inline-delta' ||
    path === 'affine-inline-reference/src/adapters/html/inline-delta'
  )
    return code.replace(
      /      const title = configs.get[^]*?return (?:mdast|hast);/,
      "      return {type: 'text', value: configs.get(`title:${reference.pageId}`) || '접근할 수 없는 문서'};"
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
        'this._cachedIndex = this._currentFrameIndex;',
        'this._cachedIndex = Math.max(0,this._frames.findIndex(frame => frame.id === opts?.startFrameId));'
      )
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

function attachmentCommands(source, path) {
  const image = path.includes('block-image')
  let commands = 0
  const adapted = source.replace(
    /(const propsArray = await Promise\.all\([^]*?\n  \));([^]*?)return blockIds;/g,
    (_, upload, body) => {
      commands++
      let capture = ''
      if (body.includes('gfx.surface')) {
        // Save placement now. The old viewport may be disposed by the time
        // the user returns to this project. Never use the next view's camera.
        const end = body.indexOf('const xy = [x, y];') + 'const xy = [x, y];'.length
        capture =
          body.slice(0, end).replace('propsArray.length', 'files.length') +
          '\nconst surface = gfx.surface;' +
          (image ? '\nconst indices = files.map(() => gfx.layer.generateIndex());' : '')
        body = body
          .slice(end)
          .replace('gfx.layer.generateIndex()', 'indices[i]')
          .replace('gfx.surface);', 'surface);\nif (!visible) return [];')
      }
      const sibling = body.includes('std.store.addSiblingBlocks(')
      if (sibling) body = body.replace('std.store.addSiblingBlocks(', 'transfer.insertBeside(')
      return `const originalHost = std.host;
      const owner = std.store;
      const transfer = beginAttachment(owner${sibling ? ', targetModel' : ''});
      try {
        ${capture}
        ${upload}.catch(error => { if (error?.name === 'AbortError') return []; throw error; });
        const visible = originalHost.isConnected && !originalHost.closest('[hidden]');
        if (!propsArray.length || (!visible && !transfer.canInsert())) return [];
        ${body.replaceAll('std.store.', 'owner.')}
        return visible ? blockIds : [];
      } finally {
        transfer.finish();
      }`
    }
  )
  if (commands !== (image ? 3 : 2))
    throw Error('Unexpected BlockSuite attachment implementation: ' + path)
  return "import {beginAttachment} from '#aibo-attachments';\n" + adapted
}
