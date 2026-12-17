# What's new in Cockpit

Newest first. Each change is listed under New, Improved or Fixed.

## 17 December 2026 (version 0.2.97)

**Improved**
- The cloud space with its add-on turned off says so: its mark is a crossed-out cloud ("syncing with the VPS is off"), and its space menu has "Syncing is paused: turn it on". Its cards stay on the board meanwhile, and Settings > Add-ons keeps its row there to turn it back on (it used to hide behind "Have a server of your own?").
- The keyboard shortcuts are in tabs: Everyday, Cards, Moving around, Tables, Drawing, Tours (and Add-ons when one is on). The list opens on the tab for what you're doing: in a tour, Tours; in a table, Tables; drawing, Drawing; with cards selected, Cards. Each tab fits without scrolling, one line a key; point at one and the line under the list says more. The search looks through every tab and counts what each has. It was one long list that scrolled, its top row repeated below, and it was missing the tour's F.
- During a tour the dock stays, faded until you point at it (it used to vanish), and a stop's file, page or note opens full screen with F or the stop's Open full screen button (two side by side). The tour waits, and when you close full screen it's back at the same stop.
- A tour's laser pointer and pen are now buttons on the tour's panel too, on every tour, lit while they're on. They were only the keys L and D, and only your own tours said so.
- A long chat with the orb offers "Clear the chat" at its end. It starts a new chat; the old one stays in Past chats on the orb's right-click menu.

**Fixed**
- Claude bringing back something removed by a few of its words no longer guesses when more than one removal fits (asked for "Canada offices", it brought back a draft removed the day before). It lists the ones that fit, newest first with when each went, and brings one back once it's named in full.
- An agent picked with Tab in the orb's line stays picked when you click on the board and come back. It went back to the one in Settings; it still does once the message is sent.

## 17 December 2026 (version 0.2.96)

**Improved**
- The orb has a new look: a round, glossy bubble with dark eyes that catch the light, clear on both the dark and the light theme. When it's thinking it squints and looks up. When it needs you it hops, opens its eyes wide and sends out a ripple. When it's not available it goes grey with its eyes shut.
- A group goes as one package. Put on the shelf, tucked away or removed with its cards, it takes along its tour and any card whose arrows lead only into it, even when they sit outside it. They come back with it, and Recently removed lists them as one.
- In Ctrl+K each kind of thing has its own quiet colour, on its icons and a dot by its heading: Recent, Recently removed, Kept, Tables, Notes. Recently removed says "Bring back". A card that went with a removed group is no longer offered in Recent too, where picking it brought back that card alone.

**New**
- The orb looks pleased (^ ^) for a moment after an answer lands, then goes back to resting.

**Fixed**
- Typing to Tell Claude while Claude starts work on the board no longer goes astray. The box used to vanish, and the rest of what you typed fell on the board: Space opened the selected card full screen, and letters went into a selected note. Now the box stays, a sticky Claude makes meanwhile doesn't take the cursor, and Claude is told about the card you had selected when you opened the box.
- Any box that closes under you while you type (a comment thread giving way to Claude's question, say) no longer hands the rest of your typing to the board's keys.

## 16 December 2026 (version 0.2.95)

A big board stays usable: one that froze for half a minute or more after Claude made a lot on it.

**Improved**
- Claude's look at the board no longer freezes the window. On a board of about 130 cards it held the page still for 45 seconds and more, long enough for the browser to offer to close it. The picture now takes a few seconds, and the board keeps answering while it's made.
- Panning and zooming a big board are smoother. Zooming, and the glide to each card Claude adds, restyled every element on the page at each step. Passing the cards-out-of-view chip as you panned did the same.
- Cards added since the board opened no longer slow it down. Each one kept its appear animation, which made the browser draw it apart from the rest; on a board of 130 cards it drew 480 pieces at each step of a pan, now 230.
- The frame round a card Claude is working on glows a few times, then holds still. It used to pulse for as long as Claude worked, and the board was redrawn for it at every frame.

**Fixed**
- You can comment on a card in full screen. Its bar has a comments button with the count, and Comment in its ⋮ menu opens the thread there, ready to type in. It used to close full screen and open the thread on the board, with the box not ready, so what you typed went nowhere.

## 16 December 2026 (version 0.2.94)

**Improved**
- Saving a link or a note for later no longer puts the Later card on your board. "Saved to Later" has Show to bring it, as L and the dock's Later do.

**Fixed**
- A tour stop on cells wider than the table shows rings only the part you can see. The yellow ring ran out past the table, over the board.

## 16 December 2026 (version 0.2.93)

**Fixed**
- On a Mac or Linux, Settings > Updates only offers a version that has a download for your computer. When a release came out without a Mac download, Update put the same version back and offered it again, over and over.

## 16 December 2026 (version 0.2.92)

The orb, from Illona: answers that keep their shape, quick starts, and any corner.

**New**
- Drag the orb to any corner of the window. Let go, and it goes to the nearest corner and stays there, after a reload too. Its conversation and what it says open from there. Right-click it for Move to, to place it without dragging.
- Quick starts under the orb's line: a few one-click starts picked from the board. An empty board offers Plan something, Draw a diagram and Make a table. A selected table offers Chart this, a note Make a checklist, several cards Compare these. A click puts the message in the line, to send with Enter or finish first. Nothing is asked of Claude to pick them.

**Improved**
- The orb's answers keep their shape: in the conversation, a table, a list or code shows formatted. Under each answer, Copy puts it on the clipboard and Put on the board makes it a sticky note. Beside the orb, a table reads as its cells instead of | marks.

**Fixed**
- In a narrow window the orb's conversation had no room to type: it now takes the window's width.
- With the orb in the top right, Always in view sits to its left instead of over it, so the orb can still be clicked and dragged.

## 16 December 2026 (version 0.2.91)

**Improved**
- A group's menu lists your other boards in one "Move to another board" side menu (starred or last used first, and a new board), like a card's menu. It had one line a board and ran off the screen.

**Fixed**
- "Pick a day…" after putting something on the shelf keeps it on the shelf and only sets when it comes back. It used to come back onto the board until you picked a day.

## 16 December 2026 (version 0.2.90)

**Improved**
- Always in view is a small card in the top right now, not a line in the top middle. Long thoughts wrap instead of being cut. After a few seconds it folds to a faint mark in the corner, and resting the pointer on the mark brings it back. Moving the pointer near the top of the board no longer brings it up over your cards.
- All your Always in view thoughts in one list, from the pencil on the card or Settings > Add-ons: click a thought to change it, × to remove it, and add new ones at the bottom.

**Fixed**
- With no thoughts and no tasks, Always in view shows nothing. Its "A thought to keep in view" line looked like a thought you couldn't delete.
- A table cell with more words than it shows scrolls sideways again (Shift+wheel or a touchpad). The board moved instead.

## 16 December 2026 (version 0.2.89)

**Fixed**
- The count on Cockpit's taskbar icon only counts what waits for you: a file or page on one of your boards you haven't opened yet, and what your chats made while Outputs is on. It no longer counts Outputs with that add-on off, or files taken off the board long ago, so it doesn't sit at a number you can't clear.

## 16 December 2026 (version 0.2.88)

Fewer steps, part two: the rest of the list.

**New**
- Ctrl+K finds words inside your notes and kept files, not only their titles, and opens the page at the words.
- Ctrl+K can add what you typed to Today's tasks (Todoist when it's connected, with the date it read).
- Shift+Enter in Ctrl+K reads a file or note full screen without putting a card down.
- Ctrl+D duplicates the selected sticky, table, study card or shape (also "Duplicate" in the card menu). Alt+drag leaves a copy behind.
- Drop any file on the board and Cockpit keeps a copy and shows it. Dropped words make a sticky note where they fall.
- Updates download ahead. When one is ready, "Restart to update" sits in the dock, so updating is one click.
- Files no card has used for 30 days are put away by themselves, with Restore (Settings > Storage turns it off).
- Resting the pointer on a card's comment bubble shows the thread, no click. C on a selected card (not a note, which takes what you type) opens its comments ready to type. When Claude answers, the reply shows beside the card for a few seconds.

**Improved**
- Put on the shelf takes the card away at once. "Pick a day…" in the message sets when it comes back.
- Compare offers the other versions of the same file first and opens on the differences.
- Tables guess what a column holds: numbers line up on the right as written, TRUE and FALSE become boxes to tick.
- After you've read three links from Later or your pins inside Cockpit, a click reads the next one there too, with "Open in the browser" a click away.
- Scrolling to the end of an article from Later asks whether you're done with it.
- @Claude on a card Claude can't see no longer goes nowhere: "Let Claude see it and send".
- A second Cockpit window picks up changes made in the other one.
- The welcome notes tick themselves off as you do each thing and are put away after a day.
- After you've used a dock button three times with the mouse, Cockpit mentions its key once.
- The comment + is easier to reach: it waits while the pointer heads for it, has a bigger landing area, and stays on a selected card.
- Ctrl+K leads with the board you're on: its cards, notes, history and removals come first, the other boards' after. A card closed on another board says which.

## 16 December 2026 (version 0.2.87)

Fewer steps: things Cockpit used to ask or make you do, it now does or remembers.

**New**
- N makes a sticky note where the pointer is, and the view stays put. Pasting plain text on the board makes a sticky with it straight away, with Undo and "Put on Later instead".
- Ctrl+Enter in a sticky note starts the next one beside it, in the same colour.
- A link or picture you add shows a placeholder card where it will land while it's being read.
- Claude sees which cards you have selected and which one is open full screen, so "this card" in your chat means the one you're looking at.
- If Claude Code, Codex or another agent is on your PC and not connected yet, Cockpit offers once to connect it.

**Improved**
- Undo while in Focus ends Focus. Tidy, Line up, switching boards and the like step out of Focus first instead of telling you to.
- A new board opens with its name ready to type.
- Ctrl+K then Enter takes you back to what you had open before: Recent leaves out the card you're on and includes what you read full screen.
- A page, file or note you were partway through opens where you left off, with "Start from the top". Full screen stays open after a reload.
- Cards open faster: a file is read ahead while you hover over it in Later or move to it in Ctrl+K.
- When Claude rewrites a note, a table or a page, the change happens at once with Undo, instead of asking you to Allow it first.
- A request from Claude that nobody allowed in time waits in Questions with Do it and Don't, instead of being lost. "Go ahead" for a chat now lasts 8 hours and survives a reload.
- After an update, a quiet "Updated to Cockpit …" with What's new, once.
- While Cockpit is still starting, the window waits for it instead of showing an error. A brief network hiccup when reading is tried again.
- Cockpit keeps Claude Code's board hooks current by itself each time it starts.

## 15 December 2026 (version 0.2.86)

**New**
- Recently removed: whatever you take off the board waits there for 30 days, after a reload too. Press Ctrl+K and click it to put it back as it was: a group with its cards in their places and the arrows between them. If its spot has been taken since, it goes beside what's there now. Claude can bring back something it could see by its name.
- A group you put away (tucked or on the shelf) says where you left off when it comes back: when you put it away, and the card you were last on, with Go there.
- Presenting your own tour: H hides the words, L turns on a laser dot, and D a pen whose ink fades after a few seconds.

**Fixed**
- A dash in a PDF that came back as a "�" when Claude read the PDF is put back as a dash. The same goes for an apostrophe or quote that came back that way.

## 15 December 2026 (version 0.2.85)

**New**
- Cockpit now says it's in beta (in Settings, the README and the website): it works day to day, and it's still changing fast.

**Improved**
- Moving round a busy board with the mouse wheel no longer stops at every card. A scroll that starts on the board carries on over cards and pages until you stop. A card's own text still scrolls when you start scrolling on it, and a card with nothing to scroll moves the board.
- The walk-through's panel is smaller and sits in the margin beside the passage, level with it, instead of over the text at the bottom. It stays in the same place at every step. With no margin (a narrow window) it goes to the bottom centre.
- Side by side and full screen scroll more smoothly. The orb's slow idle swirl redrew the screen every frame, and under full screen's frosted glass that meant redrawing the whole blur. It now changes a few times a second at rest and stops while full screen is open.

**Fixed**
- What you type in a page full screen now shows on its card when you close full screen, and the other way round.

## 14 December 2026 (version 0.2.84)

**Improved**
- The pill at the top right shows only the chats working on the board you're looking at. Tell Claude and Stop listening reach only those chats, so a chat on another board isn't told or stopped.
- A Claude Code chat shows as working only once it uses the board. A chat busy with something else no longer shows up.

**Fixed**
- A chat stopped with Esc, or closed mid-answer, no longer shows as working for a quarter of an hour. It goes within seconds.

## 14 December 2026 (version 0.2.83)

**Improved**
- Only your own account can use Cockpit. Before, another person signed in to the same computer could reach your board through Cockpit's local server. Now Claude's tools carry a key that only your account can read. A Cockpit window gets the key by itself the first time it opens, after Cockpit checks that the window is running under your account. Nothing changes for you.
- A secret in Snippets whose time runs out is now written over before it's deleted, the same as one you delete yourself.

