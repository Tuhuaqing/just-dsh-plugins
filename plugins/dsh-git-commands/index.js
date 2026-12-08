/**
 * Human `/commit` and `/push` commands over the session repository.
 *
 * Each command runs git in the Session's effective working directory through
 * `ctx.shell`, so the mounted bash executor's sandbox policy and the session's
 * cancellation signal apply exactly as they do to a model-issued command. The
 * commands never reach the model: the registry renders their result directly.
 * @module @just-ai/dsh-git-commands
 */

import { commit, push } from './git.js'

export const name = 'git-commands'

/** Every service this plugin cannot work without. */
export const inject = ['commands', 'shell', 'workingDirectory']

/** Deadline for one `/commit` invocation's git calls. */
const DEFAULT_COMMIT_TIMEOUT_MS = 120_000

/** Deadline for one `/push` invocation's git calls; pushes outlive commits on slow links. */
const DEFAULT_PUSH_TIMEOUT_MS = 300_000

/** Read a positive integer from the patch config, ignoring anything else. */
function timeoutOf(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

/** Quote one argv element for the POSIX shell the executor runs. */
function quoteShellArgument(argument) {
  return `'${String(argument).replaceAll("'", "'\\''")}'`
}

/** Turn one unusual failure into a directly renderable command result. */
function runFailure(verb, error, invocation) {
  if (invocation.signal.aborted) return { kind: 'error', text: `/${verb} was cancelled.` }
  const detail = error instanceof Error ? error.message : String(error)
  return { kind: 'error', text: `/${verb} could not run git: ${detail}` }
}

/**
 * Register both commands for every composed command adapter.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the plugin's host context.
 * @param {{ commitTimeoutMs?: number, pushTimeoutMs?: number, remote?: string, sandboxed?: boolean }} [config]
 *   row configuration: per-command deadline in milliseconds, an explicit remote
 *   for `/push`, and whether the session's file policy confines git.
 */
export function apply(ctx, config = {}) {
  const commitTimeoutMs = timeoutOf(config.commitTimeoutMs, DEFAULT_COMMIT_TIMEOUT_MS)
  const pushTimeoutMs = timeoutOf(config.pushTimeoutMs, DEFAULT_PUSH_TIMEOUT_MS)
  const configuredRemote = typeof config.remote === 'string' && config.remote.trim().length > 0
    ? config.remote.trim()
    : undefined
  const confined = config.sandboxed !== false

  /**
   * Build the git runner for one invocation: session directory as the default
   * cwd, the standing file policy for the confining executor, one deadline per
   * git call, and the invocation's own cancellation.
   */
  const runnerFor = async (invocation, timeoutMs) => {
    const cwd = await ctx.workingDirectory.ensure(invocation.agent, invocation.signal)
    const policy = confined && ctx.shell.sandboxMode !== undefined
      ? ctx.get('sandboxPolicy')?.resolve({ session: invocation.agent.session })
      : undefined
    return async (args, options = {}) => {
      const spec = ctx.shell.resolve({
        command: ['git', ...args].map(quoteShellArgument).join(' '),
        workdir: options.cwd ?? cwd,
        timeoutMs,
        onExpiry: 'kill',
        signal: invocation.signal,
        ...(policy === undefined ? {} : { sandboxPolicy: policy }),
      })
      const result = await (await ctx.shell.execute(spec)).result()
      // The executor reports a killed command as an outcome; the caller's
      // cancellation is the command-level story, so surface it as one.
      if (result.aborted === true) throw new Error('cancelled by the caller')
      return {
        code: result.exitCode ?? 1,
        stdout: result.stdout.text,
        stderr: result.stderr.text,
        timedOut: result.timedOut,
        denied: result.sandbox?.denied === true,
      }
    }
  }

  ctx.commands.register({
    name: 'commit',
    description: 'Commit every change in the session repository',
    input: { hint: '[<message>]' },
    handler: async (invocation) => {
      try {
        return await commit(await runnerFor(invocation, commitTimeoutMs), {
          message: invocation.rawInput.trim(),
        })
      } catch (error) {
        return runFailure('commit', error, invocation)
      }
    },
  })

  ctx.commands.register({
    name: 'push',
    description: 'Push the current branch; uncommitted changes stay local',
    handler: async (invocation) => {
      if (invocation.rawInput.trim().length > 0) {
        return { kind: 'error', text: '/push takes no arguments; use /commit <message> first.' }
      }
      try {
        return await push(await runnerFor(invocation, pushTimeoutMs), { remote: configuredRemote })
      } catch (error) {
        return runFailure('push', error, invocation)
      }
    },
  })
}
