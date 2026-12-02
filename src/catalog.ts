import { parse } from 'yaml'
import type { Course, Env } from './types'
import { record } from './validate'

interface Entry { id: string; repo: string }
type CourseRow = Omit<Course, 'topics' | 'stages'> & { topics: string; stages: string }

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const repoName = /^[\w-]+\/[\w.-]+$/
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const relativePath = (value: unknown): value is string => nonempty(value) &&
  !/[\\\x00-\x1f]/.test(value) && value.split('/').every(part => part && part !== '..' && part !== '.')

export function parseIndex(source: string): Entry[] {
  const entries: unknown = parse(source)
  if (!Array.isArray(entries)) throw new Error('courses.yaml must contain a list')
  const ids = new Set()
  return entries.map(value => {
    const entry = record(value)
    if (!entry || typeof entry.id !== 'string' || !slug.test(entry.id) || ids.has(entry.id) ||
        typeof entry.repo !== 'string' || !repoName.test(entry.repo)) {
      throw new Error('courses.yaml contains an invalid or duplicate entry')
    }
    ids.add(entry.id)
    return { id: entry.id, repo: entry.repo }
  })
}

export function parseCourse(source: string, entry: Entry): Course {
  const data = record(parse(source))
  if (!data || data.id !== entry.id || data.repo !== entry.repo) throw new Error('id or repo mismatch')
  const { project, title, description, language, difficulty, topics = [], prerequisites = '',
    estimated_hours = null, stages, grader } = data
  if (!nonempty(project) || !nonempty(title) || !nonempty(description) || !nonempty(language)) {
    throw new Error('missing project, title, description or language')
  }
  if (difficulty !== 'beginner' && difficulty !== 'intermediate' && difficulty !== 'advanced') {
    throw new Error('invalid difficulty')
  }
  if (!Array.isArray(topics) || !topics.every(nonempty) || typeof prerequisites !== 'string' ||
      (estimated_hours !== null && (typeof estimated_hours !== 'number' ||
        !Number.isFinite(estimated_hours) || estimated_hours < 0))) {
    throw new Error('invalid optional metadata')
  }
  const config = record(grader)
  if (!config || !nonempty(config.command) || !relativePath(config.result_file) || config.result_schema !== 2) {
    throw new Error('invalid grader')
  }
  if (!Array.isArray(stages) || !stages.length) throw new Error('missing stages')
  const ids = new Set()
  const definitions = stages.map(value => {
    const stage = record(value)
    if (!stage || !nonempty(stage.id) || ids.has(stage.id) || !nonempty(stage.title) || !relativePath(stage.doc)) {
      throw new Error('invalid or duplicate stage')
    }
    ids.add(stage.id)
    return { id: stage.id, title: stage.title, doc: stage.doc }
  })
  return { ...entry, project, title, description, language, difficulty, topics, prerequisites,
    estimated_hours, stages: definitions }
}

export async function listCourses(db: D1Database): Promise<Course[]> {
  const { results } = await db.prepare('SELECT * FROM courses_cache ORDER BY position').all<CourseRow>()
  return results.map(row => ({ ...row, topics: JSON.parse(row.topics), stages: JSON.parse(row.stages) }))
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return response.text()
}

export async function syncCatalog(env: Env, force = false) {
  const cache = await caches.open('byox-catalog')
  const key = new Request(env.CATALOG_INDEX_URL)
  try {
    if (!force && await cache.match(key)) return
    const entries = parseIndex(await download(key.url))
    const now = new Date().toISOString()
    const operations = await Promise.all(entries.map(async (entry, index) => {
      let source
      try {
        source = await download('https://raw.githubusercontent.com/' + entry.repo + '/main/course.yaml')
      } catch {
        console.warn('Catalog download failed for', entry.id)
        return null
      }
      let course
      try {
        course = parseCourse(source, entry)
      } catch (error) {
        console.warn('Invalid course metadata for', entry.id, error instanceof Error ? error.message : '')
        return env.DB.prepare('DELETE FROM courses_cache WHERE id = ?').bind(entry.id)
      }
      return env.DB.prepare(`INSERT INTO courses_cache
        (id, repo, project, title, description, language, topics, difficulty, prerequisites,
         estimated_hours, stages, result_schema, synced_at, position)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?)
        ON CONFLICT(id) DO UPDATE SET repo=excluded.repo, project=excluded.project, title=excluded.title,
        description=excluded.description, language=excluded.language, topics=excluded.topics,
        difficulty=excluded.difficulty, prerequisites=excluded.prerequisites, estimated_hours=excluded.estimated_hours,
        stages=excluded.stages, synced_at=excluded.synced_at, position=excluded.position`)
        .bind(course.id, course.repo, course.project, course.title, course.description, course.language,
          JSON.stringify(course.topics), course.difficulty, course.prerequisites, course.estimated_hours,
          JSON.stringify(course.stages), now, index)
    }))
    if (operations.length && operations.every(operation => operation === null)) return
    await env.DB.batch([
      ...operations.filter(statement => statement !== null),
      env.DB.prepare('DELETE FROM courses_cache WHERE id NOT IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(entries.map(entry => entry.id))),
    ])
    if (operations.every(Boolean)) {
      await cache.put(key, new Response('ok', { headers: { 'Cache-Control': 'max-age=3600' } }))
    }
  } catch (error) {
    console.warn('Catalog synchronization failed', error instanceof Error ? error.message : '')
  }
}
