// Files copied in Explorer (Ctrl+C), Finder (⌘C) or a Linux file manager, by where they are. A page that's pasted into only gets the files'
// names and bytes, never their paths (a browser rule), so on a paste with files the board asks here, and the server,
// which runs on the same computer, reads the clipboard itself. Read only when asked (a paste on the board), never
// otherwise. Each path then becomes a card of the real file, as a pasted path does.
import { spawn } from 'node:child_process'

function run(cmd, args, input) {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', d => (out += d))
    const timer = setTimeout(() => p.kill(), 8000)
    p.on('error', () => (clearTimeout(timer), resolve('')))
    p.on('close', () => (clearTimeout(timer), resolve(out)))
    p.stdin.end(input || '')
  })
}

// Windows PowerShell's Get-Clipboard knows Explorer's file list (PowerShell 7's doesn't); written out as UTF-8 so
// names with accents survive
const PS = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }"

// Finder: the file URLs on the pasteboard, as paths (JavaScript for Automation, which every Mac has)
const JXA = `ObjC.import('AppKit')
const pb = $.NSPasteboard.generalPasteboard
const urls = pb.readObjectsForClassesOptions($([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true }))
const out = []
if (urls) for (let i = 0; i < urls.count; i++) out.push(urls.objectAtIndex(i).path.js)
out.join('\\n')`

/** The paths in a text/uri-list (file:// lines only, %20 and the like decoded). */
export function fileUris(list) {
  return String(list || '')
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(s => s.startsWith('file://'))
    .map(s => {
      try {
        return decodeURIComponent(new URL(s).pathname)
      } catch {
        return ''
      }
    })
    .filter(Boolean)
}

/** The paths of the files on the clipboard (none when it holds no files, or on another system). */
export async function clipboardFiles() {
  let out = ''
  if (process.platform === 'win32') out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', PS])
  else if (process.platform === 'darwin') out = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-'], JXA)
  // Linux: the file manager's copied files as a URI list, from Wayland (wl-paste) or X11 (xclip)
  else {
    const list = (await run('wl-paste', ['--no-newline', '--type', 'text/uri-list'])) || (await run('xclip', ['-selection', 'clipboard', '-o', '-t', 'text/uri-list']))
    out = fileUris(list).join('\n')
  }
  return out
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, 50)
}
