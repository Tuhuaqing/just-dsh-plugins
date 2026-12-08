/**
 * Real-git checks for the operations behind `/commit` and `/push`.
 *
 * Every case drives the same functions the plugin registers, through a runner
 * built on `git` itself, inside throwaway repositories under the workspace.
 * Run with `node --test plugins/dsh-git-commands/test/git.test.mjs`.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'

import { commit, parseStatusPaths, push } from '../git.js'

const execFileAsync = promisify(execFile)

/**
 * Throwaway repositories live in the OS temp directory: they must sit outside
 * any git checkout, or the "not a repository" case would find the checkout
 * that happens to contain this package, and a failing case could stage that
 * repository's files.
 */
const SCRATCH_ROOT = path.join(tmpdir(), 'dsh-git-commands-test')

/** Root of every throwaway repository for this run. */
let scratch = ''

/** Run git in `cwd` and normalize both outcomes to the plugin's runner shape. */
async function gitIn(cwd, args) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 8 * 1024 * 1024,
      // Keep every case hermetic: the developer's global git config must not
      // supply an author identity or a signing key to a throwaway repository.
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message),
    }
  }
}

/** The runner `index.js` builds from `ctx.shell`, minus the Host. */
function runnerFor(cwd) {
  return async (args, options = {}) => gitIn(options.cwd ?? cwd, args)
}

/** A repository with a local identity, no hooks, and one committed file. */
async function makeRepository(name) {
  const dir = path.join(scratch, name)
  await mkdir(dir, { recursive: true })
  await gitIn(dir, ['init', '--initial-branch', 'main'])
  await gitIn(dir, ['config', 'user.name', 'Test Author'])
  await gitIn(dir, ['config', 'user.email', 'author@example.com'])
  await gitIn(dir, ['config', 'commit.gpgsign', 'false'])
  await writeFile(path.join(dir, 'README.md'), '# scratch\n')
  await gitIn(dir, ['add', '--all'])
  await gitIn(dir, ['commit', '--message', 'initial commit'])
  return dir
}

/** `<subject>` of the checked-out commit. */
async function headSubject(dir) {
  const { stdout } = await execFileAsync('git', ['log', '-1', '--pretty=%s'], { cwd: dir })
  return stdout.trim()
}

before(async () => {
  // A unique run directory keeps concurrent suites from sharing repositories.
  await mkdir(SCRATCH_ROOT, { recursive: true })
  scratch = await mkdtemp(path.join(SCRATCH_ROOT, 'run-'))
})

after(async () => {
  if (scratch.length > 0) await rm(scratch, { recursive: true, force: true })
  await rmdir(SCRATCH_ROOT).catch(() => {})
})

test('parseStatusPaths keeps destination paths and strips porcelain quoting', () => {
  assert.deepEqual(
    parseStatusPaths(' M docs/a.md\n?? new-file.txt\nR  old.txt -> renamed.txt\n'),
    ['docs/a.md', 'new-file.txt', 'renamed.txt'],
  )
  assert.deepEqual(parseStatusPaths(''), [])
})

test('/commit with a message stages untracked files and commits them', async () => {
  const repo = await makeRepository('commit-message')
  await writeFile(path.join(repo, 'notes.md'), 'hello\n')
  await writeFile(path.join(repo, 'README.md'), '# changed\n')

  const outcome = await commit(runnerFor(repo), { message: 'docs: add notes' })

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Committed 2 files on main in /)
  assert.match(outcome.text, /\n[0-9a-f]{7,} docs: add notes$/)
  assert.equal(await headSubject(repo), 'docs: add notes')
  const { stdout: status } = await execFileAsync('git', ['status', '--porcelain'], { cwd: repo })
  assert.equal(status.trim(), '', 'working tree is clean after the commit')
})

test('/commit without a message generates a subject that names one file', async () => {
  const repo = await makeRepository('commit-generated-single')
  await writeFile(path.join(repo, 'single.txt'), 'one\n')

  const outcome = await commit(runnerFor(repo), { message: '   ' })

  assert.equal(outcome.kind, 'success')
  assert.equal(await headSubject(repo), 'chore: update single.txt')
  const { stdout: body } = await execFileAsync('git', ['log', '-1', '--pretty=%b'], { cwd: repo })
  assert.match(body, /- single.txt/)
})

