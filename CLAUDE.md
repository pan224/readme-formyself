# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Cinnabar: a Typora-style live-preview Markdown editor for Windows (TypeScript + Electron). It is an independent work: no Typora names, assets or theme CSS. Up to version 0.4 it was called 墨笺 / Mojian; `adoptOldProfile` in `store.ts` copies the profile of that time.

## Commands

```sh
npm run dev                                   # run with hot reload
npm run typecheck
npm test                                      # unit tests (vitest)
npx vitest run tests/unit/inline.test.ts      # one file; add -t "name" for one test
FUZZ_RUNS=60000 FUZZ_SEED=100000 npx vitest run tests/unit/fuzz.test.ts --testTimeout=50000   # wider round-trip fuzzing
npm run test:e2e                              # build, then all end-to-end suites in parallel (~40 s)
node tests/e2e/typing.mjs                     # one suite, against the last build in out/
MONKEY_SEED=7 node tests/e2e/monkey.mjs       # random editing with another seed; images-monkey.mjs and tabs-monkey.mjs do the same around images and tabs
node tests/e2e/gallery.mjs sujian night       # screenshots of themes (default: all) in tests/e2e/output/themes
node tests/e2e/readme.mjs                     # the two pictures in docs/ that the README shows
npm run pack                                  # unpacked app in release/win-unpacked
npm run dist                                  # NSIS installer in release/, and the small package for updates
node tests/installer/registry.mjs             # what the installer writes to the registry, in a key of its own
node tests/installer/pages.mjs                # that an update by the installer needs no click; installs nothing
node tests/installer/soft.mjs release/<version>   # update of a copy of a packaged app without the installer
npm run skill                                 # the parts of skills/cinnabar-markdown that come from the editor
npx electron build/make-icons.mjs             # icon.ico, icon.png and document.ico from the SVG files in build/
```

- End-to-end suites drive `out/`, so rebuild (`npx electron-vite build`) after changing `src/`. Set `CINNABAR_EXE` to test a packaged exe instead.
- If downloads from GitHub fail, set `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` and `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`.
- There is no linter.
- `@codemirror/view` is held at 6.44.3: 6.44.4 loops for ever when typing in a long source. A step in `tests/e2e/modes.mjs` notices whether a newer one still does.

## Architecture

### Document model

Blocks are ProseMirror nodes, but **inline content is raw Markdown text**; there are no marks. `editor/inline.ts` parses that text into a tree, and the same tree feeds two consumers:

- `editor/live.ts` turns it into decorations that style the text and hide the markers, except in the span the caret touches. It is frozen during IME composition and mouse drags; redrawing then breaks both.
- `editor/html.ts` turns it into HTML for export, clipboard and previews.

A link to a heading is resolved by `headingFor` (`shared/outline.ts`), on the page, in exports and in the checker: names as GitHub writes them count as well.

Links by reference and notes depend on the rest of the document: `collectRefs` in `live.ts` gathers `refs` and `notes`, and `[^x]` without a note of that name is text. New inline syntax therefore goes in `inline.ts` plus both consumers. Block syntax goes in `parse.ts` (markdown-it, block rules only; below `DEEPEST` levels a bullet is text, because the library would drop the rest of the document), `schema.ts`, `serialize.ts` and `html.ts`.

Signs are hidden with `display: none`, and the browser takes such elements along when the letter beside them goes. So deleting letters and words is a command (`erase` in `input.ts`), and a selection is taken away before an input method begins (`makeRoom` in `live.ts`): at the key by which it announces itself, because with `compositionstart` the browser has already noted where the word goes, counted in letters from the top.

Code, math, HTML and front matter blocks are ProseMirror nodes shown through an embedded CodeMirror (`editor/nodeviews.ts`). Source mode is a separate CodeMirror over the whole text; `Editor.source` is non-null while it is active, and most commands must handle that case.

What Markdown has no signs for is HTML, always with the rest of the author's tag kept (`editor/tags.ts` reads and changes single tags):

