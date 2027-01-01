# What's new in Cockpit

Newest first. Each change is listed under New, Improved or Fixed.

## Coming next

**Fixed**
- Pressing 0 (show everything) or zooming with the keys just as an agent finished was undone: the board went to the agent's cards instead.

## 1 January 2027 (version 0.2.116)

**New**
- Boards on your phone: scan the code inside the page on your Home Screen, or copy it in Cockpit and press "Paste it" there.

**Improved**
- Boards on your phone: setting up your server is one button. Cockpit opens a terminal window, you type your password, and it goes on by itself.
- On your phone, what you tucked away is under "Tucked away" at the top of Everything, and an opened card says so.
- Agents can read what a page's script drew, not only its file, and a picture no longer says it is still being read.
- An agent takes back a question of its own that you answered in the chat, without waiting for your Allow.
- An agent that put a card in Focus can go on working: it leaves that Focus by itself. Yours is left alone.
- On a Mac and Linux, agents listening to the board are told to stop when an update installs, not while it downloads.
- Agents can add to your board while Cockpit is closed: a new card, a table cell or a comment waits, and goes in when you open Cockpit. The agent is told how it went.
- Agents can rename a table, a page or a file's card, not only a note.
- Agents can give a table's rows by column heading, and colour the cells that say a word ("Good" in green).
- A table with a column for you to answer in ("Your call") reminds the agent to listen for you.
- An agent that tries to write in a file's card is told to change the file itself.

**Fixed**
- On a Mac, a part of the board copied as a picture had no pictures in it, and an agent looking at the board saw it black while Cockpit was behind other windows.
- A page in a picture of the board was drawn twice.
- A caption that starts with a number ("1. The room") keeps it.
- A new code typed on your phone stays; the page on the Home Screen asked for it again each time it opened.
- On Windows, buttons that open a terminal window open one again, and the command arrives with its quotes.
- Boards on your phone: on Windows, a broken page that names a missing picture many times no longer holds Cockpit up.
- After Cockpit reloads, an agent's note of a card still means that card. It could mean another one.
- An agent's group made round cards you had tucked away was empty. They come back and go in it.
- An agent removing a group that is gone already no longer asks you to allow it.
- An agent naming a card by its whole title gets that card, also when a longer title has the same words.

## 1 January 2027 (version 0.2.115)

**Fixed**
- Boards on your phone: when your computer has too many files open to send a board, Cockpit tries again later; it could close by itself.

## 1 January 2027 (version 0.2.114)

**New**
- Boards on your phone: with a server of your own, press "Show on my phone" in a board's menu and read it on your phone, even while your computer is off. Only the boards you choose go, scrambled before they leave. Stop updating one and its copy stays, clearly marked as old, until you delete it. Connect the server in Settings, Add-ons, under "Have a server of your own?"; without one, nothing changes.

**Fixed**
- A picture kept beside a document or a note shows when it is written as HTML too.

## 30 December 2026 (version 0.2.113)

**Improved**
- Select all (Ctrl+A) takes the drawings along with the cards: move, nudge, duplicate or delete them all together. It leaves out cards locked in place and, in Focus, the cards out of sight.
- Undo after a delete brings the cards back selected, as they were.
- Delete says so when it leaves a locked card, with a button to unlock it if that's all you selected.
- Typing in a long note in full screen is much faster.
- Agents get a diagram right the first time more often: more ways of asking for one work.
- Cockpit says "your agent" in more places where any agent works, not only Claude.
- If Cockpit's server ever stops answering, its log says so while it is stuck, with what it was last asked.

**Fixed**
- Dragging a box to select no longer moves the board when you get near the window's edge, which made the cards shake.
- Esc in a note lets go of the words you selected, and the Comment button goes with them.
- Cards added from another window no longer drop off the board when two saves cross.
- Cloud space: a card you just moved stays where you put it, even when something was also moved on the VPS, and your move no longer undoes the moves made there.
- Cloud space: a card moved on the VPS stays where it was put after you reload Cockpit.
- Cloud space: a note recoloured or a card folded on the VPS looks the same here.
- Cloud space: a comment or question you write goes to the VPS by itself, without waiting for a card to move.
- Cloud space: a comment Mira wrote can show Mira's name instead of Claude's.
- A tour no longer clashes with drawing or Focus: each gives way to the other, and Esc leaves drawing before it ends the tour.
- During a tour, Settings, Ctrl+K and the list of keys open over the tour's panel, not under it.
- Questions and the orb's chat no longer close each other, and they sit side by side.
- An agent is no longer told a board isn't shared when a card on it is.
- A highlight on a PDF starts at the first letter of the passage, if your computer has the PDF's font.
- On a Mac or Linux, an update whose download fails says so, with the reason.
- When something goes wrong, the message has the Details button it talks about in every case.
- A card your agent makes is no longer selected for you: your next message to the orb isn't taken to be about it, and what you had selected stays selected.

## 29 December 2026 (version 0.2.112)

**New**
- Ctrl+K finds your boards and groups by name.
- The orb has Send again under a message that failed.

**Improved**
- Tables have Undo for a deleted column or row, emptied cells, a sort and a paste over cells.
- Deleting a comment has Undo.
- When Undo or Redo changes another board, Cockpit says which one, with a button to go there.
- Tours and explanations can go on from where you stopped, and videos and recordings open there.
- Study cards keep your place through a reload, take answers from the keyboard, and offer just the ones you missed last time.
- Workbooks open on the sheet you left, and Ctrl+C copies the cell you picked.
- Drawing keeps your last colour and tool, on the board and on pictures. Close a picture without saving and Undo brings your marks back.
- G also finds cards that are tucked away, on the shelf or in a folded group.
- Text you drag in or type in Ctrl+K is read like pasted text: links, paths, tables and secrets. You can drop up to 60 files at once (it was 12).
- When no chat is listening to a comment, a draft check or a table question, one press takes it to Cockpit's own chat.
- A group moved to a new board names it, and an empty board is removed in one step.
- When an update doesn't install, Try again is right there.

**Fixed**
- Videos: a double-click on a card's video no longer leaves it playing on the card behind full screen.
- Sync now says when it failed, the same sync error isn't repeated, and Cockpit syncs again once you're back online.
- A draft that couldn't be saved is saved again by itself.
- Undo after colouring a group takes back only the colour.
- The offer to connect an agent on your PC waits until you're looking at Cockpit.
- Esc pressed while a tooltip is showing closes one thing. Since 0.2.110 it could close more: full screen along with the comments over it, or the words of a box you had just double-clicked to edit.
- Drawing on a picture: in the light theme, the hover text of its buttons was a dark box on a dark background, so you hardly saw it. It is a light box there now. The colours of the board's Draw strip have hover text too.

## 29 December 2026 (version 0.2.111)

**New**
- Full screen: ← and → go to the card before or after, without closing it. They go through the group the card is in, or the whole board if it is in none, in reading order; select several cards and press Space to go through just those. A small bar at the bottom says where you are ("3 of 18") and has the same two buttons. Tables, charts and drawings are passed over. A note you are writing in, a video you clicked and a picture at actual size keep the arrows for themselves. When you close it, the card you got to is the one selected.

**Fixed**
- Videos: a double-click on a card's video opens it full screen (in the Mac app nothing happened). An upright video now fits the window with its controls; before, it was several screens tall. It carries on from where the card was, and the card stops, so it no longer plays twice at once.
- Board messages: a Do it, a Send or an answer from the board survives an update or restart, and an answer goes to the chat that asked.
- The orb's chat: a message sent after the PC slept no longer ends in "Claude stopped", and Stop always stops.
- The orb: an Allow waits for you whichever chat is showing, and the chat you pick is the one that stays.
- Undo and Focus: Undo after a delete in Focus brings back that card alone. The cards Focus hides stay hidden through a reload.
- Cloud board: arrows, captions and places set on the VPS are no longer overwritten when you switch board mid-sync, and what is deleted there stays deleted.
- Mac and Linux: an update on a slow connection is no longer called stopped while it is still downloading.
- Notes and tables: a note changed in two places keeps both versions through a reload, and a table keeps the column settings made elsewhere.
- Tours: T walks through a stop's highlights and W is only the white screen. A voice update keeps the voice you picked.
- Full screen: the next card opens at its top, and cards you have put away are passed over.

## 28 December 2026 (version 0.2.110)

**Improved**
- Hover text looks the same everywhere: folders, snippets, tasks, Outputs, Later and table edges now use Cockpit's own, not the browser's plain box.

**Fixed**
- Pictures: a click on a picture card now zooms. It goes to actual size with the spot you clicked still under the pointer, you scroll to see the rest, and the next click fits it again; full screen does the same. Before, the click changed nothing and the magnifier's plus and minus were swapped. A picture already at its own size no longer shows a magnifier.
- Two windows: a card you delete in one no longer comes back from the other, and Ctrl+Z only takes back your own changes. It leaves what the other window or Claude added, a new board and its name, and whether a board is shared with agents.
- The orb's Undo takes back only what Claude did in that turn, not what you changed meanwhile.
- Big boards: up to 2,000 cards across all boards (it was 400, and cards past it were dropped with no word). Past the limit Cockpit says the save didn't go through and why.
- Notes, drafts and tables: the last words you type before closing or reloading are kept. A note that couldn't be loaded can't be typed over; it offers Try again.
- Tables: with a filter on, Delete, Empty and copy leave the hidden rows alone. GH₵ amounts count in formulas and sort as numbers. A table with a SUM on every row can be sorted. Text after a date in a date cell stays.
- Charts: a table's total row is no longer drawn as one more bar or slice. Chart this uses the sheet you have open, and says when a file is too long to chart whole.
- What Claude can see: its picture of the board leaves out arrows between private cards, and its check-up, tours and search no longer give the names of private boards, groups or cards.
- What Claude can change: it asks before removing your card linked to its group, and before removing a board with only your drawings on it. Allow all covers only the removals it listed. Claude's tour or explanation no longer replaces yours of the same name.
- Flashcards: Done keeps cards Claude added while you were editing.
- A chat's card on the board no longer misses the step Claude is on when it first appears.
- Settings: a settings file with a mistake in it is left as it is, not replaced by an almost empty one.
- Tables: formulas follow when you add or delete rows and columns, as in Excel, and a line added right above a total is counted in it. A formula whose cell is gone says #REF!. Filters stay on their own column.
- Tables: 12,50 is read as twelve and a half, not 1,250. 1,200 is still twelve hundred.
- Tables: when you and Claude change a table at the same moment, both changes stay on their own rows, even if one of you deleted, added or sorted rows.
- Charts: a chart of a whole table takes in rows added later, and every chart keeps to its own cells when rows or columns move.
- Board: a card you move just before closing Cockpit is where you left it when you come back.
- When something can't be saved, what you typed stays in its box: a new item or note in Later, a pin, an answer to a question.
- Drafts: changed in two places at once, what you typed is kept with the other change instead of replacing it.
- Questions: an answer you give in the moment Claude isn't listening reaches it as soon as it listens again, instead of waiting for its next look at the board.
- Snippets: making a snippet secret also hides its title when that was the text itself.
- Pages: words you select in a page to comment on keep every letter "s".
- Delete no longer stops working after an Esc pressed while a tooltip was showing.
- One Esc closes comments or a panel even while a tooltip is showing; it used to take two.
- Pages: the Comment button for words you select right after clicking the page no longer disappears.
- Reading a link: pages in older encodings no longer show broken accents.
- Journal sync with Kokoro: one page it refuses no longer stops the others or sends them twice, any number of changed pages goes up, and what you add there under a page's notes comes back.
- Send to Cockpit: files sent while a link is still being read are taken too.
- Commands: one that ends in a comment leaves its terminal open.
- Cloud space: a comment you type while it syncs is kept, and one you take off stays off.
- Cloud space: a card this board hasn't taken yet is no longer removed from the VPS, Undo on a removed card stays undone, and cards only the VPS knows keep their place.
- Cloud space: private cards stay on this PC. One that had gone up is taken off the VPS, so it leaves your other computer's board too; its file stays.
- Tours: making the sound ahead of time stops when its space is full, instead of making the same tours again and again.
- Notes: the first note you click after opening Cockpit takes what you type at once. Before, it had no cursor for about a third of a second, so the first letters were lost or set off the board's keys (Enter opened the note full screen). Digits go into the note too with Quick access open.
- Comments: Esc pressed right after you open a card's comments closes them for good. Before, they could come straight back; and comments opened with a quick click no longer close when the pointer moves away.
- Always in view: a thought you remove stays removed when you add or change another straight after.

## 21 December 2026 (version 0.2.109)

**Fixed**
- Cloud space: deleting every card in it now deletes them on the VPS too. With no cards left, Cockpit took the space for one still loading, so the cards came back.

## 21 December 2026 (version 0.2.108)

**New**
- Cloud space: it now carries every kind of card the other spaces do, not only notes, tables and sections. Pages, written text, pictures, files and links, drafts, flashcards, charts, diagram shapes, tours, listen cards and folders (as a listing) go up to the VPS and come back, with their captions, colour, lock and who made them, the arrows between them, your drawings, comments and questions, both ways. A card a Claude session on the VPS makes shows on the board like any other, and one taken off on either side is taken off on the other. Files travel with their card and are fetched only when they changed. Your PC's own panels (tasks, Later, snippets, outputs, tracker, command, questions, chat) never go up.

**Fixed**
- Cloud space: a note deleted there no longer comes back. A card taken off on the VPS, or by your other computer, while this board wasn't looking is now taken off here too, instead of being sent up again as a new note.
- Tours: a tour's Then play is kept when Cockpit reloads (it was forgotten, so the next tour no longer followed).

## 21 December 2026 (version 0.2.107)

**New**
- The website has a Get started part: install, ask Claude for something on the board, change it, each with a line to copy, a 45-second video of those steps and a two-minute video of the basics (notes, tables, charts, each kind of file, drawing, comments, search). Below it, See it work has six short videos of real requests, each with the request to try.
- Tours can play one after another. On a tour's card, Then play picks the tour that comes next; its card says "then …". At the end you see "Next:" with its name: press → or Play it. A tour playing by itself carries on after five seconds unless you press Stay here or touch the board. Claude can link tours the same way, so a long explanation can be a few short chapters.
- A card's ⋯ menu now ends with when it came on the board, who put it there and when it last changed, in small grey letters: "Added 12 Dec by Claude · changed 2 h ago". Cards already on your board say "Added before" the day you update. Claude sees the same when it reads a card, so you can ask how long something has been there.

**Improved**
- Cockpit does far less work when nothing is happening. The orb's slow colour turn made the page check the whole board's styles about 60 times a second; on a board of 120 cards that was 40% of a processor core at rest. Its colours now turn on the graphics card, and resting work is about a fifth of what it was.
- Moving round a busy board is smoother: about half the work per scroll on a board of 120 cards. Pages on the board that are well out of view are no longer drawn until you come near them; they keep running, with their scroll and what you typed.

## 19 December 2026 (version 0.2.106)

**Fixed**
- Rows Claude adds to a table by column name now land in their columns. Before, each such row became a single "[object Object]" cell. A column name the table doesn't have is turned back, naming the columns it does have. Reading a table past 200 rows now says how many more there are.

**Improved**
- A passage Claude flags in red during a walk-through is named "Heads-up", or by a word Claude picks for it, like Caution, Deadline or Cost. It used to say "Watch out" every time.
- The first-run question about usage counts is now a plain question, "Share anonymous usage counts?", with No and Yes side by side. As before, nothing is sent unless you say yes.

## 19 December 2026 (version 0.2.105)

**Fixed**
- Delete on a selected group now takes its cards off with it, as "Remove it and the cards in it" in its menu does. Before, only the group went and its cards were left lying loose. One Undo brings them all back, and locked cards stay.

**Improved**
- A busy board keeps up while Claude adds to it: on a board of 160 sticky notes each new card now takes about half the work it did. Cockpit used to read every note on the board again, twice, for each card added, and redraw every card; now it reads only the new or changed note, and redraws only the cards that changed.
- Select words in a page Claude made and the Comment button comes up above them, as on any other card. Before, it didn't show inside pages.

## 18 December 2026 (version 0.2.104)