test('/commit without a message counts several changed files', async () => {
  const repo = await makeRepository('commit-generated-many')
  for (const name of ['a.txt', 'b.txt', 'c.txt']) await writeFile(path.join(repo, name), `${name}\n`)

  const outcome = await commit(runnerFor(repo), { message: '' })

  assert.equal(outcome.kind, 'success')
  assert.equal(await headSubject(repo), 'chore: update 3 files')
  const { stdout: body } = await execFileAsync('git', ['log', '-1', '--pretty=%b'], { cwd: repo })
  assert.deepEqual(body.trim().split('\n'), ['- a.txt', '- b.txt', '- c.txt'])
})

test('/commit reports a clean working tree instead of creating an empty commit', async () => {
  const repo = await makeRepository('commit-clean')

  const outcome = await commit(runnerFor(repo), {})

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /Nothing to commit in .* the working tree is clean\./)
  const { stdout: count } = await execFileAsync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo })
  assert.equal(count.trim(), '1', 'no empty commit was created')
})

test('/commit outside a repository explains the failure', async () => {
  const outside = await mkdtemp(path.join(scratch, 'outside-'))

  const outcome = await commit(runnerFor(outside), {})

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /not inside a git repository/)
})

test('/commit explains a missing author identity', async () => {
  const repo = await makeRepository('commit-no-identity')
  await gitIn(repo, ['config', '--unset', 'user.name'])
  await gitIn(repo, ['config', '--unset', 'user.email'])
  await writeFile(path.join(repo, 'identity.txt'), 'x\n')

  const outcome = await commit(runnerFor(repo), { message: 'test' })

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /no author identity is configured/)
})

test('/push sets the upstream on the first push and reports it', async () => {
  const repo = await makeRepository('push-first')
  const remote = path.join(scratch, 'push-first.git')
  await execFileAsync('git', ['init', '--bare', remote])
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  await writeFile(path.join(repo, 'pushed.txt'), 'x\n')
  await commit(runnerFor(repo), { message: 'feat: first' })

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Pushed main to origin\/main \(upstream set\)\./)
  assert.match(outcome.text, /\n[0-9a-f]{7,} feat: first$/)
  const { stdout: remoteHead } = await execFileAsync('git', ['log', '--oneline', 'main'], { cwd: remote })
  assert.match(remoteHead, /feat: first/)
  const { stdout: tracking } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: repo })
  assert.equal(tracking.trim(), 'origin/main')
})

test('/push reuses an existing upstream without rewriting it', async () => {
  const repo = await makeRepository('push-tracked')
  const remote = path.join(scratch, 'push-tracked.git')
  await execFileAsync('git', ['init', '--bare', remote])
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  assert.equal((await push(runnerFor(repo), {})).kind, 'success')
  await writeFile(path.join(repo, 'second.txt'), 'y\n')
  await commit(runnerFor(repo), { message: 'feat: second' })

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Pushed main to origin\/main\.\n[0-9a-f]{7,} feat: second/)
  const { stdout: remoteHead } = await execFileAsync('git', ['log', '--oneline', 'main'], { cwd: remote })
  assert.match(remoteHead, /feat: second/)
})

test('/push honours an explicit remote from the config', async () => {
  const repo = await makeRepository('push-explicit')
  const primary = path.join(scratch, 'push-explicit-origin.git')
  const backup = path.join(scratch, 'push-explicit-backup.git')
  await execFileAsync('git', ['init', '--bare', primary])
  await execFileAsync('git', ['init', '--bare', backup])
  await gitIn(repo, ['remote', 'add', 'origin', primary])
  await gitIn(repo, ['remote', 'add', 'backup', backup])

  const outcome = await push(runnerFor(repo), { remote: 'backup' })

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /Pushed main to backup\/main \(upstream set\)\./)
  const { stdout: remoteHead } = await execFileAsync('git', ['log', '--oneline', 'main'], { cwd: backup })
  assert.match(remoteHead, /initial commit/)
})

test('/push names a missing remote and how to add it', async () => {
  const repo = await makeRepository('push-no-remote')

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /Remote "origin" is not configured in /)
  assert.match(outcome.text, /git remote add origin <url>/)
})

