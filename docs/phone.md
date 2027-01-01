# Boards on your phone

See a board on your phone, even while your computer is off. It's for looking: you read what your agents made, and
nothing you do on the phone changes the board.

Only the boards you choose go. They are copied to a server of your own, and your phone reads them there. Without a
server there is nothing to turn on or to set up, and Cockpit's menus don't mention it.

## What you need

- A server you reach with SSH, running Linux, with `/usr/bin/python3` (most have it), where you can use `sudo`.
- [Tailscale](https://tailscale.com) on that server and on your phone, signed in to the same account. It's what lets
  your own devices, and nobody else's, open the page.

## Setting it up

Once for each computer:

1. Open **Settings → Add-ons**. At the bottom, press **Have a server of your own? Show what it can do**. Under
   **Boards on my phone**, type your server as `user@host` and press **Connect**.
2. Press **Set it up**. A terminal window opens, and your server asks for your password there; the panel in Cockpit goes on
   by itself once it's done. (**See what it runs** shows all of it, to read first or to run on the server yourself.) It
   does three things:
   - makes an account of its own, `cockpit-phone`, with no password, and its folder `/srv/cockpit-phone`, which your own
     account can't look in;
   - lets this computer's own key run one small script there, as that account, and nothing else;
   - shows the copies to your own devices, with `tailscale serve` on port 4790.

   It stops, with nothing changed, if that name, folder or port is used for something else. Your own account, its keys
   and your other Tailscale addresses stay as they are.
3. Open a board's menu (its name, top left) and press **Show on my phone**. A small phone beside the board's name says
   it's there and kept up to date. Point at it to see how it's doing.
4. Back in Settings, press **Open it on my phone** and point your phone's camera at the code. On an iPhone, press
   **Share**, then **Add to Home Screen** (it may be under **View More**): from then on it opens like an app.

   The phone's camera always opens the browser, never the app on your Home Screen. If that one asks for the code, press
   **Scan the code** in it and point it at the same code on your computer. Or press **Copy the code** in Cockpit, send it
   to your phone and press **Paste it** there (between a Mac and an iPhone, what you copy on one pastes on the other).

If Tailscale says HTTPS is off for your network, it gives a link to turn it on. That puts your server's Tailscale name
(such as `my-server.tail1234.ts.net`) on the public list every HTTPS certificate is on. The name is all that's there:
only your own devices can reach it.

## On the phone

- **From agents** is what your agents put on the board, newest first, with a dot on what you haven't opened.
  **Everything** is the whole board, group by group; what you tucked away is under **Tucked away**, at its top. **Board** is the board as you
  laid it out.
- Tap a card to open it full screen, and swipe for the next one. Two fingers bring it closer.
- Put as many boards on it as you like, each from its own menu. Tap the name at the top to change board.
- What you opened before opens again with no connection.
- A page an agent made works as it does on the board, but what you tick or type in it on the phone isn't kept.

A change on your computer reaches the phone within about a minute, usually much sooner. While the computer is off, the
phone shows the board as it was last sent.

## Stopping, and old copies

**Stop updating on my phone**, in the board's menu, sends nothing more of that board. Its copy stays on your phone as it
was, and looks like what it is: an amber striped band says **Old copy** and since when, its name and small pictures lose
their colour, and it moves under **Old copies** in the list of boards. What you change, make private or delete on the
board after that changes nothing in the copy.

- **Update on my phone again**, in the same menu, brings it up to date.
- To delete the copy, press **Delete** beside it in Settings, under **Boards on my phone**. Deleting the board deletes
  its copy too.

An old copy can't be made again from your computer, so it's also gone if you use another computer's code, or if your
server loses part of it.

## What goes, and what stays

What goes: pages, write-ups, notes, pictures, PDFs, Word, Excel and PowerPoint files, videos, tables, charts, diagrams,
links, drafts, flashcards, tours and your drawings. A page takes along the pictures, styles and scripts beside it in
its own folder (never a hidden file, or a shortcut to somewhere else). A chart takes only the numbers it draws, not the
rest of its table.

What stays on your computer, always:

- every board you didn't choose;
- cards you put on the shelf;
- cards kept private from agents and those in a private group, with what's drawn on them, the charts of a private table
  and the stops of a tour that show them (a board you keep private as a whole goes only if you choose it);
- snippets, commands, tasks, Later, outputs, trackers, questions, chats and folders;
- files over 20 MB (the card says so).

A card whose contents you hid goes too: the phone shows that something is there, and what it is once you tap
**Show it**. Cards you tucked away go as well, in a place of their own. To keep a card off the phone, make it private
from agents, put it on the shelf or move it to another board.

## Who can read it

Everything is scrambled on your computer before it leaves (AES-256-GCM). What opens it is a code that only your
computer and your phone have, and the code is never sent to the server. So anyone on the server, an agent working there
included, sees files it can't read: how many there are, how big, and when they came.

Two things to know:

- **The link and the QR code carry the code.** Keep them to yourself.
- **The page itself comes from the server.** Whoever can change files in its folder could change the page, and the
  changed one could read your boards when you next open it. An agent working under your own account there can't, unless
  that account gets admin rights without your password: with `sudo` set up that way, or with Docker, which amounts to the
  same. If that would matter for a board, leave it off.

If you lose your phone, remove it from your Tailscale network. Then press **Disconnect** in Settings and connect again:
that makes a new code.

## A second computer

Your phone can show the boards of two computers together. The computers themselves don't get each other's boards. On the
second one, connect to the same server and press **Set it up** there too (each computer has a key of its own). Then press
**I use Cockpit on another computer too** and type the code the first one shows under **Open it on my phone**.

## When something is wrong

- **"Your server can't be reached", on the phone:** check that Tailscale is on.
- **The small phone beside a board's name is amber:** point at it to see why. Cockpit tries again by itself, and until
  then the phone shows the board as it was.
- **"This code opens nothing here":** the computer has a new code. Press **Scan the code** and point your phone at
  the one in Settings.
- **"Permission denied", after you ran the setup:** some servers let in only the accounts their SSH settings name
  (`AllowUsers` or `AllowGroups`). Add `cockpit-phone` there.
- **A page shows without some of its data:** a page that loads files by itself while it runs can't do that on the
  phone. Everything written in it still shows.

## Taking it all off

**Disconnect**, in Settings, deletes the copies. The account, its script and the empty page stay on the server. To remove
those too, run these there:

```bash
sudo tailscale serve --https=4790 off
```

```bash
sudo userdel cockpit-phone
```

```bash
sudo rm -r /srv/cockpit-phone
```

## How it's built

- `server/lib/phone.js` decides when to send, scrambles and sends. `phone-pack.js` turns a board into an index and
  pieces, each named by what's in it, so only what changed is sent again. `phone-pictures.js` makes the small pictures:
  with the Mac's own tools, or PowerShell on Windows. On Linux there are none, and the phone shows words or an icon.
- `server/data/phone/receive.py` is the script on the server. Its top says what it's asked and what it answers.
  `setup.sh`, beside it, is what you run there once; `scripts/phone-setup.mjs` sends it there, from the terminal window.
- `web/phone/` is the phone's page, built by `npm run build` into `web/dist/phone`. It shares the board's styles and the
  parts that draw cards (`web/src/lib`), and the computer sends it to the server along with the boards.
- To try it without a server, run a second Cockpit with its own folders and connect it to `standin`. It runs the same
  script on a folder here (`phone/standin` in its data folder), and `COCKPIT_PHONE_ADDRESS` is the address you serve that
  folder's `www` at. `test/phone.test.js` and `test/e2e/phone.e2e.mjs` do this, and need Python.