## 14 December 2026 (version 0.2.82)

**Improved**
- Diagrams and groups now go to a chat's own board too while you read another. A diagram lands in open space there, and a group is laid out round its cards there, ready when you open that board. Your view stays put.

## 14 December 2026 (version 0.2.81)

**Fixed**
- Agents that don't name their chat (scripts, other tools) no longer share one board between them: only a Claude Code chat keeps to its own board.

## 14 December 2026 (version 0.2.80)

**Improved**
- You can read one board while a Claude Code chat works on another. The chat's new cards go to the board it is working on, not the one you have open, and your view stays put. The chat is told where they went, and can still name a board to put one elsewhere.

**Fixed**
- On a board with more than 100 cards, Claude is told again which board and group each new card went to.

## 14 December 2026 (version 0.2.79)

**New**
- Step through a board part by part. Page Down and Page Up go to the next or previous part and zoom to fit it, with a bar at the bottom: the arrows, the list of parts, and × to close. Press a part's number to jump to it (5 again goes from 5a to 5b). Esc takes you back to where you were. On a numbered board the parts follow the numbers, and a numbered heading brings the groups under it; a board without numbers goes group by group.
- The map (M) names only the board's parts, number first, so the names no longer pile up. The part you're on is marked, Step through opens the bar, and a click on the map goes to the part.
- The pill at the top right says when a Claude Code chat is working, and when it's done.

**Improved**
- Keep in view shows for a while when you open Cockpit, then fades. It comes back when you move the pointer near the top, or come back after a break, and it no longer sits on a dark box.
- The Questions panel closes by itself a moment after you answer the last question.
- The eye that hides a card's contents always shows on sticky notes and tables.
- Back from the shelf sits beside the group's title instead of over it.
- When Claude's change leaves cards on top of each other inside a group, the group is laid out again straight away.
- A group Claude empties is taken off. A group you made stays, and Claude is told it's empty.
- Claude builds each numbered part of a board as one group, so stepping through goes part by part.

**Fixed**
- A question from Claude no longer pops up during a tour. It waits, the tab counts it, and it comes out when the tour ends.
- A tour stop that opens a document's walk-through now does so after Cockpit restarts too.
- A tour no longer stalls on a stop when the voice stops without finishing.

## 14 December 2026 (version 0.2.78)

**New**
- What you say or answer on the board now reaches a Claude Code chat even when it isn't listening. It comes with your next prompt, or before the chat ends the turn it is on. A chat that leaves you a question with nobody listening is asked to start listening. Turn it on with Connect in Settings > Agents (Board messages).
- A tour Claude makes now waits for you. You see Start the tour? with Start and Not now, and nothing moves or speaks until you press Start.
- A tour stop can open a document's walk-through. The tour goes on to its next stop when the walk-through ends.
- Claude can put what it makes on another board without taking you there, when the work plainly belongs to that board's topic. It tells you where it went.

**Improved**
- The walk-through bar stays in one place at the bottom of the screen and takes the same keys as a tour. Use the arrow keys, Space, Page Up and Page Down, Home and End, or type a number and press Enter.
- Tours and walk-throughs move without animation when your computer is set to reduce motion.
- Claude explains a new topic more like a teacher. It asks your level once, starts with a short numbered document, and offers the next step.
- Plainer placeholders and empty states. A caption box says Add a caption, a comment box says Write a comment, an empty group says Empty. Drag cards here, and an untitled journal page shows its day.
- Claude Code reads less to work on the board. The board tools fit in what Claude Code shows of them, and a look at the board is about half as long as before.

**Fixed**
- Highlights work on a card a chat has just shown.
- Cards no longer land on top of each other when Claude pins a caption, puts a group round a diagram or tidies.
- Quiz cards keep their explanations, and one message lists every card that needs fixing.
- Jot says where the text went, a journal page or the journal's card.
- Finding a card by name works with the words in any order.
- Bring back says so when nothing was put away.
- The orb no longer turns grey while Cockpit is running.

## 13 December 2026 (version 0.2.77)

**Improved**
- Plainer words in messages, settings and errors: a message that joined two sentences with a colon now says them one after the other (Copied. Paste it into Excel), and quotes are plain straight ones.

**Fixed**
- With a card clicked and a panel open over the board (Questions, the chat), Esc closes the panel only; it no longer also lets go of the card and loses your place (seen in Safari).

## 13 December 2026 (version 0.2.76)

