# Installing Cockpit

The short version is in the [README](../README.md#install). This page has every way to install, update and remove it.

## On Windows

The quickest way: open PowerShell (Windows key, type PowerShell, Enter), paste this line and press Enter.

```powershell
irm https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.ps1 | iex
```

It downloads the latest release, checks it against the checksum GitHub publishes, and runs the installer, without
Windows stopping to check each file as it does for a zip downloaded in the browser.

Or with the installer: download `Cockpit-Setup-<version>.exe` from the [latest release](https://github.com/Zukizuk/cockpit/releases/latest) and
run it. No admin rights needed. It isn't signed, so Windows may say it protected your PC. Click **More info**, then
**Run anyway**. Its checkboxes choose whether Cockpit starts at login, gets the
<kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> hotkey, is in Explorer's Send to, and connects to Claude Code. Remove it
in Settings > Apps.

Or by hand:

1. Download `Cockpit-<version>-win-x64.zip` from the [latest release](https://github.com/Zukizuk/cockpit/releases/latest).
2. Unzip it and double-click **Install.cmd**. No admin rights needed. Cockpit brings its own Node, so there's nothing
   else to install.
3. Open **Cockpit** from the Start menu, or press <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>K</kbd> from anywhere.

Each way puts Cockpit in `%LOCALAPPDATA%\Programs\Cockpit`, starts it at login, adds it to Explorer's Send to,
and (if you use Claude Code) offers to connect the two. To remove Cockpit, run **Uninstall.cmd** in that folder (or
use Settings > Apps if you installed with Setup); your notes and board are kept.

**Updates:** Cockpit checks GitHub for a new release about once a day. When there is one, a dot appears on the
Settings button; **Settings → Updates → Update now** downloads it, checks it against the checksum GitHub publishes,
and installs it. Your notes and board stay as they are. You can turn the daily check off in the same place.

Windows may warn that the installer is from an unknown publisher because the release isn't code-signed yet. Choose
**More info → Run anyway**, or build it yourself (see [Develop](../README.md#develop)).

## On a Mac

Open Terminal (Spotlight: Terminal), paste this line and press Return.

```bash
curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
```

It downloads the latest release for your Mac, checks it against the checksum GitHub publishes, and runs the installer.
Cockpit isn't notarised by Apple, so the installer takes off the mark macOS puts on downloads, rather than macOS asking
about it when Cockpit opens.

Or by hand:

1. Download the zip for your Mac from the [latest release](https://github.com/Zukizuk/cockpit/releases/latest): `Cockpit-<version>-mac-arm64.zip`
   for Apple silicon (M1 and later), `Cockpit-<version>-mac-x64.zip` for Intel.
2. Unzip it and double-click **Install.command**. It isn't signed, so the first time macOS says it can't check it:
   open **System Settings → Privacy & Security** and click **Open Anyway**. No admin rights needed, and Cockpit
   brings its own Node.
3. Open **Cockpit** from Launchpad or Spotlight, or keep it in the Dock.

Either way puts Cockpit.app in `~/Applications`, starts its server at login, and (if you use Claude Code) offers to
connect the two. Keep Cockpit.app where it is, since its login start points there (to put it somewhere else, run
the installer again with `--dir <folder>`). Closing Cockpit's window keeps the board running for Claude;
<kbd>⌘</kbd> <kbd>Q</kbd> quits it. To update, press **Install** in **Settings → Updates** (it runs the same line for you), or run the line again yourself. To remove Cockpit, run
`~/Applications/Cockpit.app/Contents/Resources/uninstall.sh` in Terminal; your notes and board are kept.

## On Linux

Open a terminal, paste the same line and press Enter.

```bash
curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
```

It downloads the latest release for your computer (x64 or arm64), checks it against the checksum GitHub publishes,
and installs Cockpit for you alone, no sudo needed, in `~/.local/share/cockpit`, with its own Node. It needs `curl`
and `python3`, which most Linux systems have.

Or by hand: download `Cockpit-<version>-linux-x64.tar.gz` (or `-linux-arm64`) from the
[latest release](https://github.com/Zukizuk/cockpit/releases/latest), unpack it and run `Cockpit/install.sh`.

Either way adds Cockpit to your app menu and a `cockpit` command, starts its server at login (a systemd user
service, or your desktop's autostart), adds **Send to Cockpit** to the right-click menu in Files (under Scripts),
and (if you use Claude Code) offers to connect the two. Cockpit opens in a window of its own when Edge, Chrome,
Chromium or Brave is installed, otherwise in your default browser. Choose files uses your desktop's file dialog
(zenity or kdialog), and pasting files copied in your file manager needs `wl-paste` (Wayland) or `xclip` (X11). To
update, press **Install** in **Settings → Updates**, or run the same line again. To remove Cockpit, run `~/.local/share/cockpit/uninstall.sh`; your notes and board
are kept. There's no Ctrl+Alt+K on Linux yet. Set a keyboard shortcut to `cockpit` in your desktop's settings.
