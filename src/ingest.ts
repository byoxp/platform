import { unzipSync } from 'fflate'
import { GitHubError, github, githubPages, githubRequest } from './github'
import { mergeProgress } from './merge'
import type { Course, Progress, Session, StageScore } from './types'
import { validateResult } from './validate'

export const maxResultBytes = 1024 * 1024
const maxArchiveBytes = 2 * maxResultBytes
type Source = { kind: 'upload' } | { kind: 'github-actions'; url: string; commit: string }
type Run = { id: number; html_url: string; head_sha: string }

export async function listProgress(db: D1Database, githubId: number) {
  const { results } = await db.prepare('SELECT * FROM progress WHERE github_id = ?').bind(githubId).all<Progress>()
  return new Map(results.map(row => [row.course_id, row]))
}

async function alreadyImported(db: D1Database, user: Session, course: Course, url: string) {
  return db.prepare('SELECT 1 FROM result_snapshots WHERE github_id=? AND course_id=? AND run_url=?')
    .bind(user.github_id, course.id, url).first()
}

export async function importResult(db: D1Database, user: Session, course: Course, raw: string, source: Source) {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { state: 'invalid_result', messages: ['有効な UTF-8 の JSON ファイルを選んでください。'] }
  }
  const validation = validateResult(parsed, course)
  if (!validation.ok) return { state: 'invalid_result', messages: validation.errors }

  const { result, warnings } = validation
  const { graded_at } = result.run
  const runUrl = source.kind === 'github-actions' ? source.url : null
  const commit = source.kind === 'github-actions' ? source.commit : result.run.commit ?? null
  const hash = source.kind === 'upload'
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))),
      byte => byte.toString(16).padStart(2, '0')).join('')
    : null
  const now = new Date().toISOString()
  const identity = [user.github_id, course.id] as const

  await db.prepare('INSERT OR IGNORE INTO progress (github_id, course_id, updated_at) VALUES (?, ?, ?)')
    .bind(...identity, now).run()
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await db.prepare('SELECT * FROM progress WHERE github_id=? AND course_id=?')
      .bind(...identity).first<Progress>()
    if (!current) throw new Error('Missing progress row')
    const saved = current.stages ? JSON.parse(current.stages) as StageScore[] : []
    const { stages, summary } = mergeProgress(course.stages, saved, result)
    // The revision guard prevents a concurrent import from overwriting another stage's result.
    // D1 batches are transactional. Apply the merge only when this batch inserts a snapshot.
    const [insert, update] = await db.batch([
      db.prepare(`INSERT INTO result_snapshots
        (github_id, course_id, source, run_url, commit_sha, result_json, result_hash, graded_at, imported_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM progress WHERE github_id=? AND course_id=? AND revision=?)
        ON CONFLICT DO NOTHING`)
        .bind(...identity, source.kind, runUrl, commit, raw, hash, graded_at, now, ...identity, current.revision),
      db.prepare(`UPDATE progress SET summary_status=?, passed=?, total=?, stages=?, last_run_url=?,
        last_commit=?, last_source=?, last_graded_at=?, updated_at=?, revision=revision+1
        WHERE github_id=? AND course_id=? AND revision=? AND changes()=1`)
        .bind(summary.status, summary.passed, summary.total, JSON.stringify(stages), runUrl,
          commit, source.kind, graded_at, now, ...identity, current.revision),
    ])
    if (insert.meta.changes && update.meta.changes) return { state: 'imported', messages: warnings }
    if (await db.prepare(`SELECT 1 FROM result_snapshots WHERE github_id=? AND course_id=?
      AND (run_url=? OR (source='upload' AND graded_at=? AND result_hash=?))`)
      .bind(...identity, runUrl, graded_at, hash).first()) {
      return { state: 'already_imported', messages: [] }
    }
  }
  throw new Error('Concurrent progress update')
}

