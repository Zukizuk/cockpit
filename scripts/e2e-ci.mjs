// The browser tests on CI (npm run test:e2e:ci): the whole run once, then each test that failed run once more on its
// own. One that passes the second time was flaky (a slow runner, a timing race) and doesn't fail the run; it's named,
// so a test that keeps needing the second try can be looked at. One that fails twice fails the run.
// (Most of CI's red was tests that pass when run again: chasing those cost more than the bugs they found.)
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'test', 'e2e')
const files = fs.readdirSync(dir).filter(f => f.endsWith('.e2e.mjs')).map(f => path.join('test', 'e2e', f))

/** Runs node --test on these files (only the tests matching these names, if any); its output shown as it comes. */
const run = (patterns = []) =>
  new Promise(resolve => {
    let out = ''
    const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...patterns.map(p => `--test-name-pattern=${p}`), ...files]
    const child = spawn(process.execPath, args, { cwd: root, env: process.env })
    const take = d => {
      out += d
      process.stdout.write(d)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('close', code => resolve({ code, out }))
  })

/** The names of the tests that failed (top level: a file's tests, as TAP prints them). */
export const failedNames = out =>
  [...out.matchAll(/^(?: {4})?not ok \d+ - (.+?)(?: # .*)?$/gm)]
    .map(m => m[1].replace(/\\#/g, '#').replace(/\\\\/g, '\\').trim())
    .filter(n => !/\.e2e\.mjs$/.test(n))

/** A name as a pattern matching only that test. */
export const exactly = name => `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const first = await run()
  if (first.code === 0) process.exit(0)
  const failed = [...new Set(failedNames(first.out))]
  // (a run that broke before any test failed, a build or a server that didn't start: nothing to try again)
  if (!failed.length || failed.length > 8) {
    console.log(`\n${failed.length ? `${failed.length} tests failed: too many to be flaky, not tried again` : 'The run failed outside any test'}`)
    process.exit(1)
  }
  console.log(`\n=== ${failed.length} failed; each tried once more on its own ===\n${failed.map(n => `- ${n}`).join('\n')}\n`)
  const again = await run(failed.map(exactly))
  const still = new Set(failedNames(again.out))
  const flaky = failed.filter(n => !still.has(n))
  if (flaky.length) console.log(`\n=== Passed on the second try (flaky): ${flaky.length} ===\n${flaky.map(n => `- ${n}`).join('\n')}`)
  if (again.code === 0) process.exit(0)
  console.log(`\n=== Failed twice: ${[...still].length} ===\n${[...still].map(n => `- ${n}`).join('\n')}`)
  process.exit(1)
}
