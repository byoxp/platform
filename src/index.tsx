import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { clearSession, consumeState, createSession, loadSession, setState } from './auth'
import type { AppBindings, AppContext } from './auth'
import { listCourses, syncCatalog } from './catalog'
import { exchangeCode, github, GitHubError } from './github'
import { claimRefresh, detectForks, importResult, listProgress, maxResultBytes, refreshCourse } from './ingest'
import type { Env } from './types'
import { Catalog, catalogScript, Dashboard, Detail, Layout, refreshLabels, Upload } from './views'

const app = new Hono<AppBindings>()

app.use('*', async (c, next) => {
  c.set('requestId', crypto.randomUUID())
  c.header('X-Request-ID', c.get('requestId'))
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'self' https://github.com; frame-ancestors 'none'")
  await next()
  console.info(c.get('requestId'), c.req.method, c.res.status)
})

function page(c: AppContext, title: string, text: string, status: ContentfulStatusCode, href = '/', label = '教材カタログへ') {
  return c.html(<Layout title={title} user={c.get('user')}>
    <h1>{title}</h1><p>{text}</p><a class="button" href={href}>{label}</a>
  </Layout>, status)
}

app.get('/health', async c => {
  try {
    const ok = await c.env.DB.prepare('SELECT 1').first()
    return c.json({ version: '0.1.0', ok: Boolean(ok) }, ok ? 200 : 503)
  } catch {
    return c.json({ version: '0.1.0', ok: false }, 503)
  }
})

app.get('/assets/catalog.js', c => c.body(catalogScript, 200, {
  'Content-Type': 'application/javascript; charset=utf-8',
  'Cache-Control': 'public, max-age=3600',
}))

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  c.set('user', await loadSession(c))
  await next()
})

async function coursesFor(c: AppContext) {
  await syncCatalog(c.env)
  return listCourses(c.env.DB)
}

app.get('/', async c => c.html(<Layout title="教材カタログ" user={c.get('user')}>
  <Catalog courses={await coursesFor(c)} />
</Layout>))

app.get('/courses/:id', async c => {
  const course = (await coursesFor(c)).find(course => course.id === c.req.param('id'))
  if (!course) return c.notFound()
  const user = c.get('user')
  const progress = user ? (await listProgress(c.env.DB, user.github_id)).get(course.id) : undefined
  return c.html(<Layout title={course.title} user={user}><Detail course={course} progress={progress} /></Layout>)
})

function callbackUrl(c: AppContext) {
  return new URL('/auth/callback', c.env.BASE_URL || c.req.url).href
}

app.get('/auth/login', c => {
  if (c.get('user')) return c.redirect('/me')
  return c.html(<Layout title="GitHub でログイン">
    <h1>GitHub でログイン</h1>
    {c.req.query('expired') && <p role="status">GitHub の認証が失効しました。再ログインしてください。</p>}
    <div class="panel">
      <p><code>read:user</code> で GitHub のアカウント情報を取得し、あなたの進捗に紐付けます。</p>
      <p><code>repo</code> にはリポジトリの読み書き権限が含まれます。BYOX はこの権限を Fork と採点結果の読み取りにのみ使います。</p>
      <form method="post" action="/auth/login"><button>GitHub へ進む</button></form>
    </div>
  </Layout>)
})

app.post('/auth/login', async c => {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, SESSION_SECRET } = c.env
  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET || !SESSION_SECRET) {
    return page(c, 'ログインを準備中です', 'GitHub OAuth の設定後にログインできます。', 503)
  }
  const url = new URL('https://github.com/login/oauth/authorize')
  url.search = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID, redirect_uri: callbackUrl(c), scope: 'read:user repo',
    state: await setState(c, SESSION_SECRET),
  }).toString()
  return c.redirect(url.href, 303)
})

app.get('/auth/callback', async c => {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, SESSION_SECRET } = c.env
  const code = c.req.query('code')
  const valid = SESSION_SECRET && await consumeState(c, SESSION_SECRET)
  const retry = (text: string) => page(c, 'ログインできませんでした', text, 400, '/auth/login', 'ログインをやり直す')
  if (!valid || !code || !GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET || c.req.query('error')) {
    return retry('認証が拒否されたか、ログインの有効期限が切れました。')
  }
  let token, identity
  try {
    token = await exchangeCode(GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, code, callbackUrl(c))
    identity = await github<{ id: number; login: string; avatar_url: string }>(token, '/user')
  } catch {
    return retry('GitHub の認証を確認できませんでした。')
  }
  if (c.get('user')) await clearSession(c)
  await createSession(c, identity, token)
  return c.redirect('/me', 303)
})

app.post('/auth/logout', async c => {
  if (!c.get('user')) return c.redirect('/auth/login', 303)
  await clearSession(c)
  return c.redirect('/', 303)
})

app.use('/me', async (c, next) => c.get('user') ? next() : c.redirect('/auth/login', 303))
app.use('/me/*', async (c, next) => c.get('user') ? next() : c.redirect('/auth/login', 303))