- Colour and size are `<span style>`. `editor/restyle.ts` puts them and all other signs (bold, code, …) around a part of a text, or takes them away; it is pure, and page (`putBack` in `commands.ts`) and source mode (`source-format.ts`) both use it. A result is a list of edits against the old text, so that positions can be carried over. Each one is read again before it is used: if the words are not the same or the sign does not work there (`US**$100**`), a tag is written instead, or nothing is done. The random mix in `tests/unit/format.test.ts` checks that (`FUZZ_SEED` for others).
- A line with nothing but a tag begins an HTML block, which takes in what follows up to the next blank line (`loneTag` in `tags.ts`). The serializer therefore puts a blank line after such a paragraph, or `\` at the end of the line if the text goes on.
- Alignment is the block node `aligned`, read from `<div align>`, `<p align>`, `text-align` and `<center>`, but only if the tag does nothing else; everything more stays an `html_block`. One paragraph that reads the same as HTML (`readsAsHtml`) is written on one line, anything else between blank lines, where Markdown is read.
- Images take `width="N%"` of the text, in table cells pixels, because a percentage there depends on itself. In the editor the image sits in a frame (`.md-image`), so `placeImage` in `live.ts` moves what places it onto the frame; `tests/e2e/pictures.mjs` compares every spelling with the exported page.

### Formula numbers

`editor/equations.ts` (pure) finds the lines of a formula that have a number, and `texOf` writes them as `\tag{…}` into what KaTeX gets, because KaTeX counts with CSS counters, which blocks with `content-visibility` do not pass on. `\eqref{…}` and `\ref{…}` in the text are inline nodes of the type `ref`. Which number stands where is the state of a plugin of its own (`equation-numbers.ts`) and in no decoration: when numbers change it writes them into the elements that show one, so nothing else is drawn again. `renderDoc` numbers what it renders unless it is given the `equations` of the whole document; for LaTeX the source stays, for Word the number is written beside the formula.

### Saving without reformatting

`editor/origin.ts` remembers the source text and preceding separator of every top-level block. ProseMirror nodes are immutable, so a block that is still the same object is written back verbatim; only edited blocks go through `Serializer`. The exception is `needsRewrite` in `serialize.ts`: a kept block is rewritten when its new neighbours would change its meaning (an unclosed fence that something now follows, indented code below a list). Consequences:

- Replacing a node with an equal copy counts as an edit and reformats that block, unless it stands where the block was that it equals: undoing makes such copies (`withCopies`).
- `Serializer` output must parse back to the same structure. Paragraph text that looks like block syntax is escaped in `guardParagraph`; a missed case can swallow the rest of the file on reopening. `tests/unit/fuzz.test.ts` and `tests/e2e/monkey.mjs` exist to catch this, so run both after touching `parse.ts` or `serialize.ts`.

`editor/source-map.ts` relates positions in a block to offsets in its Markdown, for switching to source mode and back, search results and the outline.

### Long documents

`editor/offscreen.ts` puts `md-long` on `#content` for documents over 15,000 characters; blocks out of view then have `content-visibility: auto` (`editor.css`) and cost neither style, layout nor paint. Every block is drawn once in idle time, so that the browser knows its height; until then (`exact` is false) heights are estimates, and code that computes a scroll position calls `drawAround` first. Consequences:

- While such a document is being built (`buildLong`), formulas and code editors stay empty and marked `md-later` (`editor/later.ts`); `Offscreen` completes a block just before it is drawn for the first time. Code that reads one of them from the page must allow for that.
- Learning heights must not be seen. The browser rounds scroll positions to pixels of the screen, so `Offscreen.scrollBy` makes up for the rest with `top` on `#write`. Blocks in view are never switched over, and only blocks that are not `known` are drawn again. A step in `tests/e2e/history.mjs` watches every frame.
- The place is kept by `hold` and `settle`, in short documents too, and never by the scroll anchoring of the browser, which skips a turn whenever `top` has changed. `hold` notes what is first in view (in a list, quote or table the part at the edge), `settle` puts it back in a `ResizeObserver`, which runs after the layout of a frame and before it is painted. What was noted stays noted while the edge of a window is dragged, so nothing adds up. After a jump the block with the caret is held instead (`aimAt`, `arrived`). Scroll to an exact place with `scrollBy`, after `drawAround`, and change the layout within `Editor.keepPlace`; `tests/e2e/staying.mjs` has the cases.
- Which blocks to draw is written on the blocks themselves, inside `domObserver.stopped` so that ProseMirror does not take it for an edit. A style rule that changes makes the browser go through the whole document, and one with `:nth-child` restyles everything below at each Enter. The stylesheet that Chromium adds for MathML has such rules, so formulas on the page come without it (`renderMath(…, true)`), with the TeX as `aria-label`; copies and exports keep it.
- Nobody may be able to tell: `tests/e2e/long.mjs` compares the box of every block with and without it. A block with a scroll bar of its own needs the bar on an inner element, and blocks whose inner margins join with those outside cannot take part.
- Reading a position or `scrollTop` inside a block out of view lays that block out. Listeners for scrolling and resizing that do so for every block undo the gain; CodeMirror's are held back by `relayScrolling` and `inView` in `nodeviews.ts`.
- What changes while something is dragged must not be a CSS variable on the root or on `#content`: every element inherits it and is restyled at each step.
- The theme is loaded before the document (`main.ts`), or everything would be laid out twice.
- The views of the last `KEPT` long documents stay, as they were drawn, when another file is opened (`Editor.pickView`), so `editor.view` changes with the document: never hold on to it, and listen on `#content` rather than on `view.dom`. A kept view gets a fresh state when its file returns, which draws only what differs; `Editor.refresh` drops them all, because they were drawn with the old settings. Code that runs for a view later must allow for its being out of the window.

