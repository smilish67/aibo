# AF-29 and 30: where a reference stands, and going there

18 December 2026 · canvas-bridge of Aibo · [what it has to do](research/affine.md) · [the pinned originals](research/affine-sources.md)

## How the host uses it

`ReferenceLocation` in `packages/canvas-bridge/src/document-types.ts` is **a place inside the document that refers**. The host keeps it together with the id of that document. `targetId` is the document it refers to, `blockId` the block that is really stored in the source. Even when a title or value changes, it leads to the same place.

| Where the reference stands                                           | blockId                | kind     | What it goes to and marks                   |
| -------------------------------------------------------------------- | ---------------------- | -------- | ------------------------------------------- |
| In a paragraph, list and other text                                  | The block of text      | block    | That block                                  |
| In a cell of a simple table                                          | The block of the table | block    | The first cell that refers to that document |
| In the title or a rich text property of a row directly in a database | The block of the row   | database | The database of the row                     |
| In a block of a note that exists only on the canvas                  | The block itself       | note     | The whole note                              |

`referenceLocations()` walks through the store at the moment of the call. References to the document itself are left out, and the same block with the same target is returned once. So the same reference in the title and a property of a row is one, and the same target in several rows is one for each row. Several cells of a table with the same target count as the first. A note that also shows on the page follows the rules of a page. A database inside a note on the canvas leads to the note and keeps the properties of the row.

The host checks that the source may be read and mounts it. To open one place:

```ts
await handle.setMode(location.kind === 'note' ? 'edgeless' : 'page')
const found = await handle.focusReference?.(location)
```

`focusReference` checks source, target and kind again in the editor that is mounted. On a page it scrolls, on the canvas it fits the view to the note. The outline stays for 2.5 seconds and ends early when you go somewhere else or the view is taken down. Neither the cursor nor the document changes. It returns `false` for another view, a closed editor, a locked canvas, a deleted reference and a target that isn't drawn. No selector is ever made from what somebody typed.

- There are at most 500 places. Sources with an empty id, one longer than 256 UTF-16 units or an invalid one are skipped. `references()` returns the ids of what is referred to, each once, whatever the number of places.
- The preview shows up to 256 UTF-16 units of the original. A reference in it becomes the words for “document reference”. Titles and texts of other documents aren't copied. For a row of a database the title comes first, and if it is empty, the cell with the reference.
- Up to 50 properties, sorted by name, without the title column. Names are limited to 128 and values to 512 UTF-16 units. Without other columns `properties` is left out. Dates and times of creation follow the local time zone as BlockSuite writes them: a date is `yyyy-MM-dd`, several choices are their labels in the chosen order with commas. These texts can look different from the dates and coloured tags on the screen.
- It knows nothing about templates or the rights to each document. Leaving out rows of a template, hiding sources without access, storing and showing backlinks, and opening another document belong to the host. How these work together wasn't checked with this change.

## Originals and changes

The AFFiNE originals are by the toeverything contributors, Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. The terms of MIT and the notice are kept in [the licence](../../packages/canvas-bridge/editor/AFFiNE-LICENSE.txt). Both originals below were read at commit `133be91a5d7131b8a5126e94f2b1ff5278b06bb3`. On 18 December 2026 an Aibo contributor applied the rules for choosing where to go and for sorting properties in `packages/canvas-bridge/editor/reference-locations.ts` and connected them to the life of the editor and the handle in `editor/links.ts`. The React panel and the code for remote services weren't copied.

- [A13 · bi-directional-link-panel.tsx 307–405](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/block-suite-editor/bi-directional-link-panel.tsx#L307-L405): checking rights and choosing between paragraph, database and note. Aibo looks for the real parent in the present document and goes there in its editor.
- [A10 · doc-database-backlink-info.tsx 99–172](https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/doc-info/views/database-properties/doc-database-backlink-info.tsx#L99-L172): leaving out the title, sorting by name, empty properties, templates and the link to the original database. Aibo returns text for reading.

It uses BlockSuite 0.22.4 (MIT) of toeverything and Yjs, which were there already. [The data source](https://unpkg.com/@blocksuite/affine-block-database@0.22.4/src/data-source.ts) of a database, [cells as text](https://unpkg.com/@blocksuite/data-view@0.22.4/src/core/view-manager/cell.ts), [looking up a view](https://unpkg.com/@blocksuite/std@0.22.4/src/view/view-store.ts), [the view of the canvas](https://unpkg.com/@blocksuite/std@0.22.4/src/gfx/viewport.ts) and [table cells](https://unpkg.com/@blocksuite/affine-block-table@0.22.4/src/table-cell.ts) are those of the installed packages. Of [linked](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/linked-doc/linked-doc-schema.ts) and [synced](https://unpkg.com/@blocksuite/affine-model@0.22.4/src/blocks/embed/synced-doc/synced-doc-schema.ts) cards only the `pageId` of the outer block is collected, and nothing below it is visited. Registering and editing them is AF-31.

## Trying it again, and the evidence

Run these at the root. The production bundle of Vite is served from memory and runs in Playwright's Chromium.

```sh
npm ci
npm run build -w @aibo/canvas-bridge
npm run verify
AIBO_EDITOR_QA=/tmp/aibo-refs npm test -w @aibo/canvas-bridge
AIBO_EDITOR_QA=/tmp/aibo-refs node --import tsx --import @aibo/words/test/ko --test packages/canvas-bridge/test/reference*.test.ts
```

- 16 contracts and 83 tests passed at the root, and all 37 of the package. For T3.2 of the handover, chapter 9, two real cards on a board were chosen and asked about, and a stand-in for the spotlight of Core went there and marked them for 2,500 ms. After that, test buttons for sources and a check of the borders of embeds were added, and 7 tests of references and the types on both sides passed again.
- `test/reference-browser.ts` uses the existing `editor.html`. `test/reference.test.ts` checks an empty document, typing @ and choosing with Enter, opening a reference with the pointer, and going to the source in a read-only document at 390×844 with a single reference. A test button stands in for the panel and is used with Enter and with a click. Scrolling, ending the mark, refusing a wrong id, the limit with 501 references and the limits in UTF-16 are checked.
- At 1366×768 real blocks were made with /table and /database. Test data in the native model filled the cells and rows and a note far away on the canvas. `test/reference-database.test.ts` checks a row with only a title, two rows with the same target, dates, tags, checkboxes and rich text, the limits of number and length, and that it refuses to go to a deleted row. Before and after going to a read-only paragraph, database and note the bytes of the snapshot are the same, and no change was reported.
- Neither kind of embed was registered in that build, so their form was imitated, with a check that fails if anything touches the blocks or text below. Editing real embedded documents and the check of the whole UX are separate. The base of this work didn't have `tests/e2e/ux-rules.spec.ts` yet.
