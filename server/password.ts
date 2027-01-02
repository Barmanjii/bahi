import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { plainLogin, Profiles, SHORTEST } from './login.ts'
import { Shelf } from './shelf.ts'

/** For a forgotten password: gives a profile a new one, on the computer that holds the books. */
const profiles = new Profiles(resolve(process.env.BAHI_DATA || join(import.meta.dirname, '..', 'data')), new Shelf(null))
const login = plainLogin(process.argv.slice(2).join(' ')), all = profiles.on ? profiles.list() : []
const found = all.find((p) => p.login === login)
if (!found) {
  console.log(all.length ? `Say whose password to change, such as: npm run password -- "${all[0].login}"\n${all.map((p) => `  ${p.login} (${p.name})`).join('\n')}` : 'There is no login yet.')
  process.exitCode = 1
} else {
  // What is typed is not shown, and not kept in the terminal's history.
  const quiet = new Writable({ write: (_text, _encoding, done) => done() })
  const keys = createInterface({ input: process.stdin, output: quiet, terminal: process.stdin.isTTY })
  process.stdout.write(`New password for ${found.name}, at least ${SHORTEST} characters. It is not shown while you type: `)
  const typed = await keys.question('')
  keys.close()
  if (typed.length < SHORTEST) { console.log('\nThat is too short. Nothing was changed.'); process.exitCode = 1 }
  else { await profiles.setPassword(found.id, typed); console.log('\nSaved. Sign in with it now.') }
}
