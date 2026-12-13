# Cockpit: use cases worth a video

Draft 2, 30 Nov 2026. Draft 1 listed roles; this one shows **what people would do**, step by step, so each
one can become a 60 to 90 second video. Anything marked **(new)** isn't built yet; everything else works today.

## The line under every video

Pick one:

- **"A board Claude can see, use, and ask you on."**
- "Stop reading chat. Claude puts its work where you can see it, steer it and keep it."
- "Your desk and Claude's. Same board."

## What every video shows off

1. **Your real files.** A note is a `.md`, a table a `.csv`, a deck shows its real slides. Nothing is uploaded.
2. **Claude works on the board**: notes, tables, charts, arrows, marks on your screenshots, step-by-step walk-throughs.
3. **Claude asks instead of stopping**: a question with its guess in grey, and it carries on. Your answer reaches it
   at once.
4. **You steer with clicks**: tick a plan, Do it / Don't, one Allow for many changes, a comment on a card.
5. **It keeps going without you**: Mira or Claude on the VPS fill the cloud space while you sleep.
6. **Made for screens**: H blurs private cards when you share your screen; Focus; a space per project.

---

## The top 11, ranked for videos

### 1. One sentence, a whole board

**Who:** anyone planning anything: an offsite, a launch, a move, a wedding.
**The pain:** planning starts as a blank document and fifteen tabs.

1. New board. Tell Claude: *"Plan a 3-day team offsite in Lisbon for 14 people, budget €20,000."*
2. The board fills while you watch (the frame shows which card Claude is on):
   - groups Day 1, Day 2, Day 3, each with a sticky of what happens;
   - a budget table in euros with a total, where any line over budget turns red;
   - a checklist with owners (a dropdown) and due dates, where anything late shows in orange.
3. What it doesn't know, it asks in the Questions panel with its guess: *"Hotel or guesthouse? I'll go with hotel."*
   It keeps going on the guess; you change it with one click.
4. Paste three venue links: each becomes a clean, readable card. Claude puts them in a comparison table and draws an
   arrow from the winner to Day 1.
5. Select the budget, then Make a chart. "Walk me through the total": Claude lights up the cells one step at a time.
6. Put "Book the bus" on the shelf until Friday. It comes back to the board on Friday.

**The wow:** thirty seconds from a sentence to a plan you can click on.
**Video:** blank board, the sentence, cards appear one after another, answer a question, chart, then *"Plan anything."*
**(new)** "Set up a space for…" in the + box, so this starts without opening a chat.

### 2. Stop babysitting the terminal

**Who:** developers giving Claude Code real work.
**The pain:** you either watch a terminal for an hour, or come back to find Claude stopped at a question twenty
minutes ago. And what each chat made is scattered.

1. Start the task in Claude Code. Claude puts its plan on the board as a table with a *Do it* column. You untick
   step 4 and add a row; it follows the table.
2. You go into a meeting. Claude hits a decision, asks in the Questions panel with its guess, and **doesn't stop**.
3. Back after the meeting, the panel slides in with two questions. Enter keeps the guess, or type over it; your
   answer reaches Claude at once.
4. Claude shows a before/after of the file it changed, side by side. You comment on the card *"call it retryAfter"*;
   the comment wakes Claude and it renames it.
5. It wants to delete eight old files. The Allow box lists them, and one Allow covers them all.
6. Outputs shows what every chat made today, across projects. The commands it wants you to run are in Snippets, ready
   to copy (any secret hidden).

**The wow:** you came back to decisions and results, not scrollback.
**Video:** terminal + board side by side, plan table, clock jumps ahead, questions slide in, answer, comment,
Claude fixes it, then *"Claude doesn't wait for you."*
**(new)** Claude lanes (see the feature ideas below) would let the plan table itself hand out the work.

### 3. The night shift

**Who:** anyone with an agent on a server (Mira, Claude on the VPS).
**The pain:** your AI only works while you're watching it.

1. 11 pm, to Mira: *"Compare the three CRMs we shortlisted: price per seat, limits, what people complain about. Put it
   on the board."*
2. Go to bed.
3. 7 am: open the cloud space. A comparison table (cheapest highlighted), a summary note, the sources as cards, and a
   note headed *"Questions for you"*.
