// Adapted 2026-12-18 from the extension lists by toeverything / BlockSuite contributors (MIT).
// https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/view.ts
// https://unpkg.com/@blocksuite/affine@0.22.4/src/extensions/store.ts
// Keep order for widget stacking. Omit cloud, external embeds and app-level features.
import { StoreExtensionManager, ViewExtensionManager } from '@blocksuite/affine/ext-loader'
import { FoundationViewExtension } from '@blocksuite/affine-foundation/view'
import { PointerViewExtension } from '@blocksuite/affine-gfx-pointer/view'
import { NoteViewExtension as GfxNoteViewExtension } from '@blocksuite/affine-gfx-note/view'
import { BrushViewExtension } from '@blocksuite/affine-gfx-brush/view'
import { ShapeViewExtension } from '@blocksuite/affine-gfx-shape/view'
import { MindmapViewExtension } from '@blocksuite/affine-gfx-mindmap/view'
import { ConnectorViewExtension } from '@blocksuite/affine-gfx-connector/view'
import { GroupViewExtension } from '@blocksuite/affine-gfx-group/view'
import { TextViewExtension } from '@blocksuite/affine-gfx-text/view'
import { AttachmentViewExtension } from '@blocksuite/affine-block-attachment/view'
import { BookmarkViewExtension } from '@blocksuite/affine-block-bookmark/view'
import { CalloutViewExtension } from '@blocksuite/affine-block-callout/view'
import { CodeBlockViewExtension } from '@blocksuite/affine-block-code/view'
import { DatabaseViewExtension } from '@blocksuite/affine-block-database/view'
import { DatabaseStoreExtension } from '@blocksuite/affine-block-database/store'
import { DividerViewExtension } from '@blocksuite/affine-block-divider/view'
import { EdgelessTextViewExtension } from '@blocksuite/affine-block-edgeless-text/view'
import { FrameViewExtension } from '@blocksuite/affine-block-frame/view'
import { ImageViewExtension } from '@blocksuite/affine-block-image/view'
import { LatexViewExtension } from '@blocksuite/affine-block-latex/view'
import { ListViewExtension } from '@blocksuite/affine-block-list/view'
import { NoteViewExtension } from '@blocksuite/affine-block-note/view'
import { ParagraphViewExtension } from '@blocksuite/affine-block-paragraph/view'
import { SurfaceRefViewExtension } from '@blocksuite/affine-block-surface-ref/view'
import { TableViewExtension } from '@blocksuite/affine-block-table/view'
import { SurfaceViewExtension } from '@blocksuite/affine-block-surface/view'
import { RootViewExtension } from '@blocksuite/affine-block-root/view'
import { FootnoteViewExtension } from '@blocksuite/affine/inlines/footnote/view'
import { ReferenceViewExtension } from '@blocksuite/affine/inlines/reference/view'
import { LinkedDocViewExtension } from '@blocksuite/affine/widgets/linked-doc/view'
import { MentionViewExtension } from '@blocksuite/affine/inlines/mention/view'
import { FootnoteStoreExtension } from '@blocksuite/affine/inlines/footnote/store'
import { ReferenceStoreExtension } from '@blocksuite/affine/inlines/reference/store'
import { LinkViewExtension } from '@blocksuite/affine-inline-link/view'
import { LatexViewExtension as InlineLatexViewExtension } from '@blocksuite/affine-inline-latex/view'
import { InlinePresetViewExtension } from '@blocksuite/affine-inline-preset/view'
import { DragHandleViewExtension } from '@blocksuite/affine-widget-drag-handle/view'
import { EdgelessAutoConnectViewExtension } from '@blocksuite/affine-widget-edgeless-auto-connect/view'
import { FrameTitleViewExtension } from '@blocksuite/affine-widget-frame-title/view'
import { ScrollAnchoringViewExtension } from '@blocksuite/affine-widget-scroll-anchoring/view'
import { SlashMenuViewExtension } from '@blocksuite/affine-widget-slash-menu/view'
import { ToolbarViewExtension } from '@blocksuite/affine-widget-toolbar/view'
import { ViewportOverlayViewExtension } from '@blocksuite/affine-widget-viewport-overlay/view'
import { EdgelessZoomToolbarViewExtension } from '@blocksuite/affine-widget-edgeless-zoom-toolbar/view'
import { PageDraggingAreaViewExtension } from '@blocksuite/affine-widget-page-dragging-area/view'
import { EdgelessSelectedRectViewExtension } from '@blocksuite/affine-widget-edgeless-selected-rect/view'
import { EdgelessDraggingAreaViewExtension } from '@blocksuite/affine-widget-edgeless-dragging-area/view'
import { NoteSlicerViewExtension } from '@blocksuite/affine-widget-note-slicer/view'
import { EdgelessToolbarViewExtension } from '@blocksuite/affine-widget-edgeless-toolbar/view'
import { FramePanelViewExtension } from '@blocksuite/affine-fragment-frame-panel/view'
import { OutlineViewExtension } from '@blocksuite/affine-fragment-outline/view'
import { FoundationStoreExtension } from '@blocksuite/affine-foundation/store'
import { AttachmentStoreExtension } from '@blocksuite/affine-block-attachment/store'
import { BookmarkStoreExtension } from '@blocksuite/affine-block-bookmark/store'
import { CalloutStoreExtension } from '@blocksuite/affine-block-callout/store'
import { CodeStoreExtension } from '@blocksuite/affine-block-code/store'
import { DividerStoreExtension } from '@blocksuite/affine-block-divider/store'
import { EdgelessTextStoreExtension } from '@blocksuite/affine-block-edgeless-text/store'
import { EmbedDocStoreExtension } from '@blocksuite/affine-block-embed-doc/store'
import { PageCardViewExtension } from './embed.ts'
import { FrameStoreExtension } from '@blocksuite/affine-block-frame/store'
import { ImageStoreExtension } from '@blocksuite/affine-block-image/store'
import { LatexStoreExtension } from '@blocksuite/affine-block-latex/store'
import { ListStoreExtension } from '@blocksuite/affine-block-list/store'
import { NoteStoreExtension } from '@blocksuite/affine-block-note/store'
import { ParagraphStoreExtension } from '@blocksuite/affine-block-paragraph/store'
import { SurfaceRefStoreExtension } from '@blocksuite/affine-block-surface-ref/store'
import { TableStoreExtension } from '@blocksuite/affine-block-table/store'
import { SurfaceStoreExtension } from '@blocksuite/affine-block-surface/store'
import { RootStoreExtension } from '@blocksuite/affine-block-root/store'
import { LinkStoreExtension } from '@blocksuite/affine-inline-link/store'
import { LatexStoreExtension as InlineLatexStoreExtension } from '@blocksuite/affine-inline-latex/store'
import { InlinePresetStoreExtension } from '@blocksuite/affine-inline-preset/store'
import { BrushStoreExtension } from '@blocksuite/affine-gfx-brush/store'
import { ShapeStoreExtension } from '@blocksuite/affine-gfx-shape/store'
import { MindmapStoreExtension } from '@blocksuite/affine-gfx-mindmap/store'
import { ConnectorStoreExtension } from '@blocksuite/affine-gfx-connector/store'
import { GroupStoreExtension } from '@blocksuite/affine-gfx-group/store'
import { TextStoreExtension } from '@blocksuite/affine-gfx-text/store'
import { tr } from '@aibo/words'

