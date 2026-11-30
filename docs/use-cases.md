# Where Cockpit shines: use cases first, features second

Draft, 30 Nov 2026. For Marzuk to react to; nothing here is decided.

## The problem

People install Cockpit and don't come back. It isn't missing features: they don't know what to *do* with it. A blank
board with sticky notes looks like another whiteboard. The answer isn't more features. It's showing, for the work
people already do, one flow where Cockpit makes it effortless, with a sample they can open and try in two minutes.

## What only Cockpit does (the pitch underneath every sample)

1. **Your real files, on your PC.** A note is a `.md` file, a table is a `.csv`, a card is the actual file in Explorer.
   Nothing is uploaded; it all opens in Excel, VS Code and PowerPoint too.
2. **Claude works on the board with you, and only on what you share.** It sees the cards you select or share, adds
   notes and tables, lights up cells and walks you through them, and asks for Allow before changing your things.
3. **Claude doesn't stop to wait for you.** It asks a question with its best guess and carries on; you answer when you
   like, and your answer (or a comment on a card) reaches it at once.
4. **Every chat's output lands in one place.** Outputs collects what each Claude Code chat made, across projects.
5. **Work that continues while you're away.** The cloud space lets Claude or Mira on the VPS put results on your
   board overnight; you open it in the morning.

## Samples, by who does the work

Each sample is a ready-made space (made-up data), with a note at the top: what it's for, and the exact things to say to
Claude. Three to start with; the others later.

| # | Who | Sample | The effortless part | Cockpit pieces it uses |
|---|-----|--------|--------------------|------------------------|
| 1 | Data engineer / analyst | **Meeting prep in ten minutes**: tracker export in, agenda by team, "ask the teams about" table, questions to settle | Claude turns a messy export into the tables you walk through on the call; you tick and it updates | Tables (types, highlights), questions with guesses, sections, Focus, shelf until the meeting day |
| 2 | Front-end developer | **Design review**: screenshots of the feature, before/after, Claude's marks on what's off, a fix list | Paste screenshots; Claude circles problems on them and makes the checklist; Compare shows before/after | Pasted images, Claude's mark-up, Compare, checklist table, Outputs (what each fix chat made) |
| 3 | Back-end / platform | **Bug hunt overnight**: logs via Send to, a hypotheses table, the VPS agent continuing at night | Hand Claude the logs, go home; in the morning the cloud space has what it tried and what it found | Send to, notes, table with a checkbox column, cloud space, comments that wake Claude |
| 4 | Team lead / PM | **Plan with Claude**: a plan as a table, a walk-through of it, you tick what to do | A plan you can see, change and approve in one place, kept in step with the repo | Tables, walk-through, Approve on the board, Today tasks |
| 5 | Presenter | **Talk prep**: the real deck beside your notes and the questions you expect | Slides as they look, notes beside them, H hides private cards while sharing the screen | Real slides, notes, hide (H), full screen side by side |
| 6 | Learner | **Study a topic**: Claude makes a table of concepts, walks you through it, quizzes you with questions | Learning by walking through, not reading a wall of text | Walk-through, charts, questions as a quiz |

## Ideas from Claude's own "Make something new"

Claude's Docs, Slides, Sheets, Design, Data, Whiteboard and Motion each answer "what can I make here?" in one word.
Cockpit should answer the same question on its + box, and borrow where it fits, without copying them:

| Claude has | Cockpit today | Worth borrowing |
|-----------|---------------|-----------------|
| Docs | Notes (Markdown files) | A note that is a real document: headings, a table of contents, made by Claude from a request |
| Slides | Real slides of your decks (new) | **Present the board**: Claude puts the cards of a section in order and you step through them, like slides |
| Sheets | Tables (types, formulas, charts, highlights) | Enough for now (Sheets extras set to Not now) |
| Design | Image mark-up, Compare | A sample to show it, not new features |
| Data | Charts from table cells | A small "numbers" card: a few headline figures Claude keeps up to date |
| Whiteboard | Drawings, arrows, sections | Already there; the samples should show it |
| Motion | (none) | Not a feature: use it for the sample videos |

The strongest one to borrow is the **"what do you want to make?" start**: a + box (and a first-run screen) that offers
the samples by name ("Prep a meeting", "Review a design", "Hunt a bug overnight") instead of a blank board.

## The plan

1. **Pick three samples together** (suggestion: 1, 2 and 3: your own work, a front-end friend, a back-end friend).
2. **Look at real work first.** Ask two or three people (Ann-Vanessa, Gracia, one front-end person) to show what they
   did yesterday; write down where they switched windows, copied things around, or waited on Claude. Each sample must
   fix one of those moments, or it goes.
3. **Build each sample as a space you can add**: "New space from a sample" in the space menu, with made-up data and its
   "say this to Claude" note. Only the features a sample needs get built.
4. **A 60 to 90 second video per sample** (the video skill, made-up data): the before (five windows), the after (one
   board).
5. **Put them where people look**: the + box and first run, the README, #side-projects, and a post.
6. **Check it worked**: ask the testers who installed (W1 to W3) which sample they opened and whether they kept using
   it; Cockpit's own counts show which samples get added.

## Questions for you

- Which three samples first? Are there kinds of work you see around you that this list misses?
- Whose work could we watch for an hour (step 2)?
- Should "New space from a sample" be the first thing a new install shows?
