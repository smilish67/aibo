// The editor of BlockSuite says everything in its own English, in the middle of its source. While it
// is built, each of these texts becomes a call that says it in the language of the app: `ours` gives
// the sentence of packages/words for a text of theirs, `files` where it stands. A text that is not
// there any more stops the build.
// https://unpkg.com/@blocksuite/{package}@0.22.4/src/{file}.ts
import ts from 'typescript'

const ours = {
  // Blocks and what is done with them
  Copy: 'Copy',
  Paste: 'Paste',
  Duplicate: 'Duplicate',
  Delete: 'Delete',
  Rename: 'Rename',
  Edit: 'Edit',
  Undo: 'Undo',
  Add: 'Add',
  Save: 'Save',
  Reset: 'Reset',
  Cancel: 'Cancel',
  Confirm: 'Confirm',
  Done: 'Done',
  Search: 'Search',
  Settings: 'Settings',
  Open: 'Open',
  Custom: 'Custom',
  None: 'None',
  Default: 'Default',
  More: 'More',
  'More menu': 'More',
  Download: 'Download',
  Reload: 'Load again',
  Retry: 'Try again',
  Untitled: 'Untitled',
  'Loading...': 'Loading…',
  'No Results': 'No results',
  'Copied to clipboard': 'Copied.',
  'Deleted doc': 'Deleted document',
  'Move Up': 'Move up',
  'Move Down': 'Move down',
  'Move Left': 'Move left',
  'Move Right': 'Move right',
  'Turn into': 'Turn into',
  Conversions: 'Turn into',
  Text: 'Text',
  Title: 'Title',
  Link: 'Link',
  File: 'File',
  Image: 'Picture',
  'Image Block': 'Picture',
  'Image block': 'Picture',
  Quote: 'Quote§block',
  Divider: 'Divider',
  Database: 'Database',
  'Database Block': 'Database',
  Attachment: 'Attached file',
  Bookmark: 'Link card',
  'Text Block': 'Text',
  'Code Block': 'Code block',
  'Bulleted List': 'Bulleted list',
  'Numbered List': 'Numbered list',
  'Toggle List': 'Toggle list',
  Todo: 'To-do list',
  Equation: 'Equation',
  'Error equation': 'This equation has a mistake',
  'Shift Enter to line break': 'Shift+Enter for a new line',
  Caption: 'Caption',
  'Write a caption': 'Write a caption',

  // Code
  'Search for a language': 'Search languages',
  'Plain Text': 'Plain text',
  'Copy code': 'Copy code',
  'Copied failed, something went wrong': "Couldn't copy it.",
  Wrap: 'Wrap lines',
  'Cancel wrap': "Don't wrap lines",
  'Line number': 'Show line numbers',
  'Cancel line number': 'Hide line numbers',
  Code: 'Code',
  Preview: 'Preview',

  // Links, files and pictures
  'Card view': 'Card view',
  'Inline view': 'As a link',
  'Embed view': 'Preview',
  'Switch view': 'Switch view',
  'Card style': 'Card style',
  'Horizontal style': 'Horizontal',
  'Vertical style': 'Vertical',
  'Large horizontal style': 'Large, horizontal',
  'Small horizontal style': 'Small, horizontal',
  'Large vertical style': 'Large, vertical',
  'Small vertical style': 'Small, vertical',
  'Copy link': 'Copy link',
  'Copied link to clipboard': 'Link copied.',
  'Remove link': 'Remove link',
  'Link card': 'Link card',
  Links: 'Add a link',
  'The added link will be displayed as a card view.': 'The link is shown as a card.',
  'Paste or type a link': 'Type or paste a link',
  'Input in https://...': 'Type or paste a link',
  'Invalid link': "This isn't a link.",
  'Enter text': 'Text to show',
  'Title can not be empty': 'Enter a title.',
  'Write a title': 'Title',
  'Write a description...': 'Description',
  'Add title alias': 'Another title',
  'Add a custom title': 'Another title',
  'Open this doc': 'Open this document',
  'Open in center peek': 'Preview',
  'Open doc menu': 'Open',
  'Open doc with': 'Open',
  Assignees: 'Assignees',
  'No one': 'Nobody',
  'Replace attachment': 'Replace file',
  'File name cannot be empty': 'Enter a file name.',
  'Download in progress...': 'Downloading…',
  'Turn into card view': 'Turn into a card',
  'Failed to download image!': "Couldn't download the picture.",
  'Downloading image...': 'Downloading the picture…',
  'Copied image to clipboard': 'Picture copied.',
  'Failed to read image size, please try another image':
    "This picture can't be read. Choose another one.",

  // Tables and databases
  'Clear column style': 'Clear column formatting',
  'Clear row style': 'Clear row formatting',
  'Clear row contents': 'Clear row contents',
  'Clear column contents': 'Clear column contents',
  'Clear contents': 'Clear contents',
  'Insert Left': 'Add column left',
  'Insert Right': 'Add column right',
  'Insert Above': 'Add row above',
  'Insert Below': 'Add row below',
  'Insert Left Column': 'Add column left',
  'Insert Right Column': 'Add column right',
  'Database title': 'Database title',
  'Delete Database': 'Delete database',
  Column: 'Property',
  Properties: 'Properties',
  'Add Property': 'Add property',
  'Add property': 'Add property',
  'Property name': 'Property name',
  'Property settings': 'Property settings',
  'Property type': 'Property type',
  Type: 'Property type',
  'Hide All': 'Hide all',
  'Show All': 'Show all',
  'Type here...': 'Type a value…',
  'Type a value...': 'Type a value…',
  'Search...': 'Search…',
  'New Group': 'New group',
  'New Record': 'New item',
  'Kanban View': 'Kanban board',
  'Table View': 'Table view',
  'View name': 'View name',
  'View settings': 'View settings',
  'Edit View': 'Edit view',
  'Created Time': 'Created',
  Select: 'Select',
  'Multi-select': 'Multi-select',
  Number: 'Number§column',
  Checkbox: 'Checkbox',
  Date: 'Date',
  Progress: 'Progress',
  'Number Format': 'Number format',
  'Hide In View': 'Hide in this view',
  Filter: 'Filter',
  Filters: 'Filter',
  'New filter': 'New filter',
  'Add filter': 'Add filter',
  'Add filter group': 'Add filter group',
  'Filter group': 'Filter group',
  'Turn into group': 'Turn into a group',
  'Wrap in group': 'Put into a group',
  Where: 'Where§filter',
  And: 'And§filter',
  Or: 'Or§filter',
  'Invalid filter rule': "This filter doesn't work any more",
  Sort: 'Sort',
  'Add sort': 'Add sort',
  'New sort': 'New sort',
  'Sort Ascending': 'Sort ascending',
  'Sort Descending': 'Sort descending',
  Ascending: 'Ascending',
  Descending: 'Descending',
  'This rule is invalid, click to delete': "This rule doesn't work any more. Click to delete it.",
  Group: 'Group',
  Groups: 'Group',
  'Group by': 'Group by',
  'Group By': 'Group by',
  Ungroups: 'No group',
  Ungroup: 'Ungroup',
  'Remove Grouping': 'Remove grouping',
  'Remove grouping': 'Remove grouping',
  Layout: 'Layout§view',
  'Expand Card': 'Open card',
  'Move To': 'Move to',
  'Insert Before': 'Add before',
  'Insert After': 'Add after',
  'Delete Card': 'Delete card',
  'Delete Cards': 'Delete cards',
  'Expand Row': 'Open row',
  'Delete Row': 'Delete row',
  'Delete Rows': 'Delete rows',
  'Select tag or create one': 'Choose one or make a new one',
  Create: 'Create',
  'to clear all': 'to clear',
  'decrease decimal places': 'Fewer decimal places',
  'increase decimal places': 'More decimal places',
  'Click to create a linked doc in center peek.': 'Click to write a document for this item.',
  Yes: 'Yes§value',
  No: 'No§value',

  // How numbers are written
  'Number With Commas': 'With thousands separators',
  Percent: 'Percent',
  'Japanese Yen': 'Japanese yen',
  'Chinese Yuan': 'Chinese yuan',
  'Indian Rupee': 'Indian rupee',
  'US Dollar': 'US dollar',
  Euro: 'Euro',
  'British Pound': 'British pound',

  // The line of sums below a table
  Calculate: 'Calculate',
  Count: 'Count',
  'Count All': 'Count all',
  All: 'All§count',
  'Count Values': 'Count values',
  Values: 'Values§count',
  'Count Unique Values': 'Count unique values',
  'Unique Values': 'Unique§count',
  'Count Empty': 'Count empty',
  Empty: 'Empty§count',
  'Count Not Empty': 'Count filled',
  'Not Empty': 'Filled§count',
  'Percent Empty': 'Percent empty',
  'Percent Not Empty': 'Percent filled',
  'Count Unchecked': 'Count unticked',
  Unchecked: 'Unticked§box',
  'Count Checked': 'Count ticked',
  Checked: 'Ticked§box',
  'Percent Unchecked': 'Percent unticked',
  'Percent Checked': 'Percent ticked',
  'More options': 'More options',
  Sum: 'Sum',
  Average: 'Average',
  Median: 'Median',
  Min: 'Minimum',
  Max: 'Maximum',
  Range: 'Range',

  // Filters
  Before: 'Before§filter',
  After: 'After§filter',
  Contains: 'Contains',
  'Does no contains': "Doesn't contain",
  'Starts with': 'Starts with',
  'Ends with': 'Ends with',
  Is: 'Is§filter',
  'Is not': 'Is not§filter',
  'Is one of': 'Is one of',
  'Is not one of': 'Is none of',
  'Contains one of': 'Contains one of',
  'Does not contains one of': 'Contains none of',
  'Contains all': 'Contains all of',
  'Does not contains all': "Doesn't contain all of",
  'Is empty': 'Is empty',
  'Is not empty': 'Is not empty',
  'Is checked': 'Is ticked',
  'Is unchecked': 'Is not ticked',

  // Colours, lines and letters
  Color: 'Colour',
  Colors: 'Colours',
  Red: 'Red',
  Magenta: 'Magenta',
  Orange: 'Orange',
  Yellow: 'Yellow',
  Green: 'Green',
  Teal: 'Teal',
  Blue: 'Blue',
  Purple: 'Purple',
  Grey: 'Grey',
  White: 'White',
  Normal: 'Normal§colour',
  Dark: 'Dark§colour',
  Background: 'Background',
  'Background color': 'Background colour',
  Highlight: 'Highlight',
  highlight: 'Highlight',
  'Fill color': 'Fill colour',
  'Border color': 'Border colour',
  'Border style': 'Border',
  Border: 'Border',
  'Custom color': 'Own colour',
  Shadow: 'Shadow',
  'Corner Radius': 'Corners',
  Back: 'Back',
  'Note Style': 'Note style',
  'No shadow': 'No shadow',
  'Box shadow': 'Box shadow',
  'Sticker shadow': 'Sticker shadow',
  'Paper shadow': 'Paper shadow',
  'Floating shadow': 'Floating shadow',
  'Floation shadow': 'Floating shadow',
  'Film shadow': 'Film shadow',
  Solid: 'Solid§line',
  Dash: 'Dashed§line',
  Thickness: 'Thickness',
  Regular: 'Regular§letters',
  Semibold: 'Semibold§letters',
  Italic: 'Italic',
  Left: 'Left§letters',
  Center: 'Centre',
  Right: 'Right§letters',
  Font: 'Font',
  'Text color': 'Text colour',
  'Font style': 'Weight',
  'Font size': 'Text size',
  Alignment: 'Alignment',
  'Type from here': 'Type here',
  'Add text': 'Add text',

  // The canvas of a document
  Lock: 'Lock',
  'Click to unlock': 'Unlock',
  'Release from group': 'Take out of the group',
  Frame: 'Frame',
  'Frame block': 'Frame',
  Hand: 'Move around',
  Pen: 'Pen',
  Highlighter: 'Highlighter',
  Eraser: 'Eraser',
  Note: 'Note§canvas',
  'Note block': 'Note§canvas',
  Shape: 'Shape',
  'Edgeless shape': 'Shape',
  'Edgeless content': 'Content of the canvas',
  'Embed block': 'Preview',
  'Edgeless Text': 'Canvas text',
  'Mind Map': 'Mind map',
  'Mind map': 'Mind map',
  'Add media': 'Add media',
  Others: 'Others',
  'More Tools': 'More tools',
  General: 'Clean§drawing',
  Scribbled: 'Hand-drawn',
  Square: 'Square',
  Ellipse: 'Ellipse',
  Triangle: 'Triangle',
  Diamond: 'Diamond',
  'Rounded rectangle': 'Rounded rectangle',
  'Switch shape type': 'Change shape',
  Curve: 'Curved',
  Straight: 'Straight',
  Elbowed: 'Elbow',
  'Connector shape': 'Connector shape',
  'Stroke style': 'Line style',
  'Start point style': 'Start of the line',
  'End point style': 'End of the line',
  'Flip direction': 'Flip direction',
  'Align objects': 'Align',
  'alignment-menu': 'Align',
  'Draw connector': 'Draw a connector',
  'Align left': 'Align left',
  'Align horizontally': 'Centre horizontally',
  'Align right': 'Align right',
  'Distribute horizontally': 'Space evenly across',
  'Align top': 'Align top',
  'Align vertically': 'Centre vertically',
  'Align bottom': 'Align bottom',
  'Distribute vertically': 'Space evenly down',
  'Auto arrange': 'Arrange automatically',
  'Resize & Align': 'Make the same size and arrange',
  'Group section': 'Make a group',
  'Frame section': 'Make a frame',
  'Bring to Front': 'Bring to front',
  'Bring Forward': 'Bring forward',
  'Send Backward': 'Send backward',
  'Send to Back': 'Send to back',
  'Fit to screen': 'Fit to screen',
  'Zoom in': 'Zoom in',
  'Zoom out': 'Zoom out',
  'Toggle Zoom Tool Bar': 'Zoom',
  'Zoom to selection': 'Zoomed in on the selection.',
  Size: 'Size',
  Scale: 'Scale',
  'Auto height': 'Automatic height',
  'Customized height': 'Fixed height',
  Slicer: 'Split the note',
  'Cutting mode': 'Split the note',
  'Add a same object': 'Add the same again',
  "Type '/' to insert": 'Type / to insert',
  "Type '/' for command": 'Type / to insert',
  'Drag/Click to insert Bulleted List': 'Bulleted list',
  'Drag/Click to insert Numbered List': 'Numbered list',
  'Drag/Click to insert To-do List': 'To-do list',
  'Drag/Click to insert Text block': 'Text',
  'Drag/Click to insert Code Block': 'Code block',
  'Drag/Click to insert Quote': 'Quote§block',
  'A visual divider': 'Divider',
  'Support import of FreeMind,OPML.': 'FreeMind and OPML files can be opened.',
  'Importing mind map...': 'Opening the mind map…',
  'Import failed, please try again': "Couldn't open the file. Try again.",
  Radial: 'To both sides',
  'New node': 'New topic',

  // What of the canvas is on the page
  Both: 'Page and canvas',
  Edgeless: 'Canvas',
  Page: 'Page',
  'Show in': 'Show on',
  Mode: 'Show on',
  'Display mode': 'Show on',
  'Display Mode': 'Show on',
  'In Both': 'Page and canvas',
  'In Page Only': 'Page',
  'In Edgeless Only': 'Canvas',
  'Insert into Page': 'Add to the page',
  'Frame inserted into Page.': 'The frame is on the page now.',
  'Frame has been inserted into doc': 'It is at the end of the page.',
  'Group has been inserted into doc': 'The group is on the page now.',
  'Display in Page': 'Show on the page',
  'Displayed in Page': 'Hide from the page',
  'This note is part of Page Mode. Click to remove it from the page.': 'Hides this note from the page.',
  'Note removed from Page Mode': 'The note is hidden from the page now.',
  'Note displayed in Page Mode': 'The note is on the page now.',
  'Content removed from your page.': 'It is still on the canvas.',
  'Content added to your page.': 'It is on the canvas as well.',
  'View in Toc': 'Show in the contents',
  'Hidden on page': 'Hidden from the page',
  'Page mode index': 'Order on the page',

  // Contents and frames
  'Table of Contents': 'Contents',
  'Open in sidebar': 'Open the contents at the side',
  'Use headings to create a table of contents.': 'Headings you write appear here.',
  'Preview Settings': 'Preview settings',
  'Show type icon': 'Show icons',
  'Visibility and sort': 'Show and sort',
  'Hidden Contents': 'Hidden content',
  'SOME CONTENTS HIDDEN': 'Hidden content',
  'Some contents are not visible on edgeless.': 'Some content is not on the canvas.',
  'Click here or': 'Click here or',
  'to organize content.': 'to sort it out.',
  'All frames': 'Frames',
  'All Frames Settings': 'Frame settings',
  'Frame Order': 'Order of the frames',
  'Fill Screen': 'Fill the screen',
  'Playback Settings': 'Presentation settings',
  'Dark background': 'Dark background',
  'Black background': 'Black background',
  'Hide toolbar': 'Hide the toolbar',
  Presentation: 'Present',
  Present: 'Present',
  Previous: 'Previous',
  Next: 'Next',
  'no frame': 'No frame',
  'Exit Full Screen': 'Leave full screen',
  'Enter Full Screen': 'Full screen',
  'You have reached the first frame': 'This is the first frame.',
  'You have reached the last frame': 'This is the last frame.',
  'The presentation requires at least 1 frame. You can firstly create a frame.':
    'Add a frame to present first.',
  'Add frames to organize and present your Edgeless':
    'Press F and drag over an area to make a frame to present.',

  // Dates
  TODAY: 'Today',
  today: 'Today',
  Clear: 'Clear',
  clear: 'Clear',
  'previous month': 'Previous month',
  'next month': 'Next month'
}