### Work once per block

`schema.ts` replaces `cut` of ProseMirror's text nodes: the library copies every piece it cuts off, and the view cuts a paragraph at each sign, so a long paragraph cost its length times its signs. `tests/unit/cut.test.ts` notices when an update of the library brings that back.

Blocks never change, so what was found out about one is remembered with the node: `inlineTree`, `made` in `live.ts` (decorations), `perBlock` (word count, headings). A new thing that has to look at the whole document at every edit should do the same. Following a change through a `DecorationSet` costs time for every block, so when more than `MANY` blocks change at once `live.ts` decorates anew, with `eachBlock` instead of `DecorationSet.create`, which is quadratic.

### Find

`editor/search.ts` does what the plugin of `prosemirror-search` does, with that library's query, but remembers the matches of each block; the library looks through the whole document for every match and at every move of the caret. `tests/unit/search.test.ts` compares the two.

### Tabs

One window shows several documents, with one `Editor` for all of them. `App.tab` is the one in view, `App.tabs` is all of them in the order of the row (`ui/tabs.ts`, hidden while there is only one). What a document out of view needs to come back is a `Sheet` (`Editor.leave` and `resume`: state with undo history, `origin`, source mode) and the `Pictures` of `ImageActions`, both in `tab.left`; a tab that was never shown has `tab.fresh` instead.

- Everything that changes which document is in view, and every question about one, goes through `App.inTurn`, one after the other. Code that awaits something and then changes the document must be wrapped in `App.hold`, or another document could be in view by then; `finish` waits for it, before a document is left and before anybody asks whether it is saved. The user goes on typing meanwhile, so what arrives late goes to a place noted with `Editor.reserve`. By the time it is its turn a tab may be gone, which `withTab` checks.
- With the title bar of our own (`tabs-in-bar`) the row is part of it, and `MenuBar.fit` folds the menus into one button when tabs need the room; in full screen and below a title bar of Windows it stands above the text. `App.placeTabs` moves the one element. The bar undoes the zoom of the page, so lengths set in it are not those measured from outside.
- A document out of view is never changed. News from the watcher about its file waits in `tab.news` until it is shown, a rename in `tab.movedFrom`.
- The main process knows each document by the id of its tab (`Win.docs`, `Doc` in `windows.ts`); `whereOpen` finds a file among all windows, because it may be open only once.
- A click in the side bar opens a temporary tab (`tab.temp`), whose place the next one takes. Files from outside (Explorer, a second launch, links) go into a tab of the window used last, folders into a window of their own.
- Drafts belong to tabs as well: the id of the draft is that of the tab.

### Earlier versions

`main/history.ts` keeps the text that a save, a restore or another program is about to replace, in the profile and never beside the document. A version is therefore always a text of before; what is in the file now is not among them. It also notes when `ImageActions` renamed pictures, and gives out old texts with the names of today. `ui/history.ts` is the drawer at the foot of the side bar that lists them, and the bar above a version in view.

- While a version is in view (`App.version`), the document has been put aside as if another tab were shown: `tab.left` is set *for the tab in view*. So whatever asks for the text, the state or the path of the document in view must look at `tab.left` first (`dirty`, `isUnsaved`, `keepPlace`, `setPath`, `tellNews`, `save`), and `enter(tab)` brings the document back. Commands run only if `WHILE_READING` names them.
- `Editor.peek` shows it, in a view of its own whose state cannot be changed (`read-only.ts`). A plugin that offers editing does not belong in `fixedState`.
- `editor/versions.ts` joins the version and the present document in one (`mergeVersions`): what came later stands among the blocks of the version as real nodes, so that `offscreen.ts` and the reading place, which count the blocks on the page, need not know of it. Words that came later in a changed text are widgets. `diff.ts` is the comparison of Myers.
- Choosing a version moves nothing: the bar lies over the margin above the text (`COVER` in `editor.ts` is its height), `#content` always keeps room for a scroll bar, and `keepStill` finds a block that is the same in both texts and puts it where it was.
- `Editor.replaceText` keeps the `origin` of the text it replaces (`past`), so that undoing a restore writes untouched blocks back verbatim.

