/**
 * Git operations behind the `/commit` and `/push` commands.
 *
 * The module imports nothing from DeepSeek Harness: every git invocation goes
 * through the `run` callback that `index.js` builds from `ctx.shell`, so the
 * same functions stay testable outside the Host.
 *
 * Results are plain multi-line text: the first line states the outcome, later
 * lines carry git's own diagnostics and the fix that resolves them. The
 * conversation row shows the first line and expands the rest.
 * @module @just-ai/dsh-git-commands/git
 */

/** One finished git invocation, normalized by the Host runner. */
/** @typedef {{ code: number, stdout: string, stderr: string, timedOut?: boolean, denied?: boolean }} RunResult */

/** The single git invocation surface these operations need. */
/** @typedef {(args: readonly string[], options?: { readonly cwd?: string }) => Promise<RunResult>} RunGit */

/** Command outcome rendered by the dispatching UI. */
/** @typedef {{ kind: 'success', text: string } | { kind: 'error', text: string }} CommandOutcome */

/** Paths named in a generated commit body before the remainder is summarized. */
const MAX_LISTED_PATHS = 20

/** Diagnostic lines kept from one failed invocation, including the first. */
const MAX_DIAGNOSTIC_LINES = 3

/** Porcelain status that expands untracked directories into their files. */
const STATUS_ARGS = ['status', '--porcelain', '--untracked-files=all']

/** @returns {CommandOutcome} */
function error(text) {
  return { kind: 'error', text }
}

/** @returns {CommandOutcome} */
function success(text) {
  return { kind: 'success', text }
}

/**
 * Lines worth showing from a failed invocation: git's own progress headers and
 * wrapped `hint:` paragraphs add noise without the reason.
 * @param {string} text - combined stdout and stderr.
 * @param {number} limit - maximum retained lines.
 * @returns {string[]} trimmed, non-empty lines.
 */
function significantLines(text, limit) {
  const lines = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.length === 0) continue
    if (/^hint:/iu.test(line) || /^remote: /u.test(line) || /^To \S+/u.test(line)) continue
    lines.push(line)
    if (lines.length >= limit) break
  }
  return lines
}

/** One actionable sentence for the failures git users meet most often. */
function recoveryHint(text) {
  if (/\[rejected\]|fetch first|non-fast-forward/iu.test(text)) {
    return 'The remote has commits that are not in this branch. Pull them (git pull --rebase) and run /push again.'
  }
  if (/permission denied|publickey|authentication failed|could not read username/iu.test(text)) {
    return 'The remote rejected the credentials. Check the remote URL and its SSH key or credential helper.'
  }
  if (/could not resolve host|connection refused|does not appear to be a git repository|no such remote/iu.test(text)) {
    return 'The remote could not be reached. Check the remote URL and the network connection.'
  }
  return undefined
}

/** The hint appended when the file policy blocked an operation. */
function sandboxHint(result) {
  return result.denied === true
    ? 'The DSH file sandbox denied a file operation. Switch this session to workspace-write or danger-full-access and retry.'
    : undefined
}

/**
 * Turn one failed invocation into a directly renderable error.
 * @param {string} step - the operation in prose, such as `git push main`.
 * @param {RunResult} result - the failed invocation.
 * @returns {CommandOutcome} error with the reason first and recovery last.
 */
function failure(step, result) {
  if (result.timedOut === true) return error(`${step} timed out and was stopped.`)
  const text = `${result.stderr}\n${result.stdout}`
  const lines = significantLines(text, MAX_DIAGNOSTIC_LINES)
  const reason = lines[0] ?? `exit code ${result.code}`
  const details = [
    `${step} failed: ${reason}`,
    ...lines.slice(1),
    recoveryHint(text),
    sandboxHint(result),
  ].filter(line => line !== undefined)
  return error(details.join('\n'))
}

/** The shared "no repository here" error. */
function notARepository() {
  return error('The session directory is not inside a git repository. Run git init (or open a checkout) and retry.')
}