// Where they stand. A pair says it differently in that place, or fills a gap in the sentence.
const menuOfTableHeader = [
  'Number Format',
  'Hide In View',
  'Insert Left Column',
  'Insert Right Column',
  'Move Left',
  'Move Right',
  'Duplicate',
  'Delete'
]
const shadows = ['No shadow', 'Box shadow', 'Sticker shadow', 'Paper shadow', 'Film shadow']
const letters = [['Light', 'Light§letters'], 'Regular', 'Semibold', 'Italic']
const files = {
  'affine-block-attachment/src/attachment-block': ['Copied to clipboard'],
  'affine-block-attachment/src/components/rename-model': ['File name cannot be empty'],
  'affine-block-attachment/src/configs/toolbar': [
    'Card view',
    'Embed view',
    'Replace attachment',
    'Download',
    'Caption',
    'Rename',
    'Copy',
    'Duplicate',
    'Reload',
    'Delete',
    'Horizontal style',
    'Vertical style'
  ],
  'affine-block-attachment/src/utils': [
    ['`You can only upload files less than ${size}`', 'Files can be up to {size}.', '{ size }'],
    'Download in progress...',
    ['`Failed to download ${shortName}!`', "Couldn't download {name}.", '{ name: shortName }'],
    ['`Downloading ${shortName}`', 'Downloading {name}…', '{ name: shortName }']
  ],
  'affine-block-bookmark/src/components/bookmark-card': ['Loading...', 'Link card'],
  'affine-block-bookmark/src/configs/slash-menu': [
    'Links',
    'The added link will be displayed as a card view.'
  ],
  'affine-block-bookmark/src/configs/toolbar': [
    'Caption',
    'Inline view',
    'Card view',
    'Embed view',
    'Large horizontal style',
    'Small horizontal style',
    'Large vertical style',
    'Small vertical style',
    'Copy',
    'Copied to clipboard',
    'Duplicate',
    'Reload',
    'Delete'
  ],
  'affine-block-code/src/code-block': [
    'Plain Text',
    'Copied to clipboard',
    'Copied failed, something went wrong'
  ],
  'affine-block-code/src/code-toolbar/components/code-toolbar': ['More'],
  'affine-block-code/src/code-toolbar/components/lang-button': ['Search for a language'],
  'affine-block-code/src/code-toolbar/components/preview-button': ['Code', 'Preview'],
  'affine-block-code/src/code-toolbar/config': [
    'Copy code',
    'Caption',
    'Wrap',
    'Cancel wrap',
    'Line number',
    'Cancel line number',
    'Duplicate',
    'Delete'
  ],
  'affine-block-database/src/components/title/index': ['Untitled'],
  'affine-block-database/src/data-source': ['Column'],
  'affine-block-database/src/database-block': [
    'Database title',
    'Copy',
    'Delete Database',
    'Copied to clipboard'
  ],
  'affine-block-database/src/database-dnd-preview-block': ['Database Block'],
  'affine-block-database/src/detail-panel/block-renderer': ['Untitled'],
  'affine-block-database/src/detail-panel/note-renderer': [
    'Click to create a linked doc in center peek.'
  ],
  'affine-block-database/src/properties/converts': ['Yes', 'No'],
  'affine-block-database/src/properties/created-time/define': ['Created Time'],
  'affine-block-database/src/properties/link/cell-renderer': ['Untitled'],
  'affine-block-database/src/properties/link/define': ['Link'],
  'affine-block-database/src/properties/rich-text/define': [['Text', 'Text§column']],
  'affine-block-database/src/properties/title/define': ['Title'],
  'affine-block-embed/src/embed-github-block/embed-github-block': ['Loading...', 'Assignees', 'No one'],
  'affine-block-embed/src/embed-loom-block/embed-loom-block': ['Loading...'],
  'affine-block-embed/src/embed-youtube-block/embed-youtube-block': ['Loading...'],
  'affine-block-frame/src/edgeless-toolbar/frame-dense-menu': [
    'Frame',
    'Custom',
    ['`Slide ${config.name}`', 'Slide {size}', '{ size: config.name }']
  ],
  'affine-block-frame/src/edgeless-toolbar/frame-menu': ['Custom'],
  'affine-block-frame/src/edgeless-toolbar/frame-tool-button': ['Frame'],
  'affine-block-frame/src/edgeless-toolbar/presentation-toolbar': [
    'You have reached the last frame',
    'You have reached the first frame',
    'The presentation requires at least 1 frame. You can firstly create a frame.',
    'Previous',
    'Next',
    'no frame',
    'Exit Full Screen',
    'Enter Full Screen'
  ],
  'affine-block-frame/src/frame-manager': [
    ['`Frame ${this.frames.length + 1}`', 'Frame {number}', '{ number: this.frames.length + 1 }']
  ],
  'affine-block-frame/src/frame-tool': [
    ['`Frame ${frames.length + 1}`', 'Frame {number}', '{ number: frames.length + 1 }']
  ],
  'affine-block-frame/src/frame-toolbar': [
    'Insert into Page',
    'Frame inserted into Page.',
    'Frame has been inserted into doc',
    'Rename',
    'Ungroup',
    'Background'
  ],
  'affine-block-frame/src/present/frame-order-button': ['Frame Order'],
  'affine-block-frame/src/present/navigator-setting-button': [
    'Settings',
    'Playback Settings',
    'Black background',
    'Hide toolbar',
    'Frame Order'
  ],
  'affine-block-frame/src/present/present-button': ['Present'],
  'affine-block-image/src/components/page-image-block': ['Failed to download image!', 'Image'],
  'affine-block-image/src/configs/toolbar': [
    'Download',
    'Caption',
    'Copy',
    'Duplicate',
    'Delete',
    'Turn into card view'
  ],
  'affine-block-image/src/image-block': ['Image'],
  'affine-block-image/src/image-edgeless-block': ['Failed to download image!', 'Image'],
  'affine-block-image/src/preview-image/page': ['Image Block'],
  'affine-block-image/src/utils': [
    ['`You can only upload files less than ${size}`', 'Pictures can be up to {size}.', '{ size }'],
    'Download in progress...',
    'Failed to download image!',
    'Downloading image...',
    'Copied image to clipboard',
    'Failed to read image size, please try another image'
  ],
  'affine-block-latex/src/latex-block': ['Equation', 'Error equation'],
  'affine-block-note/src/components/edgeless-note-border-dropdown-menu': ['Border style'],
  'affine-block-note/src/components/edgeless-note-display-mode-dropdown-menu': [
    'Both',
    'Edgeless',
    'Page',
    'Show in',
    'Mode',
    'Display mode'
  ],
  'affine-block-note/src/components/edgeless-note-shadow-menu': [...shadows, 'Floating shadow'],
  'affine-block-note/src/components/edgeless-note-style-panel': [
    'Fill color',
    'Shadow',
    'Border',
    'Corner Radius',
    'Custom color',
    'Back',
    'Note Style'
  ],
  'affine-block-note/src/configs/toolbar': [
    'Display in Page',
    'Displayed in Page',
    'This note is part of Page Mode. Click to remove it from the page.',
    'Note removed from Page Mode',
    'Note displayed in Page Mode',
    'Content removed from your page.',
    'Content added to your page.',
    'View in Toc',
    'Slicer',
    'Cutting mode',
    'Size',
    'Auto height',
    'Customized height'
  ],
  'affine-block-root/src/configs/toolbar': [
    'Turn into',
    'Conversions',
    ['Create Table', 'Turn into a database'],
    'Copy',
    'Copied to clipboard',
    'Duplicate',
    'Delete'
  ],
  'affine-block-root/src/edgeless/configs/toolbar/alignment': [
    'Align left',
    'Align horizontally',
    'Align right',
    'Distribute horizontally',
    'Align top',
    'Align vertically',
    'Align bottom',
    'Distribute vertically',
    'Auto arrange',
    'Resize & Align',
    'alignment-menu'
  ],
  'affine-block-root/src/edgeless/configs/toolbar/misc': [
    'Lock',
    'Click to unlock',
    'Release from group',
    'Group',
    'Frame',
    'Align objects',
    'Draw connector'
  ],
  'affine-block-root/src/edgeless/configs/toolbar/more': [
    'Group section',
    'Reload',
    'Frame section',
    'Bring to Front',
    'Bring Forward',
    'Send Backward',
    'Send to Back',
    'Delete',
    'Copy',
    'Duplicate'
  ],
  'affine-block-root/src/edgeless/edgeless-keyboard': ['Zoom to selection'],
  'affine-block-surface-ref/src/components/placeholder': [
    [
      '`This ${matchedType.name} not available`',
      'Not here any more: {name}',
      '{ name: matchedType.name }'
    ],
    [
      '`The ${matchedType.name.toLowerCase()} is deleted or not in this doc.`',
      "The original isn't in this document any more."
    ],
    [
      '`The ${matchedType.name.toLowerCase()} is inserted but cannot display in edgeless mode. Switch to page mode to view the block.`',
      'It is shown on the page.'
    ]
  ],
  'affine-block-surface-ref/src/configs/toolbar': ['Copy', 'Copied to clipboard', 'Delete'],
  'affine-block-surface-ref/src/utils': ['Frame', 'Group', 'Mind map', 'Edgeless content'],
  'affine-block-table/src/color': ['Blue', 'Green', 'Grey', 'Orange', 'Purple', 'Red', 'Teal', 'Yellow'],
  'affine-block-table/src/table-cell': [
    'Background color',
    'Default',
    'Clear column style',
    'Clear row style',
    'Clear row contents',
    'Clear column contents',
    'Clear contents',
    'Insert Left',
    'Insert Right',
    'Insert Above',
    'Insert Below',
    'Move Up',
    'Move Down',
    'Move Left',
    'Move Right',
    'Copy',
    'Paste',
    'Duplicate',
    'Delete'
  ],
  'affine-components/src/caption/block-caption': ['Write a caption'],
  'affine-components/src/card-style-dropdown-menu/dropdown-menu': ['Card style'],
  'affine-components/src/color-picker/color-picker': [
    'Colors',
    'Custom',
    'Normal',
    ['Light', 'Light§colour'],
    'Dark'
  ],
  'affine-components/src/context-menu/menu-renderer': ['No Results', 'Done'],
  'affine-components/src/date-picker/date-picker': [
    'TODAY',
    'today',
    'Clear',
    'clear',
    'previous month',
    'next month'
  ],
  'affine-components/src/edgeless-line-styles-panel/line-styles-panel': ['Solid', 'Dash', 'None'],
  'affine-components/src/edgeless-line-width-panel/line-width-panel': ['Thickness'],
  'affine-components/src/edgeless-shape-color-picker/color-picker': [
    'Color',
    'Border style',
    'Fill color',
    'Border color'
  ],
  'affine-components/src/embed-card-modal/embed-card-create-modal': [
    'Invalid link',
    'Confirm',
    'Input in https://...'
  ],
  'affine-components/src/embed-card-modal/embed-card-edit-modal': [
    'Title can not be empty',
    'Add title alias',
    'Write a title',
    'Write a description...',
    'Save',
    'Reset',
    'Cancel'
  ],
  'affine-components/src/filterable-list/index': ['Search'],
  'affine-components/src/highlight-dropdown-menu/dropdown-menu': [
    'Color',
    'Background',
    'Highlight',
    'highlight'
  ],
  'affine-components/src/open-doc-dropdown-menu/dropdown-menu': [
    'Open',
    'Open doc menu',
    'Open doc with'
  ],
  'affine-components/src/resource/resource': [
    ['`Failed to retrieve ${this.kind}`', "It couldn't be loaded."]
  ],
  'affine-components/src/resource/status': [
    ['Upload', "Couldn't upload it."],
    ['Download', "Couldn't download it."],
    'Retry',
    'Reload'
  ],
  'affine-components/src/size-dropdown-menu/dropdown-menu': ['Scale'],
  'affine-components/src/view-dropdown-menu/dropdown-menu': ['Switch view'],
  'affine-fragment-frame-panel/src/body/frame-panel-body': [
    'Add frames to organize and present your Edgeless'
  ],
  'affine-fragment-frame-panel/src/header/frame-panel-header': [
    'All frames',
    'All Frames Settings',
    'Presentation'
  ],
  'affine-fragment-frame-panel/src/header/frames-setting-menu': [
    'Preview Settings',
    'Fill Screen',
    'Playback Settings',
    'Dark background',
    'Hide toolbar'
  ],
  'affine-fragment-outline/src/body/outline-notice': [
    'SOME CONTENTS HIDDEN',
    'Some contents are not visible on edgeless.',
    'Click here or',
    'to organize content.'
  ],
  'affine-fragment-outline/src/body/outline-panel-body': [
    'Use headings to create a table of contents.',
    'Hidden Contents'
  ],
  'affine-fragment-outline/src/card/outline-card': [
    'Both',
    'Edgeless',
    'Page',
    'Show in',
    'Display Mode'
  ],
  'affine-fragment-outline/src/card/outline-preview': ['Deleted doc', 'Untitled'],
  'affine-fragment-outline/src/config': [
    'Quote',
    'Text Block',
    'Code Block',
    'Bulleted List',
    'Numbered List',
    'Toggle List',
    'Todo',
    'Bookmark',
    'Image',
    'Database',
    'Attachment'
  ],
  'affine-fragment-outline/src/header/outline-panel-header': [
    'Table of Contents',
    'Preview Settings',
    'Visibility and sort'
  ],
  'affine-fragment-outline/src/header/outline-setting-menu': ['Settings', 'Show type icon'],
  'affine-fragment-outline/src/outline-viewer': ['Open in sidebar', 'Table of Contents'],
  'affine-gfx-brush/src/toolbar/components/eraser/eraser-tool-button': ['Eraser'],
  'affine-gfx-brush/src/toolbar/components/pen/consts': ['Pen', 'Highlighter'],
  'affine-gfx-brush/src/toolbar/configs/brush': ['Color'],
  'affine-gfx-brush/src/toolbar/configs/highlighter': ['Color'],
  'affine-gfx-connector/src/text/edgeless-connector-label-editor': ['Add text'],
  'affine-gfx-connector/src/toolbar/config': [
    'Curve',
    'Elbowed',
    'Straight',
    'Stroke style',
    ['Style', 'Drawing style'],
    'Start point style',
    'Flip direction',
    'End point style',
    ['Shape', 'Connector shape'],
    'Connector shape',
    'Add text'
  ],
  'affine-gfx-connector/src/toolbar/connector-menu': ['Curve', 'Straight', 'Elbowed'],
  'affine-gfx-group/src/command/group-api': [
    ['`Group ${groups.length + 1}`', 'Group {number}', '{ number: groups.length + 1 }']
  ],
  'affine-gfx-group/src/toolbar/config': [
    'Insert into Page',
    'Group has been inserted into doc',
    'Rename',
    'Ungroup'
  ],
  'affine-gfx-mindmap/src/toolbar/config': [
    ['Left', 'To the left'],
    'Radial',
    ['Right', 'To the right'],
    ['Style', 'Style§mind map'],
    ['Layout', 'Direction§mind map']
  ],
  'affine-gfx-mindmap/src/toolbar/mindmap-importing-placeholder': ['Importing mind map...'],
  'affine-gfx-mindmap/src/toolbar/mindmap-menu': [
    'Support import of FreeMind,OPML.',
    'Import failed, please try again',
    'Add media',
    'Edgeless Text',
    'Mind Map'
  ],
  'affine-gfx-mindmap/src/toolbar/mindmap-tool-button': ['Others'],
  'affine-gfx-note/src/components/note-display-mode-panel': [
    'In Both',
    'In Page Only',
    'In Edgeless Only'
  ],
  'affine-gfx-note/src/components/note-shadow-panel': [...shadows, 'Floation shadow'],
  'affine-gfx-note/src/toolbar/note-menu': ['Image', 'Link', 'File'],
  'affine-gfx-note/src/toolbar/note-menu-config': [
    'Drag/Click to insert Bulleted List',
    'Drag/Click to insert Numbered List',
    'Drag/Click to insert To-do List',
    'Drag/Click to insert Text block',
    ...[1, 2, 3, 4, 5, 6].map((level) => [
      'Drag/Click to insert Heading ' + level,
      'Heading {level}',
      '{ level: ' + level + ' }'
    ]),
    'Drag/Click to insert Code Block',
    'Drag/Click to insert Quote',
    'A visual divider'
  ],
  'affine-gfx-note/src/toolbar/note-senior-button': ['Note'],
  'affine-gfx-note/src/toolbar/note-tool-button': ['Note', 'Text'],
  'affine-gfx-pointer/src/quick-tool/default-tool-button': ['Select', 'Hand'],
  'affine-gfx-shape/src/draggable/shape-menu': ['General', 'Scribbled'],
  'affine-gfx-shape/src/draggable/shape-tool-button': ['Shape'],
  'affine-gfx-shape/src/toolbar/config': ['Switch shape type', ['Style', 'Drawing style'], 'Add text'],
  'affine-gfx-shape/src/toolbar/shape-menu-config': [
    'Square',
    'Ellipse',
    'Triangle',
    'Diamond',
    'Rounded rectangle'
  ],
  'affine-gfx-text/src/edgeless-text-editor': ['Type from here'],
  'affine-gfx-text/src/toolbar/actions': [
    ...letters,
    'Left',
    'Center',
    'Right',
    'Font',
    'Text color',
    'Font style',
    'Font size',
    'Alignment'
  ],
  'affine-inline-latex/src/latex-node/latex-editor-menu': ['Shift Enter to line break'],
  'affine-inline-latex/src/latex-node/latex-node': ['Equation', 'Error equation'],
  'affine-inline-link/src/link-node/configs/toolbar': [
    'Copy link',
    'Copied link to clipboard',
    'Edit',
    'Inline view',
    'Card view',
    'Embed view',
    'Remove link',
    'Delete'
  ],
  'affine-inline-link/src/link-node/link-popup/link-popup': [
    'Paste or type a link',
    'Enter text',
    ['Text', 'Text to show'],
    'Link'
  ],
  'affine-inline-reference/src/reference-node/configs/toolbar': [
    'Untitled',
    'Inline view',
    'Card view',
    'Embed view',
    'Delete'
  ],
  'affine-inline-reference/src/reference-node/reference-popup/reference-popup': [
    'Save',
    'Add a custom title',
    'Reset'
  ],
  'affine-model/src/elements/mindmap/mindmap': ['New node'],
  'affine-shared/src/consts/text': ['Untitled'],
  'affine-shared/src/services/doc-display-meta-service': ['Deleted doc', 'Untitled'],
  'affine-shared/src/services/notification-service': ['Undo'],
  'affine-shared/src/services/open-doc-config': ['Open this doc', 'Open in center peek'],
  'affine-widget-drag-handle/src/components/edgeless-preview/preview': [
    'Edgeless shape',
    'Image block',
    'Note block',
    'Frame block',
    'Embed block',
    'Edgeless content'
  ],
  'affine-widget-edgeless-auto-connect/src/index': ['Hidden on page', 'Page mode index'],
  'affine-widget-edgeless-selected-rect/src/auto-complete-panel': [
    ['`Frame ${frameIndex}`', 'Frame {number}', '{ number: frameIndex }'],
    'Add a same object',
    ['Text', 'Canvas text'],
    'Note',
    'Frame'
  ],
  'affine-widget-edgeless-selected-rect/src/utils': [
    "Type '/' to insert",
    "Type '/' for command",
    'Frame'
  ],
  'affine-widget-edgeless-toolbar/src/config/consts': ['General', 'Scribbled'],
  'affine-widget-edgeless-toolbar/src/edgeless-toolbar': ['More Tools'],
  'affine-widget-edgeless-toolbar/src/panel/font-weight-and-style-panel': letters,
  'affine-widget-edgeless-zoom-toolbar/src/zoom-bar-toggle-button': ['Toggle Zoom Tool Bar'],
  'affine-widget-edgeless-zoom-toolbar/src/zoom-toolbar': ['Fit to screen', 'Zoom in', 'Zoom out'],
  'affine-widget-slash-menu/src/config': ['Copied to clipboard'],
  'affine-widget-toolbar/src/utils': ['More menu', 'More'],
  'data-view/src/core/common/properties': ['Properties', 'Hide All', 'Show All'],
  'data-view/src/core/common/property-menu': ['Property name', 'Property type', 'Type'],
  'data-view/src/core/component/tags/colors': [
    'Red',
    'Magenta',
    'Orange',
    'Yellow',
    'Green',
    'Teal',
    'Blue',
    'Purple',
    'Grey',
    'White'
  ],
  'data-view/src/core/component/tags/multi-tag-select': [
    'Type here...',
    'Delete',
    'Select tag or create one',
    'Create'
  ],
  'data-view/src/core/detail/detail': ['Add Property', 'Add property'],
  'data-view/src/core/detail/field': [
    'Property settings',
    'Move Up',
    'Move Down',
    'Duplicate',
    'Delete'
  ],
  'data-view/src/core/filter/add-filter': ['New filter', 'Add filter group'],
  'data-view/src/core/filter/filter-fn/boolean': ['Is checked', 'Is unchecked'],
  'data-view/src/core/filter/filter-fn/date': ['Before', 'After'],
  'data-view/src/core/filter/filter-fn/multi-tag': [
    'Contains one of',
    'Does not contains one of',
    'Contains all',
    'Does not contains all'
  ],
  'data-view/src/core/filter/filter-fn/string': [
    'Contains',
    'Does no contains',
    'Starts with',
    'Ends with',
    'Is',
    'Is not'
  ],
  'data-view/src/core/filter/filter-fn/tag': ['Is one of', 'Is not one of'],
  'data-view/src/core/filter/filter-fn/unknown': ['Is not empty', 'Is empty'],
  'data-view/src/core/filter/literal/define': ['Type a value...'],
  'data-view/src/core/group-by/define': ['Ungroups'],
  'data-view/src/core/group-by/renderer/number-group': ['Ungroups'],
  'data-view/src/core/group-by/renderer/select-group': ['Ungroups'],
  'data-view/src/core/group-by/renderer/string-group': ['Ungroups'],
  'data-view/src/core/group-by/setting': [
    'Groups',
    'Group by',
    'Remove Grouping',
    'Group',
    'Group By',
    'Remove grouping'
  ],
  'data-view/src/core/sort/add-sort': ['New sort'],
  'data-view/src/core/statistics/any': [
    'Count',
    'Count All',
    'All',
    'Count Values',
    'Values',
    'Count Unique Values',
    'Unique Values',
    'Count Empty',
    'Empty',
    'Count Not Empty',
    'Not Empty',
    'Percent',
    'Percent Empty',
    'Percent Not Empty'
  ],
  'data-view/src/core/statistics/checkbox': [
    'Count',
    'Count Unchecked',
    'Unchecked',
    'Count Checked',
    'Checked',
    'Percent',
    'Percent Unchecked',
    'Percent Checked'
  ],
  'data-view/src/core/statistics/number': [
    'More options',
    'Sum',
    'None',
    'Average',
    'Median',
    'Min',
    'Max',
    'Range'
  ],
  'data-view/src/property-presets/checkbox/define': ['Checkbox'],
  'data-view/src/property-presets/date/define': ['Date'],
  'data-view/src/property-presets/multi-select/define': ['Multi-select'],
  'data-view/src/property-presets/number/define': ['Number'],
  'data-view/src/property-presets/number/utils/formats': [
    'Number',
    'Number With Commas',
    'Percent',
    'Japanese Yen',
    'Chinese Yuan',
    'Indian Rupee',
    'US Dollar',
    'Euro',
    'British Pound'
  ],
  'data-view/src/property-presets/progress/define': ['Progress'],
  'data-view/src/property-presets/select/define': [['Select', 'Select§column']],
  'data-view/src/view-presets/kanban/define': ['Kanban View'],
  'data-view/src/view-presets/kanban/mobile/group': ['Ungroup', 'Delete Cards', 'Add'],
  'data-view/src/view-presets/kanban/mobile/menu': [
    'Expand Card',
    'Move To',
    'Ungroup',
    'Insert Before',
    'Insert After',
    'Delete Card'
  ],
  'data-view/src/view-presets/kanban/pc/group': ['Ungroup', 'Delete Cards', 'Add'],
  'data-view/src/view-presets/kanban/pc/header': ['Group'],
  'data-view/src/view-presets/kanban/pc/menu': [
    'Expand Card',
    'Move To',
    'Ungroup',
    'Insert Before',
    'Insert After',
    'Delete Card'
  ],
  'data-view/src/view-presets/table/define': ['Table View'],
  'data-view/src/view-presets/table/mobile/column-header': ['Property settings', ...menuOfTableHeader],
  'data-view/src/view-presets/table/mobile/group': ['Ungroup', 'Delete Cards', 'New Record'],
  'data-view/src/view-presets/table/mobile/menu': ['Expand Row', 'Delete Row'],
  'data-view/src/view-presets/table/mobile/table-view-ui-logic': ['New Group'],
  'data-view/src/view-presets/table/pc-virtual/group/bottom/group-footer': ['New Record'],
  'data-view/src/view-presets/table/pc-virtual/group/bottom/stats/column-stats-column': [
    'Calculate',
    'None'
  ],
  'data-view/src/view-presets/table/pc-virtual/group/top/group-header': ['Ungroup', 'Delete Cards'],
  'data-view/src/view-presets/table/pc-virtual/group/top/header/column-header': ['Property type'],
  'data-view/src/view-presets/table/pc-virtual/group/top/header/number-format-bar': [
    'decrease decimal places',
    'increase decimal places'
  ],
  'data-view/src/view-presets/table/pc-virtual/group/top/header/single-column-header': [
    ...menuOfTableHeader,
    'Filter',
    'Sort Ascending',
    'Sort Descending'
  ],
  'data-view/src/view-presets/table/pc-virtual/row/menu': [
    'Copy',
    'Delete Rows',
    'Expand Row',
    'Insert Before',
    'Insert After',
    'Delete Row'
  ],
  'data-view/src/view-presets/table/pc-virtual/table-view-ui-logic': ['New Group'],
  'data-view/src/view-presets/table/pc/group': ['Ungroup', 'Delete Cards', 'New Record'],
  'data-view/src/view-presets/table/pc/header/database-header-column': [
    ...menuOfTableHeader,
    'Filter',
    'Sort Ascending',
    'Sort Descending'
  ],
  'data-view/src/view-presets/table/pc/header/number-format-bar': [
    'decrease decimal places',
    'increase decimal places'
  ],
  'data-view/src/view-presets/table/pc/menu': [
    'Copy',
    'Delete Rows',
    'Expand Row',
    'Insert Before',
    'Insert After',
    'Delete Row'
  ],
  'data-view/src/view-presets/table/pc/table-view-ui-logic': ['New Group'],
  'data-view/src/view-presets/table/stats/column-stats-column': ['Calculate', 'None'],
  'data-view/src/widget-presets/quick-setting-bar/filter/condition-view': [
    'Delete',
    'Invalid filter rule'
  ],
  'data-view/src/widget-presets/quick-setting-bar/filter/group-panel-view': [
    'Add filter',
    'Add filter group',
    'And',
    'Or',
    'Duplicate',
    'Delete',
    'Turn into group',
    'Wrap in group',
    'Where',
    'Filter group'
  ],
  'data-view/src/widget-presets/quick-setting-bar/filter/list-view': ['Add filter'],
  'data-view/src/widget-presets/quick-setting-bar/filter/root-panel-view': [
    'Turn into group',
    'Wrap in group',
    'Duplicate',
    'Delete',
    'Filters',
    'Add'
  ],
  'data-view/src/widget-presets/quick-setting-bar/sort/root-panel': [
    'Add sort',
    'Delete',
    'This rule is invalid, click to delete',
    'Descending',
    'Ascending'
  ],
  'data-view/src/widget-presets/tools/presets/search/search': ['Search...', 'to clear all'],
  'data-view/src/widget-presets/tools/presets/table-add-row/add-row': ['New Record'],
  'data-view/src/widget-presets/tools/presets/view-options/view-options': [
    'View name',
    'View settings',
    'Properties',
    'Filter',
    'Sort',
    'Group',
    'Layout',
    'Duplicate',
    'Delete'
  ],
  'data-view/src/widget-presets/views-bar/views-view': [
    ['`Create ${v.model.defaultName}`', 'Add: {name}', '{ name: v.model.defaultName }'],
    'View name',
    'Edit View',
    'Move Left',
    'Move Right',
    'Duplicate',
    'Delete',
    'More'
  ]
}

