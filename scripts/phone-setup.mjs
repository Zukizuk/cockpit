// Sets up the user's server for the boards on their phone, in a terminal window Cockpit opens (Settings > Add-ons >
// Boards on my phone > Set it up). It asks Cockpit what is to be run there, sends it over the user's own SSH and runs
// it, so nothing is copied or pasted: all there is to do is type the password the server asks for. Then it has Cockpit
// look, and the panel goes on by itself.
//
//   node scripts/phone-setup.mjs
//
// (This file ships on its own, beside wait-ping.mjs: nothing of server/lib is there to import.)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const port = Number(process.env.COCKPIT_PORT) || 4790
const key = () => {
  try {
    return fs.readFileSync(path.join(process.env.COCKPIT_DATA || path.join(process.env.COCKPIT_HOME || os.homedir(), '.cockpit'), 'api.key'), 'utf8').trim()
  } catch {
    return ''
  }
}
async function ask(what, method = 'GET') {
  const r = await fetch(`http://127.0.0.1:${port}/api/phone${what}`, { method, headers: { 'X-Cockpit': '1', 'X-Cockpit-Key': key(), 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })
  const body = await r.json()
  if (!r.ok) throw new Error(body.error || `Cockpit answered ${r.status}`)
  return body
}
const end = (said, code = 0) => {
  console.log(`\n${said}\n`)
  process.exit(code)
}

let phone
try {
  phone = await ask('')
} catch (e) {
  end(`Cockpit isn't answering (${e.message}). Open it, then press Set it up again.`, 1)
}
if (!phone.host || !(phone.setup || phone.serve)) end('There is no server to set up: connect one in Cockpit first.', 1)
if (!phone.refused && phone.address) end('Your server is set up already. Nothing was changed.')

const SSH = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
const ssh = process.platform === 'win32' && fs.existsSync(SSH) ? SSH : 'ssh'
const text = Buffer.from(`${phone.refused || !phone.serve ? phone.setup : phone.serve}\n`).toString('base64')
console.log(`\nSetting up ${phone.host} for the boards on your phone.`)
console.log('Your server asks for your password here (nothing shows while you type it). It may ask twice: to sign in, and to make the changes.\n')
// (as letters and numbers only, so no shell on the way makes anything else of it; -t: its sudo asks here)
const run = spawn(ssh, ['-t', phone.host, `echo ${text} | base64 -d | bash`], { stdio: 'inherit' })
run.on('error', e => end(`Couldn't start ssh: ${e.message}`, 1))
run.on('exit', async code => {
  if (code) return end(`That didn't go through: what went wrong is said above. Nothing else is needed on this computer: press Set it up in Cockpit to try again.`, 1)
  try {
    const now = await ask('/check', 'POST')
    if (now.error) end(`It ran, but Cockpit can't use it yet: ${now.error}`, 1)
    if (!now.address) end("It ran, but your server doesn't show the folder to your phone yet. Is HTTPS on for your Tailscale network? Cockpit says what is left.", 1)
    end('Done. Go back to Cockpit: your server is connected. You can close this window.')
  } catch (e) {
    end(`It ran. Cockpit didn't answer (${e.message}): press Test there.`, 1)
  }
})
