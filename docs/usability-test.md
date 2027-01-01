# Usability test script

A script for watching five people use opendesigner for the first time. It answers one question: can someone
who has never seen the product finish its main journeys without help? The automated suite cannot answer that;
only people can.

## Who and how

- Five participants per round is enough to surface most of the problems of one journey. Mix the two audiences
  the product is for: people who design screens (Figma users) and people who lay out books (InDesign users).
- One session is 30 minutes, one participant, one observer. The observer does not help. When the participant
  is stuck for more than a minute, note it as a failure of that task and give the hint, so the session can go on.
- Ask the participant to think aloud. Record the screen if they agree.
- Start every session from the Home with no documents (a fresh workspace: `opendesigner serve -workspace <empty dir>`).

## Tasks: screens (Design x Development)

Read each task aloud as written. Do not name tools, menus or shortcuts.

1. "Start a new, empty document and draw a phone screen."
2. "Put a title on that screen that says Welcome."
3. "Make a second screen, and make the first one lead to it."
4. "Show me what a user would see: try it as a prototype."
5. "Get the code for these screens."
6. "Save this as a PDF."

## Tasks: books (Publishing)

1. "Start a book from a template."
2. "Change the title on the cover to your own."
3. "Make the body text flow in two columns."
4. "Get an EPUB of the book."

## What to record

For every task:

| Measure | How |
| --- | --- |
| Completed without a hint | yes / no |
| Time to complete | seconds, from the end of the instruction |
| Wrong turns | every menu, panel or tool opened that was not on the way |
| Where they looked first | the first thing clicked |
| What they said | quotes, especially surprise and guesses about what a control does |

After the tasks, ask the ten System Usability Scale questions and two open ones: "What was the hardest part?"
and "What did you expect to find and did not?"

## What good looks like

These are targets to judge a round against, not measured results; the first round sets the real baseline.

- Tasks 1 and 2 of each list: every participant completes them without a hint, in under a minute each.
- The whole screens list: four of five participants finish it without a hint, in under ten minutes.
- No task where more than one participant needs a hint. A task that fails this is the next thing to fix.

## Things to watch for

Behaviour that earlier walkthroughs changed, so a regression or a wrong guess shows up here first:

- After drawing a shape or a text the editor goes back to the Select tool, with the new object selected.
- Escape leaves a text and keeps what was typed.
- The start card in the middle of an empty canvas steps aside once a drawing tool is picked.
- The canvas does not move when the first screen is drawn.
- Page-layout controls (text wrap, columns, object styles, CMYK) appear in books and not in screen documents.
  Watch whether a book designer misses them when they open a screen document, and the other way round.