### Notes in the margin

Of a comment (`<!-- … -->`) only a ring stays in the text; its words, and the footnotes, stand beside the text in a layer of their own (`#margin`, `editor/margin.ts`), a sibling of `#write`. `remarkOf` in `remarks.ts` decides what is a note: comments for programs (`<!-- more -->`, `<!-- prettier-ignore -->`) stay as they are. `Margin.place` puts the notes near the window beside their `ANCHORS` in the page, and runs before the frame is painted: at a change of size in a `ResizeObserver`, after an edit in the next frame. The text moves to the left if it must, by `margin-left` on `#write`, and never changes its width, so no line wraps anew. Where there is no room the layer is empty and `footnoteTips` in `app.ts` shows the same at the ring. With an earlier version in view the text stays where it was even if that version has no notes.

### Proofreading

`editor/proof.ts` (pure, once per block) finds what is wrong with the punctuation, the spaces, the brackets and the words of a Chinese text; `ui/proof.ts` is the list in the side bar, `proof-marks.ts` underlines the same in the text. The rules read `Prose`: the text without its signs, a formula or code being one `OBJECT`, with the place of each letter in the Markdown. An issue without `edits` can only be ignored, and none is changed but by the user: one at a time, or all of a kind by a button (`putRight`, for the kinds in `AT_ONCE`), which leaves out what is ignored and words of which no spelling is clearly the usual one (`unsure`). What it does to a document was compared by structure on real ones; do the same after changing a rule. A rule that is wrong often is worse than none: try a new one on real documents, and put what it must leave alone in `tests/unit/proof.test.ts`. An issue is remembered as ignored by its words and those around it (`id`), because places change.

### The reference, the checker and the skill

`renderer/reference.md` is the syntax reference of the help menu and shows every kind of block and inline text; `tests/unit/check.test.ts` fails if one is missing, so new syntax goes there too. `guide.md` is the short introduction beside it.

`src/check` finds what would not come out in a document as its author meant it, for programs that write Markdown without seeing it: with the parser of the editor, KaTeX and the rules of proofreading, and pure (files are asked for through `Disk`). It says "error" only where the reader would see something broken, and a rule that is wrong often does not belong there either; try a new one on real documents. `npm run skill` makes one file of it for `skills/cinnabar-markdown`, whose `SKILL.md` is written by hand and holds what differs from Markdown elsewhere. A test notices when the copies in the skill are older than the source, also after an update of a library that is in the bundle.

`main/skill.ts` puts the skill into the folders where AI programs look for such, `ui/skills.ts` asks which: once by itself on a new computer (`state.offerSkill`), and from the help menu, where it says above the list which have it. A program that reads the folder of another (`reads` in `toolsIn`) needs no copy of its own. It is no page of the installer, because a change there costs every user the big download. A new program goes in `toolsIn`, with the folders its own documentation names. `cinnabar.json` beside the files holds their hashes, which tells what an update may replace (`refresh`) from what somebody has changed, which nothing overwrites and only the recycle bin takes.

### Links between documents

`[[` (`docSuggest` in `ui/suggest.ts`) writes an ordinary Markdown link; `[[…]]` itself is no syntax here. `App.linkTo` makes it relative within `docsRoot`, the folder of the side bar if the document lies in it. `main/links.ts` finds the documents that lead to one, for the list below the outline and the files (`Sidebar.showLinks`): it reads all of the folder once, by regular expressions rather than the parser, and then only what has changed. Each place comes with the headings it stands below and with the link as it is written, by which `Editor.jumpToLink` finds it again in a text that has changed since, and `pointAt` lights it up (an animation, which changes no attribute that ProseMirror watches). The links in the document itself are part of the same list: `editor/doc-links.ts` (pure, once per block) finds them on the page, so unsaved text counts, and `targetsOf` in `main/links.ts` says where an address leads and whether that is there. The side bar asks once for each address, until something in the folder changes. It shows one line for each document, and `ui/link-card.ts` where the links stand; a click on a line must lead nowhere, only the buttons in the card do, because people want to know what a link is before they follow it. `ui/link-peek.ts` shows the beginning of what a link in the text leads to while the mouse rests on it, in a shadow root, because the stylesheets of the themes are written for `#write` and there may be only one in the page; links to documents (`leadsToDoc`) therefore have no `title`. It resolves addresses as `openExternal` does when one is clicked; keep the two in step. The same reading gives the titles and headings for quick open (`ui/quickopen.ts`); `shared/outline.ts` finds those line by line, and a test compares the names it gives them with those of the editor (`collectHeadings`). The part of an address after `#` goes along with the document (`OpenDoc.heading`, `showDoc`), and `App.jump` goes there once it is in view.

