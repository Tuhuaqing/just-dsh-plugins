/**
 * Host-wiring checks for the registered commands.
 *
 * `apply` is driven with a stub Harness context: the command registry records
 * the definitions, `ctx.shell` really executes the command line the plugin
 * builds with `bash -c`, and `ctx.workingDirectory` points at a throwaway
 * repository. This covers argument quoting, spec construction, sandbox policy
 * pass-through, and result mapping without a GUI.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'

import { apply } from '../index.js'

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

/** Hermetic environment so the developer's global git config cannot interfere. */
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
}

async function gitIn(cwd, args) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, env: GIT_ENV, maxBuffer: 8 * 1024 * 1024 })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message),
    }
  }
}

async function makeRepository(name) {
  const dir = path.join(scratch, name)
  await mkdir(dir, { recursive: true })
  await gitIn(dir, ['init', '--initial-branch', 'main'])
  await gitIn(dir, ['config', 'user.name', 'Test Author'])
  await gitIn(dir, ['config', 'user.email', 'author@example.com'])
  await writeFile(path.join(dir, 'README.md'), '# scratch\n')
  await gitIn(dir, ['add', '--all'])
  await gitIn(dir, ['commit', '--message', 'initial commit'])
  return dir
}

/** Run one resolved spec the way the mounted executor would. */
async function runSpec(spec) {
  try {
    const { stdout, stderr } = await execFileAsync('bash', ['-c', spec.command], {
      cwd: spec.workdir,
      env: GIT_ENV,
      maxBuffer: 8 * 1024 * 1024,
    })
    return {
      exitCode: 0,
      timedOut: false,
      stdout: { text: stdout, truncated: false },
      stderr: { text: stderr, truncated: false },
      sandbox: { mode: 'workspace-write', denied: false },
    }
  } catch (error) {
    return {
      exitCode: typeof error.code === 'number' ? error.code : 1,
      timedOut: false,
      stdout: { text: typeof error.stdout === 'string' ? error.stdout : '', truncated: false },
      stderr: { text: typeof error.stderr === 'string' ? error.stderr : String(error.message), truncated: false },
      sandbox: { mode: 'workspace-write', denied: false },
    }
  }
}

/** A Harness context narrow enough to record registrations and really run git. */
function fakeContext(repo, config) {
  const definitions = []
  const specs = []
  const ctx = {
    commands: {
      register(definition) {
        definitions.push(definition)
        return () => {}
      },
    },
    shell: {
      sandboxMode: 'workspace-write',
      resolve(request) {
        return { ...request, timeoutMs: request.timeoutMs ?? 120_000 }
      },
      async execute(spec) {
        specs.push(spec)
        if (spec.signal?.aborted === true) {
          return {
            result: async () => ({
              exitCode: null,
              timedOut: false,
              aborted: true,
              stdout: { text: '', truncated: false },
              stderr: { text: '', truncated: false },
              sandbox: { mode: 'workspace-write', denied: false },
            }),
          }
        }
        return { result: async () => runSpec(spec) }
      },
    },
    workingDirectory: {
      async ensure(agent, _signal) {
        assert.equal(typeof agent.id, 'string')
        return repo
      },
    },
    get(name) {
      return name === 'sandboxPolicy'
        ? { resolve: request => ({ mode: 'workspace-write', workspaceRoot: request.session.cwd, sessionId: request.session.id }) }
        : undefined
    },
  }
  apply(ctx, config)
  return { definitions, specs }
}