export const views = new ViewExtensionManager([
  FoundationViewExtension,
  PointerViewExtension,
  GfxNoteViewExtension,
  BrushViewExtension,
  ShapeViewExtension,
  MindmapViewExtension,
  ConnectorViewExtension,
  GroupViewExtension,
  TextViewExtension,
  AttachmentViewExtension,
  BookmarkViewExtension,
  CalloutViewExtension,
  CodeBlockViewExtension,
  DatabaseViewExtension,
  DividerViewExtension,
  EdgelessTextViewExtension,
  PageCardViewExtension,
  FrameViewExtension,
  ImageViewExtension,
  LatexViewExtension,
  ListViewExtension,
  NoteViewExtension,
  ParagraphViewExtension,
  SurfaceRefViewExtension,
  TableViewExtension,
  SurfaceViewExtension,
  RootViewExtension,
  FootnoteViewExtension,
  ReferenceViewExtension,
  MentionViewExtension,
  LinkViewExtension,
  InlineLatexViewExtension,
  InlinePresetViewExtension,
  DragHandleViewExtension,
  EdgelessAutoConnectViewExtension,
  FrameTitleViewExtension,
  LinkedDocViewExtension,
  ScrollAnchoringViewExtension,
  SlashMenuViewExtension,
  ToolbarViewExtension,
  ViewportOverlayViewExtension,
  EdgelessZoomToolbarViewExtension,
  PageDraggingAreaViewExtension,
  EdgelessSelectedRectViewExtension,
  EdgelessDraggingAreaViewExtension,
  NoteSlicerViewExtension,
  EdgelessToolbarViewExtension,
  FramePanelViewExtension,
  OutlineViewExtension
])
export const stores = new StoreExtensionManager([
  FoundationStoreExtension,
  AttachmentStoreExtension,
  BookmarkStoreExtension,
  CalloutStoreExtension,
  CodeStoreExtension,
  DatabaseStoreExtension,
  DividerStoreExtension,
  EdgelessTextStoreExtension,
  EmbedDocStoreExtension,
  FrameStoreExtension,
  ImageStoreExtension,
  LatexStoreExtension,
  ListStoreExtension,
  NoteStoreExtension,
  ParagraphStoreExtension,
  SurfaceRefStoreExtension,
  TableStoreExtension,
  SurfaceStoreExtension,
  RootStoreExtension,
  FootnoteStoreExtension,
  ReferenceStoreExtension,
  LinkStoreExtension,
  InlineLatexStoreExtension,
  InlinePresetStoreExtension,
  BrushStoreExtension,
  ShapeStoreExtension,
  MindmapStoreExtension,
  ConnectorStoreExtension,
  GroupStoreExtension,
  TextStoreExtension
])

views.configure(ParagraphViewExtension, {
  getPlaceholder: (model) =>
    model.store.readonly
      ? ''
      : model.props.type === 'text'
        ? tr('Write, or type / for commands')
        : model.props.type === 'quote'
          ? tr('Quote§block')
          : tr('Heading {type}', { type: model.props.type.slice(1) })
})