**New**
- A card for each chat: when a chat you started by the orb changes the board, a card for it comes up in an empty spot in view. It shows what you asked, the step it is on, a Stop button while it works, and its answer when it's done, with Open the chat. One card per chat; remove it and it doesn't come back.
- Save a picture as a file: right-click a picture card, More, Save as a file. It goes to your Downloads folder (a second copy is named "(2)"), and the message has Show in folder. Claude can save one into a folder you name.
- Claude can move a whole group with everything in it, folded and nested groups too, beside another card or group, clear of what else is there. Before, it moved cards one by one.
- Every kind of card in one list: press ? and pick Kinds of card. There are 22, from sticky notes to tours and chats, each with a line on what it's for. The website has the same list.

**Improved**
- Claude can add highlights to a document and keep the ones already there. Before, new highlights replaced the old ones.
- Making a tour's or listen card's audio can be stopped: Stop on the card, or in Settings, Voice. What is already made is kept, and Make its audio goes on from there.
- When the natural voice can't start (on a busy computer, for example), the card now says so and which system voice speaks instead, with Try again. Cockpit also tries again by itself a few minutes later. Before, it switched to the system voice with no word and didn't try again until Cockpit restarted.
- The audio line names the voice plainly: "Making the audio in the Heart voice: 3 of 24", not "Heart's audio", which read like a card's name.
- Text you highlighted in Word now shows highlighted on the card and full screen, in its own colour. Before, the preview dropped it.
- Drop a group inside another group by mistake and Cockpit says so, with Take it out: the group and what's in it go back just to the right of the other group.
- Claude finds a card by what it says, not only by its title: asked for "the note about Julie", it finds a sticky whose title is something else but whose text mentions Julie, and is shown the line the words are in. It only finds cards it is allowed to see.

**Fixed**
- On a crowded board, a diagram Claude drew could land thousands of pixels above everything, out of sight. New work now goes beside or below what's there, never further than just to the right of it.
- A page or file Claude shows no longer lands inside, or half across, a group in the middle of your view. It goes beside the group; Claude puts it into a group only when it means to.

## 18 December 2026 (version 0.2.103)

**New**
- Select some words on a card, or in a card open full screen, and a Comment button shows just above them. The comment box opens with those words quoted over it, and the comment keeps them, so you and Claude both see which words it is about. Take the quote off with its ×.
- Your own comments can be edited: the pencil beside Delete. An edited comment says so.
- Claude can explain something for you to listen to: ask it to talk you through what was done, what was found and why, and it puts a listen card on the board, a story told in parts. Listen says it in the voice your tours use, with its words on the card and the sentence being said lit; a click on a part or a sentence plays from there. Its audio is made in the natural voice as Claude makes it, and Save as audio file in its menu gives one file to listen to away from the board.

**Improved**
- In a walk-through, a Watch out step in the bar, and the bar's edge while you're on it, are in that mark's own colour, as in the text, instead of yellow for every step.
- A click beside a card open full screen no longer closes it: Esc or × closes it.
- Dragging across the words of a note you aren't writing in selects them, instead of only putting the cursor there.
- Focus is calmer: only the cards in focus show. Every other card, group, arrow and pen drawing is out of sight where it is, and nothing moves. Put aside on the Focus bar lists them, each group's cards under its name and a diagram as one line, with a box to find one on a big board. Click one to bring it beside the cards in focus, open; click it again to put it back. Bring everything back puts it all where it was. Before, every other card was folded into a busy column at the side.
- Claude's strongest marks on a document now say Watch out instead of Risk, which read as too alarming, and a walk-through says "Watch out" when it gets to one.
- Card menus are shorter: 12 rows at most. Add a caption is in the menu itself, since nothing on a card offers it until it has a caption. The rarer items moved under More: a table's Filter rows (a cell's menu still has it), Clear results on flashcards, a chart's Show the table, a draft's Make it a message or Make it an email, and a tour's Make its audio now (its card has a button for it). A sticky note's Duplicate is in the menu itself.
- Claude can focus on a group by its title (its cards, in reading order), and can bring back a group it took off.
- When Cockpit is stuck, Claude says so ("isn't answering: it isn't running, or it's stuck and restarting itself") instead of saying it isn't running while its window is open.
- A folded group is a short bar, only as long as its words, instead of a thin strip as wide as the group is open.
- Claude adds cards much faster on a busy board. After each card it waited up to 6 seconds to be sure it could name it, and kept the window busy checking, so the board lagged, full screen too, while Claude worked. A sticky took about 12 seconds on a big board; it takes about 5 now on the same busy test PC.

