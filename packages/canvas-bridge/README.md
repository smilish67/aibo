# @aibo/canvas-bridge

Run `npm ci` from the workspace root. The package's prepare script bundles the installed MIT BlockSuite 0.22.4 engine into ignored `dist/`. This isolates its TypeScript class-field assumptions from Vite's development optimizer. If install scripts were disabled, run `npm run build -w @aibo/canvas-bridge`. No host bundler changes are required.

```ts
import { mountBoard } from '@aibo/canvas-bridge'

const board = await mountBoard(container, {
  projectId,
  cards,
  emit,
  onChange,
  onOpen,
  onHighlight,
  onCloseTabs
})
board.setCards(refreshedCards)
board.receive(canvasEvent)
board.highlightAnchor(activeAnchorId)
board.destroy()
```

Use a connected container with a defined height. Each mount owns one isolated, in-memory Yjs document and one project. Destroy it on unmount. The host activates the board tab before forwarding a spotlight. The bridge scrolls its own viewport and focuses the specified card for the protocol highlight interval.

- The default edgeless view uses native BlockSuite graphics blocks, spatial queries and surface selections. Drag empty space or Shift-click cards to select. Space selects a focused card, Enter opens it, and Escape clears selection. A completed card move calls `onChange` once with the full snapshot. The three canvas events go to `emit`.
- `setCards` replaces the snapshot. An insert accepts flat payload fields or a nested card payload, with optional `blockId` or `id` for upsert and spotlight. Supply the stable server ID for persisted cards. Missing IDs get a local UUID until the next snapshot. Server data never triggers persistence.
- `mode: 'page'` always renders a read-only document. `readOnly: true` also locks the edgeless view. Both permit host navigation and incoming server updates. The mobile host owns the assistant request outside the document.
- The host handles opening references and previews, tab highlighting and closing, routing events to Core, and authorization. The bridge never executes a manifest or opens an external URL itself.

Run `npm test -w @aibo/canvas-bridge` for strict package type checking and the isolated Playwright test. Set `CHROMIUM_PATH` to override Playwright's headless executable. The test bundles the real package with Vite, intercepts all requests in a fresh browser context and simulates only the host callbacks and incoming Core events.
