// The browser tests in parts side by side (npm run test:e2e:fast [parts], 3 by default): each part is the next run of
// tests in order, with its own server, folder and browser. Each part's output is shown when it ends; a failure in any
// part fails the run.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const parts = Math.max(1, Number(process.argv[2]) || 3)
const started = Date.now()

const run = at =>
  new Promise(resolve => {
    let out = ''
    const child = spawn(process.execPath, ['--test', path.join('test', 'e2e', 'board.e2e.mjs')], {
      cwd: root,
      env: { ...process.env, COCKPIT_E2E_SHARD: `${at}/${parts}` },
    })
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (out += d))
    child.on('close', code => {
      const secs = Math.round((Date.now() - started) / 1000)
      const pass = /^# pass (\d+)/m.exec(out)?.[1] ?? '?'
      const fail = /^# fail (\d+)/m.exec(out)?.[1] ?? '?'
      console.log(`\n=== part ${at} of ${parts}: ${pass} passed, ${fail} failed, done after ${secs} s ===`)
      // the whole output only when something failed; else the tests' names
      console.log(code ? out : out.split('\n').filter(l => /^(not )?ok \d+ /.test(l)).join('\n'))
      resolve(code)
    })
  })

const codes = await Promise.all(Array.from({ length: parts }, (_, i) => run(i + 1)))
console.log(`\nAll parts done in ${Math.round((Date.now() - started) / 1000)} s`)
process.exit(codes.some(Boolean) ? 1 : 0)