After a rename or move in the side bar, `App.follow` asks `main/moved.ts` which addresses have to change, in all documents of the folder and in what was moved itself. The answer is a list of addresses for each document (`addressKey` → new one), and `mapAddresses` (`shared/addresses.ts`) puts them into the text and touches nothing else. Files are written by the main process, which then tells the page as if another program had done it; unsaved text is changed on the page (`mendLinks`), for a tab out of view when it comes back.

### Reading places

`ui/places.ts` keeps where the reader was in each file, in `localStorage`: the block at the upper edge, how much of it is above, the caret, and how that block and the next two begin, by which `blockOf` finds them again when another program has changed the file. It works in source mode as well. `tests/e2e/places.mjs` closes and reopens the app for real.

### Timing diagrams

Code blocks in the language `wavedrom` hold WaveJSON. `editor/wave-source.ts` (pure, also in the checker) reads it, says what is wrong for the author and refuses what would never end; `editor/wave.ts` lets the library `wavedrom` place everything and draws the result anew: its parts, which are `<use>` of 220 elements with ids, become a few paths for each signal, its colours variables (`--w-…` on `svg.md-wave` in `content.css`), and names and data are measured, because the library knows only the widths of Latin letters. Only elements and attributes in `TAGS` and `KEPT` get through, as an author can write any into a text. After an update of the library compare drawings with its own, pixel by pixel: random waves in every skin differed by 0.05 % at most.

A diagram with one of the fields that are ours (`isTimed` in `editor/wave-time.ts`: `cycle`, `freq`, `shift`, `ddr`, `times`, `timing`, …) goes another way, without WaveDrom, which passes over such fields: `wave-time.ts` (pure, also in the checker) turns every signal into changes at times counted in cells and finds the places that `timing` and `highlight` name; `editor/wave-sheet.ts` draws them. `wave-parts.ts` is what both ways share. The letters of `wave` have to mean the same in both: at random waves the state of every half cell was the same as in WaveDrom's drawing. Two differences are meant: a signal that ends early goes on to the right edge, and with `hscale` above 1 `phase` stays a part of a cell. New needs become fields, not a language of our own, so that examples from elsewhere and what AI programs know keep working.

What a simulator has written (VCD) is imported by `ui/vcd.ts`. `main/vcd.ts` reads such a file, which can have hundreds of megabytes, in pieces and keeps only the changes of the signals that somebody has ticked, within `ROOM`; what is cut off is always said (`until`, `many`), because a drawing that leaves something out would be wrong without looking so. `editor/wave-vcd.ts` (pure) writes the shortest text for each signal: letters for each cell or half, a `shift`, a clock by `freq`, and `times` only if nothing else fits. A test in `tests/unit/vcd.test.ts` makes random simulations and compares what is drawn with what was simulated (`FUZZ_SEED` for others).

`PLUGINS` in `editor/diagrams.ts` lists what draws diagrams, each with the setting that switches it off; code asks `drawnBy(settings)` for the languages. Each is imported when a document has one of its blocks and not before. While a block is being edited an error leaves the last drawing where it is.

### Table columns

`editor/columns.ts` estimates how wide each column wants to be, and its longest word, and hands that to the stylesheet as `--w` and `--word` (cells of the first row) and `--fill` and `--words` (that row, not the figure: every element below inherits them and would be restyled at a letter); `content.css` makes a `min-width` of them, relative to the figure with `cqw`. Cells break anywhere (`overflow-wrap`), so these widths are all that keeps words whole. The editor sets them as decorations (`tableColumns` in `live.ts`), exported pages as `style` attributes (`columns: true` in `html.ts`). `CELL_EDGE` there must match the padding of cells in `content.css`. Numbers in a column aligned to the right meet at the point because each is followed by the places it lacks, unseen (`decimalTails`, `data-tail`), which is exact in every font.

### Images

`shared/image-names.ts` defines the names of copied images (`chapter-number-original.ext`), `editor/image-refs.ts` finds image addresses and chapters in a document. `ImageActions` (`ui/images.ts`) keeps names in step with the document:

- Files are renamed only as part of a save (`App.write` → `arrange`), and renamed back if it fails, so the saved text always leads to files that exist.
- Only "managed" images are renamed: inserted in this session, or named after the chapter they stood in when the document was loaded. Files that others lead to keep their names: `usedElsewhere` reads all documents and web pages in the folder of the side bar, one folder up, and unsaved text, and `leadsTo` tells an address from one of the same name in another folder.
- `Editor.setAddresses(…, quiet)` changes addresses outside the undo history and patches `origin`, so untouched blocks are still written back verbatim. Undo, redo and the clipboard hold addresses from before a rename; `editor/address-history.ts` brings them up to date by when the text was recorded, since an old name may belong to another picture by now.
- A file name can come to hold another picture; `imageVersions` adds `?v=` to its URL then, because the browser would show the old one.