export async function detectForks(token: string, courses: Course[]) {
  const wanted = new Map(courses.map(course => [course.repo.toLowerCase(), course.id]))
  const names = new Set(courses.map(course => course.repo.split('/')[1].toLowerCase()))
  const forks = new Map<string, string>()
  for await (const entry of githubPages<{ fork: boolean; name: string; full_name: string; private: boolean }>(
    token, '/user/repos?affiliation=owner&per_page=100',
  )) {
    if (!entry.fork || entry.private || !names.has(entry.name.toLowerCase())) continue
    const { parent } = await github<{ parent?: { full_name: string } }>(token, '/repos/' + entry.full_name)
    const id = parent && wanted.get(parent.full_name.toLowerCase())
    if (id) forks.set(id, entry.full_name)
    if (forks.size === wanted.size) break
  }
  return forks
}

async function latestRun(token: string, fork: string) {
  try {
    for await (const workflow of githubPages<{ id: number; path: string }>(
      token, '/repos/' + fork + '/actions/workflows?per_page=100', 'workflows',
    )) {
      if (workflow.path !== '.github/workflows/grade.yml') continue
      const { workflow_runs } = await github<{ workflow_runs: Run[] }>(token,
        '/repos/' + fork + '/actions/workflows/' + workflow.id + '/runs?status=completed&per_page=1')
      return workflow_runs[0]
    }
  } catch (error) {
    if (!(error instanceof GitHubError) || error.status !== 404) throw error
  }
}

async function boundedArchive(response: Response) {
  if (!response.body) throw new Error('Empty archive')
  let length = 0
  const bytes = new Uint8Array(maxArchiveBytes)
  const reader = response.body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return bytes.subarray(0, length)
      if (length + value.length > maxArchiveBytes) throw new Error('Archive too large')
      bytes.set(value, length)
      length += value.length
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function downloadResult(token: string, fork: string, artifact: number) {
  const response = await githubRequest(token, '/repos/' + fork + '/actions/artifacts/' + artifact + '/zip')
  let archive = response
  if (response.status === 302) {
    const url = new URL(response.headers.get('location') ?? '')
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid artifact URL')
    archive = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
  }
  if (!archive.ok) throw new GitHubError(archive.status)
  const files = unzipSync(await boundedArchive(archive), {
    filter: file => file.name === 'result.json' && file.originalSize <= maxResultBytes,
  })
  const result = files['result.json']
  if (!result || result.length > maxResultBytes) return
  return new TextDecoder('utf-8', { fatal: true }).decode(result)
}

export async function claimRefresh(db: D1Database, user: Session, course: Course) {
  const now = new Date().toISOString()
  const claimed = await db.prepare(`INSERT INTO progress (github_id, course_id, last_refresh_at, updated_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(github_id, course_id) DO UPDATE SET last_refresh_at=excluded.last_refresh_at
    WHERE last_refresh_at IS NULL OR last_refresh_at <= ?`)
    .bind(user.github_id, course.id, now, now, new Date(Date.now() - 60000).toISOString()).run()
  return claimed.meta.changes ? now : undefined
}

export async function refreshCourse(db: D1Database, user: Session, course: Course, fork: string | undefined, claim: string) {
  const finish = async (state: string, messages: string[] = []) => {
    await db.prepare(`UPDATE progress SET fork_repo=?, refresh_state=?
      WHERE github_id=? AND course_id=? AND last_refresh_at=?`)
      .bind(fork ?? null, state, user.github_id, course.id, claim).run()
    return { state, messages }
  }

  if (!fork) return finish('not_started')
  const token = user.access_token
  const run = await latestRun(token, fork)
  if (!run) return finish('no_runs')
  if (await alreadyImported(db, user, course, run.html_url)) return finish('already_imported')

  let raw: string | undefined
  try {
    let found = false
    for await (const artifact of githubPages<{ id: number; name: string; expired: boolean }>(
      token, '/repos/' + fork + '/actions/runs/' + run.id + '/artifacts?per_page=100', 'artifacts',
    )) {
      if (artifact.name !== 'result') continue
      found = true
      if (artifact.expired) continue
      raw = await downloadResult(token, fork, artifact.id)
      break
    }
    if (!found) return finish('no_artifact')
  } catch (error) {
    if (error instanceof GitHubError && error.status !== 404 && error.status !== 410) throw error
    return finish('artifact_unavailable')
  }
  if (raw === undefined) return finish('artifact_unavailable')
  const result = await importResult(db, user, course, raw, { kind: 'github-actions', url: run.html_url, commit: run.head_sha })
  return finish(result.state, result.messages)
}
