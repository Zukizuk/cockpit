// "Choose files…" in the + box: the system's own Open dialog, so a file chosen keeps its real path (a browser's file
// picker only ever hands over the file's contents). The server is on the same machine, so it opens the dialog through
// PowerShell on Windows, AppleScript on macOS, or zenity / kdialog on Linux, and returns the paths picked. One dialog at a time.
import { execFile, spawnSync } from 'node:child_process'

/** Whether a command is on the PATH (Linux: which dialog the desktop has). */
const onPath = cmd => spawnSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0

const SCRIPT = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
# an owner kept on top, so the dialog comes up over Cockpit's window rather than behind it
$owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; Width = 1; Height = 1; StartPosition = 'CenterScreen' }
$owner.Show()
$owner.Activate()
$d = New-Object Windows.Forms.OpenFileDialog -Property @{ Multiselect = $true; Title = 'Put on the board'; Filter = 'All files (*.*)|*.*' }
$picked = @()
if ($d.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) { $picked = $d.FileNames }
$owner.Close()
ConvertTo-Json -Compress -InputObject @($picked)
`

// activate brings the dialog in front of Cockpit's window; the paths are split by NUL, the one character a file name can't hold
const MAC_SCRIPT = [
  'activate',
  'set picked to choose file with prompt "Put on the board" with multiple selections allowed',
  'set out to {}',
  'repeat with f in picked',
  '  set end of out to POSIX path of f',
  'end repeat',
  "set AppleScript's text item delimiters to (character id 0)",
  'return out as text',
].join('\n')

const EXEC_OPTS = { maxBuffer: 4 * 1024 * 1024, timeout: 30 * 60_000 }

/** Splits osascript's NUL-separated paths, dropping only the line break osascript adds at the end. */
export function parseMacPaths(stdout) {
  return String(stdout || '').replace(/\n$/, '').split('\0').filter(Boolean)
}

/** AppleScript raises error -128 when the user presses Cancel. */
export function isMacCancel(err, stderr) {
  return /\(-128\)/.test(`${stderr || ''} ${err?.stderr || ''} ${err?.message || ''}`)
}

let busy = false

/** Opens the dialog and waits for it: { paths } (empty when it was cancelled), or { busy } if one is already open. */
export function pickFiles({ platform = process.platform, run = execFile, has = onPath } = {}) {
  // Linux: the desktop's own dialog, GNOME's (zenity) or KDE's (kdialog); one path a line
  const linuxDialog = platform === 'linux' ? (has('zenity') ? 'zenity' : has('kdialog') ? 'kdialog' : null) : null
  if (platform !== 'win32' && platform !== 'darwin' && !linuxDialog) {
    return Promise.reject(new Error('Choosing files is not available here; paste a path instead'))
  }
  if (busy) return Promise.resolve({ paths: [], busy: true })
  busy = true
  return new Promise((resolve, reject) => {
    if (linuxDialog) {
      const args = linuxDialog === 'zenity' ? ['--file-selection', '--multiple', '--separator=\n', '--title=Put on the board'] : ['--getopenfilename', process.env.HOME || '/', '--multiple', '--separate-output', '--title', 'Put on the board']
      run(linuxDialog, args, EXEC_OPTS, (err, stdout) => {
        busy = false
        // Cancel closes it with 1 and nothing picked
        if (err && err.code === 1) return resolve({ paths: [] })
        if (err) return reject(new Error("Couldn't open the file picker"))
        resolve({ paths: String(stdout || '').split('\n').map(s => s.trim()).filter(Boolean) })
      })
      return
    }
    if (platform === 'darwin') {
      run('/usr/bin/osascript', ['-e', MAC_SCRIPT], EXEC_OPTS, (err, stdout, stderr) => {
        busy = false
        if (err) {
          if (isMacCancel(err, stderr)) return resolve({ paths: [] })
          return reject(new Error("Couldn't open the file picker"))
        }
        resolve({ paths: parseMacPaths(stdout) })
      })
      return
    }
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, ...EXEC_OPTS }, (err, stdout) => {
      busy = false
      if (err) return reject(new Error("Couldn't open the file picker"))
      try {
        const out = JSON.parse(String(stdout).trim() || '[]')
        resolve({ paths: (Array.isArray(out) ? out : [out]).filter(p => typeof p === 'string' && p) })
      } catch {
        reject(new Error("Couldn't read what was picked"))
      }
    })
  })
}

const FOLDER_SCRIPT = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; Width = 1; Height = 1; StartPosition = 'CenterScreen' }
$owner.Show()
$owner.Activate()
$d = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = $env:COCKPIT_PICK_TITLE; ShowNewFolderButton = $true }
if ($env:COCKPIT_PICK_AT -and (Test-Path -LiteralPath $env:COCKPIT_PICK_AT)) { $d.SelectedPath = $env:COCKPIT_PICK_AT }
$picked = ''
if ($d.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) { $picked = $d.SelectedPath }
$owner.Close()
ConvertTo-Json -Compress -InputObject $picked
`

/** The system's folder dialog (the floating chat's folder, the notes folder): { path } ('' when cancelled), or { busy }. */
export function pickFolder({ at = '', title = 'The folder the agent works in', platform = process.platform, run = execFile, has = onPath } = {}) {
  title = String(title).replace(/["\\\r\n]/g, ' ').slice(0, 80)
  const linuxDialog = platform === 'linux' ? (has('zenity') ? 'zenity' : has('kdialog') ? 'kdialog' : null) : null
  if (platform !== 'win32' && platform !== 'darwin' && !linuxDialog) return Promise.reject(new Error('Choosing a folder is not available here'))
  if (busy) return Promise.resolve({ path: '', busy: true })
  busy = true
  const done = (resolve, reject) => (err, stdout, stderr, parse = s => s.trim()) => {
    busy = false
    if (err && (err.code === 1 || isMacCancel(err, stderr))) return resolve({ path: '' })
    if (err) return reject(new Error("Couldn't open the folder picker"))
    resolve({ path: parse(String(stdout || '')) })
  }
  return new Promise((resolve, reject) => {
    if (linuxDialog) {
      const args = linuxDialog === 'zenity' ? ['--file-selection', '--directory', `--title=${title}`, ...(at ? [`--filename=${at}/`] : [])] : ['--getexistingdirectory', at || process.env.HOME || '/', '--title', title]
      return run(linuxDialog, args, EXEC_OPTS, done(resolve, reject))
    }
    if (platform === 'darwin') {
      const script = ['activate', `return POSIX path of (choose folder with prompt "${title}")`].join('\n')
      return run('/usr/bin/osascript', ['-e', script], EXEC_OPTS, (err, stdout, stderr) => done(resolve, reject)(err, stdout, stderr, s => s.replace(/\n$/, '').replace(/\/$/, '')))
    }
    const encoded = Buffer.from(FOLDER_SCRIPT, 'utf16le').toString('base64')
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, ...EXEC_OPTS, env: { ...process.env, COCKPIT_PICK_AT: at, COCKPIT_PICK_TITLE: title } }, (err, stdout) => {
      busy = false
      if (err) return reject(new Error("Couldn't open the folder picker"))
      try {
        resolve({ path: String(JSON.parse(String(stdout).trim() || '""') || '') })
      } catch {
        reject(new Error("Couldn't read what was picked"))
      }
    })
  })
}