const entry = (text) => (typeof text === 'string' ? [text, ours[text]] : text)
/** The sentences of packages/words that the editor needs, for the test that none is missing. */
export const needed = [
  ...new Set(
    Object.values(files)
      .flat()
      .map((text) => entry(text)[1])
  )
]

/** The source of one file of BlockSuite with its texts as calls. */
export function translate(code, path) {
  const wanted = files[path] ?? []
  if (!wanted.length && !code.includes('__say(')) return code
  const texts = new Map(wanted.map((text) => [entry(text)[0], entry(text).slice(1)]))
  const found = new Set()
  const changes = []
  const put = (from, to, text, wrap = (call) => call) => {
    const [key, gaps] = texts.get(text)
    if (!key) throw Error('No sentence of ours for ' + text)
    found.add(text)
    changes.push([from, to, wrap('__say(' + JSON.stringify(key) + (gaps ? ', ' + gaps : '') + ')')])
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isLiteralTypeNode(node)) return
    if (ts.isTaggedTemplateExpression(node)) {
      const { template } = node
      const parts = ts.isNoSubstitutionTemplateLiteral(template)
        ? [template]
        : [template.head, ...template.templateSpans.map((span) => span.literal)]
      for (const part of parts) {
        const start = part.getStart() + 1
        const raw = code.slice(start, part.end).replace(/(?:\$\{|`)$/, '')
        for (const text of texts.keys())
          for (let at = raw.indexOf(text); at >= 0; at = raw.indexOf(text, at + 1)) {
            const before = raw.slice(0, at)
            const after = raw.slice(at + text.length)
            const from = start + at
            const to = from + text.length
            if (/content: '$/.test(before) && after.startsWith("'"))
              put(from - 1, to + 1, text, (call) => '${__css(JSON.stringify(' + call + '))}')
            else if (/[\w-]="$/.test(before) && after.startsWith('"'))
              put(from - 1, to + 1, text, (call) => '${' + call + '}')
            else if (/(?:^|>)\s*$/.test(before) && /^\s*(?:<|$)/.test(after))
              put(from, to, text, (call) => '${' + call + '}')
          }
      }
      if (!ts.isNoSubstitutionTemplateLiteral(template))
        for (const span of template.templateSpans) visit(span.expression)
      return
    }
    // Not the name of a property, which may be spelled like its text.
    if (ts.isStringLiteralLike(node) && texts.has(node.text) && node.parent.name !== node)
      put(node.getStart(), node.end, node.text)
    else if (ts.isTemplateExpression(node) && texts.has(node.getText()))
      put(node.getStart(), node.end, node.getText())
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path + '.ts', code, ts.ScriptTarget.Latest, true))
  for (const text of texts.keys())
    if (!found.has(text)) throw Error('Unexpected BlockSuite source in ' + path + ' for ' + text)
  for (const [from, to, call] of changes.sort((a, b) => b[0] - a[0]))
    code = code.slice(0, from) + call + code.slice(to)
  return (
    "import { tr as __say } from '@aibo/words';\n" +
    (code.includes('__css(') ? "import { unsafeCSS as __css } from 'lit';\n" : '') +
    code
  )
}