**Fixed**
- Claude working on a board you aren't looking at no longer rearranges the one you are. Asked to bring cards together or tidy the whole board while its work is elsewhere, it is told which board you're on and asked to say which it means; nothing moves until then. Putting a card in a group on its own board works there now, even a tucked or folded group, which stays as it is with the card inside. Before, it did nothing, or brought the group out of its tray in the middle of the board you were reading. Opening, folding, tucking or tidying a group on another board, and lining up, comparing or focusing cards there, now tell Claude to go to that board first, instead of quietly doing nothing.
- A Cockpit that stopped answering while its window stayed open (Claude kept saying it wasn't running) is now stopped by the next start, which takes over, so it comes back by itself. Cockpit also notes when it was stuck and on what, to find out why.
- On a busy board, Claude's tour could fail on a card it had just made ("No card c130"), as Claude only knew the first 100 cards' names. It knows every card it made or saw now.
- The buttons under "Start the tour?" no longer wrap onto two lines.
- A group could be gone after Bring everything back. When Claude turned Focus on, a group it had made looked empty while its cards were moved aside, so Claude took it off. A group is never taken off as empty in Focus now.
- A chat that started listening for the board twice heard everything twice. The second listener now stops at once and says the first one is still running.
- Opening a folded group no longer takes in what sits under its bar. A group or card in the way moves down below it, with what is under it, instead of becoming part of the group and getting dragged along with it from then on.

## 18 December 2026 (version 0.2.102)

**New**
- A tour card's right-click menu has the tour's own controls: Start from a stop, sound on or off, Voice, Speed, and Make its audio now. The voice and speed you pick there are used for every tour.
- Settings > Voice has Make all now, which makes the audio of every tour on every board, and says how many tours are ready. Make tour audio ahead (off unless you turn it on) makes each new tour's audio by itself, as Claude makes it.

**Improved**
- A tour Claude made always says under Take the tour which voice speaks it and where its audio stands: ready, being made (how far, and about how long more), not made yet (Make its audio), sound off (Turn on), or the system voice (Get natural voices).
- Tour audio is made only when you ask: on the card, with Start when ready, with Make all now, or by itself with Make tour audio ahead on. It no longer starts by itself whenever a tour comes on the board, and Cockpit makes it in the voice you picked, even with the window closed.
- The voice pack is now called Natural voices everywhere. If you have the earlier one, Cockpit gets the new one by itself: there's no Update to press and no old pack to remove.

**Fixed**
- Tooltips show above the tour panel instead of behind it.

## 18 December 2026 (version 0.2.101)

**Improved**
- Cockpit makes tour audio itself now, not the window, about three times as fast, using every core of the processor at low priority. It carries on with the window closed, so a tour Claude makes is usually ready by the time you open it. While it works it takes about 1 GB of memory, and it gives it back a minute after. If you already have the voice pack, Settings > Voice offers the update (345 MB); the voices you have aren't downloaded again, and the old model is removed once the update is done. Settings > Voice also shows how many sentences are left to make.
- A tour has a sound button of its own, beside the voice menu (M still works). Turn it off and the words just show.
- Paused, Next and Back go through a tour at your pace: the stop shows, and nothing is said or timed until you press Play.
- Tours in the voice pack's voice say how far their audio is. The tour card shows "Audio ready", or how many sentences are made and about how long more, with Make it first to do that tour before the others. Starting a tour whose audio isn't made offers Start now (the system voice speaks it) or Start when ready, which waits and starts by itself.

**Fixed**
- A tour in the voice pack's voice no longer takes most of a minute to start speaking. It made the first sentence then and there; now it speaks in the voice pack's voice only once the tour's audio is made.
- A click on the board that only closes the tour's voice menu no longer pauses the tour.
- After an update, Cockpit says "Updated to Cockpit X" with What's new again, once it has restarted. It had been saying it in the window before the restart, for a moment, and then nothing after.

## 18 December 2026 (version 0.2.100)

**Improved**
- Long lists in menus no longer take the whole window: the tour voice list, the list of boards and side menus stop at about a dozen rows and scroll.
- A card's right-click menu is shorter: 8 to 12 rows instead of 15 to 20. Pin to Quick access, Lock in place, Add a caption, Keep in view, Show in folder, Keep on Later and Open in Excel are under More (Unlock stays in the menu, and Ctrl+Shift+L still locks). Moving to another board is one side menu, with your starred or most recent boards at its top.
- It's clearer that the voice pack is Kokoro and how to use it: the voice list calls it Voice pack (Kokoro), Settings > Voice says which of its voices tours speak in, and if you picked another voice, Use it for tours switches back. Online voices show their country (Neerja (India)) instead of a row of "(Natural)".
- When a passage Claude highlights appears more than once in a document, Claude is told the first one is lit, so it can give more of the words to light another.

**Fixed**
- One Escape closes an open menu even while a tooltip is showing over it (on its ⋮ button, or a board's star in the board list). The tooltip took that Escape and the menu stayed open.
- A page card now shows in Copy as picture and in what Claude sees when it looks at the board, drawings on the page included. It used to be a blank frame.
- A page that keeps something in the browser's storage works, instead of stopping with an error.

## 17 December 2026 (version 0.2.99)

**New**
- A walk-through can be read aloud: press R or the speaker button, and each highlighted part is read with Claude's note, then it goes on to the next by itself. It uses your tour voice.
- When a tour stops on a document that has highlights, the tour panel offers Walk through its highlights (or press W). The tour waits and comes back to that stop after.
- Claude can mark a passage as a risk, such as a costly clause or a deadline. It lights up in a soft red instead of yellow, and its note says Risk.
- A voice pack for tours, if you want it: Settings > Voice > Download (119 MB, once). It's Kokoro, six natural English voices (US and UK) that run on this computer, so the words never leave it. Tours on your board are made into audio in the background and play in that voice once made; until then the system voice speaks. Remove it any time, with the audio it made.
- The voice pack downloads like an update: you see its progress, Cancel keeps what came so the next press carries on, a dropped connection is tried again by itself, and every file is checked before it's used.

**Improved**
- Settings is bigger and less crowded: each section has an icon, related settings sit together in panels, and the tour settings moved to a section of their own, Voice.

**Fixed**
- Claude no longer puts new cards where a folded section's cards go when it opens, so opening it (or a tour stopping on it) covers nothing.
- Opening a folded section with nothing in it keeps the section. Before, Claude took it off, and a tour stop that named it had nothing to show.

## 17 December 2026 (version 0.2.98)

**Improved**
- What's new is easier to read. Every entry is rewritten in shorter, plainer sentences.
- A new board's welcome notes show how to present with a tour, and what to ask an agent for.
- A few messages are clearer, such as the one when something goes wrong.
- Settings > Board has Tour voice: pick the voice every tour starts with, on this computer or online, and press Try it to hear it.
- Hover text on buttons and marks uses Cockpit's own tooltip everywhere, not the browser's plain one. It never covers the next button or row, so a click always lands on what is under the pointer.

**Fixed**
- A tour that stops on a folded section folds it again afterwards with its cards inside. Before, the section said Empty and its cards were left lying over the board.

## 17 December 2026 (version 0.2.97)

**Improved**
- Turning off the Cloud space add-on no longer hides your cloud space. Its cards stay on the board, and its icon shows a crossed-out cloud to say syncing is paused. To sync again, pick "Syncing is paused: turn it on" in the space menu, or use Settings > Add-ons.
- Keyboard shortcuts (press ?) are split into tabs: Everyday, Cards, Moving around, Tables, Drawing and Tours. The list opens on the tab for what you're doing, and each tab fits on screen. Point at a shortcut to read more about it, or search all tabs at once.
- In a tour, press F to open the current stop full screen. If the stop has two cards, they open side by side. Close full screen and the tour carries on from the same stop. The dock also stays visible during a tour, faded until you point at it.
- Tours have Laser and Pen buttons on the tour panel, as well as the keys L and D.
- When a chat with the orb gets long, a Clear the chat button appears at the end. The old chat is kept in Past chats (right-click the orb).

**Fixed**
- When you ask Claude to bring back something you removed and more than one item matches, it lists them and asks which one. Before, it guessed and could bring back the wrong thing.
- If you pick an agent with Tab in the orb and then click the board, the orb keeps that agent until you send.

## 17 December 2026 (version 0.2.96)

**Improved**
- The orb has a new look: a round, glossy bubble with dark eyes that catch the light. It's clear on both the dark and the light theme. When it's thinking, it squints and looks up. When it needs you, it hops, opens its eyes wide and sends out a ripple. When it's not available, it goes grey with its eyes shut.
- A group now moves as one package. If you put it on the shelf, tuck it away or remove it with its cards, its tour goes with it. So does any card whose arrows lead only into the group, even if that card sits outside it. They all come back together, and Recently removed lists them as one.
- In Ctrl+K each kind of thing now has its own quiet colour, on its icons and in a dot by its heading. The kinds are Recent, Recently removed, Kept, Tables and Notes. Recently removed says "Bring back". A card that went with a removed group no longer also appears in Recent. Before, picking it there brought back that card alone.

**New**
- The orb looks pleased (^ ^) for a moment after an answer arrives, then goes back to resting.

**Fixed**
- You can now type to Tell Claude while Claude starts work on the board. Before, the box could vanish and the rest of your typing went to the board. Space opened the selected card full screen, and letters went into a selected note. Now the box stays, a sticky note Claude makes meanwhile doesn't take the cursor, and Claude is told which card you had selected when you opened the box.
- If a box closes while you're typing, the rest of your typing no longer goes to the board's keys. One example is a comment thread giving way to Claude's question.

## 16 December 2026 (version 0.2.95)

A big board stays usable. Before, one could freeze for half a minute or more after Claude made a lot on it.

**Improved**
- Claude's look at the board no longer freezes the window. On a board of about 130 cards it used to hold the page still for 45 seconds or more, long enough for the browser to offer to close it. The picture now takes a few seconds, and the board keeps responding while it's made.
- Panning and zooming a big board are smoother. Before, zooming and the glide to each card Claude adds slowed the whole page at every step. So did passing the cards-out-of-view chip as you panned.
- Cards added after the board opened no longer slow it down. On a board of 130 cards, panning has about half as much to draw.
- The frame round a card Claude is working on glows a few times, then holds still. Before, it pulsed for as long as Claude worked, and the board was redrawn for it constantly.

**Fixed**
- You can comment on a card in full screen. Its bar has a comments button with the count, and Comment in its ⋮ menu opens the thread there, ready to type in. Before, it closed full screen and opened the thread on the board with the box not ready, so what you typed went nowhere.

## 16 December 2026 (version 0.2.94)

**Improved**
- Saving a link or a note for later no longer puts the Later card on your board. "Saved to Later" has a Show button to bring it up, and so do L and the dock's Later.

**Fixed**
- When a tour stop is on table cells wider than the table, the yellow ring now covers only the part you can see. Before, it ran past the table and over the board.

## 16 December 2026 (version 0.2.93)

**Fixed**
- On a Mac or Linux, Settings > Updates now offers only a version that has a download for your computer. Before, when a release had no Mac download, Update put the same version back and offered it again, over and over.

## 16 December 2026 (version 0.2.92)

The orb, from Illona: answers that keep their shape, quick starts, and any corner.

**New**
- Drag the orb to any corner of the window. Let go and it moves to the nearest corner and stays there, even after a reload. Its conversation and what it says open from that corner. To place it without dragging, right-click it and choose Move to.
- The orb's line now has quick starts: a few one-click suggestions picked from your board. An empty board offers Plan something, Draw a diagram and Make a table. A selected table offers Chart this, a note offers Make a checklist, and several cards offer Compare these. A click puts the message in the line, so you can send it with Enter or finish it first. Picking them doesn't ask Claude anything.

**Improved**
- The orb's answers keep their shape. In the conversation, a table, a list or code shows formatted. Under each answer, Copy puts it on the clipboard and Put on the board makes it a sticky note. Beside the orb, a table reads as its cells instead of | marks.

**Fixed**
- In a narrow window the orb's conversation had no room to type. It now takes the window's width.
- With the orb in the top right, Always in view now sits to its left instead of over it. You can still click and drag the orb.

## 16 December 2026 (version 0.2.91)

**Improved**
- A group's menu now lists your other boards in one "Move to another board" side menu, like a card's menu. Starred or last used boards come first, and there's a new board option. Before, it had one line per board and ran off the screen.

**Fixed**
- "Pick a day…" after you put something on the shelf now keeps it on the shelf and only sets when it comes back. Before, it came back onto the board until you picked a day.

## 16 December 2026 (version 0.2.90)

**Improved**
- Always in view is now a small card in the top right, not a line in the top middle. Long thoughts wrap instead of being cut off. After a few seconds it folds to a faint mark in the corner, and resting the pointer on the mark brings it back. Moving the pointer near the top of the board no longer brings it up over your cards.
- All your Always in view thoughts are in one list. Open it from the pencil on the card or from Settings > Add-ons. Click a thought to change it, click × to remove it, and add new ones at the bottom.

**Fixed**
- With no thoughts and no tasks, Always in view now shows nothing. Before, its "A thought to keep in view" line looked like a thought you couldn't delete.
- A table cell with more words than it shows scrolls sideways again, with Shift+wheel or a touchpad. Before, the board moved instead.

## 16 December 2026 (version 0.2.89)

**Fixed**
- The count on Cockpit's taskbar icon now counts only what's waiting for you. That means a file or page on one of your boards that you haven't opened yet, and what your chats made while Outputs is on. It no longer counts Outputs when that add-on is off, or files taken off the board long ago, so it doesn't get stuck on a number you can't clear.

## 16 December 2026 (version 0.2.88)

Fewer steps, part two: the rest of the list.

**New**
- Ctrl+K finds words inside your notes and kept files, not only their titles, and opens the page at those words.
- Ctrl+K can add what you typed to Today's tasks. It uses Todoist when it's connected, with the date it read.
- Shift+Enter in Ctrl+K reads a file or note full screen without putting a card on the board.
- Ctrl+D duplicates the selected sticky, table, study card or shape. "Duplicate" in the card menu does the same. Alt+drag leaves a copy behind.
- Drop any file on the board and Cockpit keeps a copy and shows it. Dropped words make a sticky note where they land.
- Updates now download ahead of time. When one is ready, "Restart to update" sits in the dock, so updating takes one click.
- Files no card has used for 30 days are put away automatically, with Restore. Settings > Storage turns this off.
- Rest the pointer on a card's comment bubble to see the thread, with no click. Press C on a selected card to open its comments ready to type. This doesn't work on a note, which takes what you type. When Claude answers, the reply shows beside the card for a few seconds.

**Improved**
- Put on the shelf now takes the card away at once. "Pick a day…" in the message sets when it comes back.
- Compare offers the other versions of the same file first and opens on the differences.
- Tables guess what a column holds. Numbers line up on the right as written, and TRUE and FALSE become boxes to tick.
- After you've read three links from Later or your pins inside Cockpit, a click reads the next one there too. "Open in the browser" is one click away.
- Scrolling to the end of an article from Later asks whether you're done with it.
- @Claude on a card Claude can't see no longer goes nowhere. You now get "Let Claude see it and send".
- A second Cockpit window picks up changes made in the other one.
- The welcome notes tick themselves off as you do each thing, and they're put away after a day.
- After you've used a dock button three times with the mouse, Cockpit mentions its key once.
- The comment + is easier to reach. It waits while the pointer heads for it, has a bigger landing area, and stays on a selected card.
- Ctrl+K now leads with the board you're on. Its cards, notes, history and removals come first, and the other boards' come after. A card closed on another board says which one.

## 16 December 2026 (version 0.2.87)

Fewer steps: things Cockpit used to ask or make you do, it now does or remembers.

**New**
- N makes a sticky note where the pointer is, and the view stays put. Pasting plain text on the board makes a sticky with it straight away, with Undo and "Put on Later instead".
- Ctrl+Enter in a sticky note starts the next one beside it, in the same colour.
- When you add a link or picture, a placeholder card shows where it will land while it's being read.
- Claude sees which cards you have selected and which one is open full screen. So "this card" in your chat means the one you're looking at.
- If Claude Code, Codex or another agent is on your PC and not connected yet, Cockpit offers once to connect it.

**Improved**
- Undo while in Focus ends Focus. Tidy, Line up, switching boards and the like now step out of Focus first, instead of telling you to.
- A new board opens with its name ready to type.
- Ctrl+K then Enter takes you back to what you had open before. Recent leaves out the card you're on and includes what you read full screen.
- A page, file or note you were partway through opens where you left off, with "Start from the top". Full screen stays open after a reload.
- Cards open faster. A file is read ahead while you hover over it in Later or move to it in Ctrl+K.
- When Claude rewrites a note, a table or a page, the change happens at once with Undo. Before, it asked you to Allow it first.
- A request from Claude that nobody allowed in time now waits in Questions with Do it and Don't, instead of being lost. "Go ahead" for a chat now lasts 8 hours and survives a reload.
- After an update, you see a quiet "Updated to Cockpit …" message with What's new, once.
- While Cockpit is still starting, the window waits for it instead of showing an error. A brief network hiccup while reading is tried again.
- Cockpit keeps Claude Code's board hooks up to date by itself each time it starts.

## 15 December 2026 (version 0.2.86)

**New**
- Recently removed: whatever you take off the board waits there for 30 days, even after a reload. Press Ctrl+K and click it to put it back as it was. A group comes back with its cards in their places and the arrows between them. If its spot has been taken since, it goes beside what's there now. Claude can bring back something it could see by its name.
- A group you put away, tucked or on the shelf, now says where you left off when it comes back. It shows when you put it away and the card you were last on, with Go there.
- When you present your own tour, H hides the words and L turns on a laser dot. D gives you a pen whose ink fades after a few seconds.

**Fixed**
- A dash in a PDF used to come back as a "�" when Claude read the PDF. It's now put back as a dash. The same goes for an apostrophe or quote that came back that way.

## 15 December 2026 (version 0.2.85)

**New**
- Cockpit now says it's in beta, in Settings, the README and the website. It works day to day, and it's still changing fast.

**Improved**
- Moving round a busy board with the mouse wheel no longer stops at every card. A scroll that starts on the board carries on over cards and pages until you stop. A card's own text still scrolls when you start scrolling on it, and a card with nothing to scroll moves the board.
- The walk-through's panel is smaller. It now sits in the margin beside the passage, level with it, instead of over the text at the bottom. It stays in the same place at every step. In a narrow window with no margin, it goes to the bottom centre.
- Side by side and full screen scroll more smoothly. Before, the orb's slow idle swirl redrew the screen every frame, and under full screen's frosted glass that meant redrawing the whole blur. Now it changes a few times a second at rest and stops while full screen is open.

**Fixed**
- What you type in a page in full screen now shows on its card when you close full screen. The same works the other way round.

## 14 December 2026 (version 0.2.84)

**Improved**
- The pill at the top right shows only the chats working on the board you're looking at. Tell Claude and Stop listening reach only those chats. So a chat on another board isn't told or stopped.
- A Claude Code chat now shows as working only once it uses the board. A chat busy with something else no longer shows up.

**Fixed**
- A chat stopped with Esc, or closed mid-answer, no longer shows as working for a quarter of an hour. It now disappears within seconds.

## 14 December 2026 (version 0.2.83)

**Improved**
- Only your own account can use Cockpit. Before, another person signed in to the same computer could reach your board through Cockpit's local server. Now Claude's tools carry a key that only your account can read. A Cockpit window gets the key by itself the first time it opens, after Cockpit checks that the window is running under your account. Nothing changes for you.
- A secret in Snippets whose time runs out is now written over before it's deleted. This is the same as for a secret you delete yourself.

## 14 December 2026 (version 0.2.82)

**Improved**
- Diagrams and groups now go to a chat's own board too, while you read another. A diagram lands in open space there. A group is laid out round its cards there, ready when you open that board. Your view stays put.

## 14 December 2026 (version 0.2.81)

**Fixed**
- Agents that don't name their chat, such as scripts and other tools, no longer share one board between them. Only a Claude Code chat keeps to its own board.

## 14 December 2026 (version 0.2.80)

**Improved**
- You can read one board while a Claude Code chat works on another. The chat's new cards go to the board it's working on, not the one you have open, and your view stays put. The chat is told where they went. It can still name a board to put one elsewhere.

**Fixed**
- On a board with more than 100 cards, Claude is told again which board and group each new card went to.

## 14 December 2026 (version 0.2.79)

**New**
- Step through a board part by part. Page Down and Page Up go to the next or previous part and zoom to fit it. A bar at the bottom has the arrows, the list of parts and × to close. Press a part's number to jump to it, and press 5 again to go from 5a to 5b. Esc takes you back to where you were. On a numbered board the parts follow the numbers, and a numbered heading brings the groups under it. A board without numbers goes group by group.
- The map (M) now names only the board's parts, with the number first, so the names no longer pile up. The part you're on is marked, Step through opens the bar, and a click on the map goes to that part.
- The pill at the top right says when a Claude Code chat is working, and when it's done.

**Improved**
- Keep in view shows for a while when you open Cockpit, then fades. It comes back when you move the pointer near the top, or when you return after a break. It no longer sits on a dark box.
- The Questions panel closes by itself a moment after you answer the last question.
- The eye that hides a card's contents is now always shown on sticky notes and tables.
- Back from the shelf now sits beside the group's title instead of over it.
- When Claude's change leaves cards on top of each other inside a group, the group is laid out again straight away.
- A group Claude empties is taken off the board. A group you made stays, and Claude is told it's empty.
- Claude builds each numbered part of a board as one group, so stepping through goes part by part.

**Fixed**
- A question from Claude no longer pops up during a tour. It waits and the tab counts it. It comes out when the tour ends.
- A tour stop that opens a document's walk-through now still does so after Cockpit restarts.
- A tour no longer stalls on a stop when the voice stops without finishing.

## 14 December 2026 (version 0.2.78)

**New**
- What you say or answer on the board now reaches a Claude Code chat even when it isn't listening. It arrives with your next prompt, or before the chat ends the turn it's on. A chat that leaves you a question with nobody listening is asked to start listening. Turn this on with Connect in Settings > Agents (Board messages).
- A tour Claude makes now waits for you. You see Start the tour? with Start and Not now. Nothing moves or speaks until you press Start.
- A tour stop can open a document's walk-through. The tour goes on to its next stop when the walk-through ends.
- Claude can put what it makes on another board without taking you there, when the work plainly belongs to that board's topic. It tells you where it went.

**Improved**
- The walk-through bar stays in one place at the bottom of the screen and takes the same keys as a tour. Use the arrow keys, Space, Page Up and Page Down, or Home and End. You can also type a number and press Enter.
- Tours and walk-throughs move without animation when your computer is set to reduce motion.
- Claude now explains a new topic more like a teacher. It asks your level once, starts with a short numbered document, and offers the next step.
- Placeholders and empty states use plainer words. A caption box says Add a caption, a comment box says Write a comment, and an empty group says Empty. Drag cards here. An untitled journal page shows its day.
- Claude Code reads less to work on the board. The board tools' instructions are now short enough that Claude Code reads them in full (it cuts off long ones), and a look at the board is about half as long as before.

**Fixed**
- Highlights now work on a card a chat has just shown.
- Cards no longer land on top of each other when Claude pins a caption, puts a group round a diagram or tidies.
- Quiz cards keep their explanations, and one message lists every card that needs fixing.
- Jot now says where the text went, a journal page or the journal's card.
- Finding a card by name now works with the words in any order.
- Bring back now says so when nothing was put away.
- The orb no longer turns grey while Cockpit is running.

## 13 December 2026 (version 0.2.77)

**Improved**
- Messages, settings and errors now use plainer words. A message that joined two sentences with a colon now says them one after the other, such as "Copied. Paste it into Excel". Quotes are plain straight ones.

**Fixed**
- Say a card is clicked and a panel is open over the board, such as Questions or the chat. Esc now closes only the panel. Before, it also let go of the card and you lost your place. This was seen in Safari.

## 13 December 2026 (version 0.2.76)

**Fixed**
- With a sticky note selected, Enter on a button you moved to with Tab now presses the button. A tour's Play is one example. Before, it put the cursor in the note or opened the chat.
- Focus now comes back to the board when a panel that slides out closes. Before, it was lost.
- Updating on Windows is now dependable. Before, on battery, Windows held the installer back until the charger went in, and pressing Try again meanwhile broke the update for good. Now it starts on battery too, and Try again clears the earlier try first. A download that drops or stalls carries on from where it stopped. A file still in use no longer makes the install hang. If an update stops, Cockpit opens again on the version you had and says why. The reason is the file in use, the download that kept dropping, or Windows not starting the installer. Setup.exe does the same.

## 12 December 2026 (version 0.2.75)

**New**
- Make your own tour and present it. Select cards and press Tour on the bar that appears, or pick Make a tour of this board in the board menu or Ctrl+K. Its stops are in reading order, and a group or a diagram is one stop. Put them in order, take some out and add words if you like, then press Present. You go on with Next, Space or the arrow keys. Nothing plays or moves on by itself.
- Captions can have a colour. Go to Settings > Board > Captions. Auto is white on a dark board and black on a light one. Yellow, green, pink and blue are there too.
- Settings > Board now has whether Claude's tours speak and how fast.
- Ctrl+A selects every card on the board.
- Presenting a tour now takes the keys a presentation clicker sends. Down, Space and Page Down go on. Up, Page Up and Backspace go back, and End goes to the last stop. Type a stop's number and press Enter to jump to it. B blanks the screen black and W blanks it white, and any key brings it back.
- You can remove a board together with its cards. In the board list, Remove this board now asks what happens to its cards. Move its cards to Main keeps them, as before. Remove its cards too takes them off with the board, and their files stay in your notes folder. Undo in the message brings the board and its cards back.

**Improved**
- Everything that opens over the board now follows one set of rules. Esc closes only what's on top, one thing per press. The keys go to what's on top, so a board key never acts behind a dialog, full screen or a tour. Closing something puts the cursor back where it was. Under full screen the board can't be clicked or tabbed into. Claude's questions no longer come out over full screen, a dialog or a menu. The tab shows the count, and the panel comes out when they close.
- In comments, Ask Claude is now a Send to Claude switch beside the box. When it's on, what you send goes to Claude without @Claude in your words, and it shows as to Claude. Typing @Claude still works.
- When Claude asks you something while a comment thread is open, the thread closes and the question comes out for you to answer.
- A diagram Claude drew is now tucked away as one group with one tab, whichever piece you tuck. It comes back whole.
- Claude can mark rows and values in a CSV file, as it can in a document.
- In a tour, a card's walk-through in full screen now pauses the tour and hides its panel until you close it. Before, the two sat on top of each other. Messages and the Questions panel now sit beside the tour panel instead of under it. The board's single-letter keys wait until the tour ends.
- If a stop's card is put away while the stop is shown, the tour says so straight away.
- Tables are on by default.
- Typing the start of a command in Ctrl+K, such as make a tour or settings, now puts the command first, above New sticky note.
- The notice about usage counts no longer stops single-letter shortcuts and tips while it shows.

**Fixed**
- Undo after removing a board brought its cards back but not the board itself.
- The Questions panel opened by itself when Cockpit started, if a question was waiting.

## 12 December 2026 (version 0.2.74)

**New**
- Always in view is a new add-on, off until you turn it on in Settings > Add-ons. It puts one quiet line at the top of every board, just under the tucked tabs. The line shows, one at a time, the thoughts you want to keep seeing and your open tasks. Done on a task ticks it off. To change your thoughts, use the pencil on the line, or right-click a sticky note and pick Keep in view. The line holds still while you point at it, type or drag. It steps aside in Focus, full screen and a tour, and the eye hides it for an hour.

## 11 December 2026 (version 0.2.73)

**New**
- Study cards can now ask you to type the answer. If what you type matches, it's marked right. If not, you see your answer beside the right one and say whether you had it. Claude uses these for open questions in a quiz, and it sees what you wrote. To turn one on, open Edit cards and tick Type the answer on a card without choices.

**Improved**
- When you ask Claude to change a draft from the board, it now changes it straight away instead of asking first. You keep or undo the change on the card. From the board, Claude also no longer comments on a card before it acts or asks. Its plan goes in the Do it / Don't question.
- When you ask Claude to tidy away many cards, it puts them in a group and tucks the group. Before, it tucked each card on its own.
- Tuck away is back in a sticky note's own menu, not under More.
- Moving a card to another board no longer lists every board. Star the boards you use, with the star beside each in the board list, and those are offered in the card's menu. With none starred, the 2 boards you were on last are offered. All the rest, and a new board, are under Move to another board.

**Fixed**
- The orb could turn grey for a while even though you were signed in. It happened when your PC was busy, or when a chat failed with an error that only sounded like a sign-in problem, such as a connector asking for its own sign-in. Now it stays in colour unless Claude's own check says you're signed out.

## 11 December 2026 (version 0.2.72)

**Fixed**
- On a board with many cards, Claude could change a caption you wrote on one of the newest cards without asking you first. It also asked you before changing cards it had made itself. Now it always knows who wrote what.
- With 20 boards, the most you can have, Claude was told it had room for a new board when it didn't. It put its work on the board you were on and shared that board with agents. Now it's told there's no room, and nothing is shared.

## 11 December 2026 (version 0.2.71)

**New**
- Cards can have a caption. It's a few lines for whoever looks at the board, saying what the card is and how to read it, such as where a chart's numbers come from or what to look at first in a table. Its first line peeks out on a tab above the card, and a click opens the rest. Pin it to keep it open for a walk-through or a shared screen. A pinned caption is part of its card on the board. Tidy, Line up and putting cards side by side leave room for it, and its group grows to hold it. Add one from the card's menu with Add a caption, or ask Claude to write one. Claude asks before it changes a caption you wrote.

**Fixed**
- Table formulas with fixed cells, the way Excel writes them (=B2/SUM($B$2:$B$7)), now work. Before, they showed #SYNTAX.

## 11 December 2026 (version 0.2.70)

**New**
- Claude can give you a guided tour of your board. Ask it to show you around and it makes one. The board moves to each card in turn and dims the rest. Claude rings what it's pointing at, such as a line in a note or PDF, cells in a table, a bar in a chart or part of a picture. Its words are shown and read aloud. Go on with Next or the arrow keys, pause with P, and press Ask Claude to ask about the card you're on. The tour stays on the board as a card, so you can play it again or start from any stop. The voice is one from your computer. You can pick another, change the speed, or turn the voice off and just read.

**Fixed**
- A video's card now takes the video's shape, and an audio card is just as tall as its player. Before, you got a big empty card.
- After you pressed Ask Claude in a comment, a letter typed straight away could land before @Claude instead of after it.

## 10 December 2026 (version 0.2.69)

**Improved**
- Claude can walk you through a PDF too. Once Claude marks a PDF, Cockpit draws it itself so the marked passages light up. It has notes and full screen, as a Word file does. A PDF with nothing marked keeps the usual viewer. Claude can also read a PDF's words from its card, page by page.
- Asking Claude in a comment is easier. Type @ and Cockpit offers @Claude, and Enter puts it in. Or press Ask Claude under the box. The box says when Claude will get the comment.

## 10 December 2026 (version 0.2.68)

**Improved**
- Walk-through: when Claude takes you through a file, it opens full screen with Claude's note beside each passage. Go on with Next, the arrow keys or Space, or click any highlight to jump to it. Done or Esc takes you back to the board. A card with marks has a Walk through button that starts it again.
- Claude can mark and walk you through more kinds of cards. That now includes code and text files, diffs, and notes, sticky notes too, not only Word files, articles and Markdown.
- When you ask Claude to take you through a document, it now marks that card. Before, it made a new page or diagram about it.
- On a draft email or message, the To and Subject labels now sit in one neat column. The wide gap after To is gone.

**Fixed**
- A comment naming Claude on a card made by a chat on the board didn't reach that chat once its turn had ended. Now it starts that chat again.
- Claude still couldn't always name a sticky note it had just written in the same message, when Cockpit was slow to list the new note. The fix in 0.2.66 didn't take.
- The chip at the edge that counts cards out of view could sit on a card and take its clicks. Now it moves along the edge to a free spot. If the whole edge is covered, it fades and lets clicks through.

## 10 December 2026 (version 0.2.67)

**New**
- Cards out of view are easy to find. A small chip at the edge of the board says how many are past it, and a click glides there. When nothing is in view but the board has cards, a box in the middle says where they are, with Go there.

**Improved**
- Sticky notes now show their Markdown. A table, headings, lists and code show formatted on the board, as Read shows other notes. Click to write, and it's formatted again once you click away. Sticky notes of plain lines look as before.
- A table copied from the terminal becomes a real table when you paste it into a note or onto the board. That works for tables drawn with ┌─┬─┐ lines, as Claude Code and psql draw them.

**Fixed**
- Claude's Tidy moved your private cards too, the ones it can't see. After Claude then took its own cards away, a sticky note of yours could be left far out of view. Now Tidy moves only the cards Claude can see.
- When Claude made a new board while Cockpit was minimised, what it then put there could land far out of view. The board looked empty until you pressed Bring together.
- Claude's table failed when it sent the table's rows in a form Cockpit didn't accept. Now it works.

## 10 December 2026 (version 0.2.66)

**Fixed**
- Claude couldn't name a sticky note it had just written until its next message. This was meant to be fixed in 0.2.65.

## 10 December 2026 (version 0.2.65)

**New**
- Drafts you write with Claude. An email, or a Slack or Teams message, that Claude writes for you now goes on the board as a draft card with To, Subject and Body. It no longer goes in the chat. You both edit the same draft. Claude reads your edits before it changes anything, and it changes the draft in place, with no second version. It marks what it changed until you press Keep or Undo, or type over it. Check asks the chat that wrote the draft to look again, with a word on what to look at if you like. Copy, or Open in mail to send it from your mail app. New email draft is in Ctrl+K. A draft caught in Outputs can be opened as a draft card.
- Claude can look at your board. It gets a picture of what you see, or of the cards or group it names. It uses this to check how what it made looks, or to answer about what's on your screen. Only cards it may see are in the picture, and the rest are left out. It looks only when it needs to, and you see "Claude took a look at the board".
- You can now install updates from Settings > Updates on a Mac or Linux too, with one click, as on Windows. You no longer paste a line in Terminal.
- The top of Cockpit's GitHub page now has download buttons for Windows, Mac and Linux.
- Tidy up is now on the dock, beside Bring cards together. Before, it was only in the right-click menu.
- You can drag a card out of the "more" list of tucked cards onto the board, as you can with a tab.

**Improved**
- Simpler words and fewer switches:
  - Spaces are now called boards, and sections are called groups.
  - A card or board has one switch, "Let agents see this". It replaces Share with agents and Private from agents.
  - Settings says Agents instead of Claude.
  - Extras are now Add-ons. Cloud space stays hidden unless you have a server of your own.
- Outputs is now off unless you turn it on in Settings > Add-ons. Few people used it.
- Settings > Agents lists only the agents on your computer. Chat settings show who answers. The model, folder and your own tools are under More.
- Connect now sets up Claude Code's fence round Cockpit's files, so its switch is gone from Settings.
- Notes: you choose your notes folder with a folder picker. Settings calls them plain text files, which they are.
- Connecting Todoist now has three short steps, and says it's optional.
- Quick access, Later, Snippets and Outputs on the dock each say what they're for when you point at them.
- A tip now says once that a right-click shows what you can do with a card or the board.
- An error you can't act on now says "Something went wrong" in plain words. What the server said is behind Details. Copy for Claude is still there.
- Claude now draws how something is built or how it flows as a diagram on the board. Before, it used a page or a mermaid chart.
- Claude redraws a diagram it made in place without asking you to Allow. It also takes off a group it made without asking, as long as only its own cards are in it.
- Arrows between the layers of a diagram cross less.
- A new group Claude makes no longer lands on your other cards.

**Fixed**
- After one of Claude's changes to a card failed, its next step on that card was reported as the same failure. That included a plain read.
- Claude saw only part of what it can do on the board. Its tools' instructions were too long for Claude Code, which cut them off. They are shorter now, and the details are there when Claude asks for them.
- Claude couldn't find a card it had just named with a ":" in its title, or a sticky note it had just written, until its next message.
- Claude's board search failed when it used the wrong word for the search text.

## 9 December 2026 (version 0.2.64)

**New**
- Drag a tucked tab from the top of the board onto the board, and the card comes out where you let it go. A click still brings it back as before.

**Improved**
- A card back from the shelf on its day now comes onto the board where you're looking. It's tagged "Back from the shelf" until you touch it. Before, it waited unseen among the tucked tabs. A card on another board comes out when you go there.

**Fixed**
- A card brought back from the tray no longer sends the view away. If its old spot is out of sight or covered, it comes to a free spot where you're looking, and the cards you were looking at stay put.

## 8 December 2026 (version 0.2.63)

**New**
- Claude can change a page it made in place. You keep the same card, where you put it, with its comments and what you typed. Before, you got a second copy.
- Claude can remove a space once it's empty, so "clean up and remove the space" is done in one go.
- Recent is now at the top of Ctrl+K. It shows the cards you opened or closed lately. A click goes to a card, in whichever space it's in, or puts a closed one back.

**Improved**
- Trackers are now an extra, off unless you turn them on in Settings > Extras. Their list moved there from Claude > Advanced, so Ctrl+K stays short.
- Pages Claude writes now share one clean look for headings, tables, boxes and buttons, and they come out faster.
- Diagrams keep the note under each block's name, and Claude's diagrams go right the first time more often.
- A new table or page lands clear of what's on the board. Bring together no longer stacks cards when Claude switches space first.
- When Claude keeps listening to the board, each later message is now a single line. Before, it repeated the same instructions.

**Fixed**
- When Claude switched spaces, it was told the cards of the space it left were gone.
- The orb went grey, as if Claude were signed out, when the PC was short of memory. Checking the sign-in took longer than Cockpit waited. Now a check that doesn't answer keeps the last answer.
- Claude made a new space for almost everything, even when you said which space to use. Now it puts things in the space you're looking at or the one you name. It makes a new space only when you ask, and it never waits to ask where. If it's unsure, it puts the work where you are and asks on the board.

## 7 December 2026 (version 0.2.62)

**New**
- Claude can circle cells in a table, or bars, points and slices in a chart, to show you where to look while it explains. A few words sit beside the circle.
- You can circle part of a table or a chart yourself and ask about it. Claude is told which cells or bars you circled and what they hold.

**Improved**
- Drawings on a card now show over it instead of behind it.
- The answer beside the orb is easy to read over cards.
- An error in the Cockpit window is now written to Cockpit's log on your PC, so it can be looked into.

**Fixed**
- In a table walk-through, the Back and Next buttons are no longer under the Focus bar.
- In Focus, the circles on cards folded aside no longer float where those cards were.
- A small circle round one row of a table no longer counts as circling the whole table.

## 5 December 2026 (version 0.2.61)

**Fixed**
- The orb now works in the space you're in. When you asked it to clean up, its Claude could take cards from another space you weren't looking at. Now it sees and changes only the space shown. If you ask for work in another space, it switches the board in plain sight.
- When an agent asks to remove or rewrite a card in a space you aren't looking at, the Allow now says which space.
- The orb's answer now shows in full beside it, from its first words. Before, you saw only its last few lines.
- A table or note Claude places next to a card now keeps clear of a layered diagram's sections.

## 5 December 2026 (version 0.2.60)

**Fixed**
- A diagram Claude draws in layers now stays whole. A table or note added after it no longer lands inside one of its layers. Bring together moves the diagram as one piece instead of leaving its boxes behind.

## 5 December 2026 (version 0.2.59)

**New**
- Totals by a column, straight from your rows. Right-click a cell in a column whose values repeat, like a team, a category or a month, and pick Chart totals by Team. You get a bar per team with each number column added up. You don't need to build a summary table first. From the chart's menu, switch to averages or a count of the rows. Claude can make one too.
- Chart this on a CSV or Excel file card puts its rows into a table beside it and opens a chart at once. The chart shows totals by the first column whose values repeat, such as Region or Team. If the first column is dates, it's a line.
- Paste cells copied from Excel or Google Sheets onto the board, and they become a table where your mouse is.
- Select a few cells in a table and their sum, average, min, max and count show under it, as in Excel.
- Copy a chart as a picture from its menu, ready to paste into Slack, a slide or an email.
- Copy a section as a picture. You get the section, its cards and the arrows between them, as they look on the board.
- Show the numbers on a chart's bars or points from its menu.
- Duplicate a space from the space menu. Its stickies, tables, study decks and charts are copied, so you can change the copy and the first stays as it was. Its sections, shapes, arrows and drawings are copied in the same places.
- An empty space now offers a few starters, one click each: a weekly plan, a budget with its chart, a project kickoff, and a study plan with flashcards.

**Improved**
- Drag an arrow from a card onto empty board and you now get a shape there, ready to type in. Before, you got a sticky note. If you drag from a shape, the new one is just like it, with the same kind, fill and size.
- A shape you draw now starts as an outline only. Fill it when you want to by right-clicking and picking a colour.
- A shape's words are now centred while you type them, not only once you click away.
- Charts can be any size. Drag a corner and the chart fills the card.
- Charts now show money and dates as their columns do. You see €2,050.00 in the tooltip, € on the axis and 29 Nov under the bars. The axis stops nearer the biggest value, and long labels are cut only when they must be.

## 5 December 2026 (version 0.2.58)

**New**
- You can make a shape yourself. In Draw (B), the Box tool now makes a shape you type in, the same kind Claude makes. Fill it by right-clicking and picking a colour. Make words **bold**. Drag an arrow from its side to another card. A box drawn over or round cards still marks them and offers a section. Hold Shift to draw just an outline.
- A box you drew earlier with words written in it can become one shape. Right-click its edge and pick Make it a shape. The words go inside, centred.

**Improved**
- A shape's words are never cut off. When they need more room, the shape grows to hold them, and you can't make it shorter than they are.

**Fixed**
- Double-clicking a shape to change its words no longer closes the box again straight away.
- Your board is always saved. A save that gets no answer is tried again after 15 seconds. A change still waiting when you close the window is saved too. Before, one stuck save could quietly stop every save after it.

## 5 December 2026 (version 0.2.57)

**New**
- Every page Claude makes for you to fill in now has a Send button. Press it when you're done, and what you put in goes back to the same chat that made the page. A Cockpit chat starts its next step on it. A listening chat hears it at once. Any other chat gets it the next time it looks at the board, and the page tells you how to let it know. Claude reads your answers together with the questions they sit under.
- Answers now go together. While Claude still has questions open for you, your answers wait. They go to Claude as one message when you answer the last one, instead of waking it once per answer. Send now on the Questions card sends what you've answered so far.

**Improved**
- What you do on the board now gets its reply on the board. A follow-up comes as a question on the Questions card or a comment on the card, not in the chat. Changes beyond the board, like files and commands, are still asked in the chat.
- Settings > Activity now reads plainly. It says "Claude added rows to Cockpit roadmap" instead of "did: addRows on Cockpit roadmap". Your answers and the questions they answer sit on their own lines, with who got them. A step that didn't go through shows in red with the reason.

**Fixed**
- The orb now gets its colour back within seconds of signing Claude in again. Before, it stayed grey.

## 4 December 2026 (version 0.2.56)

**New**
- Claude's diagrams now come out laid out. It works for a flow, a cycle, an org chart, a roadmap (Now / Next / Later) or an architecture in layers. Claude says what the parts are and how they join. Cockpit sizes every block to its words and places it, evenly spaced and never overlapping, with short, straight arrows. No more cut-off words or boxes on top of each other.

**Improved**
- Ask Claude how something fits together, like an app, a team or a plan, and it draws it on your board instead of text art in the chat. A roadmap comes as columns, not a table.
- Tidy and Bring together now keep a diagram whole. Its blocks move as one piece instead of being packed apart.
- A second diagram Claude draws goes under the first, so they read top to bottom.
- A block that says "2. Triage" now shows 2, not 1.

**Fixed**
- Your answer to a question Claude left on the board now reaches Claude in its next step, even when that chat wasn't listening. The Questions card says Claude has it.

## 4 December 2026 (version 0.2.55)

**New**
- Flashcards and quizzes on one card. Flip a card, press Got it or Missed it, or pick from choices, and see how you're doing. Ask Claude for flashcards from your notes and it makes a study card. It can read which ones you missed and help with those. You can start one yourself from Ctrl+K with New flashcards.
- You can let a chat go ahead. When Claude asks before changing something, choose "Go ahead in this chat", or "Don't ask again" by the orb. That chat then carries on without asking. Each change it makes says so, with Undo and Ask again beside it. Sharing a space with Claude is always asked. This replaces "Allow for a minute".
- Each space now keeps its own chats. A chat stays with the space it started in, and switching space shows that space's chat. Past chats lists this space's chats first, then the others with their space's name.
- Settings > Storage lists pages, pasted pictures, drawings and outputs that no card uses any more, with their size. One press archives them to a folder you can open, and you can empty it when you like. Nothing is deleted, and nothing from the last day is touched. Saved links that no card shows are archived only when you ask for them too.

**Improved**
- Claude no longer asks before changing or removing cards it made itself.

**Fixed**
- When Claude read a Word, Excel or PowerPoint file it had just shown you, it got "still being read" until it gave up. Now it gets the file's text.
- Pictures in a page Claude shows you, a mock beside a screenshot for example, now show when they sit in the page's own folder. Before, you saw broken-picture icons.
- When Claude fills in a page's boxes, it no longer puts back what was in another box a moment before.
- The map now keeps a section's name at the top inside the map, instead of cutting it off.

## 3 December 2026 (version 0.2.54)

**New**
- Select several cards by dragging a box round them or with Shift+click, and a bar comes up with what to do with them together. The choices are Side by side, Line up, Group and Fold. Line up puts them in a row where they are, and it stays. Group puts a section round them. You don't need a right-click or a shortcut, and you don't have to drag cards about one by one. Line up is in Ctrl+K too, and Claude can do it.
- Tips, a few to start with. Now and then a short one shows in the top right and fits what's on your board. Each is shown once, and never more than three a day. Turn off tips is on every tip, and in Settings > Board.
- Claude now asks before it's stuck. When you ask for something on cards it can't see, because nothing in the space is shared with it yet, it asks "Share this space with Claude?" with a Share button. Before, it told you where to click. Nothing is shared until you press Share, and "Allow for a minute" never shares anything.
- Claude can give Cockpit a check-up when you're stuck. It looks at what's on and off, where cards out of sight are and why (tucked, on the shelf, in a folded section), any recent errors, and whether an update is waiting. Then it fixes what it finds.
- Claude can mark what matters in a long document. In a Word file, a saved article or a markdown card, it lights up the passages you should read, such as the terms that bite, the dates and the money. Each has a short note. Claude walks you through them one at a time with Next and Back. The bar under the document starts the walk again whenever you want. Claude takes the marks off when you're done.
- The map (M) now names each section, and a click on a section or card in it takes you there. The map also shows G, which goes to a card by name.
- What's new now opens a window of every version, newest at the top, each with its New, Improved and Fixed. Older ones come in as you scroll. When an update is waiting, what it brings is at the top before you install it, with Install beside it. Before, What's new opened the GitHub release page, which only pointed back to this file.

**Improved**
- You get fewer sticky notes from Claude. Headings and labels are now plain words on the board. Steps and parts are shapes joined by labelled arrows. Lists are tables. Sticky notes are kept for notes, three or four to a space at most. Claude also knows a video or sound file plays in its card.
- Claude now has one place in Settings. Claude Code and Agents were two tabs, and now they're one tab called Claude. Connecting it, what it can see and the chat come first. Other agents and the finer settings are folded away underneath.
- Anonymous usage counts are now on unless you turn them off. They also include how often something fails. That's a count only, never the error's text, so problems can be found and fixed sooner. A notice says so once, with Turn off beside it. Nothing is sent until you've answered it. Settings > Privacy shows exactly what's sent. If you said no before, it stays off.
- Claude's board tools are on a newer UI SDK. A change that doesn't take now tells Claude why, instead of reporting "done". A badly formed request is turned back before anything changes. Stop in the chat also ends a change Claude was still waiting on.
- Cockpit now tidies up after itself. Once an update is installed, its download is removed. That download is a whole copy of the app, hundreds of megabytes each time. Logs are kept to a size. Your notes, pages, tables and files are never touched.
- Claude now uses your board without being told to. A plan, numbers to understand or present, revision notes, flashcards or a quiz, research links, a report, or a screenshot to point at now go on the board as well as into the chat, even when you don't mention it. Before, it mostly did this only when asked. We found that by trying twelve everyday requests with a fresh Claude. It also lays things out better, with a space per topic, sections in reading order, short sticky notes, the takeaway before the numbers, and quizzes that don't give the answer away.
- Claude can now read the Word, Excel and PowerPoint files on your board, and web articles you saved, in full. Before, it saw only the file's name, and it often gave up on a contract it couldn't open.
- When Claude has finished, the board now moves so you see all it made, instead of half a table off the edge. It doesn't move if you moved the board yourself meanwhile. Showing a whole space keeps cards clear of the space's name, the dock and the zoom.
- Sticky notes now show **bold**, *italic*, `code`, headings and bullets as they read, instead of the marks. Notes Claude writes come out clean.
- The cards a chat message is about now show as chips under the line, one per card, each with × to leave it out. The keys under an empty line are plain: Enter sends, Shift+Enter starts a new line, Tab asks the next agent, Esc closes. Tab goes round every agent that's set up and signed in, not just between two, and Shift+Tab goes back.

**Fixed**
- The board now asks for its cards as soon as the window opens again. The browser's own safety rule had been blocking that early start, so every window waited a little longer.
- Claude can show a space you name even when nothing in it is shared with it yet. Before, it was told there was no such space. It then asks to see the space if it needs to.
- A web link Claude added that couldn't be read now says so to Claude. Claude tells you or takes the card off. Before, it left a broken card behind.
- Claude no longer counts the welcome notes of a new board as your cards it can't see.
- A request from Claude that comes just as the window reloads now waits a moment for the board, instead of finding nothing on it.
- A Word or Excel card now shows its name while it opens, instead of "Loading…".
- In the chat line, a click on its words no longer drops you out of typing. Tab switches the agent even when the text box has lost focus. Before, it jumped from card to card on the board behind.
- A link to something Claude showed you (#/shown/…) now opens that card in full screen, instead of just the board.
- A file Claude shows you now stays visible to Claude. Before, its card wasn't shared with Claude, so once Claude added a table next to it, Claude lost sight of the file and said it was gone.
- When Claude read a Word or PDF card, it kept getting "still being read". Now each card's text is read once and kept. Before, every card was read again whenever anything was shown.
- A sticky note Claude writes now shows as it reads. Before, it opened for typing with its ** marks showing.
- A comparison table's blank top-left heading now stays blank, instead of showing "Column 1".
- Ctrl+scroll, a pinch, or Ctrl + / Ctrl − over a page card now zooms the board, as it does everywhere else. Before, it zoomed the whole window, which Edge then remembered. That pushed the tray and Claude's pill off screen. If the window is zoomed anyway, Cockpit now says so, and Ctrl+0 puts it back to 100%.
- Z now zooms to the card you have selected, even after you picked another card or moved the board since the last Z. Before, that Z went back first, and you needed a second Z. Z goes back only when nothing changed since it zoomed in.
- The map (M) now says it can be dragged, with a hand over it, and has a × to close it. Esc closes it too, so a map opened by mistake is never stuck there.
- In Focus, sections are now out of sight. Before, you saw faded frames round empty space. Bring back shows them again as they were.
- Pages Claude makes are less likely to come up blank. Claude is now told how its page scripts can break, such as a name like `top` at the top level or an unescaped quote.
- A screenshot pasted while you're in a page card, or in a text box on the board, now goes on the board as a picture card beside it. Before, nothing happened and you had to paste it into the chat.
- Claude can fill in the boxes and ticks of a page it made, in place. The page works itself out again at once. Before, Claude made a second copy of the page with the new values.
- When you're working on the board, Claude now asks its questions there, on a card with buttons. Before, it asked only in the chat you weren't looking at.
- Clear all in Claude outputs now says "Clearing…" and empties the list at once. Before, it looked as if nothing happened until you clicked again. Cleared chats are archived, not deleted. Chats untouched for 30 days are archived by themselves, so the list loads faster and is checked less often.
- Claude no longer stops seeing new cards after the computer's clock is set back, whether by a time sync or by hand. Before, it kept seeing the board as it was until the clock caught up again.

## 2 December 2026 (version 0.2.52)

**New**
- Bring cards together is a new button on the dock, next to Show everything. It packs everything in the space close together, with each section as one piece with its cards, and shows it all on the screen. Undo puts everything back. Claude can do it too.
- Claude can switch on what it needs. If you ask for a table or a journal entry while that extra is off, Claude turns it on and says so. Before, it sent you to Settings. It can also turn on the Dictionary when you ask.
- An error Cockpit can't fix by itself now comes with Copy for Claude. It copies the error and where Cockpit's log is, ready to paste to your Claude, which can fix it with you.

**Improved**
- On/off switches in Settings now show On in green, so you can see at a glance which way each is set.
- When the chat's Claude Code isn't signed in, which shows as a "401" or "OAuth" error, Cockpit now says what to do. Claude Code signs in on its own, apart from the Claude app. Open PowerShell or Terminal, type claude, then /login.

**Fixed**
- Opening a Word or Excel file, or any file, full screen now shows what its card already shows straight away. Before, you got a blank screen while the file was read again. If it's slow, it says so. If it fails, it says why, with Try again.
- The window's name is now always just "Cockpit", with no "(1) Cockpit". The count of unseen things stays on the taskbar icon.
- Claude sometimes said Cockpit wasn't open while it was. Now the window hears from the server every 20 seconds and reconnects by itself after sleep or a network change. A call that comes while it reconnects waits a few seconds for it.

## 2 December 2026 (version 0.2.51)

**New**
- Favourites: star an article or file you liked. The star is on its bar, in full screen, and in its row's menu on Later. The Later card's star tab lists your favourites, even ones that are no longer on the list.
- Find in what you're reading: in full screen, press Ctrl+F (⌘F on a Mac) to search the article or file itself, not the whole window. Every match is lit. Enter and Shift+Enter step through them. Esc closes the find and leaves the page open.

## 1 December 2026 (version 0.2.50)

**Improved**
- Cockpit opens much faster. The board is ready in a fraction of the time. Settings, the reader, search, Pinned, the chat orb and the picture editor load just after the board, so they're ready before you open them.
- A note shows its text at once. The editor appears when you click into the note or type on it, so a board full of notes opens quickly.
- Pages, PDFs and slides on the board load as they come near the screen. Pictures load as you scroll to them.
- A big board feels smoother. A message, a refresh or a note changing elsewhere no longer redraws every card, and panning and dragging no longer slow down as the board grows.
- The server no longer stalls. Checking which agents are installed, listing many notes and reading an article no longer hold up everything else.

**Fixed**
- On Windows, just opening notes made Cockpit think they had changed. The board then read them all again, several times over, each time it opened.
- An agent working on the board while Cockpit's window was covered could wait several seconds on each step.

## 1 December 2026 (version 0.2.48)

**Improved**
- Two Cockpit windows, or a page left open from before, no longer save over each other. A window that's behind now merges its changes into the newer board, card by card, and says "both kept". A change still waiting to save is sent when the window closes or reloads for an update. A save that fails is tried again.
- The day's backup of the board is taken before the first save of the day, so it holds the board as it was.
- If a note changes elsewhere while you type, your typing is kept when you close the note, archive it or go to another page. The lines you typed are added at the end. A table now merges your cells with an agent's instead of reloading over them.
- Agent changes run one at a time. Another message, an Undo or opening something can no longer knock the Allow button off. It comes back until it's answered. When an agent gives up or its chat is stopped, its pending change and its Allow go away.
- Stop in the chat works while Claude is still starting. It also reaches a change Claude has already asked the board for.
- Undo is more reliable. A toast's Undo takes back its own change, or tells you more has changed since. A removed space comes back with Undo. Undo waits while you drag. Undo never shows hidden contents or reshares a card.
- An answer or an approval goes to the chat that asked, not to every chat listening. If you click Do it or Don't while that chat isn't listening, the click waits for it. An answer stays on the Questions list, as before.

**Fixed**
- In Focus, switching to a space, making one, removing one or moving to one is refused, and agents are told to bring everything back first. Tucking a section that holds the card in focus ends Focus. Undo after Focus no longer leaves cards folded in the side column.
- A space an agent makes is now shared with agents, so they can see it.
- The cloud space: two syncs at once no longer upload a note twice. A sync that fails part-way no longer brings cards back doubled. A card you're moving keeps its place. Edits made during a sync are kept.
- Updating no longer gets stuck on "installing" when the installer fails. The page also follows the new version even if Settings was closed.
- The orb: a pending Allow shows when the orb is open, an answer always fades, and your current chat isn't replaced by one from another window.
- Renaming in Pinned, Later, spaces and snippets: Esc cancels and Enter saves once. A shape's or Later note's text no longer reverts an agent's edit. The picture editor starts clean each time.
- A command run can't start twice or repeat its output. The journal sync no longer forgets a note that was missing once. Switching spaces quickly shows the right view. Z and Esc never glide to a place in another space.

## 1 December 2026 (version 0.2.47)

**New**
- The chat with agents is now an orb under the space switcher. Click it, or press Enter on the board, and type. When you send, it folds away. Beside the orb you see what the agent is doing in plain words, then its whole answer slides in and goes. Right-click the orb for who answers, each agent's model, the folder it works in and your past chats. Claude stays running for a chat, so a follow-up is answered in a second or two instead of starting over.
- Beside the orb you also get an agent's Allow, with For a minute and No. After an answer you get Show me, which brings the cards it changed into view, and Undo, which takes back what that turn added, moved or took off. Cards you select before opening the orb go with your message.
- Diagram shapes: boxes, diamonds, databases, clouds and more, filled in soft colours, with a bold title and bullets. Double-click to type. Right-click for fill and shape. Drag from their edges to draw arrows, which can be coloured. Agents can draw whole diagrams this way, such as architectures, plans and org charts, in sections and joined by arrows.
- Getting around the board: Z zooms to the selected card, and Z or Esc goes back. Shift+Z is Focus. Alt+← and Alt+→ go back and forward through where you've looked. Tab and the arrow keys go card to card. Ctrl+arrows nudge a card. G finds a card by name. Page Up and Page Down go section to section. M shows a map of the space. Alt+drag moves a card by anywhere on it.
- A link in something you're reading now asks what to do. You can read it beside what you're reading, put it on the board, save it for later, open it in the browser or copy it. Ctrl+click still opens the browser.

**Improved**
- You can rename a picture or file card. Click the title of the selected card, press F2, or use the menu. A click on any title now selects and moves the card instead of renaming it at once.
- A comment wakes a listening Claude only when it says @Claude. Claude also gets the notes you left on that card before it.
- Every working page an agent makes ends with an "Anything else for Claude" box. It's kept with the form and read with it.
- In Focus, anything you paste or an agent adds goes folded into the column at the side. It opens where it belongs when everything comes back.
- An agent reading a picture card gets the picture itself, even when it can't open Cockpit's folder.

**Fixed**
- A working page an agent made was called "File" for a moment, so its next step couldn't find it by name.
- Pinching over a page in full screen or over a panel zoomed the whole window. That pushed the tray and the agent pill off screen.
- A card far away from everything else could make Show everything zoom out to nothing. Cards now stay within the board, and a stranded one comes back beside the rest.

## 30 November 2026 (version 0.2.46)

**Improved**
- An Allow from an agent now has a second button, Allow for a minute. An agent changing cards one at a time asks once, not once per card. Agents are also told to send several changes in one go, so one Allow covers them all.

**Fixed**
- The cloud space: a section, or any card, taken off together with another card no longer comes back after the next sync. If the VPS won't take a card off, Cockpit now says so and keeps it off your board while it tries again. Before, the card came back as new each time.
- An agent that sends a list of cards as text now works instead of failing. Claude did this for a new section's cards.
- In the chat, when you switch to another agent, it gets the earlier messages under the right name. It's Codex, not "Agent".

## 30 November 2026 (version 0.2.45)

**Improved**
- The chat is now one chat for either agent. Pick Claude or Codex under the message box for each message. The agent joining is told the conversation so far, and each keeps its own session. You can pick the model too. Default is your own setting, and Codex lists the models it offers.
- The chat finishes the moment the agent has answered. Before, Codex showed "working" for many more seconds while it shut down (16 seconds in a test). Claude's words now appear as they're written.
- Each answer says which agent and model gave it and how long it took. Every turn is also logged in `~\.cockpit\chats\timings.jsonl`, with when its first word came and when it was done.
- An agent in the chat now asks you there and takes your go there, instead of using the board's questions. Answers to those didn't reach the chat.
- With the chat open, the Questions panel slides in beside it, to its left, instead of over it. In a narrow window they still overlap, with the one opened last on top.

## 30 November 2026 (version 0.2.44)

**New**
- Chat with Claude or Codex beside the board. The round chat button in the bottom-right corner opens a panel. There you pick the agent and the folder it works in, and ask. It answers there as it works, and each tool it uses shows as one line. You can follow up, and Stop stops it. It sees and moves the cards you share, so "line up the tables in the cloud space" works. It reads files in its folder and changes them only with Can edit ticked. It runs the Claude or Codex you installed and signed in to, on your own plan. Cockpit never handles a key. Claude needs `claude auth login` once, because the Claude app's sign-in is separate. Codex needs Connect in Settings > Agents to use the board.

**Fixed**
- Pressing Allow, or any button on a message at the bottom like Undo, now closes the message at once. For Allow, it also says Claude goes ahead. Before, the message stayed up until it timed out, up to a minute, so it looked as if the click hadn't worked.

## 30 November 2026 (version 0.2.43)

**Improved**
- Settings > Agents is shorter. It lists only the agents on this computer, one row per settings file, each naming the apps that read it. Claude Code is among them. Codex's row covers the ChatGPT desktop app too, so one Connect does both. There's also a Connect all button. Agents that aren't installed fold away. What agents looked at has its own page, Activity. Keep Claude Code out of Cockpit's files moved to the Claude Code page.
- A drawing Claude shows in the chat now reaches Outputs as it's drawn, not when Claude's reply ends. If you'd connected Claude Code before, Cockpit adds this to its settings by itself.
- Drawings open at once. The icon font they use now loads after the drawing instead of holding it back, and only for drawings that use icons. Any page on the board says "Loading page…" until it shows, instead of staying blank.

**Fixed**
- Tidy, and a section Claude makes, no longer leave cards sticking out of the section. They now wait until new cards are drawn and their size is known. A section also grows round a card that turns out taller than guessed.
- If Windows briefly refuses a file Cockpit saves, such as settings, the board or counts, because another program has it open, Cockpit now tries again instead of failing.

## 30 November 2026 (version 0.2.42)

**New**
- Cockpit's board tools now work in your other agents, not only Claude Code. Settings > Agents lists Codex, Gemini CLI, Antigravity, Cursor, VS Code (Copilot), the Claude app, Grok, Windsurf and OpenCode. Connect gives the one you pick the same tools: show, snippet and the board. They're written into that agent's own settings, and the rest is left as it was. What each agent may see is set by the Other agents setting. On the board, their changes are named after them, like Codex or Gemini.

## 30 November 2026 (version 0.2.41)

**New**
- Cockpit for Linux. The same one line as on a Mac installs it for you alone, with no sudo and its own Node: `curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash`. You get Cockpit in your app menu, a `cockpit` command, its server at login, and Send to Cockpit in Files. Each release has a download for x64 and arm64. On Linux, Choose files uses your desktop's file dialog. A command opens in your terminal. A file is shown in your file manager. Files copied in your file manager paste onto the board.
- Tables: a highlight can now colour the whole row, not only the cell. Tick Whole row in Format this column. A Status column can then colour each row by its status. Claude can set it too.

## 30 November 2026 (version 0.2.40)

**New**
- Copy files in Explorer (Ctrl+C) or Finder (⌘C) and paste them on the board (Ctrl+V). Each becomes a card of the real file, as if you'd pasted its path, and stays tied to it. Pasting several at once works too. A file copied out of an app, like an email attachment, has no place on disk, so Cockpit says so. A screenshot is kept as a picture, as before.

## 30 November 2026 (version 0.2.39)

**New**
- PowerPoint decks show their real slides, as they look in PowerPoint. Text, which is what Claude reads, is a click away. The first time you open a deck, PowerPoint quietly saves it as a PDF in the background, which takes a few seconds. If there's no PowerPoint, LibreOffice does it. After that the deck opens at once until it changes. A PowerPoint you already have open is left as it is. Without either, the deck shows its text and says why.

## 30 November 2026 (version 0.2.38)

**New**
- Cockpit for Mac, without cloning it. Each release has a download for Apple silicon and one for Intel, with Cockpit's own Node inside. Paste one line in Terminal: `curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash`. Or unzip the download and double-click Install.command. It puts Cockpit.app in your Applications folder, starts the server at login and offers to connect Claude Code.

## 30 November 2026 (version 0.2.37)

**Fixed**
- The cloud space: a card that comes in from the VPS now arrives quietly. It isn't selected and has no cursor in it, so a key pressed at that moment can't empty it. A note you empty here never blanks it on the VPS either. Its text there is put back here.

## 30 November 2026 (version 0.2.36)

**Improved**
- The cloud space syncs only when something is happening. That's when you open it, when you come back to Cockpit's window if the last sync is over 5 minutes old, and a moment after you change something there. It also syncs every 5 minutes for half an hour after a change, here or on the VPS. Left alone, it makes no calls. **Sync now with the VPS** is in the space menu.
- Keyboard shortcuts (?) is reorganized. It has a search box, the eight most-used keys on top, and the rest in three columns. There are new groups for tables and for Claude's questions.
- Connecting the cloud space (Settings > Extras) now tries the VPS at once. The panel says whether it worked and how many cards are there. Its key is shown only when the VPS doesn't let Cockpit in yet, as the exact line to add there.

**Fixed**
- After an update, Cockpit reloads into the new version by itself again, even with Settings closed.
- The cloud space's panel in Settings no longer makes the Extras page scroll sideways. Its message no longer flashes past in a toast.

## 30 November 2026 (version 0.2.35)

**New**
- The cloud space is an extra you turn on in Settings > Extras. It's one space whose cards are also kept on your VPS, in Kokoro, so a Claude session there can work on them with you. Its sticky notes and tables sync while you have it open, about every minute and a moment after a change. A card changed on both sides keeps both versions. Connect it in Settings, then make it from the space menu.

**Improved**
- Tables: Ask Claude about this is now on every cell, when a Claude chat is listening. On a formula or a block, Claude walks you through it. On one cell, it tells you about it.
- Claude now knows a card's number lasts only while the Cockpit window stays open. After a reload, it looks again before using one.

**Fixed**
- The Allow box for many changes at once now stays on screen. Each line is short, and past six the rest are counted. The box scrolls. A longer list gives you longer to answer.
- In the Mac app, a right-click on the text in a card, like a table cell or a note, opens Cockpit's menu again, not the Cut/Copy/Paste one. Right-clicking text you're typing in still gives Cut/Copy/Paste.
- A card dropped onto a section's cards and moved beside them sometimes stuck out of the section. The section now always grows to hold it.

## 29 November 2026 (version 0.2.34)

**Improved**
- Updates: Settings shows how far the download is, like "Downloading… 23 of 45 MB". It still shows this after you close and reopen Settings. When a download fails, it offers Try again and gives the reason. A dropped connection is tried again by itself, up to three times.
- Questions: the panel slides in when the pointer rests on its tab, and away with a click anywhere else. An answer you started typing stays there until you send it.
- The old Questions card isn't needed any more. Questions live in the panel at the side.

## 29 November 2026 (version 0.2.33)

**New**
- Questions slide in from the side of the screen, in any space. A tab on the right edge says how many are waiting. A new question from Claude opens it by itself. No Questions card is brought onto the board any more.
- Tables show their cell names, as in Excel. Letters run over the columns and numbers beside the rows. A click on one selects that column or row.
- Your comment on a card Claude can see goes straight to a Claude chat that's listening.

**Improved**
- A walk-through now puts its table in Focus until you press Done.
- Highlight rules leave a total row out.
- A chart is named by its kind and cells, like "Bar chart, A1:C5". Claude no longer mixes it up with its table.
- Claude can make a card and use it in the same go.
- When Cockpit updates itself, a listening Claude chat is told. It starts listening again once Cockpit is back.

**Fixed**
- Ask Claude about this now names the table, not its inner id.

## 29 November 2026 (version 0.2.32)

**Improved**
- Questions: the card shows only the questions asked in the space it's in. Older answers fold away below.

## 29 November 2026 (version 0.2.31)

**Improved**
- Questions: your answer goes straight to a Claude chat that's listening. There's no "Tell Claude I've answered" click any more. The card says when Claude has it.
- Questions: the card shows what's waiting in its own space, newest first. Questions from other spaces and older answers fold away below, one click to open.

**Fixed**
- Tables: Format this column… no longer closes the moment it opens.

## 29 November 2026 (version 0.2.30)

**New**
- On a Mac, Cockpit.app is now a Mac app of its own. Cockpit has its own window, with Cockpit in the menu bar and the Dock, and no browser is needed. Closing the window keeps the board open, so Claude can still use it. The Dock icon brings it back, and ⌘Q quits. If you cloned Cockpit, run `npm run setup:mac` to get it.

**Fixed**
- Tables: the cells you select stay selected while you answer Claude about them in the Questions card, Tell Claude or another card. A click on empty board, a click in another table, or Esc lets them go.

## 29 November 2026 (version 0.2.29)

**New**
- Tables: drag across cells, or Shift+click, to select a block. Ctrl+C copies it for Excel. Delete empties it. When you say "this", Claude sees what you selected.
- Tables: Claude can walk you through cells step by step. It lights the cells and writes each cell name in the same colour, and you press Next. To start one from a chat listening for the board, right-click a formula or a block and pick **Ask Claude about this**.
- Tables: column types. Pick Number, Currency (€, $, £, GH₵), Date, Choice (a dropdown) or Checkbox from a cell's menu, **Format this column…**. The file keeps plain values, so Excel still reads it.
- Tables: highlight rules in the same panel. You can highlight cells that are above, below, equal to, containing or empty. You can also highlight a date before today or a ticked box. There are five colours.
- Charts: select a block and pick **Make a chart**. A bar, line or pie chart card appears beside the table and follows it as it changes. Claude can make one too.

## 29 November 2026 (version 0.2.28)

**Fixed**
- After an update, Settings > Apps now shows the new version. It could still show the one before. The update also keeps a record of what it did in .cockpit\updates.

## 28 November 2026 (version 0.2.27)

**Fixed**
- Show everything (0) now brings the drawings into view too. Before, a space with only drawings, or with drawings away from its cards, could be left off screen.
- Dragging a drawing no longer draws the board's selection box behind it.

## 28 November 2026 (version 0.2.26)

**Improved**
- You can drag a picked drawing from anywhere inside its dashed outline, not only by its thin line. The pointer shows it.
- "Make a section of these cards" now appears to the right of the loop, level with its middle, and always on screen.
- Claude now also sees a drawing you pick in a space where it sees no cards, as it sees a card you select. It never sees a private space's drawings.

**Fixed**
- While Focus is on, right-clicking where a faded section lies now gives the board's menu, not the section's. The section's menu offered Tuck, Shelf and Lock.
- On a Mac, the shortcuts list now says ⌘C for copying a drawing as a picture.

## 28 November 2026 (version 0.2.25)

**New**
- Pick a drawing. Click a line on the board, such as a box's outline or a text's words, and it gets a dashed outline. Drag it to move it. Shift+click picks several. Delete takes it off. Right-click for its colour, Duplicate and "Copy as a picture", which puts a PNG on the clipboard. Ctrl+C does that too. Each is one Undo.
- Text on the board. In draw mode, the new Text tool (or T) writes words straight on the board, for labelling an area or a group. Double-click one to write it again. It moves, takes colours and copies like any drawing, and the eraser takes it.
- Draw a loop or a box round some cards and a small "Make a section of these cards" appears. Click it and the cards are in a section. The loop goes, in one Undo. You can right-click a loop any time later for the same.
- Claude sees what you have drawn. A loop round three cards is "these three". It can draw a box round cards, a line between two, or a label beside one. It can also make a section from a loop. Taking a drawing off waits for your Allow.

**Improved**
- The eraser takes out a text it touches. Undo covers every one of these changes.

**Fixed**
- If Cockpit has gone missing from Settings > Apps, an update puts it back, so you can uninstall it from there again.

## 28 November 2026 (version 0.2.24)

**Fixed**
- Setup's "Open Cockpit" now opens Cockpit as the app you installed from Edge, if you did. You no longer get a second Cockpit window beside it.
- Cockpit's icon is sharp in the taskbar, on shortcuts, in Setup and in Settings > Apps. Each size is now drawn for itself instead of scaled down.
- On a Mac, Ctrl+click on a note's text opens Cockpit's menu again.

## 28 November 2026 (version 0.2.23)

**Improved**
- Menus show only what fits what you clicked. Right-click a table cell for just the cell, its row and its column. Right-click the table's title, or use its ⋯, for the table.
- A menu no longer repeats a button that's already in front of you. That covers Comment (the bubble on the card's corner), the reader's ⋮ menu (its bar buttons), and the hover buttons on a Later or Quick access row.
- While Focus is on, the menus leave out Focus, Lock, Tuck, Shelf, Tidy and Fold all, which only get in its way.
- A table's Fold is now in its menu. "Copy for Excel" is now "Copy the table". "Copy as Markdown" is gone, so ask Claude for Markdown.
- The board's menu greys out Undo and Redo when there's nothing to undo or redo. It keeps Keyboard shortcuts, What's new, Settings and Send feedback under More.
- Compare side by side is offered only when two files, pages or notes are picked. A card's Fit to contents, Read the page again and the editor choices are under More.
- An arrow's two toggles are now one "Arrowheads" choice: One end, Both ends or None, with the current one ticked. A snippet's "Keep for…" ticks the one that's set now.
- Remove from board shows its Del key on every card. A locked section no longer offers Remove.

**Fixed**
- Right-click in text you're typing in, like a note, a table cell or an answer box, gives the usual Cut, Copy and Paste again, not the card's menu.
- Tucking or putting away the card in Focus no longer leaves Focus on with nothing in it.
- A table's ⋯ menu no longer loses "Filter rows" after you right-click a cell.
- With several cards picked, a picked section no longer counts in "these N". Share or Private now says what is true of all of them.

## 28 November 2026 (version 0.2.22)

**New**
- Sort a table. Right-click a cell for "Sort by <column>, A to Z" or "Z to A". Numbers sort as numbers, so 9 comes before 10 and 1,200 after 900. Empty cells go last. Claude can sort a table too.
- Formulas in a table, written as in Excel: =SUM(D2:D7), =B2*C2, =ROUND(D2/3, 1). AVERAGE, MIN, MAX, COUNT and ABS work too. A cell shows its result, and its formula while you edit it. Errors show as Excel shows them, like #DIV/0!. The table still opens in Excel with its formulas working. Sorting keeps a total row at the bottom, and each formula moves with its row. Claude sees both the formula and its result.
- Filter a table. "Filter rows" puts a box under each heading, and only the rows that match what you type are shown. "Showing 3 of 12 rows" appears above the table. The file keeps every row. The filter stays until you clear it.
- Draw on the board. The pen button (or B) lets you draw lines and boxes around and between your cards, in five colours, with an eraser. Each space has its own drawings. Undo takes back a stroke. Right-click the board to clear a space's drawings. Esc or Done goes back to moving cards.
- Approve on the board. When you ask Claude for a change from the board with Tell Claude, it can leave its plan in Questions with Do it and Don't buttons. Your click goes straight to Claude, so you don't have to switch to the chat to say yes. This covers changes to the board only. Anything outside Cockpit still asks in the chat.
- On a Mac, a clone set up with `npm run setup:mac` gets Cockpit.app. Open Cockpit from Launchpad or Spotlight, or keep it in the Dock. It starts the server if needed and opens Cockpit in its own Chrome or Edge window. The server also starts at login.

**Improved**
- A folded card's menu now has Unfold in it, and a hidden card's has Show its contents. Before, both were under More.
- A folded table now says how many rows it has and has an Unfold button, so it no longer looks empty.
- While Focus is on, the sections behind fade. A section whose cards moved to the side no longer looks emptied.

## 27 November 2026 (version 0.2.21)

**Fixed**
- Claude's changes on the board no longer wait for you to come back to Cockpit. Edge froze Cockpit's page when its window had been in the background a while. Claude's change then waited there and was only made when you next used the window, long after Claude had given up. Cockpit now keeps its page awake while it's open. An idle board costs next to nothing.

## 27 November 2026 (version 0.2.20)

**Fixed**
- Claude no longer does a board change twice. When Cockpit's window was slow to answer, Claude could stop waiting even though the change still went through a moment later. Claude then tried again, and a table got the same row twice. Now Claude's next call on the board tells it the earlier one went through, so it doesn't repeat it.

## 27 November 2026 (version 0.2.19)

**New**
- Choose files… in the + box now works on macOS too. It opens the Mac's own file picker.

**Fixed**
- On a Mac, Cockpit now speaks Mac. You get Show in Finder with the file selected, TextEdit in place of Notepad, Terminal in place of Windows Terminal, and "this Mac". Shortcuts are written ⌘K, ⌥⌘T and ⇧⌘L. ⌥⌘T (Tidy) and ⌥⌘G (a section) work, though Option changes the letter typed. The delete key takes cards off the board.
- On a Mac, Run on a command from Outputs works. It runs in your own shell, zsh or bash, with your PATH. Stop ends everything it started. Open in a terminal opens Terminal in its folder. PowerShell is offered when it's installed.
- On a Mac, the key that encrypts your secret snippets is kept in your Keychain, not in a file. A key already in the file moves there the next time it's used.
- Settings can find and connect to Claude Code on macOS and Linux, even when Cockpit starts outside your terminal.
- On a Mac, a quick right-click on the board or on a card opens its menu. Before, it could pick the item under the pointer and close the menu. On a card low on the screen, that item was, for example, "Stop sharing with agents".

## 27 November 2026 (version 0.2.18)

**New**
- Copy the picture. A button on an image card's strip, and in its menu, puts the picture itself on the clipboard. You can then paste it straight into a chat with Claude. A pasted picture's path is no use to an agent.
- Setup.exe. Each release now also comes with `Cockpit-Setup-<version>.exe`. Run it to install, with no admin rights. Checkboxes choose the login start, the Ctrl+Alt+K hotkey, Send to and the Claude Code connection. Cockpit then shows in Settings > Apps, where you can remove it. The zip and the one-line install work as before, and Cockpit keeps updating itself.

## 27 November 2026 (version 0.2.17)

**Improved**
- A card's menu has all its actions again: sharing (and stopping it), moving to another space, lock, pin, show in folder, read again and back to the original. Moving to another space is in the menu itself. Only things the card's own strip already has (full screen, fold, hide, open, draw, a sticky note's tuck) and Copy path are under More.

## 26 November 2026 (version 0.2.16)

**New**
- You can now draw on a picture. Choose "Draw on it" in an image card's menu, or press the brush button on the card. The picture opens large with a pen, a highlighter, arrows, boxes, circles, text, blur and crop, in six colours, with undo. Blur hides a name or a number before you share. Save, and the card shows your marked-up picture.
- Cockpit keeps the picture you started from. "Back to the original" (under More on the card's menu) returns to it. A picture from your own folders is never changed or removed. A picture pasted into Cockpit keeps its original for 30 days after the edit, then Cockpit removes it so edits don't pile up.
- Claude can draw on a picture on your board too. It can circle what it means, point an arrow at it, add a label, or blur something out.

**Improved**
- A card's menu is shorter, so it fits on the screen without scrolling. It keeps what you can only do there: comment, focus, the shelf, and sharing with agents while a card isn't shared or private yet. Things the card's own strip already has (full screen, fold, hide, open, draw) are under More. So are the rarer actions: moving to another space, pin and copy the path.
- Menus stay clear of the screen's edges. At the bottom of the screen, they show above messages.

**Fixed**
- More on a card's menu now opens its side menu. Before, it could open hidden, cut off by the menu it came from, so it looked like nothing happened.
- The dots beside More now sit apart from the word, like the other icons.

## 26 November 2026 (version 0.2.15)

**Improved**
- Claude now notices when cards on your board lie on top of each other or stick out of their section, and fixes it before saying the board is tidy. Before, it couldn't tell and asked you to look.
- When Claude puts cards in a section, it lays them out in rows inside it. "Tidy" on a section does the same.
- "Tidy what's in it" on a section's menu lays its cards out in rows with nothing on top of anything, and fits the section round them. Undo puts them back.
- When Claude leaves you a question, the Questions card now comes out to where you're looking, opened. This works even if the card was tucked away or inside a tucked section. Before, the question could sit out of sight.
- Moving a card into a tucked, shelved or folded section now brings the section back first. Before, the move failed.
- A "Stop listening" button now sits beside Tell Claude. It lets go of a chat that's listening for the board, and tells it not to start again unless you ask.
- Claude can tell which cards it made, in this chat or an earlier one, so it leaves yours alone.
- Claude can name a card by its short reference wherever it names another card (beside, arrows, focus). It keeps using that reference when a note's title changes.
- Claude can put a whole section on the shelf in one step, instead of shelving its cards one by one. It can also see what's on the shelf and when it comes back.
- When Claude needs your Allow while Cockpit is minimised or behind other windows, Cockpit's taskbar button flashes and Claude waits up to a minute for you. If nobody presses Allow, Claude is told why and asks you in the chat.

**Fixed**
- Claude no longer sees an empty board while a Cockpit dialog is open, such as the shelf's "Put away" or Settings. Before, it took that to mean Cockpit had stopped.
- Claude's changes to your board no longer stall while Cockpit's window is minimised or behind other windows. Before, a change could take minutes and Claude gave up waiting. The change then went through later anyway, so a retry did it twice. Now, if Cockpit is slow to answer, Claude is told the change may have gone through and to look before trying again.

## 26 November 2026 (version 0.2.14)

**New**
- Pages now remember what you enter. A page on your board can be one Claude makes for you, a drawing from a chat, or any HTML file. It now keeps what you type, pick or tick in it. Close Cockpit, come back, and it's all still filled in. Ask Claude for a checklist, a calculator or a trip splitter and it lands on your board as a card like that. Claude can read back what you've filled in.
- The shelf is for what you won't come back to for a week or two. Choose "Put on the shelf…" on a card, several cards or a section. It leaves the board and the tucked-away tabs, and waits on the shelf, a button in the bottom-left corner. It stays there until you bring it back, or until a day you pick: tomorrow, next week, in two weeks, or a date. On that day it comes back into the tray at the top.

**Improved**
- A card's menu is shorter. What you use now and then is under More, a side menu: show in folder, open in Notepad, pin to Quick access, copy the path, lock in place and fit to contents.
- Claude can put a card on the shelf for some days. It also knows to make anything you'll fill in as a page on your board.
- The Add box (Ctrl+K) no longer lists your whole history at once. It shows a few recent files, links, notes and tables, with "Show more" under each for the rest. Searching still looks through everything you've kept. It opens fast however much you keep.
- Tucked-away cards no longer run off the top of the screen. As many tabs as fit are shown, and the rest are under "N more". That list is searchable, and you can bring cards back from it. Before, only 12 showed and the others couldn't be reached.

## 26 November 2026 (version 0.2.13)

**Improved**
- Cards Claude makes or puts on your board no longer zoom your view to them. You stay where you are. Only when a new card lands out of sight does the view glide over, without zooming.
- When Claude lines up two cards joined by an arrow, it now leaves room between them, so the arrow and its label show.

**Fixed**
- Settings > Agents listed a message you sent with Tell Claude as "You looked at the board · could see no cards". It now reads "You told Claude: …".

## 25 November 2026 (version 0.2.12)

**New**
- You can fold a section down to a bar under its title, which says something like "3 cards in it". Use the arrow at the end of its title, its menu, or F with it selected. Its cards wait out of sight where they were, and come back when you click the bar. Drag the folded section and they move with it.
- You can tuck a section away at the top with everything in it. It becomes one dashed tab with its name, and a click brings it all back as it was. Tuck the last cards in a section and the section goes with them, so no empty box is left behind.
- Right-click inside a section for its menu. It shows what you can add there, and a sticky note lands in the section. Outside any section, the board's menu is as before.
- Claude can fold, open, tuck and bring back a section. It also sees which ones are folded or tucked.

**Improved**
- Drag a card over a section and the section lights up. Let go and the card joins it. Let go half outside and the section grows round it. Let go on top of what's in the section and the card moves beside the nearest card there, lined up.
- A section grows when something in it gets bigger, such as a table gaining rows. It never shrinks by itself. "Fit it to what's in it" does that.

**Fixed**
- "Select what's in it" picked the section, not its cards.

## 25 November 2026 (version 0.2.11)

**Improved**
- What you send with **Tell Claude** is now read as a message from you on the board. Claude looks and answers freely. Before changing anything you asked for, it writes its plan in the chat in one line and waits for your yes there.

**Fixed**
- Claude no longer sees cards you've taken off the board.

## 25 November 2026 (version 0.2.10)

**New**
- Questions from Claude now don't stop its work. When Claude needs something only you know, it leaves the question on a **Questions** card. Its best guess shows in grey where the answer goes, and Claude carries on with that guess. Type over the grey whenever you like. Enter, or the arrow in the box, keeps the guess, or you can click **Use the guess**. A question can come with a few answers to pick from, with Claude's guess marked. You can still write something else. Claude reads your answers when it next looks. Answered questions go below, and you can change an answer.
- Your view now follows Claude. A card it changes, makes or asks about, on the space you're on, glides into view when it's mostly off the screen. While Claude waits for your Allow to remove something or rewrite a note, the card it's about is framed: "Claude · wants to remove".

- **Tell Claude** works from the board. A Claude Code chat can listen for the board. It starts listening when it leaves you questions, or when you ask it to. While it listens, the note at the top right says so and has a Tell Claude button. Type a few words, or nothing, and the chat wakes up and acts on it, without you typing in the chat. The Questions card has a one-click "Tell Claude I've answered". If you change your mind, the × closes it without sending.
- When one thing Claude does would take several things away or rewrite several, you're now asked once for all of them. They're listed, with **Allow all**. If you don't allow it, none of it happens.

**Fixed**
- Claude couldn't name the Later and Snippets lists on their own, because "Later" also named the Later card. They're now called the Later list and the Snippets list.

## 25 November 2026 (version 0.2.9)

**New**
- Arrows between cards. Hover a card and drag from the dot on any side to another card. Let go on empty board and a new sticky note appears there, with the arrow to it. An arrow follows its cards as they move. Double-click it to give it a label. Right-click it to point it the other way, put a head at both ends or none, make it dashed, or remove it. Undo works on all of it. An arrow goes out of view with its card when the card is in another space or tucked away.
- Claude sees the arrows between the cards it can see. It can draw one with a label, or take one away. Taking one away waits for your Allow.
- An arrow leaves and reaches the middle of a card's side. Several arrows on one side spread around it. Drag a card close to level with a card it has an arrow to and it snaps into line, so the arrow runs straight.
- With several cards selected, a card's menu acts on all of them. You can fold, tuck, lock, hide their contents, change sticky note colours, share with agents or keep private, move to another space, archive the notes, or take them all off the board with one Undo to bring them back. Actions for one card (open, rename, copy, comment) are left out.

- Sections are titled areas on the board, behind the cards. Right-click the board for **Section here**. Or select cards and press Ctrl+Alt+G, or right-click them and choose Put these in a section. A card is in a section when its middle is inside it. Drop one in and it's there, drag it out and it isn't. Drag a section by its title and what's in it comes along. The title's menu renames it, colours it, fits it to what's in it, selects what's in it, locks it, moves it with its cards to another space, or takes it off. When you take it off, its cards stay or go too. Inside a section it's still the board, so you can drag to select, right-click and paste. Tidy leaves sections and their cards as you arranged them.
- Claude sees which section a card is in, and can put cards in a new section.
- You can see where Claude is at work. An orange frame appears round each card it reads, writes, comments on, arranges or makes. It says "Claude · reading", and so on, and fades five seconds after Claude is done. A small note at the top right shows while Claude looks at or works on the board. It stays half a minute after, for example "Claude worked on the board · 12 s ago".
- Claude can put a card in a section. The section grows to hold it, and your view follows it there. Claude can also fit a section to what's in it. A note with no title and nothing in it is now "Untitled sticky note" to Claude, not its file's time stamp.

**Improved**
- The one-line install shows how far its download has got.

## 25 November 2026 (version 0.2.8)

**New**
- Full screen has the card's menu too. Open it with ⋮ on the bar, or right-click the bar. It holds what makes sense there: open elsewhere, copy, pin, Comment, sharing with agents, moving to another space, archive and Remove from board. It leaves out what's about the board, like folding, focus, tuck and lock. Archiving a note in full screen now takes its card off the board too.

**Fixed**
- An update (Settings > Updates) rewrote the Start menu entry and Explorer's Send to > Cockpit even when they pointed somewhere else, such as another copy of Cockpit. It now refreshes them only when they point at the copy being updated. A new install can skip Send to with -NoSendTo. The installer also now ends with a success code instead of 1.

## 24 November 2026 (version 0.2.7)

**New**
- **You decide what Claude sees on your board.** Until now, Claude could read every card in every space. Now agents see only what you share with them. That means the cards you select, cards you share (right-click a card, then Share with agents), the cards in a space you share (the space menu at the top left), and cards Claude made itself. Keep a card or a whole space private and agents never see it, whatever else is set. Settings > Agents sets this for Claude Code and for other agents: Nothing, What I share (the default), or Everything except private cards. Shared and private cards show a small mark in their corner.
- **What agents looked at.** Settings > Agents lists each time an agent read or used the board, and which cards it could see then. It shows their titles, never what's in them.
- **Claude Code is kept out of Cockpit's files.** Connect now also asks Claude Code not to read your notes folder or Cockpit's own data folder directly. It gets what you share through the board instead. If Claude Code is already connected, this is added once when the new version starts. Settings > Agents turns it off. It stops Claude Code's file tools and the common shell commands. On Windows, a command that reads files another way still could. So this makes reading those folders harder, not impossible.
- **Claude gets an overview, not your contents.** When Claude looks at the board, it gets only each card's title, kind and space. It reads a card's contents (a note's text, a table's rows, its comments) only when it asks for that one card, and only if it's shared with it. Later and Snippets list titles only. A snippet's text is read one at a time, and a secret's never. After Claude does something, it hears back only whether that worked, not the whole board again.
- Claude can add a line to a shared note or rewrite it. A rewrite waits for your Allow. Claude now also hears whether it worked. Before, a change written the wrong way did nothing and Claude was told it was done.

**Improved**
- Drawings Claude shows in a chat now come to Outputs too, as artifacts do. Each is kept as a page that opens in Cockpit looking as it did in the chat. Cockpit's hook, or a mod, sends a chat's outputs. It now sends the drawing's code too, and Cockpit keeps the page.
- A sticky note's strip has a Tuck away button.
- A card's right-click menu is in a clearer order. First comes what the card does: open, copy, rename, pin. Then how it shows: fold, focus, compare, tuck. Then lock and hide, agents, and other spaces. Remove from board is last, on its own.
- Sticky notes now roll up into their strip. Use the new button on the strip, F, or right-click and choose Roll up. The note rolls up as one piece, curled corner and all. Rolled up, it shows its title (or its first line) with the roll under it. Double-click it, or press the same button, to unroll it. Fold all cards leaves sticky notes as they are.

**Fixed**
- Closing the board's right-click menu without picking anything flashed a copy of it at the top-left corner of the window. It now just fades where it was.
- Fold all cards (right-click the board) folded cards in every space. It now folds only the cards in the space you're in.

## 24 November 2026 (version 0.2.6)

**Improved**
- Pasting a link and Later now work together better. Press Ctrl+Shift+V, or select Later and paste, and the link goes straight to Later without opening on the board first. A link pasted the usual way stays on the board as before. The toast's Keep on Later too, or Keep on Later in the card's menu, also puts it on Later, under Reading, instead of taking the card away. Done reading in the card's menu ticks it off.
- A short password pasted on the board now goes into Snippets as a secret. That means 12 characters or more of mixed letters and digits, like `nkC6Hsyvm8UnRe`. Before, only 20 characters or more counted. Words with a number on the end or a date still don't.
- A snippet you keep without a name now shows its value once. Before, the same text showed twice, as its name and its value.
- Installing and updating are quicker. Cockpit is now about 250 files instead of 2,250, so it unzips in a few seconds.
- The journal is now an extra, off until you turn it on in Settings > Extras. If you already write in it, it stays on. With it off, words typed in the + box become a sticky note. Keep in the Dictionary also keeps the word on a sticky note.

## 24 November 2026 (version 0.2.5)

**Improved**
- There is now a one-line install. Paste `irm https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.ps1 | iex` in PowerShell. It downloads the latest Cockpit, checks it and installs it. You no longer wait for Windows to check a downloaded zip before Install.cmd will run.
- Opening an Excel file for the first time after you start your PC is quicker. Cockpit no longer loads its Word reader for a workbook, which alone could take several seconds. Cockpit also starts a little faster.

## 24 November 2026 (version 0.2.4)

**Fixed**
- Shortcuts now work on French (AZERTY) and other keyboards that type [ and ] with AltGr. [ and ] go to the space before or after. Alt with the 1 to 9 keys jumps to a space, with no Shift needed. Ctrl with the 0 key sets the zoom back to 100%.

## 24 November 2026 (version 0.2.3)

**Improved**
- New installs start with up-to-date welcome notes. They cover pasting links, files and images, comments, full screen and side by side, Excel cells and columns, connecting Claude Code, spaces, and hiding cards while you share your screen. One note used to say pasted links go to Later. They become cards now. Boards you already have don't change.

## 24 November 2026 (version 0.2.2)

**New**
- **Side by side.** Open two things full screen next to each other to compare them. Select two cards and press Space, or right-click and choose Compare side by side. Or press the compare button in a card's full screen and pick the other one. It can be a card, anything kept, a note, or a pasted path or link. Each side scrolls on its own and notes stay editable, so you can read one and write in the other. Drag the line between them to make one side wider. Double-click the line to even them. The bar at the bottom swaps the sides, makes both scroll together, and shows the differences between the two line by line. Each side's ✕ closes just that side. Esc closes both. Claude can open two cards side by side for you too.

## 23 November 2026 (version 0.2.1)

**New**
- Excel workbooks no longer cut off long values. Click a cell to read all of it in a bar above the sheet. Drag a column's edge on the A, B, C letters to widen it, or double-click the edge to fit its longest value. Cockpit keeps the widths for each file and sheet.

**Improved**
- Anonymous usage counts, sent only if you said yes, no longer carry a rough location. PostHog used to work out a city and country from the connection they came from. Cockpit now tells it not to.

**Fixed**
- Show in folder opened your Documents folder instead of the file's own folder when its path had a space in it. It now opens the right folder with the file selected.

## 23 November 2026 (version 0.2.0)

**New**
- **Claude works on your board with you.** In a Claude Code chat, Claude can see your board and use it. Name a card ("my sticky note Post ideas"), or select one and say "the selected card", and Claude reads just that one. It sees each card's first lines and comments. It can comment back, fold or unfold, bring a card into view, move it to another space, rename a note or change a sticky note's colour. It can add and tick off today's tasks, keep links on Later, leave snippets, and add a sticky note or a line to today's journal. It can also make and switch spaces. Everything it changes shows on the board as it happens. Taking anything away always waits for you to click Allow.
- **Spaces.** Keep more than one board. The name at the top left switches between them, makes a new one, and renames or removes one. [ and ] go to the space before or after, and Alt+1 to 9 jumps to one. A card's menu sends it to another space, and Undo brings it back. Each space remembers where you were looking.
- **Comments on cards.** Any card can have a thread, for you and for Claude. A small bubble on its corner shows how many comments, with a dot when Claude has the last word. Hover a card for a +, or use Comment in its menu.
- **Sharing your screen?** The eye on a card (or H with cards selected) hides what's in it, title too, behind a blur. The card stays where it is, and a click shows it again. You can also tuck a card away from its menu. It becomes a small tab hanging from the top edge of the screen, with its title (in its colour, for a sticky note). A click brings it back to where it was. Each space has its own tabs.
- **Paste anything on the board.** It lands where your mouse is, by what it is. An image becomes a card, and so does a link (the toast can send the link to Later instead). A key, token or password goes straight into Snippets, hidden and encrypted. A file path becomes a card. Images dropped from Explorer become cards too.
- **Extras: things you turn on yourself.** Settings has a new Extras page. Each extra stays out of the way until you turn it on there, with no key and nothing in the + box. The first two are below.
  - **Dictionary.** 128,000 English words kept on this PC, so it works without the internet. It gives meanings with examples, the pronunciation (▶ says it aloud), and words that mean the same or the opposite, each a link to its own meaning. Press D for a search bar that grows with what it finds. Or do as on a Mac: select a word anywhere (in a note, a page, a card) and press Ctrl+D, and its meaning shows right beside it. In a note, with nothing selected, it looks up the word at the cursor. "Ran" finds run and "children" finds child. Keep puts the word and its meaning in today's journal.
  - **Tables.** A grid right on the board, from the + box. It has no card around it, just its name above it (drag it by that) and a + on its right and bottom edges for a column or a row. Right-click a cell to insert or delete its row or column. Type in the cells. Tab and Enter move along, and add a row at the end. Enter after Tab goes back to the row's first column, as in Excel. Paste a block copied from Excel and it fills the cells. Copy puts it back for Excel, or as Markdown for a note or a chat. Each table is a .csv file in your notes folder (tables/), so it opens in Excel too. A table taken off the board is kept, and the + box finds it by name to put it back. One you never typed in just goes. Delete table, in its menu, moves it to the notes folder's archive. Claude can make a table on your board, read it and fill it in. Writing over all of it, or taking a row out, waits for your Allow.

**Improved**
- **Is Claude Code connected?** Settings > Claude Code now says whether Outputs and Claude's board tools are connected. A Connect button sets them up if the installer didn't, for example if Claude Code's command wasn't found then. The Outputs button is always on the bottom toolbar, and while it's empty it points there.
- **Outputs, tidier.** Each chat in the Outputs panel now folds. The newest is open, and the rest show just their name and how much they made. A click opens one. What a chat made ("18 links", "4 drafts"…) shows as chips. Click a chip to see only those, in the panel and on its card on the board. The card is named after the chat.
- **Focus on several cards.** Select two or more by dragging a box, or Shift+click. Then choose Focus on these cards from a card's menu. The cards are laid out side by side in the middle, and everything else folds into a column on the left. Bring everything back puts every card back as it was. Claude can do it too ("put Post ideas and the Note apps table side by side and focus on them").
- Claude can put a card next to another one ("put the table to the right of Post ideas"), on the right, left, below or above, in a free spot. It can also tidy the board as Ctrl+Alt+T does. Ctrl+Z undoes either.
- Claude can put a sticky note, a file or link, or a table straight into another space ("put it in Research"), without taking you there.
- After you select several cards by dragging, they're simply outlined. No box is left around them.
- Claude can show you visuals (charts, diagrams, small pages) as cards. They're drawn safely.

**Fixed**
- With a card in focus, its "Bring everything back" bar sat at the top, over the tabs of tucked-away cards. It's now just above the bottom toolbar.
- An Excel workbook on the board could jump back to its first row and column every so often. This happened on any sheet but the first, while Excel's AutoSave or OneDrive touched the file. It now keeps your place and swaps in the new cells quietly.
- Snippets' paste box could come out squashed after the card was unfolded. The browser now sizes it, and the card can never be shorter than the box.
- Rows in the Outputs panel can be dragged onto the board.

## 22 November 2026 (version 0.1.8)

**Fixed**
- Dragging a row from the Outputs panel onto the board did nothing, because the panel dimmed the board and caught the drop. The panel now opens beside the board, like Quick access, and a dragged row becomes a card where you drop it.

## 22 November 2026 (version 0.1.7)

**New**
- **Send to > Cockpit.** Right-click files or folders in Explorer, choose Send to, then Cockpit. Each one comes onto the board, a folder as a folder card, and Cockpit comes to the front. If Cockpit isn't running, it starts and they're waiting on the board. Installing or updating to this version adds the entry.
- **Choose files…** in the + box opens Windows' own Open dialog. Pick one file or several, and each becomes a card.

**Improved**
- Something Claude shows while no Cockpit window is open now comes up on the board when you next open it, within ten minutes. Before, it was only listed.

## 21 November 2026 (version 0.1.6)

**New**
- **Refer to your notes from the journal.** Type `[[` in a journal page and pick a note, with sticky notes first. It goes in as a link that reads as the note's title. Click it in the reading view, or Ctrl+click while writing, to open the note. The notes a page refers to are also listed under it. If the journal is synced to Kokoro, each page takes the text of the notes it refers to along at its end. A change to one of those notes is synced with it. Coming back from Kokoro, the page keeps just the links.

## 20 November 2026 (version 0.1.5)

**Improved**
- **Often opened** in Quick access is now choosier. Something shows there once you've opened it on three different days in two weeks. Ten opens in one sitting count as one day. It leaves by itself after a week without opening it. What's new, journal pages and anything already on the board are never listed there.

## 20 November 2026 (version 0.1.4)

**Improved**
- Settings > Updates says plainly whether you're up to date. It has a **Check for updates** button, and **Install** when there's a new version. A copy run from its code folder can check too, and says how to update it.
- Settings > Privacy says when usage counts were last sent and which days. A day that has been sent is gone from your PC, so the preview alone looked like nothing had gone.
- Settings is one sheet of glass again, and the Outputs panel lost its line of explanation at the top.

**Fixed**
- Snippets could get stuck at a fixed height and cut off its own paste box. Just clicking a resize corner, without dragging, fixed its height. Now only a real drag does. The card can't be made shorter than the paste box, and a card that's already stuck goes back to fitting its content.

## 20 November 2026 (version 0.1.3)

**New**
- **Updates.** Cockpit checks for a new release about once a day. When there is one, the Settings button gets a dot and Settings > Updates offers **Update now**. It downloads the release, checks it against the checksum GitHub publishes, installs it and reopens Cockpit. Your notes and board are untouched. You can turn the check off. If you have 0.1.2, install this version by hand once. After that it updates itself.
- **Outputs for everyone using Claude Code.** The installer offers a small Claude Code hook. It lists what each turn made under Outputs: files written or edited, drafts, commands and links. Uninstall takes it out again.
- **A daily copy of the board.** The last 14 are kept in `.cockpit/backups`.
- **Folders on the board.** Paste a folder's path, or put a pinned folder on the board, and it becomes a card with its files as a tree. Open subfolders in place. Click a file to open it as a card beside the folder, or double-click to open it in its own program. Bigger folders get a box to find a file by name.
- **Today works without Todoist.** With no Todoist connected, the Today card (T) is a simple to-do list kept on this PC. Click a task's words to change them. Tick a task off or remove it. With Todoist, you can now change and remove tasks too.
- **Keep Quick access open.** The pin at the top of Quick access keeps it beside the board while you work, until you close it or press Q.
- **Drag anything onto the board.** Rows in Later, Outputs, Quick access and a folder card all become cards where you drop them. So does a link dragged in from the browser.

**Improved**
- A new task shows on the Today card at once, and is saved to Todoist in the background.
- Settings has its sections down the left and keeps one size, so nothing jumps in after it opens.
- Trackers now add themselves. When a Claude Code chat works in a folder with a tracker, it's listed in Settings > Claude Code, and Remove takes one off for good. There's no list of paths to type. Cockpit only looks through your Projects, Desktop and synced folders for trackers if you turn that on.
- Switching sheets in a workbook is instant. The other sheets load in the background once the first is shown.
- A file's place now reads as the two folders it's in ("Coupa › Savings Tracker"), not its whole path. This applies on cards, in full screen and in Quick access. Quick access lost its long description.
- If Cockpit can't start, for example because another program is using its port, opening it now says so instead of doing nothing. Without Edge, it opens in your default browser.
- The installer says plainly when Ctrl+Alt+K couldn't be set up. Uninstall reminds you to remove a Cockpit installed as an app from Edge.
- A smaller download.

**Fixed**
- Installing or uninstalling one copy of Cockpit stopped the Ctrl+Alt+K helper of any other copy on the same PC.
- A PC without the hub listed a tracker called "hub" that couldn't be found.

## 20 November 2026 (version 0.1.2)

**New**
- **Select several cards** by dragging a box on empty board, as in FigJam. Shift- or Ctrl-click adds one. Move them together. Delete, Lock and F work on all of them. Scroll (or two fingers on a touchpad) moves around the board, and so does dragging with Space held or with the middle button.
- **Zoom buttons** at the bottom right (− and +), with **?** for the shortcuts beside them. Ctrl + and Ctrl − zoom the board. Ctrl 0 goes back to 100%.

**Improved**
- The shortcuts list is grouped: Open, Selected cards, The board, Anywhere.
- The sticky-note button in the dock is now a little sticky note, in your colour, that pops up when you point at it.
- Settings shows just the version at the bottom.

**Fixed**
- A workbook on the board sometimes jumped back to its first sheet while you were reading another one.
- Inside sticky notes, some hover shades and lines weren't drawn. This started with light mode.

## 19 November 2026 (evening)

**New**
- **Light mode.** Settings > Theme offers Light, Dark, or Like Windows. New installs follow Windows. It switches instantly, menus, notes, code and diagrams included.

**Improved**
- **Excel, Word and PowerPoint open much faster.** Cockpit makes a preview once and keeps it, so opening the same file again is instant, even after a restart. A 12 MB workbook went from about 10 seconds every time to a few milliseconds. The first read runs in the background, so the rest of Cockpit never waits for it. A workbook shows one sheet at a time and loads another when you pick it. Long sheets show their first 150 rows, with the rest a click away.
- Cards that show a document or a sheet aren't redrawn when something else on the board changes, so the board stays quick with big cards on it.
- The board's dots are bigger and easier to see.

**Fixed**
- The Snippets card couldn't be made taller. It still fits what's in it until you drag it taller, then it keeps that height. "Fit to contents" in its menu goes back.
- A draft from Claude put on the board had no way to copy it. It now has a copy button in its header, and "Copy the text" in its menu. Other text cards have them too.

## 19 November 2026 (version 0.1.1)

**New**
- **Cockpit is open source** (MIT). It installs with a double-click. Download the release, unzip it and run Install.cmd. It brings its own Node, adds Cockpit to the Start menu, starts it at login, sets up Ctrl+Alt+K, and offers to connect Claude Code. Uninstall.cmd takes it away and keeps your notes.
- **Send feedback** (Settings, right-click the board, or Ctrl+K) opens a GitHub issue with your Cockpit version and Windows build filled in.
- **Anonymous usage counts, only if you say yes.** After its first day, Cockpit asks once. If you say yes, it counts how often features are used, for example sticky notes made or Tidy used. It sends one summary a day, with the version and Windows build. It never sends what's on your board: no text, titles, links, paths or file names. Settings shows exactly what's sent and turns it off, which also forgets anything counted.
- **A welcome on first launch:** a few sticky notes that say how Cockpit works, and the Later card.

**Improved**
- New installs keep notes in Documents\Cockpit, so they never mix with other notes. Existing setups keep their folder.
- The Outputs button appears in the dock once something has arrived there.

## 18 November 2026 (night)

**New**
- **Right-click the empty board** for what applies to the whole board: a sticky note right there, fold or unfold all cards, Tidy, show everything, undo and redo, shortcuts, What's new and Settings.
- **The journal card always shows today.** On a new day it moves to the new page by itself, and J brings it back to today from anywhere. ‹ › step back through earlier days, including entries written on your phone. An earlier day is read-only until you unlock it with the lock button. If you change it, it still syncs with Kokoro.
- **Note titles.** A note has no title until you give it one, and its card says "Untitled". The journal says "Untitled Journal", and a sticky note shows it only on hover. To add a title, click the top of the card, press F2, or use "Add a title" in its ⋯ menu. The title shows only at the top of the card and never goes into the note, so the note stays plain writing. Leave it empty to remove it.

**Improved**
- Notes and text files now open in **Notepad** instead of VS Code. You can choose Notepad, VS Code or the default app in Settings.
- Select the Today, Later or Snippets card and just start typing. The words go into its box, as they already did for notes.
- **Later** rows are back to one line. On hover the buttons cover the right end of the row, like on Outputs, and ⋯ has the rest.

## 18 November 2026 (evening)

**New**
- **What's new:** this page. Open it from Settings or from the + box (Ctrl+K, then "What's new").
- **Board settings.** Pick a default colour for new sticky notes, choose how much space Tidy leaves between cards, and turn the single-letter shortcuts off if you'd rather keep only the Ctrl ones.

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
- **Later:** every row's buttons appear under its name on hover, with Copy added. They're also on right-click. Notes in Later are edited in place and can be copied or turned into a sticky note. Long links are cut off with "…" instead of scrolling sideways.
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
- **Quick access** (Q): your pins plus what you open most often. A row opens in its own program. Drag it onto the board to make a card.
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