- The command palette (Ctrl/Cmd+K) holds exports, versions, fonts and styles. Note whether anyone finds it
  without being told, and what they type into it. It also leads to a property by name ("opacity", "round the
  corners", "line spacing"). Write down word for word every search that finds only "Ask the agent": the words it
  knows were chosen by the people who built it, and these are the ones to add.

- The kinds of paint (solid, gradients, image, mesh) are small drawn samples, named only on hover or by a
  screen reader, and they appear once the object has a fill or a stroke. Watch whether participants tell a
  gradient from a flat colour by the sample, and whether they find how to add the first paint.
- A stroke asks for its ends and its corners only where it has them. Watch whether anyone looks for the
  ends on a closed shape.

## Dry run before the first round

The script was walked once by the author of the changes, in a browser, using only what is visible on screen
(no shortcuts, no command palette). It is not a result: someone who built the product cannot stand in for
someone who has never seen it. It only removes the obstacles that would have wasted the participants' time.

- All ten tasks can be finished by clicking alone. Walked again in Italian, by a script at 1440 × 900, after the
  changes to the palette and to the high contrast theme: still all ten, with no error on the page.
- Screens, task 3 had no visible way forward: the "Getting started" card named a key and nothing in it could
  be clicked. The card now has a button for the next step ("Connect screens", "Try the prototype",
  "Get the code"). Watch whether participants use it or look elsewhere.
- Screens, task 3 again: with a single screen drawn the card offered "Connect screens" and then asked to drag
  to a second screen that did not exist, in a mode with no tool to draw one. It now offers "Draw another
  screen" first.
- Screens, tasks 2 and 4: a title typed on a screen was a child of the page, not of the screen, so it was
  missing from the prototype and from the code. What is drawn on a screen is now born inside it.
- Screens, task 6: PDF export lived only in the document menu, behind the logo at the top left, while the
  Export section of the Design panel exports the selection. With nothing selected the panel now offers
  "Export the document" (PDF, and EPUB for a book), and with a layer selected the same buttons sit under
  the selection's Export section. That section starts closed: watch whether participants open it.
- Books, task 2: the running head of the template repeats the title from the master page, so a new title on the
  cover left the old one printed on every page, unsaid. Preflight now warns about it, and choosing the warning
  opens the master with the running head selected. Note whether participants see the old title at all.
- Books, task 3: two columns apply to the selected text frame only; the next page of the story keeps one.
- Books, task 3: the Columns control is the last row of the Text section and sits at the bottom edge of a
  900 px tall window. Note whether participants scroll to it.
- Screens, task 5: a flow just drawn opened Develop with blockers and no way to clear them from the list.
  Each now has a one-click fix ("Mark as end screens", "Assign routes", "Label the links"). The React zip of
  a two-screen flow was then installed, built and tested outside the product: `npm install`,
  `npm run build` and the generated Playwright test all pass.
- Screens, task 5, known and left as is: a flow with an automatic transition (the Checkout template's
  "Payment successful?") exports that step as a comment to be wired, while its generated tests expect the
  page to move by itself. Two of that template's four tests fail until a developer wires the step. If a
  participant runs the tests, say so rather than let them think they broke something.
- Screens, task 4: the Login and Checkout templates could not be walked. Their conditions were prose
  ("valid address"), which the prototype never treats as true, so the walk stopped at the first or second
  screen. They are now expressions that hold by default. A participant who writes a condition in plain
  words on their own flow will still meet a disabled button: note it if it happens.
- Screens, tasks 1 and 4: two template titles wrapped over their subtitle (Onboarding, Login). Shortened.
- Home: with many documents the templates were far below the list. The Home now shows the eight most
  recent, a "Show all" button and a field to find one by name. Start the round from an empty workspace all
  the same, so that every participant sees the same Home.
- Home: a new document is named in the language of the interface ("Senza titolo"). Run every session in
  the same language, or the names in the notes will not match.
- Screens, task 6: a PDF now embeds Inter, the default font, from the copy that ships with the product.
- Sharing, if a session reaches it: run the server and the participant's browser on different machines.
  From the server's own machine everyone is the owner, protected or not, so a share link shows nothing
  there. View, comment and edit links were checked from another address: each offers only its own tools,
  and a visitor without a link is told the document is protected.
- Keyboard: the prototype now holds the focus while it is open, and shortcut hints name Ctrl outside a
  Mac. A comment is sent with Ctrl+Enter or the Send button; Enter makes a new line.
- Keys a participant brings from other tools, checked in a browser: arrows nudge (Shift for ten), Ctrl+A
  selects the page, Escape deselects, Ctrl+C / X / V copy, cut and paste, Shift while drawing gives a
  square or a circle, Ctrl+] and Ctrl+[ restack, Enter opens a selected text, Ctrl+B and Ctrl+I set bold
  and italic on selected texts, Ctrl+Shift+H hides and shows, Enter on a screen selects what is inside
  it and Shift+Enter goes back up to the container. Pasting a screenshot or text from another application
  puts it on the canvas. Two differ and are worth a note when someone trips on them: F switches to Flows
  (the frame tool is A), and Alt while dragging turns snapping off instead of duplicating.
- Right click: an object's menu has cut, copy and paste; an empty spot offers paste and select all.
- A button is one object: a click anywhere on it, its words included, selects the button, and a double click
  writes the words. It used to select the label, which nearly fills the button, so the colour changed next was
  the label's. The same goes for a field or a tag: a small frame with a fill or a border and one text in it.
  The label's own typeface is reached from Layers. Not in a book.
- Editing a small or light text: a double click opens a label whose handles used to cover it (a button's
  label at the zoom a template opens at), a drag inside such a label moves it, and a light text is typed
  on a dark ground. Before this the book cover's white title was typed white on white: books task 2 would
  have failed on it. The field takes the colour painted behind the text when that is one flat colour, so
  the cover's title is typed on the cover's own blue; over a gradient or an image it falls back to a dark box.
- If a screen crashes during a session, the participant sees a card ("This screen stopped working") with
  Reload and Back to Home; Reload brings the document back as it was. Note the small error text under the
  buttons before reloading. A mistyped address shows "Page not found" with the same way back.
- Automated accessibility check (axe-core, WCAG 2.0 to 2.2 A and AA rules): no violations on ten states --
  the Home in two verticals, the editor with nothing and with a text selected, the command palette, the
  Publishing editor with a story selected and its Preflight tab, the prototype player, and the "Page not
  found" card. A second pass over eight more (Share, the context menu, Flows, Develop, comments, the
  document menu, and the dark scheme) found two contrast failures, both fixed: the shortcut on a highlighted
  menu row, and the selected annotation category in Develop. A third pass after the share-link work, over
  twenty-five states in both colour schemes (the Publishing tabs, the Share dialog, and the editor, Flows and
  the player as a view-only visitor sees them), found none. An automated check finds only what a rule can see: it does not replace the screen-reader
  session, and it cannot judge the canvas, which is drawn, not marked up.