**Fixed**
- With a sticky note selected, Enter on a button you moved to with Tab (a tour's Play, say) now presses the button instead of putting the cursor in the note or opening the chat.
- Focus comes back to the board when a panel that slides out closes, instead of being lost.
- Updating on Windows is dependable. On battery, Windows used to hold the installer back until the charger went in, and pressing Try again meanwhile broke the update for good. Now it starts on battery too, and Try again clears the earlier try first. A download that drops or stalls carries on from where it stopped. A file still in use no longer makes the install hang. If an update stops, Cockpit opens again on the version you had and says why (the file in use, the download that kept dropping, or Windows not starting the installer), and so does Setup.exe.

## 12 December 2026 (version 0.2.75)

**New**
- Make your own tour and present it: select cards and press Tour on the bar that appears, or pick Make a tour of this board in the board menu or Ctrl+K. Its stops are in reading order (a group or a diagram is one stop); put them in order, take some out and add words if you like, then Present. You go on with Next, Space or the arrow keys. Nothing plays or moves on by itself.
- Captions can have a colour: Settings > Board > Captions. Auto is white on a dark board and black on a light one; yellow, green, pink and blue are there too.
- Settings > Board now has whether Claude's tours speak and how fast.
- Ctrl+A selects every card on the board.
- Presenting a tour takes the keys a presentation clicker sends: Down, Space and Page Down go on; Up, Page Up and Backspace go back; End goes to the last stop. Type a stop's number and press Enter to jump to it. B blanks the screen black and W white; any key brings it back.
- Remove a board with its cards: the board list > Remove this board now asks what happens to its cards. Move its cards to Main keeps them, as before; Remove its cards too takes them off with the board (their files stay in your notes folder). Undo in the message brings the board and its cards back.

**Improved**
- Everything that opens over the board now follows one set of rules. Esc closes only what is on top, one thing per press. The keys go to what is on top, so a board key never acts behind a dialog, full screen or a tour. Closing something puts the cursor back where it was. Under full screen the board can't be clicked or tabbed into. Claude's questions no longer come out over full screen, a dialog or a menu: the tab shows the count, and the panel comes out when they close.
- Comments: Ask Claude is now a Send to Claude switch beside the box. On, what you send goes to Claude without @Claude in your words, and it shows as to Claude. Typing @Claude still works.
- When Claude asks you something while a comment thread is open, the thread closes and the question comes out to be answered.
- A diagram Claude drew is tucked away as one group with one tab, whichever piece is tucked, and comes back whole.
- Claude can mark rows and values in a CSV file, as in a document.
- In a tour, a card's walk-through in full screen pauses the tour and hides its panel until you close it, so the two no longer sit on top of each other. Messages and the Questions panel sit beside the tour panel instead of under it, and the board's single-letter keys wait until the tour ends.
- If a stop's card is put away while the stop is shown, the tour says so straight away.
- Tables are on by default.
- Typing the start of a command in Ctrl+K (make a tour, settings) puts the command first, above New sticky note.
- The notice about usage counts no longer stops single-letter shortcuts and tips while it shows.

**Fixed**
- Undo after removing a board brought its cards back but not the board itself.
- The Questions panel opened by itself when Cockpit started if a question was waiting.

## 12 December 2026 (version 0.2.74)

**New**
- Always in view, an add-on (Settings > Add-ons, off until you turn it on): one quiet line at the top of every board, just under the tucked tabs, that goes round the thoughts you want to keep seeing and your open tasks, one at a time. Done on a task ticks it off. The pencil on the line changes your thoughts, or right-click a sticky note: Keep in view. It holds still while you point at it, type or drag, steps aside in Focus, full screen and a tour, and the eye hides it for an hour.

## 11 December 2026 (version 0.2.73)

**New**
- Study cards can ask you to type the answer. An answer that matches is marked right; otherwise you see yours beside the right one and say whether you had it. Claude uses these for open questions in a quiz, and sees what you wrote. In Edit cards, tick Type the answer on a card without choices.

**Improved**
- When you ask Claude to change a draft from the board, it changes it straight away (you keep or undo the change on the card) instead of asking first. From the board, Claude no longer comments on a card before it acts or asks: its plan goes in the Do it / Don't question.
- Asked to tidy away many cards, Claude puts them in a group and tucks the group, instead of tucking each card on its own.
- Tuck away is back in a sticky note's menu itself, not under More.
- Moving a card to another board no longer lists every board. Star the boards you use (the star beside each in the board list): those are offered in the card's menu. With none starred, the 2 boards you were on last are. The rest, and a new board, are under Move to another board.

**Fixed**
- The orb could turn grey for a while though you were signed in: when your PC was busy, or when a chat failed with an error that only sounded like a sign-in problem (a connector asking for its own sign-in). It now stays in colour unless Claude's own check says you're signed out.

## 11 December 2026 (version 0.2.72)

**Fixed**
- On a board with many cards, Claude could change a caption you wrote on one of the newest cards without asking you first, and asked you about changing cards it had made itself. It now always knows who wrote what.
- With 20 boards (the most there can be), Claude asked for a new board was told it had one, put its work on the board you were on, and shared that board with agents. It's now told there's no room, and nothing is shared.

## 11 December 2026 (version 0.2.71)

**New**
- Cards can have a caption: a few lines for whoever looks at the board, saying what the card is and how to read it (where a chart's numbers come from, what to look at first in a table). Its first line peeks out on a tab above the card, and a click opens the rest; pin it to keep it open, for a walk-through or a shared screen. A pinned caption is part of its card on the board. Tidy, Line up and putting cards side by side leave room for it, and its group grows to hold it. Add one from the card's menu (Add a caption), or ask Claude to write one. Claude asks before it changes a caption you wrote.

**Fixed**
- Table formulas with fixed cells, as Excel writes them (=B2/SUM($B$2:$B$7)), work instead of showing #SYNTAX.

## 11 December 2026 (version 0.2.70)

**New**
- Claude can give you a guided tour of your board. Ask it to show you around and it makes one. The board moves to each card in turn, dims the rest and rings what Claude is pointing at (a line in a note or PDF, cells in a table, a bar in a chart, part of a picture), while Claude's words are shown and read aloud. Go on with Next or the arrow keys, pause with P, and press Ask Claude to ask about the card you're on. The tour stays on the board as a card, so you can play it again or start from any stop. The voice is one on your computer; you can pick another, change the speed, or turn the voice off and just read.

**Fixed**
- A video's card takes the video's shape, and an audio card is just as tall as its player, instead of a big empty card.
- After pressing Ask Claude in a comment, a letter typed straight away could land before @Claude instead of after it.

## 10 December 2026 (version 0.2.69)

**Improved**
- Claude can walk you through a PDF too: once it marks one, the PDF is drawn by Cockpit itself so its passages light up, with notes, full screen, as in a Word file. A PDF with nothing marked keeps the usual viewer. Claude can also read a PDF's words from its card, page by page.
- Asking Claude in a comment is easier: type @ and Cockpit offers @Claude (Enter puts it in), or press Ask Claude under the box. The box says when Claude will get the comment.

## 10 December 2026 (version 0.2.68)

**Improved**
- Walk-through: when Claude takes you through a file, it opens full screen, with Claude's note beside each passage. Go on with Next, the arrow keys or Space, or click any highlight to jump to it; Done or Esc takes you back to the board. A card with marks has a Walk through button that starts it again.
- Claude can mark and walk you through more kinds of cards: code and text files, diffs, and notes (sticky notes too), not only Word files, articles and Markdown.
- Asked to take you through a document, Claude now marks it on that card instead of making a new page or diagram about it.
- On a draft email or message, the To and Subject labels sit in one neat column, without the wide gap after To.

**Fixed**
- A comment naming Claude on a card that a chat on the board made didn't reach that chat once its turn had ended. It now starts that chat again.
- Claude still couldn't always name a sticky note it had just written in the same message, when Cockpit was slow to list the new note (0.2.66's fix didn't take).
- The chip at the edge that counts cards out of view could sit on a card and take its clicks. It now moves along the edge to a free spot, and if the whole edge is covered it fades and lets clicks through.

## 10 December 2026 (version 0.2.67)

**New**
- Cards out of view are easy to find. A small chip at the edge of the board says how many are past it, and a click glides there. When nothing is in view but the board has cards, a box in the middle says where they are, with Go there.

**Improved**
- Sticky notes show their Markdown: a table, headings, lists and code show formatted on the board, as Read shows other notes. Click to write, and it's formatted again once you click away. Sticky notes of plain lines look as before.
- A table copied from the terminal (drawn with ┌─┬─┐ lines, as Claude Code and psql draw them) becomes a real table when you paste it into a note or onto the board.

**Fixed**
- Claude's Tidy moved your private cards too, ones it can't see: after it then took its own cards away, a sticky note of yours could be left far out of view. It now moves only the cards it can see.
- When Claude made a new board while Cockpit was minimised, what it then put there could land far out of view, so the board looked empty until Bring together.
- Claude's table failed when it sent the table's rows in a form Cockpit didn't take; it now does.

## 10 December 2026 (version 0.2.66)

**Fixed**
- Claude couldn't name a sticky note it had just written until its next message (meant to be fixed in 0.2.65).

## 10 December 2026 (version 0.2.65)

**New**
- Drafts you write with Claude: an email or a Slack or Teams message Claude writes for you goes on the board as a draft card (To, Subject, Body), not in the chat. You both edit the same draft: Claude reads your edits before it changes anything, changes it in place (no second version), and marks what it changed until you press Keep or Undo, or type over it. Check it asks the chat that wrote it to look again, with a word on what to look at if you like. Copy, or Open in mail to send it from your mail app. New email draft is in Ctrl+K, and a draft caught in Outputs can be opened as a draft card.
- Claude can look at your board. It gets a picture of what you see, or of the cards or group it names, to check how what it made looks or to answer about what's on your screen. Only cards it may see are in the picture; the rest are left out. It looks only when it needs to, and you see "Claude took a look at the board".
- Install updates from Settings > Updates on a Mac or Linux too, with one click, as on Windows. No more pasting a line in Terminal.
- Download buttons for Windows, Mac and Linux at the top of Cockpit's GitHub page.
- Tidy up is on the dock, beside Bring cards together. It was only in the right-click menu.
- Drag a card out of the "more" list of tucked cards onto the board, as you can a tab.

**Improved**
- Simpler words and fewer switches:
  - Spaces are now called boards, and sections are called groups.
  - A card or board has one switch, "Let agents see this", in place of Share with agents and Private from agents.
  - Settings says Agents instead of Claude.
  - Extras are now Add-ons, and Cloud space stays hidden unless you have a server of your own.
- Outputs is off unless you turn it on, in Settings > Add-ons. Few people used it.
- Settings > Agents lists only the agents on your computer. Chat settings show who answers; the model, folder and your own tools are under More.
- Claude Code's fence round Cockpit's files is set up by Connect; its switch is gone from Settings.
- Notes: choose your notes folder with a folder picker. Settings calls them plain text files, which they are.
- Connecting Todoist has three short steps, and says it's optional.
- Quick access, Later, Snippets and Outputs on the dock each say what they're for when you point at them.
- A tip says once that a right-click shows what you can do with a card or the board.
- An error you can't act on says "Something went wrong" in plain words. What the server said is behind Details, and Copy for Claude is still there.
- Claude draws how something is built or flows as a diagram on the board, not as a page or a mermaid chart.
- Claude redraws a diagram it made in place, without asking you to Allow, and takes off a group it made (with only its own cards in it) without asking either.
- Arrows between the layers of a diagram cross less.
- A new group Claude makes no longer lands on your other cards.

**Fixed**
- After one of Claude's changes to a card failed, its next step on that card (even a read) was reported as the same failure.
- Claude saw only part of what it can do on the board: its tools' instructions were too long for Claude Code, which cut them off. They are shorter now, with the details Claude asks for when it needs them.
- Claude couldn't find a card it had just named with a ":" in its title, or a sticky note it had just written, until its next message.
- Claude's board search failed when it asked with the wrong word for the search text.

## 9 December 2026 (version 0.2.64)

**New**
- Drag a tucked tab from the top of the board onto the board and the card comes out where you let it go. A click still brings it back as before.

**Improved**
- A card back from the shelf on its day comes onto the board where you're looking, tagged "Back from the shelf" until you touch it, instead of waiting unseen among the tucked tabs. One in another space comes out when you go there.

**Fixed**
- A card brought back from the tray no longer sends the view away: if its old spot is out of sight or covered, it comes to a free spot where you're looking, and the cards you were looking at stay put.

## 8 December 2026 (version 0.2.63)

**New**
- Claude can change a page it made in place: the same card, where you put it, with its comments and what you typed, instead of a second copy.
- Claude can remove a space once it's empty, so "clean up and remove the space" is done in one go.
- Recent, at the top of Ctrl+K: the cards you opened or closed lately. A click goes to a card (in whichever space it's in) or puts a closed one back.

**Improved**
- Trackers are an extra now, off unless you turn them on in Settings > Extras (their list moved there from Claude > Advanced), so Ctrl+K stays short.
- Pages Claude writes share one clean look (headings, tables, boxes, buttons) and come out faster.
- Diagrams keep the note under each block's name, and Claude's diagrams go right the first time more often.
- A new table or page lands clear of what's on the board, and Bring together no longer stacks cards when Claude switches space first.
- When Claude keeps listening to the board, each later message is a line, not the same instructions again.

**Fixed**
- Claude was told the cards of the space it left were gone when it switched spaces.
- The orb went grey, as if Claude were signed out, when the PC was short of memory: checking the sign-in took longer than Cockpit waited. A check that doesn't answer now keeps the last answer.
- Claude made a new space for almost everything, even when you said which space to use. It now puts things in the space you're looking at or the one you name, makes a new space only when you ask, and never waits to ask where: if unsure, it puts it where you are and asks on the board.

## 7 December 2026 (version 0.2.62)

**New**
- Claude can circle cells in a table, or bars, points and slices in a chart, to show you where to look while it explains, with a few words beside the circle.
- Circle part of a table or a chart yourself and ask about it: Claude is told which cells or bars you circled and what they hold.

**Improved**
- Drawings on a card show over it instead of behind it.
- The answer beside the orb is easy to read over cards.
- An error in the Cockpit window is written to Cockpit's log on your PC, so it can be looked into.

**Fixed**
- In a table walk-through, the Back and Next buttons are no longer under the Focus bar.
- In Focus, the circles on cards folded aside no longer float where those cards were.
- A small circle round one row of a table no longer counts as circling the whole table.

## 5 December 2026 (version 0.2.61)

**Fixed**
- The orb works in the space you're in. Asked to clean up, its Claude could take cards from another space you weren't looking at; now it sees and changes only the space shown, and switches the board in plain sight when you ask for work in another space.
- When an agent asks to remove or rewrite a card in a space you aren't looking at, the Allow says which space.
- The orb's answer shows in full beside it, from its first words, instead of only its last few lines.
- A table or note Claude places next to a card keeps clear of a layered diagram's sections.

## 5 December 2026 (version 0.2.60)

**Fixed**
- A diagram Claude draws in layers stays whole: a table or note added after it no longer lands inside one of its layers, and Bring together moves the diagram as one piece instead of leaving its boxes behind.

## 5 December 2026 (version 0.2.59)

**New**
- Totals by a column, straight from your rows: right-click a cell in a column whose values repeat (a team, a category, a month) and pick Chart totals by Team. You get a bar per team with each number column added up, with no summary table to build first. From the chart's menu, switch to averages or a count of the rows. Claude can make one too.
- Chart this on a CSV or Excel file card: its rows go into a table beside it and a chart opens at once: totals by the first column whose values repeat (Region, Team), or a line when the first column is dates.
- Paste cells copied from Excel or Google Sheets onto the board and they become a table, where your mouse is.
- Select a few cells in a table and their sum, average, min, max and count show under it, as in Excel.
- Copy a chart as a picture (from its menu), ready to paste into Slack, a slide or an email.
- Copy a section as a picture: the section, its cards and the arrows between them, as they look on the board.
- Show the numbers on a chart's bars or points, from its menu.
- Duplicate a space from the space menu: its stickies, tables, study decks and charts are copied (change the copy, the first stays as it was), with its sections, shapes, arrows and drawings in the same places.
- An empty space offers a few starters, one click each: a weekly plan, a budget with its chart, a project kickoff, a study plan with flashcards.

**Improved**
- Drag an arrow from a card onto empty board and you get a shape there, ready to type in, instead of a sticky note. From a shape, the new one is just like it: the same kind, fill and size.
- A shape you draw starts as an outline only; fill it when you want to (right-click, pick a colour).
- A shape's words are centred while you type them, not only once you click away.
- Charts can be made any size: drag a corner and the chart fills the card.
- Charts show money and dates as their columns do: €2,050.00 in the tooltip, € on the axis, 29 Nov under the bars. The axis stops nearer the biggest value, and long labels are cut only when they must be.

## 5 December 2026 (version 0.2.58)

**New**
- Make a shape yourself: in Draw (B), the Box tool now makes a shape you type in, the same kind Claude makes. Fill it (right-click, pick a colour), make words **bold**, drag an arrow from its side to another card. A box drawn over or round cards still marks them (and offers a section); hold Shift for just an outline.
- A box you drew earlier with words written in it becomes one shape: right-click its edge, Make it a shape. The words go inside, centred.

**Improved**
- A shape's words are never cut off: when they need more room, the shape grows to hold them, and it can't be made shorter than they are.

**Fixed**
- Double-clicking a shape to change its words no longer closes the box again straight away.
- Your board is always saved. A save that gets no answer is tried again after 15 seconds, and a change still waiting when you close the window goes too. Before, one stuck save could quietly stop every save after it.

## 5 December 2026 (version 0.2.57)

**New**
- Every page Claude makes for you to fill in has a Send button. Press it when you're done and what you put in goes back to the very chat that made the page: a Cockpit chat starts its next step on it, a listening chat hears it at once, and any other gets it with its next look at the board (the page tells you how to let it know). Claude reads your answers with the questions they sit under.
- Answers go together: while Claude still has questions open for you, your answers wait and go to it as one message when you answer the last, instead of waking it once per answer. Send now on the Questions card sends what you've answered so far.

**Improved**
- What you do on the board gets its reply on the board: a follow-up comes as a question on the Questions card or a comment on the card, not in the chat. Changes beyond the board (files, commands) are still asked in the chat.
- Settings > Activity reads plainly: "Claude added rows to Cockpit roadmap" instead of "did: addRows on Cockpit roadmap", your answers and the questions they answer on their own lines, who got them, and a step that didn't go through in red with the reason.

**Fixed**
- The orb gets its colour back within seconds of signing Claude in again, instead of staying grey.

## 4 December 2026 (version 0.2.56)

**New**
- Claude's diagrams come out laid out: for a flow, a cycle, an org chart, a roadmap (Now / Next / Later) or an architecture in layers, Claude says what the parts are and how they join, and Cockpit sizes every block to its words and places it, evenly spaced, nothing overlapping, arrows running short and straight. No more cut-off words or boxes on top of each other.

**Improved**
- Ask Claude how something fits together (an app, a team, a plan) and it draws it on your board, instead of text art in the chat. A roadmap comes as columns, not a table.
- Tidy and Bring together keep a diagram whole: its blocks move as one piece instead of being packed apart.
- A second diagram Claude draws goes under the first, so they read top to bottom.
- A block that says "2. Triage" shows 2, not 1.

**Fixed**
- Your answer to a question Claude left on the board reaches Claude in its next step, even when that chat wasn't listening, and the Questions card says Claude has it.

## 4 December 2026 (version 0.2.55)

**New**
- Flashcards and quizzes on one card: flip a card, press Got it or Missed it, or pick from choices, and see how you're doing. Ask Claude for flashcards from your notes and it makes a study card; it can read which ones you missed and help with those. You can start one yourself from Ctrl+K (New flashcards).
- Let a chat go ahead: when Claude asks before changing something, "Go ahead in this chat" (or "Don't ask again" by the orb) lets that chat carry on without asking. Each change it then makes says so, with Undo and Ask again beside it. Sharing a space with Claude is always asked. This replaces "Allow for a minute".
- Each space keeps its own chats: a chat stays with the space it started in, switching space shows that space's chat, and Past chats lists this space's first, then the others with their space's name.
- Settings > Storage: pages, pasted pictures, drawings and outputs that no card uses any more, with their size, and one press to archive them to a folder you can open (and empty when you like). Nothing is deleted, nothing from the last day is touched, and saved links no card shows are only archived when you ask for them too.

**Improved**
- Claude no longer asks before changing or removing cards it made itself.

**Fixed**
- Claude reading a Word, Excel or PowerPoint file it has just shown you gets its text, instead of "still being read" until it gives up.
- Pictures in a page Claude shows you (a mock beside a screenshot, say) show, instead of broken-picture icons, when they sit in the page's own folder.
- Claude filling in a page's boxes no longer puts back what was in another box a moment before.
- The map keeps a section's name at the top inside the map, instead of cut off.

## 3 December 2026 (version 0.2.54)

**New**
- Select several cards (drag a box round them, or Shift+click) and a bar comes up with what to do with them together: Side by side, Line up (in a row where they are, and it stays), Group (a section round them) and Fold. No right-click or shortcut to know, and no dragging cards about one by one. Line up is in Ctrl+K too, and Claude can do it.
- Tips, a few to start with: now and then a short one in the top right that fits what's on your board, each shown once, never more than three a day. Turn off tips is on every tip, and in Settings > Board.
- Claude asks before it's stuck: when you ask for something on cards it can't see (nothing in the space is shared with it yet), it asks "Share this space with Claude?" with a Share button, instead of telling you where to click. Nothing is shared until you press Share, and "Allow for a minute" never shares anything.
- Claude can give Cockpit a check-up when you're stuck: what's on and off, where cards out of sight are and why (tucked, on the shelf, in a folded section), any recent errors, and whether an update is waiting. Then it fixes what it finds.
- Claude can mark what matters in a long document: in a Word file, a saved article or a markdown card, it lights up the passages you should read (the terms that bite, the dates, the money), each with a short note, and walks you through them one at a time with Next and Back. The bar under the document starts the walk again whenever you want; Claude takes the marks off when you're done.
- The map (M) names each section, and a click on a section or card in it takes you there. G (go to a card by name) is shown on the map too.
- What's new opens a window of every version, the newest at the top, each with its New, Improved and Fixed, and older ones coming in as you scroll. When an update is waiting, what it brings is at the top before you install it, with Install beside it. Before, it opened the GitHub release page, which only pointed back to this file.

**Improved**
- Fewer sticky notes from Claude: headings and labels are now plain words on the board, steps and parts are shapes joined by labelled arrows, lists are tables, and sticky notes are kept for notes, three or four to a space at most. Claude also knows a video or sound file plays in its card.
- Claude has one place in Settings: Claude Code and Agents were two tabs, now one called Claude. Connecting it, what it can see and the chat come first; other agents and the finer settings are folded away underneath.
- Anonymous usage counts are now on unless you turn them off, and they include how often something fails (a count only, never the error's text), so problems can be found and fixed sooner. A notice says so once, with Turn off beside it, and nothing is sent until you've answered it. Settings > Privacy shows exactly what's sent. If you said no before, it stays off.
- Claude's board tools are on a newer UI SDK: a change that doesn't take now tells Claude why instead of reporting "done", a badly formed request is turned back before anything changes, and Stop in the chat also ends a change Claude was still waiting on.
- Cockpit tidies up after itself: once an update is installed, its download (a whole copy of the app, hundreds of megabytes each time) is removed, and its logs are kept to a size. Your notes, pages, tables and files are never touched.
- Claude uses your board without being told to: a plan, numbers to understand or present, revision notes, flashcards or a quiz, research links, a report or a screenshot to point at now go on the board as well as into the chat, even when you don't mention it. Before, it mostly did so only when asked (found by trying twelve everyday requests with a fresh Claude). It also lays them out better: a space per topic, sections in reading order, short sticky notes, the takeaway before the numbers, and quizzes that don't give the answer away.
- Claude can read the Word, Excel and PowerPoint files on your board, and web articles you saved, in full: before, it saw only the file's name and often gave up on a contract it couldn't open.
- When Claude has finished, the board moves so you see all it made, instead of half a table off the edge (not if you moved the board yourself meanwhile). Showing a whole space keeps cards clear of the space's name, the dock and the zoom.
- Sticky notes show **bold**, *italic*, `code`, headings and bullets as they read, instead of the marks: notes Claude writes come out clean.
- The cards a chat message is about show as chips under the line, one per card, each with × to leave it out. The keys under an empty line are plain: Enter send, Shift+Enter new line, Tab ask the next agent, Esc close. Tab goes round every agent that's set up and signed in, not just between two, and Shift+Tab goes back.

**Fixed**
- The board asks for its cards as soon as the window opens again (the browser's own safety rule had been blocking that early start, so every window waited a little longer).
- Claude can show a space you name even when nothing in it is shared with it yet (it was told there was no such space), and then asks to see it if it needs to.
- A web link Claude added that couldn't be read now says so to Claude, which tells you or takes the card off, instead of leaving a broken card behind.
- Claude no longer counts the welcome notes of a new board as your cards it can't see.
- A request from Claude that comes just as the window reloads waits a moment for the board, instead of finding nothing on it.
- A Word or Excel card shows its name while it opens, instead of "Loading…".
- In the chat line, a click on its words no longer drops you out of typing, and Tab switches the agent even when the text box has lost focus, instead of jumping from card to card on the board behind it.
- A link to something Claude showed you (#/shown/…) opens that card in full screen, instead of just the board.
- A file Claude shows you stays visible to Claude: before, its card wasn't shared with it, so once Claude added a table next to it, Claude lost sight of the file and said it was gone.
- Claude reading a Word or PDF card no longer gets "still being read" over and over: each card's text is read once and kept, instead of all of them again whenever anything was shown.
- A sticky note Claude writes shows as it reads, instead of opening for typing with its ** marks showing.
- A comparison table's blank top-left heading stays blank, instead of showing "Column 1".
- Ctrl+scroll, a pinch, or Ctrl + / Ctrl − over a page card zooms the board, as everywhere else, instead of the whole window (which Edge then remembered, pushing the tray and Claude's pill off screen). If the window is zoomed anyway, Cockpit says so, and Ctrl+0 puts it back to 100%.
- Z zooms to the card you have selected now, even after you picked another card or moved the board since the last Z (before, that Z went back first, and a second Z was needed). Z goes back only when nothing changed since it zoomed in.
- The map (M) says it can be dragged, with a hand over it, and has a × to close it; Esc closes it too, so a map opened by mistake is never stuck there.
- In Focus, sections are out of sight instead of faded frames round empty space; Bring back shows them again as they were.
- Pages Claude makes are less likely to come up blank: it is told how its page scripts can break (a name like `top` at the top level, an unescaped quote).
- A screenshot pasted while you're in a page card, or in a text box on the board, goes on the board as a picture card beside it, instead of nothing happening (you had to paste it into the chat).
- Claude can fill in the boxes and ticks of a page it made, in place: the page works itself out again at once. Before, it made a second copy of the page with the new values.
- When you're working on the board, Claude asks its questions there (on a card, with buttons) instead of only in the chat you aren't looking at.
- Clear all in Claude outputs says "Clearing…" and empties the list at once, instead of looking as if nothing happened until you clicked again. Cleared chats are archived, not deleted, and chats untouched for 30 days are archived by themselves, so the list loads faster and is checked less often.
- Claude no longer stops seeing new cards after the computer's clock is set back (a time sync, or a change by hand). Before, it kept seeing the board as it was until the clock caught up again.

## 2 December 2026 (version 0.2.52)

**New**
- Bring cards together: one button on the dock (next to Show everything) packs everything in the space close together, each section as one piece with its cards, and shows it all on the screen. Undo puts everything back. Claude can do it too.
- Claude can switch on what it needs: asked for a table or a journal entry while that extra is off, it turns it on and says so, instead of sending you to Settings. It can also turn on the Dictionary when you ask.
- An error Cockpit can't fix by itself now comes with Copy for Claude: it copies the error and where Cockpit's log is, ready to paste to your Claude, which can fix it with you.

**Improved**
- On/off switches in Settings show On in green, so which way each is set is plain at a glance.
- When the chat's Claude Code isn't signed in (a "401" or "OAuth" error), Cockpit says what to do: Claude Code signs in on its own, apart from the Claude app, so open PowerShell or Terminal, type claude, then /login.

**Fixed**
- Opening a Word or Excel file (or any file) full screen shows what its card already shows straight away, instead of a blank screen while it was read again. If it's slow, it says so, and if it fails it says why, with Try again.
- The window's name is always just "Cockpit": no more "(1) Cockpit". The count of unseen things stays on the taskbar icon.
- Claude saying Cockpit wasn't open while it was: the window now hears from the server every 20 seconds and reconnects by itself after sleep or a network change, and a call that comes while it reconnects waits a few seconds for it.

## 2 December 2026 (version 0.2.51)

**New**
- Favourites: star an article or file you liked (the star on its bar, full screen, or in its row's menu on Later). The Later card's star tab lists them, whether or not they're still on the list.
- Find in what you're reading: Ctrl+F (⌘F on a Mac) full screen finds in the article or file itself, not the whole window. Every match is lit, Enter and Shift+Enter step through them, and Esc closes the find, leaving the page open.

## 1 December 2026 (version 0.2.50)

**Improved**
- Cockpit opens much faster: the board is ready in a fraction of the time, with about half the requests and half the code to load. Settings, the reader, search, Pinned, the chat orb and the picture editor load just after the board is up, ready before you open them.
- A note shows its text at once and brings up the editor when you click into it or type on it, so a board full of notes opens quickly.
- Pages, PDFs and slides on the board load as they come near the screen, and pictures as they're scrolled to.
- Smoother on a big board: a message, a refresh or a note changing elsewhere no longer redraws every card, and panning and dragging no longer get slower as the board grows.
- The server no longer stalls: checking which agents are installed, listing many notes and reading an article no longer hold up everything else.

**Fixed**
- On Windows, merely opening notes made Cockpit think they had changed, so the board read them all again, several times over, each time it opened.
- An agent working on the board while Cockpit's window was covered could wait seconds on each step.

## 1 December 2026 (version 0.2.48)

**Improved**
- Two Cockpit windows (or a page left open from before) no longer save over each other: each save says which version it started from, and a window that's behind merges its own changes into the newer board, card by card, and says "both kept". A change still waiting to save is sent when the window closes or reloads for an update, and a save that fails is tried again.
- The day's backup of the board is taken before the first save of the day, so it holds the board as it was.
- A note that changed elsewhere while you typed keeps your typing when you close it, archive it or go to another page: the lines you typed are added at its end. A table merges your cells with an agent's instead of reloading over them.
- Agent changes run one at a time, and the Allow button can't be knocked off by another message, an Undo or opening something: it comes back until it's answered. When an agent gives up or its chat is stopped, its pending change and its Allow go away.
- Stop in the chat works while Claude is still starting, and reaches a change it has already asked the board for.
- Undo: a toast's Undo takes back its own change (or says more has changed since), a removed space comes back with Undo, Undo waits while you drag, and Undo never shows hidden contents or reshares a card.
- An answer or an approval goes to the chat that asked, not to every chat listening. A Do it or Don't given while that chat wasn't listening waits for it (an answer stays on the Questions list, as before).

**Fixed**
- In Focus, switching, making, removing or moving to a space is refused (agents are told to bring everything back first), and tucking a section holding a card in focus ends Focus. Undo after Focus no longer leaves cards folded in the side column.
- A space an agent makes is shared with agents, so it can see it.
- The cloud space: two syncs at once no longer upload a note twice, a sync that fails part-way no longer brings cards back doubled, a card you're moving keeps its place, and edits made during a sync are kept.
- Updating no longer gets stuck on "installing" when the installer fails, and the page follows the new version even if Settings was closed.
- The orb: a pending Allow shows when the orb is open, an answer always fades, and your current chat isn't replaced by one from another window.
- Renaming in Pinned, Later, spaces and snippets: Esc cancels and Enter saves once. A shape's or Later note's text no longer reverts an agent's edit; the picture editor starts clean each time.
- A command run can't start twice or repeat its output; the journal sync no longer forgets a note that was missing once; switching spaces quickly shows the right view, and Z/Esc never glides to a place in another space.

## 1 December 2026 (version 0.2.47)

**New**
- The chat with agents is now an orb under the space switcher. Click it (or press Enter on the board) and type; send, and it folds away. Beside the orb you see what the agent is doing in plain words, then its whole answer slides in and goes. Right-click the orb for who answers, each agent's model, the folder it works in and your past chats. Claude stays running for a chat, so a follow-up is answered in a second or two instead of starting over.
- Beside the orb: an agent's Allow (with For a minute and No), and after an answer, Show me (brings the cards it changed into view) and Undo (takes back what that turn added, moved or took off). Cards you select before opening the orb go with your message.
- Diagram shapes: boxes, diamonds, databases, clouds and more, filled in soft colours, with a bold title and bullets. Double-click to type, right-click for fill and shape, drag from their edges for arrows. Arrows can be coloured. Agents draw whole diagrams this way (architectures, plans, org charts), in sections and joined by arrows.
- Getting around the board: Z zooms to the selected card and Z or Esc goes back; Shift+Z is Focus; Alt+← and Alt+→ go back and forward through where you've looked; Tab and the arrow keys go card to card; Ctrl+arrows nudge a card; G finds a card by name; Page Up and Page Down go section to section; M shows a map of the space; Alt+drag moves a card by anywhere on it.
- A link in something you're reading asks what to do: read it beside what you're reading, put it on the board, save it for later, open it in the browser or copy it. Ctrl+click still opens the browser.

**Improved**
- Renaming: a picture or file card can be renamed (click the title of the selected card, F2, or the menu). A click on any title now selects and moves the card instead of renaming it at once.
- A comment wakes a listening Claude only when it says @Claude, and brings the notes you left on that card before it.
- Every working page an agent makes ends with an "Anything else for Claude" box, kept with the form and read with it.
- In Focus, something you paste or an agent adds goes folded into the column at the side, and opens where it belongs when everything comes back.
- An agent reading a picture card gets the picture itself, even when it can't open Cockpit's folder.

**Fixed**
- A working page an agent made was called "File" for a moment, so its next step couldn't find it by name.
- A pinch over a page full screen or a panel zoomed the whole window, pushing the tray and the agent pill off screen.
- A card far away from everything else could make Show everything zoom out to nothing; cards now stay within the board, and a stranded one comes back beside the rest.

## 30 November 2026 (version 0.2.46)

**Improved**
- An Allow from an agent has a second button, Allow for a minute: an agent changing cards one at a time asks once, not once a card. Agents are also told to send several changes in one go, for one Allow all.

**Fixed**
- The cloud space: a section (or any card) taken off together with another card no longer comes back after the next sync. A card the VPS won't take off now says so and stays off your board while Cockpit tries again, rather than coming back as new each time.
- An agent sending a list of cards as text (as Claude did for a new section's cards) works, instead of failing.
- In the chat, switching to another agent hands it the earlier messages under the right name (Codex, not "Agent").

## 30 November 2026 (version 0.2.45)

**Improved**
- The chat: one chat, either agent. Pick Claude or Codex under the message box for each message; the one joining is told the conversation so far, and each keeps its own session. Pick the model too (Default is your own setting; Codex lists the models it offers).
- The chat is done the moment the agent has answered: before, Codex showed "working" for many seconds more while it shut down (16 s in a test). Claude's words now come in as they're written.
- Each answer says which agent and model gave it and how long it took; every turn is also logged, with when its first word came and when it was done, in `~\.cockpit\chats\timings.jsonl`.
- An agent in the chat asks you there, and takes your go there, instead of with the board's questions (whose answers didn't reach the chat).
- With the chat open, the Questions panel slides in beside it, to its left, instead of over it (in a narrow window they still overlap, the one opened last on top).

## 30 November 2026 (version 0.2.44)

**New**
- Chat with Claude or Codex beside the board: the round chat button in the bottom-right corner opens a panel where you pick the agent and the folder it works in, and ask. It answers there as it works (the tools it uses show one line each), you can follow up, and Stop stops it. It sees and moves the cards you share, so "line up the tables in the cloud space" works. It reads files in its folder and changes them only with Can edit ticked. It runs the Claude or Codex you installed and signed in to, on your own plan; Cockpit never handles a key. Claude needs `claude auth login` once (the Claude app's sign-in is separate), and Codex needs Connect in Settings > Agents to use the board.

**Fixed**
- Pressing Allow (or any button on a message at the bottom, like Undo) closes the message at once and, for Allow, says Claude goes ahead. Before, the message stayed up until it timed out (up to a minute), so it looked as if the click hadn't worked.

## 30 November 2026 (version 0.2.43)

**Improved**
- Settings > Agents is shorter: only the agents on this computer, one row per settings file, each naming the apps that read it (Codex's is the ChatGPT desktop app's too, so one Connect covers both), Claude Code among them, and Connect all. The ones not installed fold away. What agents looked at has its own page, Activity, and Keep Claude Code out of Cockpit's files moved to the Claude Code page.
- A drawing Claude shows in the chat reaches Outputs as it's drawn, not when Claude's reply ends (Cockpit adds this to Claude Code's settings by itself if you'd connected it before).
- Drawings open at once: the icon font they use now loads after the drawing instead of holding it back, and only for drawings that use icons. Any page on the board says "Loading page…" until it shows, instead of staying blank.

**Fixed**
- Tidy (and a section Claude makes) no longer leaves cards sticking out of the section: it waits until new cards are drawn and their size is known, and a section grows round a card that turns out taller than guessed.
- A file Cockpit saves (settings, the board, counts) is tried again when Windows briefly refuses it because another program has it open for a moment, instead of failing.

## 30 November 2026 (version 0.2.42)

**New**
- Cockpit's board tools in your other agents, not only Claude Code: Settings > Agents lists Codex, Gemini CLI, Antigravity, Cursor, VS Code (Copilot), the Claude app, Grok, Windsurf and OpenCode, and Connect gives the one you pick the same tools (show, snippet, the board), written into that agent's own settings with the rest left as it was. What each may see is the Other agents setting. On the board, their changes are named after them (Codex, Gemini…).

## 30 November 2026 (version 0.2.41)

**New**
- Cockpit for Linux: the same one line as on a Mac (`curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash`) installs it for you alone, no sudo, with its own Node: in your app menu, a `cockpit` command, its server at login, and Send to Cockpit in Files. Each release has a download for x64 and arm64. On Linux, Choose files uses your desktop's file dialog, a command opens in your terminal, a file is shown in your file manager, and files copied in your file manager paste onto the board.
- Tables: a highlight can colour the whole row, not only the cell (tick Whole row in Format this column), so a Status column can colour each row by its status. Claude can set it too.

## 30 November 2026 (version 0.2.40)

**New**
- Copy files in Explorer (Ctrl+C) or Finder (⌘C) and paste them on the board (Ctrl+V): each becomes a card of the real file, as if you'd pasted its path, and stays tied to it. Several at once work too. A file copied out of an app (an email attachment) has no place on disk, so Cockpit says so; a screenshot is kept as a picture, as before.

## 30 November 2026 (version 0.2.39)

**New**
- PowerPoint decks show their real slides, as they look in PowerPoint, with Text a click away (what Claude reads). The first time a deck is opened, PowerPoint (or LibreOffice, if there's no PowerPoint) quietly saves it as a PDF in the background, which takes a few seconds; after that it opens at once until the deck changes. A PowerPoint you already have open is left as it is. Without either, the deck shows its text and says why.

## 30 November 2026 (version 0.2.38)

**New**
- Cockpit for Mac, without cloning it: each release has a download for Apple silicon and one for Intel, with Cockpit's own Node inside. Paste one line in Terminal (`curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash`), or unzip the download and double-click Install.command. It puts Cockpit.app in your Applications folder, starts the server at login and offers to connect Claude Code.

## 30 November 2026 (version 0.2.37)

**Fixed**
- The cloud space: a card that comes in from the VPS arrives quietly, not selected and without the cursor in it, so a key pressed at that moment can't empty it. And a note emptied here never blanks it on the VPS: its text there is put back here.

## 30 November 2026 (version 0.2.36)

**Improved**
- The cloud space syncs only when something is happening: when you open it, when you come back to Cockpit's window (if the last sync is over 5 minutes old), a moment after you change something there, and every 5 minutes for half an hour after a change, here or on the VPS. Left alone, it makes no calls. **Sync now with the VPS** is in the space menu.
- Keyboard shortcuts (?) is reorganized: a search box, the eight keys used most on top, and the rest in three columns, with new groups for tables and for Claude's questions.
- Connecting the cloud space (Settings > Extras) tries the VPS at once and says in the panel whether it worked and how many cards are there. Its key is shown only when the VPS doesn't let Cockpit in yet, as the exact line to add there.

**Fixed**
- After an update, Cockpit reloads into the new version by itself again, even with Settings closed.
- The cloud space's panel in Settings no longer makes the Extras page scroll sideways, and its message no longer flashes past in a toast.

## 30 November 2026 (version 0.2.35)

**New**
- The cloud space (an extra, Settings > Extras): one space whose cards are kept on your VPS too, in Kokoro, so a Claude session there can work on them with you. Its sticky notes and tables sync while you have it open (about every minute, and a moment after a change); a card changed on both sides keeps both versions. Connect it in Settings, then make it from the space menu.

**Improved**
- Tables: Ask Claude about this is on every cell (with a Claude chat listening): a formula or a block, Claude walks you through it; one cell, it tells you about it.
- Claude knows a card's number lasts only while the Cockpit window stays open, so after a reload it looks again before using one.

**Fixed**
- The Allow box for many changes at once stays on screen: each line is short, past six the rest are counted, and it scrolls. A longer list gives you longer to answer.
- In the Mac app, a right-click on the text in a card (a table cell, a note) opens Cockpit's menu again, not the Cut/Copy/Paste one. Right-clicking text you're typing in still gives Cut/Copy/Paste.
- A card dropped onto a section's cards, and moved beside them, sometimes stuck out of the section; the section now always grows to hold it.

## 29 November 2026 (version 0.2.34)

**Improved**
- Updates: Settings shows how far the download is ("Downloading… 23 of 45 MB"), still shows it after you close and reopen Settings, and offers Try again with the reason when it fails. A dropped connection is tried again by itself, up to three times.
- Questions: the panel slides in when the pointer rests on its tab, and away with a click anywhere else. An answer you started typing stays there until you send it.
- The old Questions card isn't needed any more: questions live in the panel at the side.

## 29 November 2026 (version 0.2.33)

**New**
- Questions slide in from the side of the screen, in any space: a tab on the right edge says how many wait, and a new question from Claude opens it by itself. No Questions card is brought onto the board any more.
- Tables show their cell names, as in Excel: letters over the columns, numbers beside the rows. A click on one selects that column or row.
- Your comment on a card Claude can see goes straight to a Claude chat that's listening.

**Improved**
- A walk-through puts its table in Focus until Done.
- Highlight rules leave a total row out.
- A chart is named by its kind and cells ("Bar chart, A1:C5"), so Claude no longer mixes it up with its table.
- Claude can make a card and use it in the same go.
- When Cockpit updates itself, a listening Claude chat is told, and starts listening again once Cockpit is back.

**Fixed**
- Ask Claude about this names the table, not its inner id.

## 29 November 2026 (version 0.2.32)

**Improved**
- Questions: the card shows only the questions asked in the space it's in. Older answers fold away below.

## 29 November 2026 (version 0.2.31)

**Improved**
- Questions: your answer goes straight to a Claude chat that's listening; no "Tell Claude I've answered" click. The card says when Claude has it.
- Questions: the card shows what's waiting in its own space, newest first. Questions from other spaces and older answers fold away below, one click to open.

**Fixed**
- Tables: Format this column… no longer closes the moment it opens.

## 29 November 2026 (version 0.2.30)

**New**
- On a Mac, Cockpit.app is a Mac app of its own: Cockpit in its own window, with Cockpit in the menu bar and the Dock, and no browser needed. Closing the window keeps the board open, so Claude can still use it; the Dock icon brings it back, and ⌘Q quits. A clone gets it with `npm run setup:mac`.

**Fixed**
- Tables: the cells you select stay selected while you answer Claude about them (the Questions card, Tell Claude, another card). A click on empty board, a click in another table, or Esc lets them go.

## 29 November 2026 (version 0.2.29)

**New**
- Tables: drag across cells (or Shift+click) to select a block. Ctrl+C copies it for Excel, Delete empties it, and Claude sees what you selected when you say "this".
- Tables: Claude can walk you through cells step by step: it lights the cells, writes each cell name in the same colour, and you press Next. Right-click a formula or a block and pick **Ask Claude about this** to start one from a chat listening for the board.
- Tables: column types. Number, Currency (€, $, £, GH₵), Date, Choice (a dropdown) and Checkbox, from a cell's menu, **Format this column…**. The file keeps plain values, so Excel still reads it.
- Tables: highlight rules in the same panel: above, below, equal to, contains, empty, a date before today, ticked, in five colours.
- Charts: select a block and pick **Make a chart**. A bar, line or pie chart card sits beside the table and follows it as it changes. Claude can make one too.

## 29 November 2026 (version 0.2.28)

**Fixed**
- An update shows its new version in Settings > Apps (it could still show the one before), and keeps a record of what it did in .cockpit\updates.

## 28 November 2026 (version 0.2.27)

**Fixed**
- Show everything (0) brings the drawings into view too. Before, a space with only drawings, or with drawings away from its cards, could be left off screen.
- Dragging a drawing no longer draws the board's selection box behind it.

## 28 November 2026 (version 0.2.26)

**Improved**
- A picked drawing can be dragged from anywhere inside its dashed outline, not only by its thin line, and the pointer shows it.
- "Make a section of these cards" appears to the right of the loop, level with its middle, and always on screen.
- Claude also sees a drawing you pick in a space where it sees no cards, as it sees a card you select. A private space's drawings it never sees.

**Fixed**
- While Focus is on, right-clicking where a faded section lies gives the board's menu, not the section's (which offered Tuck, Shelf and Lock).
- On a Mac, the shortcuts list says ⌘C for copying a drawing as a picture.

## 28 November 2026 (version 0.2.25)

**New**
- Pick a drawing. Click a line (a box's outline, or a text's words) on the board and it gets a dashed outline. Drag it to move it, Shift+click to pick several, Delete to take it off. Right-click for its colour, Duplicate and "Copy as a picture", which puts a PNG on the clipboard (Ctrl+C does it too). Each is one Undo.
- Text on the board. In draw mode the new Text tool (or T) writes words straight on the board, for labelling an area or a group; double-click one to write it again. It moves, takes colours and copies like any drawing, and the eraser takes it.
- Draw a loop or a box round some cards and a small "Make a section of these cards" appears; click it and they are in a section (the loop goes, in one Undo). Right-click a loop any time later for the same.
- Claude sees what you have drawn: a loop round three cards is "these three". It can draw a box round cards, a line between two, or a label beside one, and make a section from a loop. Taking a drawing off waits for your Allow.

**Improved**
- The eraser takes out a text it touches, and Undo covers every one of these changes.

**Fixed**
- If Cockpit has gone missing from Settings > Apps, an update puts it back, so you can uninstall it from there again.

## 28 November 2026 (version 0.2.24)

**Fixed**
- Setup's "Open Cockpit" opens Cockpit as the app you installed from Edge, if you did, so you no longer get a second Cockpit window beside it.
- Cockpit's icon is sharp in the taskbar, on shortcuts, in Setup and in Settings > Apps: each size is drawn for itself instead of scaled down.
- On a Mac, Ctrl+click on a note's text opens Cockpit's menu again.

## 28 November 2026 (version 0.2.23)

**Improved**
- Menus show only what fits what you clicked. Right-click a table cell for just the cell, its row and its column; right-click the table's title (or use its ⋯) for the table.
- A menu no longer repeats a button that's already in front of you: Comment (the bubble on the card's corner), the reader's ⋮ menu (its bar buttons), and the hover buttons on a Later or Quick access row.
- While Focus is on, the menus leave out Focus, Lock, Tuck, Shelf, Tidy and Fold all, which only get in its way.
- A table's Fold is in its menu, "Copy for Excel" is now "Copy the table", and "Copy as Markdown" is gone (ask Claude for Markdown).
- The board's menu greys Undo and Redo when there is nothing to undo or redo, and keeps Keyboard shortcuts, What's new, Settings and Send feedback under More.
- Compare side by side is offered only when two files, pages or notes are picked. A card's Fit to contents, Read the page again and the editor choices are under More.
- An arrow's two toggles are one "Arrowheads" choice: One end, Both ends or None, with the current one ticked. A snippet's "Keep for…" ticks the one set now.
- Remove from board shows its Del key on every card. A locked section no longer offers Remove.

**Fixed**
- Right-click in text you're typing in (a note, a table cell, an answer box) gives the usual Cut, Copy and Paste again, not the card's menu.
- Tucking or putting away the card in Focus no longer leaves Focus on with nothing in it.
- A table's ⋯ menu no longer loses "Filter rows" after you right-clicked a cell.
- With several cards picked, a picked section no longer counts in "these N", and Share or Private says what is true of all of them.

## 28 November 2026 (version 0.2.22)

**New**
- Sort a table: right-click a cell for "Sort by <column>, A to Z" or "Z to A". Numbers sort as numbers (9 before 10, 1,200 after 900), and empty cells go last. Claude can sort a table too.
- Formulas in a table, written as in Excel: =SUM(D2:D7), =B2*C2, =ROUND(D2/3, 1), with AVERAGE, MIN, MAX, COUNT and ABS too. A cell shows its result, and its formula while you edit it. Errors show as Excel shows them (#DIV/0!). The table still opens in Excel with its formulas working. Sorting keeps a total row at the bottom, and each formula moves with its row. Claude sees both the formula and its result.
- Filter a table: "Filter rows" puts a box under each heading, and only the rows that match what you type are shown, with "Showing 3 of 12 rows" above the table. The file keeps every row. The filter stays until you clear it.
- Draw on the board: the pen button (or B) lets you draw lines and boxes around and between your cards, in five colours, with an eraser. Each space has its own drawings, and Undo takes back a stroke. Right-click the board to clear a space's drawings. Esc or Done goes back to moving cards.
- Approve on the board: when you ask Claude for a change from the board (Tell Claude), it can leave its plan in Questions with Do it and Don't buttons. Your click goes straight to Claude, with no switching to the chat to say yes. This covers changes to the board only: anything outside Cockpit still asks in the chat.
- On a Mac, a clone set up with `npm run setup:mac` gets Cockpit.app: open Cockpit from Launchpad or Spotlight, or keep it in the Dock. It starts the server if needed and opens Cockpit in its own Chrome or Edge window. The server also starts at login.

**Improved**
- A folded card's menu has Unfold in it, and a hidden card's has Show its contents. Before, both were under More.
- A folded table says how many rows it has, and has an Unfold button, so it no longer looks empty.
- While Focus is on, the sections behind fade, so a section whose cards moved to the side doesn't look emptied.

## 27 November 2026 (version 0.2.21)

**Fixed**
- Claude's changes on the board no longer wait for you to come back to Cockpit. Edge froze Cockpit's page when its window had been in the background a while. Claude's change then waited there and was only made when you next used the window, long after Claude had given up. Cockpit now keeps its page awake while it's open. An idle board costs next to nothing.

## 27 November 2026 (version 0.2.20)

**Fixed**
- Claude doesn't do a board change twice anymore. When Cockpit's window was slow to answer, Claude could stop waiting even though the change still went through a moment later. It then tried again, and a table got the same row twice. Now Claude's next call on the board tells it the earlier one went through, so it doesn't repeat it.

## 27 November 2026 (version 0.2.19)

**New**
- Choose files… in the + box now works on macOS too, opening the Mac's own file picker.

**Fixed**
- On a Mac, Cockpit speaks Mac: Show in Finder (with the file selected), TextEdit in place of Notepad, Terminal in place of Windows Terminal, "this Mac", and shortcuts written ⌘K, ⌥⌘T, ⇧⌘L. ⌥⌘T (Tidy) and ⌥⌘G (a section) work, though Option changes the letter typed, and the delete key takes cards off the board.
- On a Mac, Run on a command from Outputs works: it runs in your own shell (zsh or bash, with your PATH), Stop ends everything it started, and Open in a terminal opens Terminal in its folder. PowerShell is offered when it's installed.
- On a Mac, the key that encrypts your secret snippets is kept in your Keychain, not in a file. A key already in the file moves there the next time it's used.
- Settings can find and connect to Claude Code on macOS and Linux, even when Cockpit starts outside your terminal.
- On a Mac, a quick right-click on the board or on a card opens its menu. It could pick the item under the pointer instead (on a card low on the screen, for example "Stop sharing with agents") and close the menu.

## 27 November 2026 (version 0.2.18)

**New**
- Copy the picture: a button on an image card's strip (and in its menu) puts the picture itself on the clipboard, to paste straight into a chat with Claude. A pasted picture's path is no use to an agent.
- Setup.exe: each release now comes with `Cockpit-Setup-<version>.exe` too. Run it to install, with no admin rights. Checkboxes choose the login start, the Ctrl+Alt+K hotkey, Send to and the Claude Code connection. Cockpit then shows in Settings > Apps, where you can remove it. The zip and the one-line install work as before, and Cockpit keeps updating itself.

## 27 November 2026 (version 0.2.17)

**Improved**
- A card's menu has everything it does again: sharing (and stopping it), moving to another space, lock, pin, show in folder, read again, back to the original. Only what the card's own strip already has (full screen, fold, hide, open, draw, a sticky note's tuck) and Copy path are under More. Moving to another space is in the menu itself.

## 26 November 2026 (version 0.2.16)

**New**
- Draw on a picture. "Draw on it" on an image card (its menu, or the brush button on the card) opens it large with a pen, a highlighter, arrows, boxes, circles, text, blur (to hide a name or a number before you share it) and crop, in six colours, with undo. Save, and the card shows your marked-up picture.
- The picture you started from is kept: "Back to the original" (under More on the card's menu) returns to it. A picture from your own folders is never changed or removed. One pasted into Cockpit keeps its original for 30 days after the edit, then Cockpit removes it so edits don't pile up.
- Claude can draw on a picture on your board too: circle what it means, point an arrow at it, add a label, or blur something out.

**Improved**
- A card's menu is shorter, so it fits on the screen without scrolling. It keeps what you can only do there (comment, focus, the shelf, and sharing with agents while a card isn't shared or private yet); what the card's own strip already has (full screen, fold, hide, open, draw) and the rarer actions (moving to another space, pin, copy the path) are under More.
- Menus stay clear of the screen's edges and show above messages at the bottom of the screen.

**Fixed**
- More on a card's menu now opens its side menu. It could open hidden, cut off by the menu it came from, so it looked like nothing happened.
- The dots beside More sit apart from the word, like the other icons.

## 26 November 2026 (version 0.2.15)

**Improved**
- Claude now knows when cards on your board lie on top of each other or stick out of their section, and fixes it before saying the board is tidy. Before, it couldn't tell and asked you to look.
- When Claude puts cards in a section, it lays them out in rows inside it, and "tidy" on a section does the same.
- "Tidy what's in it" on a section's menu lays its cards out in rows, nothing on top of anything, and fits the section round them. Undo puts them back.
- When Claude leaves you a question, the Questions card comes out to where you're looking, opened, even if it was tucked away or inside a tucked section. Before, the question could sit out of sight.
- Moving a card into a tucked, shelved or folded section brings the section back first, instead of failing.
- A "Stop listening" button beside Tell Claude lets a chat that's listening for the board go, and tells it not to start again unless you ask.
- Claude can tell which cards it made, in this chat or an earlier one, so it leaves yours alone.
- Claude can name a card by its short reference wherever it names another card (beside, arrows, focus), and keeps using it when a note's title changes.
- Claude can put a whole section on the shelf in one step, instead of shelving its cards one by one, and it can see what's on the shelf and when it comes back.
- When Claude needs your Allow while Cockpit is minimised or behind other windows, Cockpit's taskbar button flashes and it waits up to a minute for you. If nobody presses Allow, Claude is told why and asks you in the chat.

**Fixed**
- Claude no longer sees an empty board while a Cockpit dialog is open (the shelf's "Put away", Settings). Before, it took that for Cockpit having stopped.
- Claude's changes to your board no longer stall while Cockpit's window is minimised or behind other windows. Before, a change could take minutes, Claude gave up waiting, and the change went through later anyway (so a retry did it twice). If Cockpit is ever slow to answer, Claude is now told the change may have gone through and to look before trying again.

## 26 November 2026 (version 0.2.14)

**New**
- Pages that remember. A page on your board (one Claude makes for you, a drawing from a chat, or any HTML file) now keeps what you type, pick or tick in it: close Cockpit, come back, and it's all still filled in. Ask Claude for a checklist, a calculator or a trip splitter and it lands on your board as a card like that; Claude can read back what you've filled in.
- The shelf, for what you won't come back to for a week or two. "Put on the shelf…" on a card, several cards or a section takes it off the board and out of the tucked-away tabs. It waits on the shelf, a button in the bottom-left corner, until you bring it back, or until a day you pick (tomorrow, next week, in two weeks, or a date). On its day it comes back into the tray at the top.

**Improved**
- A card's menu is shorter: what you use now and then (show in folder, open in Notepad, pin to Quick access, copy the path, lock in place, fit to contents) is under More, a side menu.
- Claude can put a card on the shelf for some days, and knows to make anything you'll fill in as a page on your board.
- The Add box (Ctrl+K) no longer lists your whole history at once. It shows a few recent files, links, notes and tables, with "Show more" under each for the rest, and searching still looks through everything you've kept. It opens fast however much you keep.
- Tucked-away cards no longer run off the top of the screen. As many tabs as fit show, and the rest are under "N more", a list you can search and bring them back from. Before, only 12 showed and the others couldn't be reached.

## 26 November 2026 (version 0.2.13)

**Improved**
- Cards Claude makes or puts on your board no longer zoom your view to them. You stay where you are; the view glides over (without zooming) only when a new card lands out of sight.
- When Claude lines up two cards joined by an arrow, it leaves room between them, so the arrow and its label show.

**Fixed**
- Settings > Agents listed a message you sent with Tell Claude as "You looked at the board · could see no cards". It now reads "You told Claude: …".

## 25 November 2026 (version 0.2.12)

**New**
- Fold a section down to a bar under its title ("3 cards in it"): the arrow at the end of its title, its menu, or F with it selected. Its cards wait out of sight where they were, and come back when you click the bar. Drag the folded section and they move with it.
- Tuck a section away at the top with everything in it: one dashed tab with its name, and a click brings it all back as it was. Tuck the last cards in a section and the section goes with them, so no empty box is left behind.
- Right-click inside a section for its menu, with what you can add there (a sticky note lands in it). Outside any section, the board's menu is as before.
- Claude can fold, open, tuck and bring back a section, and sees which ones are folded or tucked.

**Improved**
- Drag a card over a section and the section lights up: let go, and the card joins it. Let go half outside and the section grows round it; let go on top of what's in it and the card moves beside the nearest card there, lined up.
- A section grows when something in it gets bigger, such as a table gaining rows. It never shrinks by itself: "Fit it to what's in it" does that.

**Fixed**
- "Select what's in it" picked the section, not its cards.

## 25 November 2026 (version 0.2.11)

**Improved**
- What you send with **Tell Claude** is read as a message from you on the board: Claude looks and answers freely, but before changing anything it asked for, it writes its plan in the chat in one line and waits for your yes there.

**Fixed**
- Claude no longer sees cards you've taken off the board.

## 25 November 2026 (version 0.2.10)

**New**
- Questions from Claude that don't stop it. When Claude, working on your board, needs something only you know, it leaves the question on a **Questions** card with its best guess in grey where the answer goes, and carries on with that guess. Type over the grey whenever you like (Enter, or the arrow in the box, keeps it), or click **Use the guess**. A question can come with a few answers to pick from, Claude's guess marked, and you can still write something else. Claude reads your answers when it next looks. Answered questions go below, and an answer can be changed.
- Your view follows Claude: a card it changes, makes or asks about, on the space you're on, glides into view when it's mostly off the screen. And while Claude waits for your Allow (to remove something, or rewrite a note), the card it's about is framed: "Claude · wants to remove".

- **Tell Claude** from the board. While a Claude Code chat is listening (it starts listening when it leaves you questions, or when you ask it to), the note at the top right says so and has a Tell Claude button: type a few words, or nothing, and the chat wakes up and acts on it, without you typing in the chat. The Questions card has a one-click "Tell Claude I've answered". Changed your mind? The × closes it without sending.
- When one thing Claude does would take several things away (or rewrite several), you're asked once for all of them, listed, with **Allow all**. Not allowed, none of it happens.

**Fixed**
- Claude couldn't name the Later and Snippets lists on their own ("Later" also named the Later card). They're the Later list and the Snippets list now.

## 25 November 2026 (version 0.2.9)

**New**
- Arrows between cards. Hover a card and drag from the dot on any side to another card; let go on empty board and a new sticky note appears there with the arrow to it. An arrow follows its cards as they move. Double-click it to give it a label; right-click it to point it the other way, put a head at both ends or none, make it dashed, or remove it. Undo works on all of it, and an arrow goes out of view with its card (another space, tucked away).
- Claude sees the arrows between the cards it can see, and can draw one (with a label) or take one away; taking one away waits for your Allow.
- An arrow leaves and reaches the middle of a card's side (several on one side spread around it). Drag a card near level with a card it has an arrow to and it snaps into line, so the arrow runs straight.
- With several cards selected, a card's menu acts on all of them: fold, tuck, lock, hide their contents, sticky note colours, share with agents or keep private, move to another space, archive the notes, or take them all off the board with one Undo to bring them back. What's for one card (open, rename, copy, comment) is left out.

- Sections: a titled area on the board, behind the cards. Right-click the board for **Section here**, or select cards and press Ctrl+Alt+G (or right-click them: Put these in a section). A card whose middle is in a section is in it: drop one in and it's there, drag it out and it isn't. Drag a section by its title and what's in it comes along. Its title's menu renames it, colours it, fits it to what's in it, selects what's in it, locks it, moves it with its cards to another space, or takes it off (its cards stay, or go too). Inside a section it's still the board: drag to select, right-click, paste. Tidy leaves sections and their cards as you arranged them.
- Claude sees which section a card is in, and can put cards in a new section.
- You see where Claude is at work: an orange frame round each card it reads, writes, comments on, arranges or makes ("Claude · reading", and so on), which fades five seconds after it's done, and a small note at the top right while it looks at or works on the board, which stays half a minute after it's done ("Claude worked on the board · 12 s ago").
- Claude can put a card in a section (the section grows to hold it, and your view follows it there), and fit a section to what's in it. A note with no title and nothing in it is "Untitled sticky note" to Claude, not its file's time stamp.

**Improved**
- The one-line install shows how far its download has got.

## 25 November 2026 (version 0.2.8)

**New**
- Full screen has the card's menu too: ⋮ on its bar, or right-click the bar. It holds what makes sense there (open elsewhere, copy, pin, Comment, sharing with agents, moving to another space, archive, Remove from board) and leaves out what's about the board, like folding, focus, tuck and lock. Archiving a note full screen now takes its card off the board too.

**Fixed**
- An update (Settings > Updates) rewrote the Start menu entry and Explorer's Send to > Cockpit even when they pointed somewhere else, like another copy of Cockpit. It now refreshes them only when they point at the copy being updated. A new install can skip Send to with -NoSendTo. The installer also ends with a success code instead of 1.

## 24 November 2026 (version 0.2.7)

**New**
- **You decide what Claude sees on your board.** Until now, Claude could read every card in every space. Now agents see only what you share with them: the cards you select, cards you share (right-click a card, then Share with agents), the cards in a space you share (the space menu at the top left), and cards Claude made itself. Keep a card or a whole space private and agents never see it, whatever else is set. Settings > Agents sets this for Claude Code and for other agents: Nothing, What I share (the default), or Everything except private cards. Shared and private cards show a small mark in their corner.
- **What agents looked at.** Settings > Agents lists each time an agent read or used the board, and which cards it could see then (their titles, never what's in them).
- **Claude Code is kept out of Cockpit's files.** Connect now also asks Claude Code not to read your notes folder or Cockpit's own data folder directly; it gets what you share through the board instead. If Claude Code is already connected, this is added once when the new version starts. Settings > Agents turns it off. It stops Claude Code's file tools and the common shell commands, but on Windows a command that reads files another way still could. It makes reading those folders harder, not impossible.
- **Claude gets an overview, not your contents.** Looking at the board gives Claude only each card's title, kind and space. It reads a card's contents (a note's text, a table's rows, its comments) only when it asks for that one card, and only if it's shared with it. Later and Snippets list titles only; a snippet's text is read one at a time, and a secret's never. After Claude does something, it hears back only whether that worked, not the whole board again.
- Claude can add a line to a shared note or rewrite it (a rewrite waits for your Allow), and now hears whether that worked. Before, a change written the wrong way did nothing and Claude was told it was done.

**Improved**
- Drawings Claude shows in a chat now come to Outputs too, as artifacts do: each is kept as a page that opens in Cockpit looking as it did in the chat. Whatever sends a chat's outputs (Cockpit's hook, or a mod) sends the drawing's code, and Cockpit keeps the page.
- A sticky note's strip has a Tuck away button.
- A card's right-click menu is in a clearer order: what the card does (open, copy, rename, pin) first, then how it shows (fold, focus, compare, tuck), lock and hide, agents, other spaces, and Remove from board last on its own.
- Sticky notes roll up into their strip: the new button on the strip, F, or right-click, then Roll up. The note rolls up as one piece, curled corner and all; rolled, it shows its title (or its first line) with the roll under it; double-click it, or the same button, to unroll it. Fold all cards leaves sticky notes as they are.

**Fixed**
- Closing the board's right-click menu without picking anything flashed a copy of it at the top-left corner of the window. It now just fades where it was.
- Fold all cards (right-click the board) folded cards in every space. It now folds only the cards in the space you're in.

## 24 November 2026 (version 0.2.6)

**Improved**
- Pasting a link and Later work together better. Press Ctrl+Shift+V (or select Later and paste) and the link goes straight to Later, without opening on the board first. A link pasted the usual way stays on the board as before, and the toast's Keep on Later too (or Keep on Later in the card's menu) also puts it on Later, under Reading, instead of taking the card away. Done reading in the card's menu ticks it off.
- A short password pasted on the board, 12 characters or more of mixed letters and digits like `nkC6Hsyvm8UnRe`, now goes into Snippets as a secret. Before, only 20 characters or more counted. Words with a number on the end or a date still don't.
- A snippet you keep without a name shows its value once, instead of the same text twice as its name and its value.
- Installing and updating are quicker. Cockpit is now about 250 files instead of 2,250, so it unzips in a few seconds.
- The journal is now an extra, off until you turn it on in Settings > Extras. If you already write in it, it stays on. With it off, words typed in the + box become a sticky note, and Keep in the Dictionary keeps the word on a sticky note.

## 24 November 2026 (version 0.2.5)

**Improved**
- A one-line install: paste `irm https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.ps1 | iex` in PowerShell. It downloads the latest Cockpit, checks it and installs it, without the long wait for Windows to check a downloaded zip before Install.cmd will run.
- Opening an Excel file for the first time after you start your PC is quicker: Cockpit no longer loads its Word reader for a workbook, which alone could take several seconds then. Cockpit also starts a little faster.

## 24 November 2026 (version 0.2.4)

**Fixed**
- Shortcuts on French (AZERTY) and other keyboards that type [ and ] with AltGr: [ and ] now go to the space before or after, Alt with the 1 to 9 keys jumps to a space (no Shift needed), and Ctrl with the 0 key sets the zoom back to 100%.

## 24 November 2026 (version 0.2.3)

**Improved**
- New installs start with up-to-date welcome notes: pasting links, files and images, comments, full screen and side by side, Excel cells and columns, connecting Claude Code, spaces, and hiding cards while you share your screen. One note used to say pasted links go to Later; they become cards now. Boards you already have don't change.

## 24 November 2026 (version 0.2.2)

**New**
- **Side by side.** Open two things full screen next to each other to compare them: select two cards and press Space (or right-click, Compare side by side), or press the compare button in a card's full screen and pick the other one (a card, anything kept, a note, or a pasted path or link). Each side scrolls on its own and notes stay editable, so you can read one and write in the other. Drag the line between them to make one side wider (double-click it to even them). The bar at the bottom swaps the sides, makes both scroll together, and shows the differences between the two line by line. Each side's ✕ closes just that side; Esc closes both. Claude can open two cards side by side for you too.

## 23 November 2026 (version 0.2.1)

**New**
- Excel workbooks: long values no longer stay cut off. Click a cell to read all of it in a bar above the sheet. Drag a column's edge (on the A, B, C letters) to widen it, or double-click the edge to fit its longest value. Widths are kept for each file and sheet.

**Improved**
- Anonymous usage counts (only if you said yes) no longer carry a rough location. PostHog used to work out a city and country from the connection they came from; Cockpit now tells it not to.

**Fixed**
- Show in folder opened your Documents folder instead of the file's own folder when its path had a space in it. It now opens the right folder with the file selected.

## 23 November 2026 (version 0.2.0)

**New**
- **Claude works on your board with you.** In a Claude Code chat, Claude can see your board and use it: name a card ("my sticky note Post ideas") or select one and say "the selected card", and it reads just that one. It sees each card's first lines and comments, and can comment back, fold or unfold, bring a card into view, move it to another space, rename a note or change a sticky note's colour. It can add and tick off today's tasks, keep links on Later, leave snippets, add a sticky note or a line to today's journal, and make and switch spaces. Everything it changes shows on the board as it happens, and taking anything away always waits for you to click Allow.
- **Spaces.** Keep more than one board: the name at the top left switches between them, makes a new one, renames or removes one. [ and ] go to the space before or after, Alt+1 to 9 jumps to one. A card's menu sends it to another space, and Undo brings it back. Each space remembers where you were looking.
- **Comments on cards.** Any card can have a thread, for you and for Claude: a small bubble on its corner shows how many, with a dot when Claude has the last word. Hover a card for a +, or use Comment in its menu.
- **Sharing your screen?** The eye on a card (or H with cards selected) hides what's in it, title too, behind a blur, and the card stays where it is; click it to show it again. Or tuck a card away from its menu: it becomes a small tab hanging from the top edge of the screen, with its title (in its colour, for a sticky note), and a click brings it back to where it was. Each space has its own.
- **Paste anything on the board.** It lands where your mouse is, by what it is: an image becomes a card, and so does a link (the toast can send it to Later instead); a key, token or password goes straight into Snippets, hidden and encrypted; a file path becomes a card. Images dropped from Explorer become cards too.
- **Extras: things you turn on yourself.** Settings has a new Extras page. Each extra stays out of the way (no key, nothing in the + box) until you turn it on there. The first two:
  - **Dictionary.** 128,000 English words kept on this PC, so it works without the internet: meanings with examples, the pronunciation (▶ says it aloud), and words that mean the same or the opposite, each a link to its own meaning. Press D for a search bar that grows with what it finds, or do as on a Mac: select a word anywhere (in a note, a page, a card) and press Ctrl+D, and its meaning shows right beside it. In a note, with nothing selected, it's the word at the cursor. "Ran" finds run and "children" finds child. Keep puts the word and its meaning in today's journal.
  - **Tables.** A grid right on the board, from the + box: no card around it, just its name above it (drag it by that) and a + on its right and bottom edges for a column or a row. Right-click a cell to insert or delete its row or column. Type in the cells; Tab and Enter move along (Enter after Tab goes back to the row's first column, as in Excel) and add a row at the end. Paste a block copied from Excel and it fills the cells; Copy puts it back for Excel, or as Markdown for a note or a chat. Each table is a .csv file in your notes folder (tables/), so it opens in Excel too. A table taken off the board is kept, and the + box finds it by name to put it back; one you never typed in just goes. Delete table (in its menu) moves it to the notes folder's archive. Claude can make a table on your board, read it and fill it in; writing over all of it or taking a row out waits for your Allow.

**Improved**
- **Is Claude Code connected?** Settings > Claude Code now says whether Outputs and Claude's board tools are connected, and a Connect button sets them up if the installer didn't (if Claude Code's command wasn't found then, say). The Outputs button is always on the bottom toolbar, and while it's empty it points there.
- **Outputs, tidier.** Each chat in the Outputs panel folds: the newest is open, the rest show just their name and how much they made, and a click opens one. What a chat made ("18 links", "4 drafts"…) is shown as chips you click to see only those, in the panel and on its card on the board; the card is named after the chat.
- **Focus on several cards.** Select two or more (drag a box, or Shift+click) and choose Focus on these cards from a card's menu: they're laid out side by side in the middle, everything else folds into a column on the left, and Bring everything back puts every card back as it was. Claude can do it too ("put Post ideas and the Note apps table side by side and focus on them").
- Claude can put a card next to another one ("put the table to the right of Post ideas": right, left, below or above, in a free spot) and tidy the board as Ctrl+Alt+T does; Ctrl+Z undoes either.
- Claude can put a sticky note, a file or link, or a table straight into another space ("put it in Research"), without taking you there.
- After you select several cards by dragging, they're simply outlined: no box is left around them.
- Claude can show you visuals (charts, diagrams, small pages) as cards, drawn safely.

**Fixed**
- With a card in focus, its "Bring everything back" bar sat at the top, over the tabs of tucked-away cards. It's now just above the bottom toolbar.
- An Excel workbook on the board could jump back to its first row and column every so often, while Excel's AutoSave or OneDrive touched the file (on any sheet but the first). It now keeps your place and swaps in the new cells quietly.
- Snippets' paste box could come out squashed after the card was unfolded. It's now sized by the browser itself, and the card can never be shorter than the box.
- Rows in the Outputs panel can be dragged onto the board.

## 22 November 2026 (version 0.1.8)

**Fixed**
- Dragging a row from the Outputs panel onto the board did nothing: the panel dimmed the board and caught the drop. It now opens beside the board, like Quick access, and a dragged row becomes a card where you drop it.

## 22 November 2026 (version 0.1.7)

**New**
- **Send to > Cockpit.** Right-click files or folders in Explorer, choose Send to, then Cockpit: each one comes onto the board, a folder as a folder card, and Cockpit comes to the front. If Cockpit isn't running, it starts and they're waiting on the board. (Installing or updating to this version adds the entry.)
- **Choose files…** in the + box opens Windows' own Open dialog. Pick one file or several; each becomes a card.

**Improved**
- Something Claude shows while no Cockpit window is open now comes up on the board when you next open it (within ten minutes), instead of only being listed.

## 21 November 2026 (version 0.1.6)

**New**
- **Refer to your notes from the journal.** Type `[[` in a journal page and pick a note (sticky notes first): it goes in as a link that reads as the note's title. Click it in the reading view, or Ctrl+click while writing, to open the note; the notes a page refers to are also listed under it. With the journal synced to Kokoro, each page takes the text of the notes it refers to along at its end, and a change to one of those notes is synced with it. Coming back from Kokoro, the page keeps just the links.

## 20 November 2026 (version 0.1.5)

**Improved**
- **Often opened** in Quick access is choosier. Something shows there once you've opened it on three different days in two weeks (ten opens in one sitting count as one day), and it leaves by itself after a week without opening it. What's new, journal pages and anything already on the board are never listed there.

## 20 November 2026 (version 0.1.4)

**Improved**
- Settings > Updates says plainly whether you're up to date, with a **Check for updates** button and **Install** when there's a new version. A copy run from its code folder can check too, and says how to update it.
- Settings > Privacy says when usage counts were last sent and which days: a day that has been sent is gone from your PC, so the preview alone looked like nothing had gone.
- Settings is one sheet of glass again, and the Outputs panel lost its line of explanation at the top.

**Fixed**
- Snippets could get stuck at a fixed height and cut off its own paste box: a click on a resize corner (without dragging) fixed its height. Now only a real drag does, it can't be made shorter than the paste box, and a card already stuck goes back to fitting its content.

## 20 November 2026 (version 0.1.3)

**New**
- **Updates.** Cockpit checks for a new release about once a day. When there is one, the Settings button gets a dot and Settings > Updates offers **Update now**: it downloads the release, checks it against the checksum GitHub publishes, installs it and reopens Cockpit, with your notes and board untouched. You can turn the check off. (From 0.1.2, install this version by hand once; after that it updates itself.)
- **Outputs for everyone using Claude Code.** The installer offers a small Claude Code hook that lists what each turn made under Outputs: files written or edited, drafts, commands and links. Uninstall takes it out again.
- **A daily copy of the board**, the last 14 kept in `.cockpit/backups`.
- **Folders on the board.** Paste a folder's path (or put a pinned folder on the board) and it becomes a card with its files as a tree. Open subfolders in place; click a file to open it as a card beside the folder, or double-click to open it in its own program. Bigger folders get a box to find a file by name.
- **Today works without Todoist.** With no Todoist connected, the Today card (T) is a simple to-do list kept on this PC. Click a task's words to change them; tick it off or remove it. With Todoist, you can now change and remove tasks too.
- **Keep Quick access open.** The pin at the top of Quick access keeps it beside the board while you work, until you close it (or press Q).
- **Drag anything onto the board.** Rows in Later, Outputs, Quick access and a folder card all become cards where you drop them, and so does a link dragged in from the browser.

**Improved**
- A new task shows on the Today card at once, and is saved to Todoist in the background.
- Settings has its sections down the left and keeps one size, so nothing jumps in after it opens.
- Trackers add themselves: when a Claude Code chat works in a folder with a tracker, it's listed (Settings > Claude Code), and Remove takes one off for good. No list of paths to type. Cockpit only looks through your Projects, Desktop and synced folders for trackers if you turn that on.
- Switching sheets in a workbook is instant: the other sheets load in the background once the first is shown.
- A file's place reads as the two folders it's in ("Coupa › Savings Tracker"), not its whole path, on cards, in full screen and in Quick access. Quick access lost its long description.
- If Cockpit can't start (another program on its port, say), opening it says so instead of doing nothing. Without Edge, it opens in your default browser.
- The installer says plainly when Ctrl+Alt+K couldn't be set up, and Uninstall reminds you to remove a Cockpit installed as an app from Edge.
- A smaller download.

**Fixed**
- Installing or uninstalling one copy of Cockpit stopped the Ctrl+Alt+K helper of any other copy on the same PC.
- A PC without the hub listed a tracker called "hub" that couldn't be found.

## 20 November 2026 (version 0.1.2)

**New**
- **Select several cards** by dragging a box on empty board, as in FigJam. Shift- or Ctrl-click adds one. Move them together; Delete, Lock and F work on all of them. Scroll (or two fingers on a touchpad) moves around the board, and so does dragging with Space held or with the middle button.
- **Zoom buttons** at the bottom right (− and +), with **?** for the shortcuts beside them. Ctrl + and Ctrl − zoom the board; Ctrl 0 goes back to 100%.

**Improved**
- The shortcuts list is grouped: Open, Selected cards, The board, Anywhere.
- The sticky-note button in the dock is a little sticky note, in your colour, that pops up when you point at it.
- Settings shows just the version at the bottom.

**Fixed**
- A workbook on the board sometimes jumped back to its first sheet while you were reading another one.
- Inside sticky notes, some hover shades and lines weren't drawn (since light mode).

## 19 November 2026 (evening)

**New**
- **Light mode.** Settings > Theme: Light, Dark, or Like Windows (new installs follow Windows). It switches instantly, menus, notes, code and diagrams included.

**Improved**
- **Excel, Word and PowerPoint open much faster.** A preview is made once and kept, so opening the same file again is instant, even after a restart (a 12 MB workbook went from about 10 seconds every time to a few milliseconds). The first read runs in the background, so the rest of Cockpit never waits for it. A workbook shows one sheet at a time and loads another when you pick it; long sheets show their first 150 rows, with the rest a click away.
- Cards that show a document or a sheet aren't redrawn when something else on the board changes, so the board stays quick with big cards on it.
- The board's dots are bigger and easier to see.

**Fixed**
- The Snippets card couldn't be made taller. It still fits what's in it, until you drag it taller; then it keeps that height. "Fit to contents" in its menu goes back.
- A draft from Claude put on the board had no way to copy it. It now has a copy button in its header, and "Copy the text" in its menu (so do other text cards).

## 19 November 2026 (version 0.1.1)

**New**
- **Cockpit is open source** (MIT). It installs with a double-click: download the release, unzip it and run Install.cmd. It brings its own Node, adds Cockpit to the Start menu, starts it at login, sets up Ctrl+Alt+K, and offers to connect Claude Code. Uninstall.cmd takes it away and keeps your notes.
- **Send feedback** (Settings, right-click the board, or Ctrl+K): opens a GitHub issue with your Cockpit version and Windows build filled in.
- **Anonymous usage counts, only if you say yes.** After its first day, Cockpit asks once. With a yes, it counts how often features are used (for example, sticky notes made or Tidy used) and sends one summary a day, with the version and Windows build. It never sends what's on your board: no text, titles, links, paths or file names. Settings shows exactly what's sent and turns it off, which also forgets anything counted.
- **A welcome on first launch:** a few sticky notes that say how Cockpit works, and the Later card.

**Improved**
- New installs keep notes in Documents\Cockpit, so they never mix with other notes. Existing setups keep their folder.
- The Outputs button appears in the dock once something has arrived there.

## 18 November 2026 (night)

**New**
- **Right-click the empty board** for what applies to the whole board: a sticky note right there, fold or unfold all cards, Tidy, show everything, undo and redo, shortcuts, What's new and Settings.
- **The journal card always shows today.** On a new day it moves to the new page by itself, and J brings it back to today from anywhere. ‹ › step back through earlier days, including entries written on your phone. An earlier day is read-only until you unlock it (the lock button), and it still syncs with Kokoro if you change it.
- **Note titles:** a note has no title until you give it one, and its card says "Untitled" ("Untitled Journal" for the journal; a sticky note shows it only on hover). Click the top of the card, press F2, or use "Add a title" in its ⋯ menu. The title shows only at the top of the card and never goes into the note, so the note stays plain writing. Leave it empty to remove it.

**Improved**
- Notes and text files now open in **Notepad** instead of VS Code. You can choose Notepad, VS Code or the default app in Settings.
- Select the Today, Later or Snippets card and just start typing: the words go into its box, as they already did for notes.
- **Later** rows are back to one line. On hover the buttons cover the right end of the row, like on Outputs, and ⋯ has the rest.

## 18 November 2026 (evening)

**New**
- **What's new:** this page. Open it from Settings or from the + box (Ctrl+K, then "What's new").
- **Board settings:** pick a default colour for new sticky notes, choose how much space Tidy leaves between cards, and turn the single-letter shortcuts off if you'd rather keep only the Ctrl ones.

**Improved**
- New sticky notes are charcoal by default. You can change the default in Settings, or change one note from its ⋯ menu.
- The shortcuts list fits on the screen: two columns, scrolling if it ever gets longer.

## 18 November 2026

**New**
- **Sticky notes:** press N, use the dock, or pick "Sticky note" in Ctrl+K. Click anywhere on one and type, or select it and just start typing. They come in five colours and have a folded corner. Each one is a file in `notes/stickies`, named by its first line.
- **Lock in place** (Ctrl+Shift+L, or the card's menu): a locked card can't be moved, resized or deleted, and Tidy works around it.
- **Undo and redo** for the board (Ctrl+Z, Ctrl+Y): moves, resizes, folds, Tidy, and cards added or removed. Removing a card or tidying shows an Undo button.

**Improved**
- **Tidy** (now Ctrl+Alt+T) keeps every card's size and your zoom. It lines cards up from the top-left of the screen, roughly in the order they were in, filling the space under shorter cards.
- **Later:** every row's buttons appear under its name on hover, with Copy added; they're also on right-click. Notes in Later are edited in place and can be copied or turned into a sticky note. Long links are cut off with "…" instead of scrolling sideways.
- Journal cards open ready to write.
- Menus are more solid, so they stay readable over a bright sticky note.

**Fixed**
- Typing while a note was in Read mode set off shortcuts. G and Shift+F are gone, and a capital letter is never a shortcut.
- The Snippets card could get stuck short with no way to make it taller.
- A Later note moved to Reading when clicked.
- A task typed into the Today card with no date went to the Todoist inbox and seemed to vanish. It's now due today.

## 17 November 2026

**New**
- **Snippets** (C): things to copy in one click. Secrets are hidden, encrypted on disk, and gone as soon as you delete them. Claude can leave things here too.
- **Quick access** (Q): your pins plus what you open most often. A row opens in its own program; drag it onto the board to make a card.
- **Journal sync with Kokoro:** one journal, synced with Kokoro over SSH only when something changed, at most every 3 hours and once after 23:00. Thoughts from the + box go into today's page.
- **The Cockpit helper:** keeps the server running and brings it back if it stops.

**Improved**
- Snippets redesigned: a single paste box and slim rows, and the card is only as tall as what's in it.

**Fixed**
- A note open on a card and full screen at the same time said it had "changed on disk" while you typed.
- A new pin didn't show up until a reload.

## 16 November 2026

**New**
- **Cockpit:** a local, free-form board for files, links, notes and what Claude makes.
- **Later** (L): paste a link anywhere and it's kept to check later, with the page read in the background. It moves through To check, Reading and Done.
- **Outputs** (O): what Claude made, one group per chat, with commands you can run in place and changes shown GitHub-style.
- Ctrl+Alt+K brings Cockpit up from anywhere in Windows.
- Cards fold to their title. Single-letter shortcuts, with a list under ?.

**Improved**
- New cards land in free space, never on top of others. Image cards take the image's shape.
- Zooming works on the empty board too. Links open through Windows, so your browser picker chooses.