4. Answer by editing the note or a cell; it syncs back, and Mira picks it up next time.

**The wow:** the board filled itself overnight.
**Video:** dark room, message to Mira, time-lapse of the night, morning, open the space, the cards are there, then
*"I went to bed. My AI didn't."*
**(new)** Questions and comments both ways in the cloud space (this evening's work) make the morning reply native.

### 4. Twelve tabs into one briefing

**Who:** analysts, students, product people, anyone researching.

1. Paste twelve links on the board: each becomes a clean article card, without ads or pop-ups. (Ctrl+Shift+V sends one
   to Later instead.)
2. Select them all: *"Group these, and tell me where they agree and where they don't."*
3. Claude makes a section per theme and moves the cards into them. It draws arrows between the cards labelled
   *contradicts* and *builds on*, and writes a synthesis note.
4. Fold the sections you're done with. Later keeps the ones worth a proper read (To check, Reading, Done).

**The wow:** the arrows. You see the argument, not a list.
**Video:** a browser with twelve tabs, paste, cards land, Claude sorts them, arrows draw, then *"Read the argument, not
the tabs."*

### 5. The incident war room

**Who:** back-end, platform and data engineers on call (a failed pipeline counts).

1. The alert fires. Copy the log files in Explorer, paste them into a new space called *"Incident 30 Nov"*.
2. Claude reads them and builds a timeline table (time, what happened, where) and a hypotheses table with a
   *ruled out* checkbox.
3. For each hypothesis it leaves the command to check it in Snippets. You run them and paste the output back.
4. It draws arrows from each piece of evidence to the hypothesis it supports, and ticks off the ones the evidence kills.
5. Once it's fixed, Claude writes the post-mortem from the board. The space **is** the record.

**The wow:** the post-mortem writes itself from what's on the board.
**Video:** red alert, logs pasted, timeline fills, hypotheses ruled out one by one, then *"Debug on a board, not in
your head."*

### 6. Design review, with marks

**Who:** front-end developers and designers.

1. Screenshot the build (Win+Shift+S) and paste it; paste the design export too. Select both, press Space: side by
   side.
2. *"What's off?"* Claude draws boxes and arrows on your screenshot (the spacing, the colour, the cut-off label) and
   makes a fix list with a severity dropdown.
3. Tick the fixes to do. Claude Code fixes them; the new screenshot goes next to the old one.

**The wow:** Claude circling the bug on your own screenshot.
**Video:** design vs build, marks appear on the screenshot, fixes ticked, after shot, then *"Review with your eyes."*

### 7. The meeting cockpit

**Who:** whoever runs the meeting.

1. Before: Claude turns the tracker export into an agenda table by team and a *"to settle"* list. The space goes on the
   shelf until the meeting day and comes back that morning.
2. During: share your screen and press H on your private cards (they blur). Focus on the agenda. Jot decisions on a
   sticky as people talk.
3. After: Claude turns the jots into an action table (owner, due date, status) and leaves the follow-up message in
   Snippets, ready to paste into Slack.

**The wow:** the follow-up is ready before the call ends, and nobody saw your private notes.
**Video:** the screen share with blurred cards, ticks during the call, action table, then *"Leave the meeting with the
follow-up done."*
**(new)** The meeting's transcript comes in by itself (from Granola or Claude's meeting notes) and becomes the decisions
table.

### 8. "What is this file asking of me?"

**Who:** anyone handed a contract, a 40-slide deck or a 12-sheet workbook.

1. Right-click the file > Send to > Cockpit (or copy it and paste). Decks show their real slides, workbooks their
   sheets, and Word documents render as pages.
2. *"What do I have to do, and by when?"* Claude makes a table of what's asked of you with due dates (late ones in
   orange), a short summary sticky, and a note on the clauses to look at twice.
3. Put each item on the shelf until a week before its date.

**The wow:** a scary file becomes a to-do list with dates.

### 9. Learn anything

**Who:** students, and anyone learning on the job.

1. *"Teach me how DNS works"* (or IFRS 16, or the Spanish past tense).
2. Claude builds a concept table and walks you through it one step at a time, and draws the idea as cards and arrows.
3. Quiz time: it asks in the Questions panel with choices. Your answers go into a score table, and the weak spots get
   highlighted.