- The command palette (Ctrl/Cmd+K) reaches the whole document menu, imports included, and finds eight
  commands by the words people use for them ("isbn", "margins", "history", "search", "colours", "qr code",
  "csv"). During sessions, write down every word a participant types there that falls through to "Ask the
  agent": each one is a search word to add (the `ALSO` table in `web/src/ui/shell/documentActions.ts`).
- Keyboard pass, by script: 200 Tab presses across the Home and the editor land only on visible controls,
  each with a focus ring. The dialogs opened from the palette and from the menu keep Tab inside, close on
  Esc, and hand the focus back to the control that had it. This says the focus is never lost or hidden; it
  does not say the order is the one a person expects.
- Phone width, by emulation (390 px, English and Italian): the Home, both editors, the prototype player and
  Develop open without errors and without sideways page scroll. The tool dock and the Publishing status bar
  scroll sideways to show what does not fit; the getting-started card shows only the next step. The document menu scrolls,
  dialogs fit the width, and opening one side panel closes the other. Held sideways (750x342) the editors, the
  palette, a dialog and the prototype player also work; the tool rail and the dialogs scroll. Two fingers on the canvas move and zoom the view (checked with synthetic touches, not on glass). Known and
  left as it is: an open side panel takes two thirds of the width, so the canvas behind it is a strip. The
  product is usable on a phone for looking, presenting and downloading; do not test drawing tasks on one.
- Two people in one document, by script (two separate browsers): a text retyped by one reads the same in the
  other within two seconds, a layer deleted by the second disappears for the first, and the first one's undo
  takes back only their own edit, for both. No errors in either console. When both nudge the SAME layer with
  the arrow keys at the same moment (one right, one down, twelve presses each) both count: the layer ends
  twelve right and twelve down on both screens. Dragging it with the pointer still carries both coordinates,
  so there the last one wins. When both type in the same text at the same moment, each sees only
  their own words while typing, and the text of whoever closes the field last is kept, on both screens and
  after a reload; the other person's words are gone without a notice. In a paired
  session, give each person their own screen.
- A dropped connection, by stopping the server under an open document: within two seconds the indicator at
  the top reads "reconnecting…" and a banner says a change made now may be lost; about eight seconds after
  the server returns it reads "connected" again and the banner goes, with no reload. A change made with no
  network at all is undone, and the banner says so in plain words.