async function flash(c: AppContext, messages: string[], redirect: string) {
  await c.env.DB.prepare('UPDATE sessions SET flash = ? WHERE id = ?')
    .bind(JSON.stringify({ redirect, messages: messages.slice(0, 30) }), c.get('user')!.id).run()
  return c.redirect(redirect, 303)
}

async function takeFlash(c: AppContext): Promise<string[]> {
  const id = c.get('user')!.id
  const data = await c.env.DB.prepare('SELECT flash FROM sessions WHERE id = ?').bind(id).first<string>('flash')
  if (!data) return []
  const { redirect, messages } = JSON.parse(data) as { redirect: string; messages: string[] }
  if (redirect !== c.req.path) return []
  await c.env.DB.prepare('UPDATE sessions SET flash=NULL WHERE id=? AND flash=?').bind(id, data).run()
  return messages
}

app.get('/me', async c => {
  const user = c.get('user')!
  const [courses, progress, messages] = await Promise.all([
    coursesFor(c), listProgress(c.env.DB, user.github_id), takeFlash(c),
  ])
  return c.html(<Layout title="マイ進捗" user={user}>
    <Dashboard courses={courses} progress={progress} user={user} messages={messages} />
  </Layout>)
})

async function refresh(c: AppContext, id?: string) {
  const user = c.get('user')!
  const courses = (await coursesFor(c)).filter(course => !id || course.id === id)
  if (id && !courses.length) return c.notFound()
  const messages: string[] = []
  const claims = new Map<string, string>()
  for (const course of courses) {
    const claim = await claimRefresh(c.env.DB, user, course)
    if (claim) claims.set(course.id, claim)
    else messages.push(course.title + ' — ' + refreshLabels.throttled)
  }
  let imports = 0
  if (claims.size) {
    try {
      const forks = await detectForks(user.access_token, courses.filter(course => claims.has(course.id)))
      for (const course of courses) {
        const claim = claims.get(course.id)
        if (!claim) continue
        try {
          const result = await refreshCourse(c.env.DB, user, course, forks.get(course.id), claim)
          if (result.state === 'imported') imports++
          messages.push(course.title + ' — ' + refreshLabels[result.state], ...result.messages)
        } catch (error) {
          if (!(error instanceof GitHubError) || error.status === 401 || error.reset) throw error
          messages.push(course.title + ' — ' + refreshLabels.api_error)
        }
      }
    } catch (error) {
      if (error instanceof GitHubError && error.status === 401) {
        await clearSession(c)
        return c.redirect('/auth/login?expired=1', 303)
      }
      if (error instanceof GitHubError && error.reset && /^\d+$/.test(error.reset)) {
        const reset = new Date(Number(error.reset) * 1000)
        messages.push('GitHub の利用上限に達しました。解除時刻は ' + reset.toISOString() + ' です。')
      } else {
        console.warn(c.get('requestId'), 'Refresh failed')
        messages.push(refreshLabels.api_error)
      }
    }
  }
  return flash(c, [imports + ' 件の教材に新しい結果を取り込みました。', ...messages], '/me')
}

app.post('/me/refresh', c => refresh(c))
app.post('/me/refresh/:id', c => refresh(c, c.req.param('id')))

app.get('/me/upload', async c => {
  const [courses, messages] = await Promise.all([coursesFor(c), takeFlash(c)])
  return c.html(<Layout title="結果をアップロード" user={c.get('user')}>
    <Upload courses={courses} messages={messages} />
  </Layout>)
})

const uploadPath = '/me/upload'
const sizeMessage = 'result.json のサイズは 1 MB 以下にしてください。'
app.post(uploadPath, bodyLimit({
  maxSize: maxResultBytes + 16 * 1024,
  onError: c => flash(c, [sizeMessage], uploadPath),
}), async c => {
  let fields
  try {
    fields = await c.req.parseBody({ all: true })
  } catch {
    return flash(c, ['アップロードを読み取れませんでした。'], uploadPath)
  }
  const file = fields.result
  if (!(file instanceof File) || !file.size) return flash(c, ['result.json を選んでください。'], uploadPath)
  if (file.size > maxResultBytes) return flash(c, [sizeMessage], uploadPath)
  const course = (await coursesFor(c)).find(course => course.id === fields.courseId)
  if (!course) return flash(c, ['教材を選んでください。'], uploadPath)
  let raw
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    return flash(c, ['result.json は UTF-8 で保存してください。'], uploadPath)
  }
  const result = await importResult(c.env.DB, c.get('user')!, course, raw, { kind: 'upload' })
  return flash(c, [refreshLabels[result.state], ...result.messages], result.state === 'invalid_result' ? uploadPath : '/me')
})

app.notFound(c => page(c, 'ページが見つかりません', 'URL を確認してください。', 404))
app.onError((_error, c) => {
  console.error(c.get('requestId'), 'Unhandled request error')
  return page(c, 'エラーが発生しました', '時間をおいて再度お試しください。お問い合わせ番号 ' + c.get('requestId'), 500)
})

export default {
  fetch: app.fetch,
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(syncCatalog(env, true))
  },
}