test('/commit counts files inside a new directory, not the directory', async () => {
  const repo = await makeRepository('commit-new-directory')
  await mkdir(path.join(repo, 'pkg'), { recursive: true })
  for (const name of ['a.txt', 'b.txt', 'c.txt']) await writeFile(path.join(repo, 'pkg', name), `${name}\n`)

  const outcome = await commit(runnerFor(repo), {})

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /^Committed 3 files on main in /)
  assert.equal(await headSubject(repo), 'chore: update 3 files')
  const { stdout: body } = await execFileAsync('git', ['log', '-1', '--pretty=%b'], { cwd: repo })
  assert.deepEqual(body.trim().split('\n'), ['- pkg/a.txt', '- pkg/b.txt', '- pkg/c.txt'])
})

test('/commit names a detached HEAD instead of a branch', async () => {
  const repo = await makeRepository('commit-detached')
  await gitIn(repo, ['checkout', '--detach', 'HEAD'])
  await writeFile(path.join(repo, 'detached.txt'), 'x\n')

  const outcome = await commit(runnerFor(repo), { message: 'chore: detached' })

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /^Committed 1 file on a detached HEAD in /)
  assert.equal(await headSubject(repo), 'chore: detached')
})

test('/push reports a rejected push with the reason and the fix', async () => {
  const repo = await makeRepository('push-rejected')
  const remote = path.join(scratch, 'push-rejected.git')
  // A bare repository whose HEAD names main, so its clones check out main.
  await execFileAsync('git', ['init', '--bare', '--initial-branch', 'main', remote])
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  assert.equal((await push(runnerFor(repo), {})).kind, 'success')

  // Another clone advances the remote, so the local branch diverges.
  const other = path.join(scratch, 'push-rejected-other')
  await execFileAsync('git', ['clone', remote, other])
  await gitIn(other, ['config', 'user.name', 'Other Author'])
  await gitIn(other, ['config', 'user.email', 'other@example.com'])
  await writeFile(path.join(other, 'remote-only.txt'), 'x\n')
  await gitIn(other, ['add', '--all'])
  await gitIn(other, ['commit', '--message', 'remote work'])
  await gitIn(other, ['push', 'origin', 'main'])

  await writeFile(path.join(repo, 'local-only.txt'), 'y\n')
  assert.equal((await commit(runnerFor(repo), { message: 'local work' })).kind, 'success')

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'error')
  const [first, ...rest] = outcome.text.split('\n')
  assert.match(first, /^git push main failed: ! \[rejected\] /)
  assert.ok(rest.length >= 2, 'the row is expandable: reason, detail, and fix')
  assert.match(outcome.text, /Pull them \(git pull --rebase\) and run \/push again\./)
})

test('/push reports a branch that is already up to date', async () => {
  const repo = await makeRepository('push-current')
  const remote = path.join(scratch, 'push-current.git')
  await execFileAsync('git', ['init', '--bare', remote])
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  assert.equal((await push(runnerFor(repo), {})).kind, 'success')

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /^main is already up to date on origin\/main\./)
})

test('/push explains a repository without commits', async () => {
  const repo = path.join(scratch, 'push-empty')
  await mkdir(repo)
  await gitIn(repo, ['init', '--initial-branch', 'main'])
  await gitIn(repo, ['remote', 'add', 'origin', path.join(scratch, 'push-empty.git')])

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /^This repository has no commits yet\. Run \/commit first, then \/push\.$/)
})

test('/push names uncommitted changes it did not include', async () => {
  const repo = await makeRepository('push-dirty')
  const remote = path.join(scratch, 'push-dirty.git')
  await execFileAsync('git', ['init', '--bare', remote])
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  await writeFile(path.join(repo, 'committed.txt'), 'x\n')
  assert.equal((await commit(runnerFor(repo), { message: 'feat: committed' })).kind, 'success')
  await writeFile(path.join(repo, 'dirty.txt'), 'y\n')
  await writeFile(path.join(repo, 'README.md'), '# changed\n')

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'success')
  assert.match(outcome.text, /2 uncommitted changes were not pushed; run \/commit first to include them\./)
  const { stdout: subject } = await execFileAsync('git', ['log', '-1', '--pretty=%s', 'main'], { cwd: remote })
  assert.equal(subject.trim(), 'feat: committed', 'the remote kept the committed state')
})

test('/push refuses a detached HEAD', async () => {
  const repo = await makeRepository('push-detached')
  await gitIn(repo, ['remote', 'add', 'origin', path.join(scratch, 'push-detached.git')])
  const { stdout: sha } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: repo })
  await gitIn(repo, ['checkout', '--detach', sha.trim()])

  const outcome = await push(runnerFor(repo), {})

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /detached HEAD/)
})