- Touch: controls that appear on hover (a document card's menu, a layer row's eye and handle) are always
  shown on a device with no hover. Checked on an emulated phone and tablet only.
- Phone width: the Home, the editor and the prototype were checked at 390 px in an emulated browser, not
  on a device. Do not run a task of the script on a phone; note it if a participant tries.
- Books, task 1: a book opened at 100% with the bottom of its page off screen. It now opens on the whole
  page.
- Books, task 4: the EPUB takes its title from the document's name. Preflight warns while a book is still
  called "Untitled..."; note whether participants see it before exporting.
- Share links, opened from an address that is not this machine (on the machine itself every visitor counts
  as the owner, so the roles do not show): a "can view" link shows "View only", keeps Select and Hand, and
  offers nothing that changes the document -- no getting-started card, properties that can be read and not
  typed into, no rename, no hide or reorder of layers, no "Add a page", a menu without imports and inserts.
  A change that still gets through (a shortcut) is not made and a banner says the link does not allow
  editing. A "can comment" link shows "Comment only" and adds the Comment tool: a comment made through it
  appears for the owner at once. A "can edit" link has the full editor, and a change made through it reaches
  the owner at once; its Share dialog only says which access the link gives. On a book, a viewer's Pages
  tab lists and opens pages and the Styles tab lists the styles, both without the controls that change them.
  In Flows a viewer reads the flows, transitions, problems and paths and can try the prototype; Develop gives the
  preview, the code and the downloads. Neither offers a change.
  Revoking a link while its holder has the document open closes it for them within a few seconds, with a
  card that says they no longer have access; opening a protected document with no link gives its own card.
  Removing protection while a viewer has the document open: their "View only" label goes when they come
  back to the tab, or on their first refused change, which says they can edit now and to try again.
  A viewer's toolbar has no undo and redo; the Animation button is there only when the document has a clip,
  and the timeline then plays and scrubs without the controls that make or change clips, tracks and
  keyframes. Empty Components and Comments tabs say there are none yet, without telling how to add one.
  On the canvas a viewer's drag moves nothing and a double click on a text opens no editor; the command
  palette lists only what that link can do; a screen's metadata in Flows and the control bar of a book
  show their values without taking input. The arrow keys, restacking, hide and bold do nothing for a
  viewer; delete, duplicate and paste are still attempted and refused with the banner.

A later pass, on what a participant meets around the edges of the tasks (links, small windows, other languages):

- **Getting in with a link.** A share link pasted into **Join** on the Home opens a protected document like the
  link itself does (it used to drop the key and end on "This document is protected"). A link cut short shows
  "Page not found" instead of the Home. A link holder does not find the document in the Home's list afterwards:
  have them keep the link.
- **A server that goes away.** A viewer is told that what they see may be out of date, not about changes they
  cannot make. On return the editor reconnects by itself, presence comes back, and a rename made meanwhile
  arrives.
- **Small windows.** The tool dock, the row of code targets in Develop, a book's control and status bars and
  the prototype's path all scroll sideways when they do not fit: the side with more now fades, and the
  prototype's path keeps the current screen in view. In Board the facilitation bar no longer covers "Getting
  started". Checked at 768 px and on an emulated iPhone 13, not on a real phone.
- **Other languages.** The Home fits in all seven at 1440 and 390 px. In the editor two labels did not fit and
  were fixed (Opacity; "Mark ready for dev"). The automated check finds text that overflows, not text that is
  wrong: a native reader is still needed.
- **Refusals.** Messages no longer start with the protocol's code in brackets; deleting a document that is open
  says so plainly. The server's own sentences are still English in every language.

A third pass, on the dialogs of the document menu and on importing (every dialog was opened in both kinds of
document, at 1440 and 390 px, in English and German, then on a phone in French, Spanish and Japanese):

- **Find and change.** The two fields are named, and after "Change all" the dialog says how many were changed
  (it used to read "No match.").
