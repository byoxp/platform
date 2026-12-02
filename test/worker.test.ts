import { readFile } from 'node:fs/promises'
import { zipSync, strToU8 } from 'fflate'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/types'
import shell from './fixtures/shell.json'

const base = 'https://platform.example'
const indexUrl = 'https://raw.githubusercontent.com/byoxp/byox/main/courses.yaml'
const fixture = JSON.stringify(shell)
let runtime: Miniflare
let env: Env
const request = (path: string, options?: RequestInit) => worker.fetch(new Request(base + path, options), env)
const cookie = (response: Response, name: string) => response.headers.getSetCookie()
  .find(header => header.startsWith(name + '=') && !header.startsWith(name + '=;'))?.split(';')[0] ?? ''

const courseYaml = `
id: shell
repo: byoxp/shell
project: ${shell.project}
title: Build Your Own Shell
description: Build a shell
language: C
difficulty: beginner
stages:
${shell.stages.map(({ id }) => `  - id: "${id}"
    title: Stage ${id}
    doc: docs/stage-${id}.md`).join('\n')}
grader:
  command: make test
  result_file: result.json
  result_schema: 2
`
let archiveError = false
let expiredToken = false
let catalogError = false
let artifactDownloads = 0

beforeAll(async () => {
  runtime = new Miniflare({
    modules: true, script: 'export default { fetch() { return new Response(null) } }',
    compatibilityDate: '2026-07-01', d1Databases: ['DB'],
  })
  const DB = await runtime.getD1Database('DB') as unknown as D1Database
  const migration = await readFile(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8')
  await DB.batch(migration.split(';').filter(sql => sql.trim()).map(sql => DB.prepare(sql)))
  env = {
    DB, CATALOG_INDEX_URL: indexUrl, BASE_URL: base,
    GITHUB_CLIENT_ID: 'test-id', GITHUB_CLIENT_SECRET: 'test-secret', SESSION_SECRET: 'example '.repeat(8),
  }
  vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, put: async () => {} }) })
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, options?: RequestInit) => {
    const url = new URL(input)
    const path = url.pathname
    const json = Response.json
    if (url.href === indexUrl) return catalogError ? new Response(null, { status: 503 })
      : new Response('- id: shell\n  repo: byoxp/shell')
    if (path === '/byoxp/shell/main/course.yaml') return new Response(courseYaml)
    if (path === '/login/oauth/access_token') return json({ access_token: 'test-token' })
    if (path === '/user') return json({ id: 1, login: 'learner', avatar_url: null })
    if (path === '/user/repos') return expiredToken ? new Response(null, { status: 401 })
      : json([{ fork: true, private: false, name: 'shell', full_name: 'learner/shell' }])
    if (path === '/repos/learner/shell') return json({ parent: { full_name: 'byoxp/shell' } })
    if (path.endsWith('/actions/workflows')) return json({ workflows: [{ id: 5, path: '.github/workflows/grade.yml' }] })
    if (path.endsWith('/workflows/5/runs')) return json({ workflow_runs: [{
      id: 10, html_url: 'https://github.com/learner/shell/actions/runs/10', head_sha: 'abc123',
    }] })
    if (path.endsWith('/runs/10/artifacts')) return json({ artifacts: [{ id: 99, name: 'result', expired: false }] })
    if (path.endsWith('/artifacts/99/zip')) return Response.redirect('https://storage.example/result.zip', 302)
    if (url.host === 'storage.example') {
      artifactDownloads++
      expect(new Headers(options?.headers).has('Authorization')).toBe(false)
      if (archiveError) return new Response(null, { status: 410 })
      return new Response(zipSync({ 'result.json': strToU8(fixture) }).slice().buffer)
    }
    throw new Error('Unexpected fetch ' + url)
  }))
}, 20000)

afterAll(async () => {
  vi.unstubAllGlobals()
  await runtime?.dispose()
})