- Pictures with a light ground are printed on the paper (`editor/paper.ts`): `judge` looks at a small copy of the pixels and tells drawings from photos, and `md-on-paper` / `md-art` on the frame do the rest in `content.css` by blending and, on dark paper, inverting. The frame has the colour of the paper as its own background, because blocks with `content-visibility` are layers; a theme that tints a block or has a texture sets `--paper` there. One picture is left out by `mix-blend-mode` in its own `style`, which is what the menu item writes. Until a picture has been judged it is hidden (`md-image-wait`), half a second at most, or it would flash at night. Tune `judge` with real screenshots and photos, not with made-up ones.
- Captions (`captionOf` in `editor/picture.ts`) are the `alt` of a picture that is all of its paragraph, unless that is the name of a file. In the editor they are `::after` of the frame, with the number as `--figure` on the paragraph (`figureNumbers` in `live.ts`), so that a new number does not draw the picture again; in exports they are real elements, for Pandoc a `<figure>`.
- `unusedImages` (`main/images.ts`) decides what may be cleaned up. It says "used" whenever any text around the document contains the file name in any spelling; keep it that way.

### Sidebar

Folders can hold thousands of documents, so `ui/sidebar.ts` reads a folder once and keeps the result until the watcher reports a change that matters (`showsInSidebar` in `main/files.ts` drops the rest), reuses rows by path, and puts a view back as it was when it returns. For files that were only written (`moved` is false) the tree is not read again; it shows nothing of them unless it is sorted by date. Every drawing takes a new `drawId`; content that was awaited for an older one must be thrown away. `ui/rows.ts` has the keys for all lists in it; a new kind of row goes in `ROWS` there. Beside the headings the outline lists pictures, tables, formulas and open tasks: `editor/things.ts` (pure, once per block) finds them, `Editor.showThing` goes to one, by its index because places change with every letter. `byChapter` groups them below their headings and counts them anew in each, which gives them their names there (“图 1”); a number the text itself shows stands beside it if it is another one.

### Toolbox

`ui/toolbox.ts` is the side bar on the right. It only runs command ids and shows what `formatAt` (`editor/format.ts`) finds at the caret, once per frame. Its buttons do not take the focus, so the selection stays. The slider changes the picture on screen while it moves (`ImageActions.preview`) and writes on release; `endPreview` takes the picture back to what the text says. For a selection of several texts, a button is pressed only if all of them have the formatting, because that is what a click would take away. `Editor.run` makes every command an undo step of its own. What is typed into the field for the caption is written when it is left; `App.run` calls `finishWords` first, so that no command, saving above all, misses it.

Folded up (`form` is `strip`) it is one column of the same buttons, by CSS alone: there is one set of them, so a new button needs a decision whether the strip shows it (`app.css`). Groups that do not fit are put in a `drawer`, whose `handle` only the strip shows and whose `body` opens beside it; those in `ONCE` close after a click. `App.toolboxForm` decides between the forms by the settings `toolboxVisible` (unfolded) and `toolboxStrip` and by the room there is. The e2e harness switches both off, so that the text has the whole window.

### Processes