- **Dialogs that hid a control.** In Book metadata Save was below the fold; the buttons now stay at the bottom.
  In Object tools the QR text field was 25 px wide. On a phone, Page setup, Insert table and Object tools lost
  their numbers behind long labels. All fixed; the check measures widths and overflow, it does not judge layout.
- **Deleting a saved version** asks first: it is the one "×" in those dialogs that cannot be undone.
- **Empty states.** Styles says "None" under a kind with no style; Swatches says a gradient needs swatches
  first, and names its two pickers.
- **Command palette.** The HTML export has the menu's name, and the renderer switch is there.
- **Other languages, again.** A label translated twice showed the left margin as "Verknüpfungen" in German:
  fixed at the root. Words spoken by a screen reader ("Greeting selected.") now follow the chosen language and
  not the browser's. Numbers keep the decimal point in every language and take a comma when typed. Text checks,
  import banners and import warnings are translated. Every string added here is a draft: the list a native
  reader has to go through is longer than before.
- **Importing.** A PDF of two pages and an SVG were imported from the menu. The imported PDF page now opens
  framed (it opened at 1:1 with its corner mid-window). A .fig file was not tried: none at hand.

A fourth pass, on the book tasks from a manuscript to the files (a Word chapter of 120 paragraphs, then a novel
of 20 chapters and 3,000 paragraphs, placed in a blank publication):

