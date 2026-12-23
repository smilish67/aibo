// Build-time adaptations to BlockSuite 0.22.4 (toeverything contributors, MIT).
// Modified 2026-12-18. Keys are exact paths under the pinned packages.
// https://unpkg.com/@blocksuite/{package}@0.22.4/src/{file}.ts
// What the editor says stands in ./texts.mjs. Never translate user text.
// See docs/ux/editor-implementation.md for the pinned paths and behavior changes.
import { translate } from './texts.mjs'

export function adapt(code, id) {
  const path = id.split('/@blocksuite/').at(-1).replace(/\.ts$/, '')
  const adapted = translate(change(code, path) ?? code, path)
  if (adapted !== code) return adapted
}

function change(code, path) {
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
  // A colour is a circle, so its name is all that somebody who cannot see it gets.
  if (path === 'affine-components/src/color-picker/color-panel') {
    const name = '.label=${palette.key}'
    if (!code.includes(name)) throw Error('BlockSuite colour names changed')
    return (
      "import {labelFor} from '#aibo-locale';\n" + code.replace(name, '.label=${labelFor(palette.key)}')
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
      "headers: [columns.find(c=>c.type==='title') ?? { name: __say('Title'),type:'title',id:'title',data:{} }, ...columns.filter(c=>c.type!=='title')],"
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
      "      return {type: 'text', value: configs.get(`title:${reference.pageId}`) || __say(\"A document you can't open\")};"
    )
  if (path === 'affine-block-bookmark/src/components/bookmark-card')
    code = code
      .replace(': icon\n', ': false\n')
      .replace('!this.loading && image', 'false')
      .replace("'Failed to retrieve link information.'", 'url')
  // The tip names the tool. The menu beside it says which line it draws.
  if (path === 'affine-gfx-connector/src/toolbar/connector-tool-button')
    code = code.replace('${getConnectorModeName(mode)}', "${__say('Connector')}")
  if (path === 'affine-components/src/resource/status') code = code.replace('${type} failed', '${type}')
  if (path === 'data-view/src/widget-presets/tools/presets/view-options/view-options')
    code = code.replace(
      '${view.properties$.value.length} shown',
      "${__say('{count} shown', { count: view.properties$.value.length })}"
    )
  // Days, months and their order as the language writes them.
  if (path === 'affine-components/src/date-picker/date-picker')
    code =
      "import {locale as __locale} from '@aibo/words';\n" +
      code
        .replace(
          /const days = \[[^\]]*\];/,
          `const days = Array.from({length:7}, (_, day) =>
            new Intl.DateTimeFormat(__locale(),{weekday:'narrow'}).format(new Date(2024,8,1+day)));`
        )
        .replace(
          /const months = \[[^\]]*\];/,
          `const months = Array.from({length:12}, (_, month) =>
            new Intl.DateTimeFormat(__locale(),{month:'short'}).format(new Date(2024,month,1)));`
        )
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
        'class="edgeless-frame-navigator-stop" aria-label=${__say("Stop presenting")} title=${__say("Stop presenting (Esc)")}'
      )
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