4. Ctrl+D on any word for its meaning (Dictionary); J for today's journal page, where you write what you learned.

**The wow:** the walk-through lighting up one step at a time.

### 10. Your day in one keystroke

**Who:** everyone, once they're hooked.

1. Ctrl+Alt+K from anywhere brings Cockpit up.
2. Morning: Today's tasks (Todoist or Cockpit's own), the cards whose shelf day is today, Later's *to check*.
3. All day: Send to any file, paste any link, keep what you paste often in Snippets, Q then 1 to 9 for your pinned
   things.
4. Evening: J for the journal; Claude can add a line from what your chats made today.

### 11. Claude draws your codebase

**Who:** new joiners, and anyone inheriting a project.

1. *"Explain this repo."* Claude builds a map: the folder as a card, a section per module with a note on what it does,
   arrows for how data flows, and a table of what to read first.
2. Ask about any card; comment on one to have it explain more.
3. The space is the onboarding. Share it instead of a wiki page.

**The wow:** a diagram of your own code, drawn in front of you.
**(new)** A tour mode to step through it (see below).

---

## Outside the box: quick, fun, shareable

| Idea | How | Why it works on video |
|------|-----|-----------------------|
| Tabletop game night | The map as a picture you draw on, characters as stickies; Claude is the game master and asks *"fight or talk?"* in the Questions panel | Nobody expects it; the panel becomes the game |
| Trip planner | Places to stay as link cards, two side by side, a section per day, the visa reminder on the shelf | Pretty, and everyone travels |
| Job hunt | Applications table (status dropdown, interview dates going orange), a CV tailored per job, cover-letter paragraphs in Snippets | Very relatable |
| Interview practice | Claude interviews you through the Questions panel and scores you in a table | Interactive |
| Wedding or event | Budget with a chart, guest table, seating drawn as boxes | Everyone has planned one |
| Home admin | Bills on the shelf until they're due, receipts pasted as pictures, a monthly chart | Everyday pain |
| Video planning | A storyboard of screenshots joined by arrows, a shot list with ticks, script notes | We'd use it for these very videos |
| Phone to board | Tell Mira *"put this on my board"* wherever you talk to her; it's there when you sit down | Quick to show |
| Fitness log | Workouts with dates, a progress chart, Claude adjusting next week | Simple and visual |

---

## Features these reveal (ranked by how many videos they unlock)

| # | Feature | What it is | Unlocks |
|---|---------|------------|---------|
| 1 | **Set up a space** | "Set up a space for…" in the + box, plus ready-made sample spaces | 1, every sample, first run |
| 2 | **Tour mode** | Step through cards in the order the arrows give, full screen, with Claude's notes as captions | 4, 7, 9, 11, onboarding, our own videos |
| 3 | **Claude lanes** | Sections that hand cards to a listening Claude: drop a card in *"Claude: do this"* and it comes back in *"Review"* with the result | 2, 5: a to-do board that does the work |
| 4 | **Cloud both ways** | Comments and questions between you and the VPS agents (tonight) | 3 |
| 5 | **Share a space** | A read-only link or PDF of a space, so others see your board without installing | Every video can end with "here's the board" |
| 6 | **Morning briefing** | A card saying what changed since yesterday: new cards, what chats made, what came from the cloud | 3, 10 |
| 7 | **Meeting in** | A meeting transcript becomes the decisions and actions table | 7 |
| 8 | **Timer card** | For talks, focus sprints and quizzes | 7, 9 |
| 9 | **Live cards** | A pull request or CI status, or a number Claude keeps current | 2, 5 |

---

## How we'd make the videos

- 60 to 90 seconds each, **made-up data only**.
- One hook line; the "before" in five seconds (tabs, terminal, Excel); the board doing it; one wow moment; an end card
  with the install line.
- Recorded with the video skill: clean footage, then captions and titles.
- **First three:** 1, *One sentence, a whole board* (broadest appeal, an instant wow); 2, *Stop babysitting the
  terminal* (developers; only Cockpit does it); 4, *Twelve tabs into one briefing* (everyone researches). Then 3, *The
  night shift*, once the cloud space talks both ways.

## For you

- Which of these do you already do? Those make the most honest videos.
- Pick three to record first, and I'll write each one shot by shot, with the exact things to say to Claude.
- Which feature idea excites you most?