async function login() {
  const start = await request('/auth/login', { method: 'POST' })
  expect(start.status).toBe(303)
  const oauth = new URL(start.headers.get('location')!)
  expect(oauth.searchParams.get('scope')).toBe('read:user repo')
  const callback = '/auth/callback?code=example&state=' + oauth.searchParams.get('state')
  const headers = { Cookie: cookie(start, 'byox_oauth') }
  const rejected = await request(callback + '-invalid', { headers })
  expect(rejected.status).toBe(400)
  const result = await request(callback, { headers })
  expect(result.status).toBe(303)
  expect(result.headers.get('location')).toBe('/me')
  expect(result.headers.getSetCookie().join(' ')).toMatch(/HttpOnly.*Secure.*SameSite=Lax/)
  return { Cookie: cookie(result, 'byox_session') }
}

const snapshots = () => env.DB.prepare('SELECT count(*) AS n FROM result_snapshots').first<number>('n')
const resetRefresh = () => env.DB.prepare('UPDATE progress SET last_refresh_at=NULL').run()

it('serves public pages, course links, and the last known catalog on fetch failure', async () => {
  expect(await (await request('/health')).json()).toMatchObject({ ok: true })
  expect(await (await request('/')).text()).toContain('Build Your Own Shell')
  const detail = await (await request('/courses/shell')).text()
  expect(detail).toContain('https://github.com/byoxp/shell/fork')
  expect(detail).toContain('https://github.com/byoxp/shell/blob/main/docs/stage-1.md')
  expect((await request('/courses/missing')).status).toBe(404)
  catalogError = true
  expect(await (await request('/')).text()).toContain('Build Your Own Shell')
  catalogError = false
  expect((await request('/me')).headers.get('location')).toBe('/auth/login')
})

it('handles upload, deduplication, failed and successful refresh, revocation and logout', async () => {
  const headers = await login()
  const upload = (content: string) => {
    const body = new FormData()
    body.set('courseId', 'shell')
    body.set('result', new File([content], 'result.json', { type: 'application/json' }))
    return request('/me/upload', { method: 'POST', headers, body })
  }
  expect((await upload(JSON.stringify({ ...shell, schema_version: 1 }))).headers.get('location')).toBe('/me/upload')
  expect(await (await request('/me/upload', { headers })).text()).toContain('再採点')
  expect(await snapshots()).toBe(0)

  const concurrent = await Promise.all([upload(fixture), upload(fixture)])
  expect(concurrent.map(res => res.headers.get('location'))).toEqual(['/me', '/me'])
  expect(await snapshots()).toBe(1)
  expect(await (await request('/me', { headers })).text()).toContain('ベスト進捗')

  const refresh = (path = '/me/refresh/shell') => request(path, { method: 'POST', headers })
  archiveError = true
  expect((await refresh()).status).toBe(303)
  expect(await snapshots()).toBe(1)
  expect(await (await request('/me', { headers })).text()).toContain('Artifact を取得できませんでした')
  archiveError = false
  await refresh()
  expect(artifactDownloads).toBe(1)
  await resetRefresh()
  expect((await refresh('/me/refresh')).status).toBe(303)
  expect(await snapshots()).toBe(2)
  expect(await (await request('/me', { headers })).text()).toContain('actions/runs/10')
  await resetRefresh()
  await refresh()
  expect(await snapshots()).toBe(2)
  expect(artifactDownloads).toBe(2)
  await resetRefresh()
  expiredToken = true
  expect((await refresh()).headers.get('location')).toBe('/auth/login?expired=1')
  expect((await request('/me', { headers })).headers.get('location')).toBe('/auth/login')

  const freshHeaders = await login()
  expect((await request('/auth/logout', { method: 'POST', headers: freshHeaders })).headers.get('location')).toBe('/')
  expect((await request('/me', { headers: freshHeaders })).headers.get('location')).toBe('/auth/login')
}, 20000)