/** Repository top level for the session directory, or `undefined` outside a checkout. */
async function repositoryRoot(run) {
  const result = await run(['rev-parse', '--show-toplevel'])
  if (result.code !== 0) return undefined
  const root = result.stdout.trim()
  return root.length > 0 ? root : undefined
}

/** Current branch name, or `HEAD` when the checkout is detached. */
async function currentBranch(run, cwd) {
  const result = await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd })
  if (result.code !== 0) return undefined
  const branch = result.stdout.trim()
  return branch.length > 0 ? branch : undefined
}

/** `<short hash> <subject>` for the checked-out commit, when one exists. */
async function headLine(run, cwd) {
  const result = await run(['log', '-1', '--pretty=%h %s'], { cwd })
  if (result.code !== 0) return undefined
  const line = result.stdout.trim().split('\n')[0]?.trim() ?? ''
  return line.length > 0 ? line : undefined
}

/** The repository has no commit yet (`HEAD` does not resolve). */
async function hasCommit(run, cwd) {
  const result = await run(['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd })
  return result.code === 0
}

/**
 * Changed paths from porcelain status, with rename and quote syntax reduced to
 * the destination path.
 * @param {string} porcelain - whole porcelain output.
 * @returns {string[]} repository-relative paths in git's order.
 */
export function parseStatusPaths(porcelain) {
  const paths = []
  for (const line of porcelain.split('\n')) {
    if (line.length < 4) continue
    let path = line.slice(3)
    const renamed = path.indexOf(' -> ')
    if (renamed !== -1) path = path.slice(renamed + 4)
    if (path.length > 1 && path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1)
    if (path.length > 0) paths.push(path)
  }
  return paths
}

/** Changed paths under one repository root, or `undefined` when git failed. */
async function changedPaths(run, repo) {
  const status = await run(STATUS_ARGS, { cwd: repo })
  if (status.code !== 0) return undefined
  return parseStatusPaths(status.stdout)
}

/** `<n> file` / `<n> files`. */
function countLabel(count) {
  return count === 1 ? '1 file' : `${count} files`
}

/** Subject generated when the caller supplies no commit message. */
function defaultSubject(paths) {
  if (paths.length !== 1) return `chore: update ${paths.length} files`
  const single = paths[0]
  const name = single.split('/').pop() ?? single
  return name.length <= 60 ? `chore: update ${name}` : `chore: update ${countLabel(1)}`
}

/** Body generated when the caller supplies no commit message. */
function defaultBody(paths) {
  const lines = paths.slice(0, MAX_LISTED_PATHS).map(path => `- ${path}`)
  if (paths.length > MAX_LISTED_PATHS) {
    lines.push(`- ... and ${paths.length - MAX_LISTED_PATHS} more`)
  }
  return lines.join('\n')
}

/** Report a failed `git commit` with the hint that explains the common causes. */
function commitFailure(result) {
  const text = `${result.stderr}\n${result.stdout}`
  if (/please tell me who you are|empty ident name|unable to auto-detect email/iu.test(text)) {
    return error('git commit failed: no author identity is configured.\n'
      + 'Set one with: git config user.name "<name>" and git config user.email "<email>".')
  }
  if (result.timedOut === true) return error('git commit timed out and was stopped.')
  const lines = significantLines(text, MAX_DIAGNOSTIC_LINES)
  return error([
    `git commit failed: ${lines[0] ?? `exit code ${result.code}`}`,
    ...lines.slice(1),
    sandboxHint(result),
  ].filter(line => line !== undefined).join('\n'))
}

/**
 * Stage every change under the repository root and commit it.
 * @param {RunGit} run - git invocation surface for one session.
 * @param {{ message?: string }} [options] - explicit message, or empty for a generated one.
 * @returns {Promise<CommandOutcome>} directly renderable result.
 */
export async function commit(run, options = {}) {
  const repo = await repositoryRoot(run)
  if (repo === undefined) return notARepository()
  const status = await run(STATUS_ARGS, { cwd: repo })
  if (status.code !== 0) return failure('git status', status)
  const paths = parseStatusPaths(status.stdout)
  if (paths.length === 0) return error(`Nothing to commit in ${repo}: the working tree is clean.`)
  const staged = await run(['add', '--all'], { cwd: repo })
  if (staged.code !== 0) return failure('git add', staged)
  const message = typeof options.message === 'string' ? options.message.trim() : ''
  const commitArgs = message.length === 0
    ? ['commit', '--message', defaultSubject(paths), '--message', defaultBody(paths)]
    : ['commit', '--message', message]
  const committed = await run(commitArgs, { cwd: repo })
  if (committed.code !== 0) return commitFailure(committed)
  const branch = await currentBranch(run, repo)
  const head = await headLine(run, repo)
  const where = branch === undefined || branch === 'HEAD'
    ? `on a detached HEAD in ${repo}`
    : `on ${branch} in ${repo}`
  return success([
    `Committed ${countLabel(paths.length)} ${where}.`,
    head,
  ].filter(line => line !== undefined).join('\n'))
}

/** Trimmed patch config value, or the empty string. */
function configuredRemote(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** The remote half of a tracking name such as `origin/main`. */
function remoteOf(trackingName) {
  const separator = trackingName.lastIndexOf('/')
  return separator > 0 ? trackingName.slice(0, separator) : ''
}

/**
 * Push the checked-out branch, setting its upstream on the first push.
 *
 * An explicit `remote` config wins over the branch's tracking remote, so a
 * single-remote repository never needs configuration and a multi-remote one
 * stays predictable.
 * @param {RunGit} run - git invocation surface for one session.
 * @param {{ remote?: string }} [options] - remote override, when the patch config names one.
 * @returns {Promise<CommandOutcome>} directly renderable result.
 */
export async function push(run, options = {}) {
  const repo = await repositoryRoot(run)
  if (repo === undefined) return notARepository()
  if (!(await hasCommit(run, repo))) {
    return error('This repository has no commits yet. Run /commit first, then /push.')
  }
  const branch = await currentBranch(run, repo)
  if (branch === undefined) return error('Could not read the current branch from git.')
  if (branch === 'HEAD') {
    return error('The repository is on a detached HEAD. Check out a branch before pushing.')
  }
  const upstream = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { cwd: repo })
  const trackingName = upstream.code === 0 ? upstream.stdout.trim() : ''
  const explicit = configuredRemote(options.remote)
  const remote = explicit || remoteOf(trackingName) || 'origin'
  const url = await run(['remote', 'get-url', remote], { cwd: repo })
  if (url.code !== 0) {
    return error(`Remote "${remote}" is not configured in ${repo}.\n`
      + `Add one with: git remote add ${remote} <url>.`)
  }
  const tracked = trackingName.length > 0 && explicit.length === 0
  const pushArgs = tracked
    ? ['push']
    : trackingName.length > 0
      ? ['push', remote, branch]
      : ['push', '--set-upstream', remote, branch]
  const pushed = await run(pushArgs, { cwd: repo })
  if (pushed.code !== 0) return failure(`git push ${branch}`, pushed)
  const head = await headLine(run, repo)
  const paths = await changedPaths(run, repo)
  const uncommitted = paths === undefined ? 0 : paths.length
  const target = tracked
    ? trackingName
    : `${remote}/${branch}${trackingName.length === 0 ? ' (upstream set)' : ''}`
  const upToDate = /everything up-to-date/iu.test(`${pushed.stdout}\n${pushed.stderr}`)
  return success([
    upToDate ? `${branch} is already up to date on ${target}.` : `Pushed ${branch} to ${target}.`,
    head,
    uncommitted === 0
      ? undefined
      : `${uncommitted} uncommitted ${uncommitted === 1 ? 'change was' : 'changes were'} not pushed; run /commit first to include them.`,
  ].filter(line => line !== undefined).join('\n'))
}
