// What Cockpit needs to reach a server of the user's own over SSH: the program, a key of its own, and the options each
// connection takes (the cloud space and the phone's copies, each with its own key let in to run one script only).
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { UserError } from './config.js'

const WINDOWS = 'C:\\Windows\\System32\\OpenSSH\\'
const program = name => (process.platform === 'win32' && fs.existsSync(`${WINDOWS}${name}.exe`) ? `${WINDOWS}${name}.exe` : name)
export const sshProgram = () => program('ssh')

/** user@host, as the panels take it (never starting with a dash, which ssh would read as an option). */
export const isServer = host => /^\w[\w.-]*@\w[\w.-]*$/.test(host)

/** Makes the key in `file` (its public half beside it, .pub), once. */
export function makeKey(file, comment) {
  if (fs.existsSync(file)) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const r = spawnSync(program('ssh-keygen'), ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', file], { windowsHide: true, encoding: 'utf8' })
  if (r.status !== 0) throw new UserError(`Couldn't make the key (${(r.stderr || r.error?.message || '').trim() || 'ssh-keygen failed'})`)
}
export const publicHalf = file => (fs.existsSync(`${file}.pub`) ? fs.readFileSync(`${file}.pub`, 'utf8').trim() : '')

/** The options of a connection with that key and no other, never asking anything. A host never seen is pinned on first use. */
export const sshArgs = ({ key, known, host }) => ['-T', '-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${known}`, '-o', 'ConnectTimeout=20', host]

/** What ssh said went wrong: its last line. */
export const sshWhy = said => said.split('\n').map(s => s.trim()).filter(s => s && !/^Pseudo-terminal/.test(s)).pop() || ''
/** Whether that is the key the server doesn't know (yet). */
export const isRefused = why => /permission denied|publickey/i.test(why)