- `src/shared/types.ts` defines `Bridge`, the `window.cinnabar` API. A new call needs changes there, in `src/preload/index.ts` and in `registerIpc` in `src/main/index.ts`.
- Commands are string ids. `src/shared/keys.ts` maps ids to shortcuts, `src/main/menu.ts` lists them, and they are implemented in `App.handlers` (renderer) or `mainCommands` (main). The renderer handles every key press; native menu accelerators are display only.
- Settings live in the main process. The renderer sends patches and receives the full object back in every window. When a default changes, raise `SETTINGS_VERSION` and extend `migrateSettings`: the file holds every setting, so old defaults would stay.
- `colorMode` decides between `theme` (day) and `darkTheme` (night); `activeTheme` in `store.ts` is the only place that combines them.
- Local files, images and themes reach the renderer only through the `cinnabar://` protocol (`src/main/protocol.ts`), which has an extension allow-list. Pages in frames of a document get nothing from it, and a window that one asks for is a question to the user (`lockDown` in `windows.ts`), since nothing tells whether there was a click. User HTML always passes through DOMPurify in `editor/render.ts`. Addresses in it (`src`, `poster`, `srcset`) are changed with `shared/sources.ts`.
- Files on other computers (`\\server\...`, `file://server/...`) are only touched when `reachable` in `src/main/windows.ts` allows it: opening one sends the Windows login to that server, so a document must not be able to cause it. Links open programs only through the `SAFE_TO_OPEN` allow-list.
- With `windowStyle: 'unified'` the title bar and menu are HTML (`ui/menubar.ts`), drawn from the same `src/main/menu.ts` template as the native menu.
- Export renders in a hidden window. Capturing pictures needs `offscreen: true`: an ordinary hidden window hangs on the second capture.
- Pandoc (`src/main/pandoc.ts`) gets this app's own HTML, not the Markdown: with `convert: true`, `editor/html.ts` leaves formulas as TeX and marks notes for a Lua filter. Its input must not name files on other computers or contain frames, because Pandoc fetches both. An import goes in steps: a text is read with `--sandbox` to JSON (`INCLUDES` puts in the files it is made of, which Pandoc may not read then), addresses of pictures are checked in that tree, only then Pandoc may fetch them, and Markdown is written last.
- With a Word template (`settings.wordTemplate`) Pandoc writes to a temporary file and `src/main/docx.ts` finishes it, because Pandoc refers to styles that only its own template has: it adds the ones that are missing and used, takes the first-line indent of the text from lists and pictures, and gives lines of a fixed height room where a picture or formula stands. It works on the XML as text, so properties of a paragraph have to go in the order the format asks for (`withProperties`). Look at results in Word itself.
- Messages from the main process to a page go through `tell` in `windows.ts`: a page hears nothing before it has asked for `init`, so what comes earlier is kept for it. Settings and the update state need no `tell`, being part of `init`.
- Closing always asks the renderer (`requestClose`), because the dirty flag in the main process lags by a debounce.
- `save` in `src/main/index.ts` writes the new text to the drafts first: the document itself is overwritten in place (a rename would lose its attributes and links), so it is broken if the power fails meanwhile. While it runs, `Doc.writing` keeps the watcher from taking it for another program's change. Drafts are written and removed one after the other (`inTurn` in `windows.ts`), and a window closes only when that is done.
- `rememberFile` and `rememberFolder` write `state.json` a second later (`flushState` when the app ends), because they run on the way to showing a window and every write waits for the disk.
- After somebody else has deleted the open file, `gone` of its tab keeps quiet saves from bringing it back. Nobody hears of it when a folder above is renamed, so `save` in the main process finds that out (`reason: 'gone'`), and only somebody who has been told may write there again (`back`). A file that cannot be read just now is neither gone nor changed: `watchFile` asks again.
- Operations on files run in `App.still`, during which nothing is saved. Drafts follow a rename in the main process (`moveDrafts`).
- Bytes that are no UTF-8 in a file that otherwise is are half surrogate pairs in the text (`shared/bytes.ts`), and become the same bytes again when it is written.
- Whether a path that may lie on another computer is there is asked with `look` in `files.ts`, which gives up after 1.5 s, never with `existsSync`: Windows waits a minute and more for a computer that is off, and all of the app with it. For what somebody has asked for it is `lookFor`, which waits longer, because a disk that sleeps needs some seconds. No answer (`undefined`) is not the same as no file (`null`), and nobody may be told that a file is gone for want of an answer. `fs.watch` needs the same question before it. While such a call is under way the process would not end either, so it is ended the hard way then (`isWaiting`).
- Before an update restarts the app, every window is asked about unsaved text (`mayAllClose`), and only then does the first one close.
- A draft notes which state of the file its text is based on (`Draft.of`), and `Doc.encoding` the encoding the user has chosen for a file; both have to go along wherever a document goes.
- Starting without a file opens `state.openedFolder`, the folder the user opened as such; `lastFolder` is whatever a side bar showed, often just where some file lies. Only `openNow` in `windows.ts` sets the former, so every way of choosing a folder must go through `openPath`.
- `src/main/update.ts` updates from GitHub Releases without a library: it reads `latest.yml` at every start and checks the SHA-512 of what it downloads. Mostly that is `Cinnabar-Update-<version>.br`, the files in `resources` alone (3 MB): they are laid ready in a folder `resources/new-…` of their own, and `resources/swap.cjs`, run by the app's own exe as Node, puts them in place when the app has ended, because `app.asar` cannot be touched before. Every file is replaced in one step and `app.asar` last, so there is always a program that works. The installer is only for a different `__RUNTIME__` (`electron.vite.config.ts`: a hash of the Electron version, `electron-builder.yml`, `installer.nsh` and the icon, so a change in one of these costs every user the big download), for folders the user may not write to, and after two failed attempts of a restart. `Cinnabar.exe` keeps the version of the last installation in its file properties. `state.reopen` holds the files to open again, for each window. Its one `UpdateState` goes to every window, where `ui/update.ts` shows it in the status bar and in a card; `updateCard` opens the card. `src/main/download.ts` is the engine: 2 to 32 connections over GitHub and mirrors (`updateSource` chooses), where whoever has finished takes half of the piece that would take longest, and `adjust` finds the number of connections by trying, because too many are slower than a few. `<name>.map` beside the unfinished file notes the ranges that are there, so a download goes on after a break or a restart. It knows nothing of Electron and gets `fetch` passed in; `tests/unit/download.test.ts` runs it against bad lines, with `pace` making its waits shorter. Every request has a session of its own (`freshFetch`), because within one Chromium puts them all on one connection and keeps using it after it has died. Mirrors are services of others: they only ever send the installer, while `latest.yml` and with it the checksum always come from GitHub. A release needs the tag `v<version>` and, as assets, the `.exe`, the `.br` and `latest.yml` from the same build, where `build/soft.mjs` has added the `.br` to `latest.yml` (`npm run dist` does that; after calling electron-builder by hand, run it on the output folder); `build/release.mjs` uploads them and takes the notes from `CHANGELOG.md`, which gets a section for every version. Builds never upload anything (`--publish never`).
- Versions: day-to-day work counts a fourth number (0.6.0.1, 0.6.0.2, …), written `0.6.0+1` in `package.json` because npm and electron-builder allow only three; `shownVersion` turns it into what people see. Only versions of three numbers are published: the third goes up normally, the second for big news, the first for a new generation. Changes since the last release are collected in `CHANGELOG.md` under `## 未发布`, which gets the number and date when it is published. To package a version between, set `BUILD_NUMBER` to its fourth number, so that the file properties show it too.
- `build/installer.nsh` registers "Open with" for files and folders. It never replaces the program a file type already has, and uninstalling must take back exactly what it wrote; run `tests/installer/registry.mjs` after changing it.
- Unsaved text shows as a small seal (`--seal` in `app.css`), and `App.save` has it put down (`pressSeal`) only if somebody asked for the save. `ui/seal.ts` draws the one at the end of exported documents (`settings.sealText`) on a canvas, the same for the same name every time; for Pandoc in a picture as wide as the text, since it knows no paragraphs that stand on the right.
- Changes between day and night go through `fade` in `ui/dom.ts`. View transitions of the browser are no choice for it, because every click is lost while one runs.
- UI strings are written inline as `tr('中文', 'English')`.

