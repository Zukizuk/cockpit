// A Cockpit to work on, beside the one in use: its server from the code on port 4799, with a home of its own
// (.dev-home in the repo: its own notes, board and settings, so the real ones are never touched), and the page from
// Vite on 4791, which reloads as the code changes. Agents in its chat use this copy's board, not the real one.
//
//   npm run dev:sandbox            then open http://127.0.0.1:4791
//   npm run dev:sandbox -- --fresh starts over with an empty home
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const home = path.join(root, '.dev-home')
if (process.argv.includes('--fresh')) fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })

const env = {
  ...process.env,
  COCKPIT_HOME: home,
  COCKPIT_DATA: path.join(home, '.cockpit'),
  COCKPIT_PORT: '4799',
  COCKPIT_DEV: '1',
}
const run = (name, cmd, args) => {
  const p = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && cmd === 'npx' })
  const tag = line => line && console.log(`[${name}] ${line}`)
  p.stdout.on('data', d => String(d).split(/\r?\n/).forEach(tag))
  p.stderr.on('data', d => String(d).split(/\r?\n/).forEach(tag))
  p.on('exit', code => {
    console.log(`[${name}] stopped (${code})`)
    process.exit(code ?? 0)
  })
  return p
}
const server = run('server', process.execPath, [path.join(root, 'server', 'index.js')])
const vite = run('page', 'npx', ['vite', '--config', 'web/vite.config.ts'])
const stop = () => {
  server.kill()
  vite.kill()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
console.log(`Dev Cockpit: http://127.0.0.1:4791  (server on 4799, home ${home})`)
console.log('First time in this browser: open http://127.0.0.1:4799 once, so it has the key the dev page needs')