/** One invocation shape the command registry passes to a handler. */
function invocationOf(rawInput) {
  const session = { id: 'session-test', cwd: scratch }
  return {
    commandId: 'command-test',
    agent: { id: 'session-test', session },
    rawInput,
    attachments: [],
    signal: new AbortController().signal,
  }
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

test('apply registers exactly /commit and /push', () => {
  const { definitions } = fakeContext(scratch)

  assert.deepEqual(definitions.map(d => d.name), ['commit', 'push'])
  assert.match(definitions[0].description, /Commit every change/)
  assert.deepEqual(definitions[0].input, { hint: '[<message>]' })
  assert.equal(definitions[1].input, undefined)
  for (const definition of definitions) assert.equal(typeof definition.handler, 'function')
})

test('/commit passes the raw input through the shell with exact quoting', async () => {
  const repo = await makeRepository('wiring-commit')
  await writeFile(path.join(repo, 'quoted.txt'), 'x\n')
  const message = 'fix: don\'t `break` "quotes" $HOME; rm -rf /tmp/never'
  const { definitions, specs } = fakeContext(repo)
  const commit = definitions.find(d => d.name === 'commit')

  const outcome = await commit.handler(invocationOf(`  ${message}  `))

  assert.equal(outcome.kind, 'success')
  const { stdout: subject } = await execFileAsync('git', ['log', '-1', '--pretty=%s'], { cwd: repo, env: GIT_ENV })
  assert.equal(subject.trim(), message)
  // The session's file policy rides on every spec the executor receives.
  assert.ok(specs.length >= 4, 'status, add, commit, log all ran')
  for (const spec of specs) {
    assert.equal(spec.sandboxPolicy.mode, 'workspace-write')
    assert.equal(spec.sandboxPolicy.workspaceRoot, scratch)
    assert.equal(spec.onExpiry, 'kill')
    assert.equal(spec.timeoutMs, 120_000)
  }
})

test('/push runs after /commit on the same wired context', async () => {
  const repo = await makeRepository('wiring-push')
  const remote = path.join(scratch, 'wiring-push.git')
  await execFileAsync('git', ['init', '--bare', remote], { env: GIT_ENV })
  await gitIn(repo, ['remote', 'add', 'origin', remote])
  await writeFile(path.join(repo, 'pushed.txt'), 'x\n')
  const { definitions, specs } = fakeContext(repo)

  const committed = await definitions.find(d => d.name === 'commit').handler(invocationOf('feat: wired'))
  assert.equal(committed.kind, 'success')
  const pushed = await definitions.find(d => d.name === 'push').handler(invocationOf(''))

  assert.equal(pushed.kind, 'success')
  assert.match(pushed.text, /Pushed main to origin\/main \(upstream set\)\./)
  assert.equal(specs.at(-1).timeoutMs, 300_000, '/push uses its own deadline')
  const { stdout: remoteHead } = await execFileAsync('git', ['log', '--oneline', 'main'], { cwd: remote, env: GIT_ENV })
  assert.match(remoteHead, /feat: wired/)
})

test('/push rejects arguments instead of silently ignoring them', async () => {
  const repo = await makeRepository('wiring-push-arguments')
  const { definitions, specs } = fakeContext(repo)

  const outcome = await definitions.find(d => d.name === 'push').handler(invocationOf('origin main'))

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /^\/push takes no arguments; use \/commit <message> first\.$/)
  assert.equal(specs.length, 0, 'no git process started')
})

test('the patch config controls the remote, the deadlines, and the sandbox', async () => {
  const repo = await makeRepository('wiring-config')
  const { definitions, specs } = fakeContext(repo, {
    commitTimeoutMs: 5_000,
    pushTimeoutMs: 7_000,
    remote: 'upstream',
    sandboxed: false,
  })
  await writeFile(path.join(repo, 'second.txt'), 'x\n')

  const committed = await definitions.find(d => d.name === 'commit').handler(invocationOf('chore: second'))
  assert.equal(committed.kind, 'success')
  assert.equal(specs[0].timeoutMs, 5_000)
  assert.equal(specs[0].sandboxPolicy, undefined)

  const pushed = await definitions.find(d => d.name === 'push').handler(invocationOf(''))
  assert.equal(pushed.kind, 'error')
  assert.match(pushed.text, /Remote "upstream" is not configured/)
  assert.equal(specs.at(-1).timeoutMs, 7_000)
})

test('a cancelled invocation is reported as cancelled', async () => {
  const repo = await makeRepository('wiring-cancelled')
  await writeFile(path.join(repo, 'dirty.txt'), 'x\n')
  const { definitions } = fakeContext(repo)
  const invocation = invocationOf('')
  const controller = new AbortController()
  controller.abort()

  const outcome = await definitions.find(d => d.name === 'commit').handler({ ...invocation, signal: controller.signal })

  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /^\/commit was cancelled\.$/)
})
