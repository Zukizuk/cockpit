// Which process holds Cockpit's port, and whether it is an earlier copy of this same Cockpit (started from this very
// server script). A copy that holds the port but no longer answers is stuck: the copy starting now stops it and takes
// over. (18 Dec 2026: the server stopped answering in the middle of a call; reopening Cockpit only started a copy that
// found the port taken and quit, until Claude stopped the old process by hand 25 minutes later.)
import { execFile } from 'node:child_process'
import path from 'node:path'

const run = (cmd, args) =>
  new Promise(resolve => execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20 }, (err, out) => resolve(err ? '' : String(out))))

/** The process listening on 127.0.0.1:port: { pid, cmd }, or null when that can't be found out. */
export async function holderOf(port) {
  let pid = 0
  if (process.platform === 'win32') {
    const out = await run('netstat', ['-ano', '-p', 'TCP'])
    const line = out.split(/\r?\n/).find(l => /LISTENING/i.test(l) && new RegExp(`(127\\.0\\.0\\.1|0\\.0\\.0\\.0):${port}\\s`).test(l))
    pid = Number(line?.trim().split(/\s+/).pop()) || 0
  } else {
    pid = Number((await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).trim().split(/\s+/)[0]) || 0
  }
  if (!pid || pid === process.pid) return null
  const cmd =
    process.platform === 'win32'
      ? await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`])
      : await run('ps', ['-o', 'command=', '-p', String(pid)])
  return { pid, cmd: cmd.trim() }
}

/** True when that command line runs this very server script (an earlier copy of this Cockpit, not another program). */
export function isSameServer(cmd, script) {
  const norm = s => s.replace(/\\/g, '/').toLowerCase()
  if (!cmd) return false
  // started by its full path (an installed copy), or as server/index.js from its own folder (a clone)
  return norm(cmd).includes(norm(path.resolve(script))) || /(^|["'\s])(\.\/)?server\/index\.js(["'\s]|$)/.test(norm(cmd))
}