### Styles

`styles/content.css` is shared by the editor and exported HTML. Its rules use `:where(#write)`, so any theme selector wins. Themes in `resources/themes` set CSS variables (`--heading-font`, `--on-primary-color`, `--syn-*` for code, `--alert-*`; diagrams take their colours from these too, by `svg[data-paper]`) and start with `/* @theme 中文 | English`, `@group` (temperament) and `@about` (what it is for), which `src/main/protocol.ts` reads for the menu and swatches; a new one also goes in `ORDER` there, beside those of its group. What all have in common is in `content.css`: a table gets its lines from `--table-edges` and `--table-head-rule`, a rule for `blockquote` says `:not(.md-alert)`, and `em` in Chinese is Kai, never slanted. `tests/unit/themes.test.ts` checks names and contrast of every theme. User themes in the profile's `themes` folder override built-in ones of the same name. Ids and classes such as `#write` and `.md-fences` follow Typora's names so that its community themes have a chance of working; keep them stable.

### Environment variables for tests

`CINNABAR_USER_DATA` (profile folder), `CINNABAR_E2E` (no focus stealing, hands off the list of recent files at the taskbar, which all copies of the app share), `CINNABAR_HOME` (the home folder in which AI programs are looked for; the harness always sets one, and tests without it never touch the real one), `CINNABAR_EXPORT_TO` (export path prefix, skips the save dialog), `CINNABAR_UPDATE_FROM` (address to update from, only with `CINNABAR_E2E`), `CINNABAR_UPDATE_MIRRORS` (mirrors for that, separated by spaces), `CINNABAR_UPDATE_INTO` (the `resources` folder that an update without the installer goes into; without it tests are only offered the installer), `CINNABAR_SCALE` (display scale for the e2e harness, otherwise 1 whatever the display has; at others the exact comparisons in `long` and `switching` fail by fractions of a pixel). The e2e harness cancels and reports any native dialog a step did not prepare with `t.answer` or `t.saveTo`. It also gives each app a clipboard of its own, also for `t.press('Control+c')`, X and V: the real one belongs to whoever sits at the computer.