- **Placing the manuscript.** The text goes into the page's text area and runs on over as many new pages as it
  needs, each linked to the one before (it used to be one very tall frame at the page's corner, off the sheet).
  The pages are added at the end of the document. The banner says how many.
- **Large imports.** Anything of more than 64 objects (an SVG of 150 shapes as much as the novel) was cut at
  the 65th and partly rolled back, with a banner about the server. Fixed; an edit made while a long import is
  still being confirmed is taken too.
- **Speed.** The novel: placed in 1 s (was 57), its PDF in 3 s (did not arrive in four minutes), a keystroke
  about 0.15 s (was 0.9), a paragraph pasted at the top about 0.3 s. Measured here with a local server: on a
  participant's laptop expect more, and watch for it.
- **The files.** PDF and both EPUBs (fixed layout from the panel, reflowable from the menu) of every publishing
  template and of the novel pass EPUBCheck 5.1 with no message. The contents of an EPUB are the chapter titles;
  the Book and Report templates' titles are now real headings. Not opened in a reading app.
- **Editing a long text.** Double-clicking a page of a story that runs over several pages opens ONE field on
  that page's frame, holding the whole story, scrolled so that it ends where the page's text ends, the cursor
  there. The field is not paginated and shows no styles until the participant leaves it (it used to open on the
  first page, run down the canvas for the length of the book, the cursor out of sight). Note whether people
  notice that the field shows a little more text than the page does.
- **Still to expect.** Text typed past the last page does not add a page by itself: Preflight says the story
  has text left over, and with a frame of the story selected the Text section offers "Add pages for the rest of
  the text" (one step, one undo). Watch whether participants find it. The panel's EPUB button gives the fixed layout;
  the reflowable one, the right one for a novel, is only in the menu.

### A fifth pass: a spreadsheet, and what is still on its way

Placing an Excel sheet on a page, and what happens while a large change is being saved.

- **A sheet on a page.** Dates used to come out as day numbers (45360) and percentages as 0.125; they are now
  2024-03-09 and 12.5%. The columns are as wide as their words and stay inside the margins; rows grow with
  their text. A sheet taller than the page continues on new pages, each with the header row again, and the
  banner says how many pages were added. Dates are always year-month-day and numbers always use the point,
  whatever the sheet or the language: note whether a participant minds.
- **A long sheet.** 1000 rows used to freeze the page for minutes and leave half the sheet; they are placed in
  under 2 s, 2000 in under 4 s (local server). Each page's part is a table of its own: a row added to one does
  not push rows onto the next. A sheet too long for one step (about 4000 rows of three columns) is refused with
  a sentence, in the interface language. Only the first sheet is read.
- **Still being saved.** A change shows at once and reaches the server after: 2000 rows take about a minute.
  Meanwhile the dot in the top bar turns amber with a ring and reads "Saving changes…" (on a phone, the dot
  alone), and the browser asks before the tab is closed or reloaded. Before this, a reload 15 seconds after
  the import kept 25 pages of 80, with no word. Watch whether participants notice the dot, and what they do at
  the browser's question -- its wording is the browser's, not ours.
- **A character the font does not have.** The book templates' Georgia is not embedded, so the PDF uses
  Times, which has no Polish, Greek or Cyrillic letters: they print as "?". The export now says which
  characters, once per font, in the interface language. The cure is a serif that is loaded with the document,
  which is still to be chosen.

### A sixth pass: working in a table

Typing into a table, and what becomes of it outside the page.

- **Typing.** One double click on a cell edits it (it used to take two: one to enter the table, one for the
  cell). Enter on a selected table opens its first cell. Tab goes to the next cell and Shift+Tab back; from the last cell Tab adds a row, one line tall, and
  goes on in it. Down at the end of a cell's text goes to the cell below, Up at its start to the cell above.
  A row grows with what is typed in it; it does not shrink again. At 100 rows a table is full and Tab says so.
  None of this was asked for by a participant: watch whether they try Tab and the arrows at all, and whether
  Up needing two presses (start of the text, then the cell above) reads as a fault.
- **A selected cell.** With a cell selected (double click, then Esc) the arrows used to nudge its text out of
  its box, a drag carried it across the page, and Delete removed its text layer for good, leaving a cell
  nothing could be typed in. A cell now stays where its table puts it: it shows an outline with no handles,
  its position and size fields are read-only (column width and row height are where it is sized), and Delete
  empties it. A table broken this way before is not repaired. Watch what a participant expects Delete to do
  with a whole row selected: it empties the cells, it does not remove the row.
  The same holds for Cut, for Delete in the context menu and in the layers panel, and for a plugin. A cell
  that is copied or duplicated becomes an ordinary text beside the table, not a second cell in the grid.
  Grouping a cell or wrapping it in a frame is refused with a sentence in the banner, and the panel's
  "Add auto layout" button is not offered. A table that is ungrouped gives back ordinary layers, free to
  move and delete. The duplicated text lands just past the table's right edge, at the cell's height.
- **Copying a table, a group or a frame.** Copy and paste of a table, a group, a frame, a pen path or an
  instance used to answer "the clipboard holds something this version cannot read", and Duplicate made an
  empty container: only the selected layer was copied, not what was in it. Both now give a whole copy,
  selected as one thing, in the document it was copied in and in another document or tab. Only an
  instance of a component is still refused in another document, which may not have that component. Outside the product, a copy with words in it now
  arrives as those words (a table as rows and columns, in a sheet or a mail) and no longer as JSON.
- **Duplicating a screen.** A screen copied or duplicated landed 16 px down and right of the original and
  covered it almost whole. Outside a book, a frame standing on the page is now copied to the right of the
  original, past whatever already stands there. A layer inside a screen keeps the small step aside. Watch
  whether a participant finds the copy when it lands past the last screen of a long row. The view
  moves to the copy when it is past the edge. A duplicated screen keeps its links: each goes from the
  copy's own button to the same destination. The Flows panel then reports the copy as not reachable from
  the start screen, in red, until something leads to it: watch whether that reads as an error made.
  The copy is named "Choose 2", so the Flows panel can tell the two apart. Its route and component
  follow ("/choose-2", "Choose2"), so Develop raises no "duplicate route"; the one blocker a duplicate
  does raise there is the unreachable screen. The panel lists a flow's transitions as the prototype is
  walked, from the start screen outwards, with unreachable screens last: ask a participant to say what
  the flow does from the list alone, and note where they stop reading top to bottom. On the canvas a label
  that would cover another steps below it, so every label reads at the zoom the document opens at;
  watch whether a participant still ties a label that has moved to its arrow.
- **Shortcuts after a choice in a panel.** Copy, cut, paste, duplicate, undo and redo work with the focus
  left on an option just chosen (a screen's status, a checkbox). Delete, the arrows and the zoom keys do
  not until the canvas is clicked: on an option they belong to the option. Watch for a participant who
  presses Delete after a choice in a panel and sees nothing happen.
- **The first connection, from a blank document.** Dry run: "Add a screen", "Add another screen" ("Screen 1",
  "Screen 2" beside it), "Connect screens", a drag from one to the other. The flow and its first
  transition are made and the guide moves on to "Try". At that same moment the Flows panel raises
  its first problem in red: 'Screen "Screen 2" is a dead end'. Correct, and it arrives just as a beginner
  has done the right thing: note what the participant says or does on seeing it. In the prototype, a click on
  the screen follows a link drawn from screen to screen ("the whole screen") when it is the only one;
  with two, the pills under the device choose. Before, the click did nothing and the pill was the only
  way on. The EXPORTED app does not do this yet: there a whole-screen link is an invisible
  "Go to Frame 2" button for the tests and the keyboard, and a click on the page does nothing. The
  prototype and the code it becomes differ on this point until the generator is changed.
- **Running the exported project.** Dry run on the two hand-drawn screens: `npm install`, `npm run build`
  and `npx playwright test` pass. Known trap: the generated Playwright configuration reuses whatever
  already answers on port 5173. With another Vite project open there, the tests talk to that one and
  fail with a missing button, and nothing says why. If a participant's machine has a dev server
  running, close it before this step. What each template's generated tests do when run as exported
  (React target): Login and sign-up 5 pass; Dashboard SaaS 5 pass and 1 is parked with its reason (a
  "back" step); Onboarding 2 pass; Checkout 2 pass and 2 FAIL, both after the "Payment successful?"
  branch. Do not give Checkout to a participant for the Ship step until that is settled: the first
  `npx playwright test` would be red through no mistake of theirs. In the exported app a "Back"
  drawn on an element now works where it shows; before, the visible "Back" of every template did
  nothing and only a hidden button of that name went back. Checkout is where prototype and code part
  most: in the prototype, "Pay now" passes through the "Payment successful?" decision by itself and lands on
  "Order confirmed"; the exported app stops on the decision screen, whose two automatic exits are
  comments "to be wired", and the generated tests wait for a move that never comes. The declined branch
  cannot be shown in the prototype at all: variables change only through effects written as `name=value`,
  the template's effects are sentences ("charges the card"), and the Variables panel is read-only.
- **Contrast of the templates' own text.** The exported pages of the four product templates were checked
  with axe (WCAG 2.2 AA): 13 small texts failed, grey labels at 4.46:1 and the green "In progress" at
  3.06:1. The content palette's grey and green are now darker; new documents pass with no violation.
  Documents made before keep the old colours.
- **Automatic accessibility check (axe, WCAG 2.2 AA), Chromium only.** No violation on Home, the
  editor (book, poster, product document, with a selection), the command palette, Share, Find and
  change, the document menu, Flows, the prototype and Develop. The exported React app (Login and sign-up,
  four routes) has no AA violation either; two best-practice notes remain on every exported page: the
  screen is not inside a `main` landmark and no text is a level-one heading. A tool like this sees
  labels, roles and contrast; it does not replace the round with a real screen reader. Also clean in
  dark theme and in Italian and Japanese; in the seven locales no button, tab, label or heading on
  Home, the editor and Develop is wider than its box.
- **Keyboard only, reach of the commands.** Home: Tab goes language, shared link, New document, the
  three verticals, search, the recent documents, Show all, the templates; Enter on a template opens the
  document; with eight recent documents the first template is the 25th stop. Editor: 60 stops in
  screen order, the layer list is one stop with arrows inside, the focus ring shows on all of them
  and the round returns to the start. Not tried: completing each operation without a mouse.
- **The prototype from the command palette.** "present", "prototype" or "try" typed in the palette
  found only "Ask the agent": the player could be opened from the play button in Flows and from the
  pipeline step, and from Design neither is on screen. "Try the prototype" is now a command: it goes
  to Flows and opens the player, or says to connect two screens first. Same pass, same cause:
  "code", "zip", "download" and "react" now find "Go to Develop", "connect" and "link" find "Go to
  Flows", and Copy, Cut and Paste are commands with their keys beside them. Still found only by an
  agent: delete, group, align, grid, ruler, shortcuts, help. In a book, 28 words were tried: 17 found
  their command; "toc", "chapters", "footnotes", "guides", "baseline", "page numbers", "sections",
  "master" and "title" now do too. Left to an agent: hyphen, spell, cover. On a poster, 30 words:
  17 found their command; align, distribute, group, ungroup, delete and mask are now commands, calling
  what the context menu and the alignment row call. Left to an agent: flip, rotate, gradient, shadow,
  opacity, lock. "circle", "square", "triangle" and "line" find Ellipse, Rectangle, Polygon and Pen. "component" creates one;
  creating a component cannot be undone or removed, from the palette or from the panel. In every kind of document
  "open" and "close" find Home, "invite" Share, "save" Versions (the work itself is saved by itself) and
  "print" the PDF; settings, photo, upload and jpg are still left to an agent.
- Screen reader: the buttons for the document's name, zoom, people and preflight now say their value, not
  only what they are, and a row of the transitions list says its label, trigger, condition and effect. A screen that is CUT and pasted
  comes back as it was: in its place, under its name, with the links that left it and the ones that led
  to it, and as the start of its flow if it was. Delete followed by Undo did this already. Pasted into
  another document, screens bring the links between them and their flow, named apart ("Onboarding 2")
  when that document has one of the same name; a link to a screen left behind does not come. Pasted into
  a book, screens come as boxes with no flow, and at the place they had in their own document: of three
  screens in a row, two land off the sheet to the right. Not decided: where a box wider than the page
  should go in a book. Watch whether a participant finds the two that are off the sheet.
- **Pasting into a table.** With one cell selected, pasted text goes into the table from that cell on: one
  value into the cell, copied cells over those to its right and below, with rows added at the bottom for a
  longer block. It used to land as a loose text, or as a second table, in the middle of the view. A block
  wider than the columns left is still pasted as its own table. Watch whether a participant selects a cell
  before pasting, and what they expect when the text has several lines: each line takes a row.
- **Past the bottom of the page.** A table grown by Tab does not continue onto the next page: the rows below
  the page edge are not in the PDF. Preflight now says so and names the table. Watch whether a participant
  sees the warning before exporting; the count in the status bar is the only sign on the page.
- **From a sheet, by the clipboard.** Cells copied in a spreadsheet and pasted on the page become a table
  (at least two rows and two columns; a sentence with a tab in it stays text). It lands in the middle of the
  view, over whatever is there, with its first row as a header. Only tried with the clipboard format written
  by hand, not with Excel or Google Sheets themselves.
- **From a Word file.** A table in a placed .docx is still text, not a table, but each of its rows is now one
  line with the cells a tab apart (each cell used to be a paragraph of its own). The banner says so.
- **In the EPUB.** In the reflowable EPUB and the HTML a table used to be one paragraph a cell; it is now a
  table with its header, and a table continued over pages is one table again. Not opened in a reading app:
  how a wide table behaves on a narrow screen is not known.
- **The top bar in other languages.** The text size label ran over its number in Italian, and the two style
  menus were cut to the same few words; both are now as wide as their words. The right panel's tabs still
  wrap onto two lines outside English ("Controllo preliminare"): they do not fit 320 px on one line in any
  other language, and what to do about it (an icon for Preflight, as for Comments) is a design choice.

## After the round

List the problems by how many participants hit them. Fix the ones that stopped a task first, then the ones
that slowed several people down. Rerun the same script after the fixes, with new participants.
