import type { Child } from 'hono/jsx'
import type { Course, Progress, Session, StageScore } from './types'

const name = 'BYOX'
const levels = { beginner: '初級', intermediate: '中級', advanced: '上級' }
const statuses = { pass: '合格', fail: '要再挑戦', build_error: 'ビルド失敗' }
const style = `
:root{font-family:"Noto Sans JP",system-ui,sans-serif;color:#182633;background:#f6f8fa;line-height:1.65}
*{box-sizing:border-box}body{margin:0}a{color:#126451;text-underline-offset:.22em}
header{background:#132a2a;color:white}header nav,main{max-width:72rem;margin:auto;padding:1rem 1.5rem}
nav{display:flex;gap:1.3rem;align-items:center;flex-wrap:wrap}nav a{color:white}nav .brand{font-size:1.3rem;font-weight:850;text-decoration:none;letter-spacing:.06em;margin-right:auto}nav form{margin:0}
main{padding-top:2.4rem;padding-bottom:4rem}h1,h2,h3{line-height:1.25;margin:0 0 .65em}h1{font-size:clamp(2rem,5vw,3.5rem);letter-spacing:-.045em}h2{font-size:1.4rem}p{margin:.6em 0 1em}.muted{color:#465864}
.grid{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))}
.card,.panel{background:white;border:1px solid #d9e3e6;border-radius:14px;padding:1.35rem;margin:0 0 1rem}.card h2 a{color:#182633}.card p{max-width:56ch}
.filters,.actions,.tags{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}.filters{margin:1.5rem 0}.filters label{display:grid;gap:.25rem}
.tag{background:#e5f2ec;color:#235146;border-radius:100px;padding:.13rem .65rem;font-size:.85rem}
button,.button,select,input[type=file]{font:inherit}.button,button{display:inline-block;border:1px solid #126451;background:#126451;color:white;border-radius:.55rem;padding:.43rem .85rem;text-decoration:none;cursor:pointer}.secondary{background:white;color:#126451}
select{background:white;border:1px solid #879aa0;border-radius:.4rem;padding:.35rem .55rem;color:inherit}label{font-weight:650}.upload label{display:grid;gap:.3rem;margin-bottom:1rem;max-width:32rem}
table{width:100%;border-collapse:collapse;margin:1rem 0}th,td{text-align:left;border-bottom:1px solid #d9e3e6;padding:.6rem .45rem}
.notice{background:#edf7f2;border-left:.3rem solid #126451;padding:.6rem 1rem;margin:1rem 0}.panel ol{padding-left:1.6rem}.panel li{padding:.25em 0}
:focus-visible{outline:3px solid #ec9e2f;outline-offset:3px}
`

export function Layout({ title, user, children }: { title: string; user?: Session; children: Child }) {
  return <html lang="ja"><head>
    <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{title} | {name}</title><style>{style}</style>
  </head><body>
    <header><nav aria-label="メインメニュー">
      <a class="brand" href="/">{name}</a><a href="/">教材カタログ</a>
      {user ? <><a href="/me">マイ進捗</a><form method="post" action="/auth/logout">
        <button class="secondary" type="submit">ログアウト</button>
      </form></> : <a href="/auth/login">GitHub でログイン</a>}
    </nav></header>
    <main>{children}</main>
  </body></html>
}

const coursePath = (course: Course) => '/courses/' + course.id
const repoUrl = (course: Course) => 'https://github.com/' + course.repo
const forkUrl = (course: Course) => repoUrl(course) + '/fork'
const stageUrl = (course: Course, doc: string) => repoUrl(course) + '/blob/main/' + doc.split('/').map(encodeURIComponent).join('/')

function Tags({ course }: { course: Course }) {
  return <div class="tags"><span class="tag">{course.language}</span><span class="tag">{levels[course.difficulty]}</span>
    {course.topics.map(topic => <span class="tag" key={topic}>{topic}</span>)}</div>
}

export function Catalog({ courses }: { courses: Course[] }) {
  const languages = [...new Set(courses.map(course => course.language))]
  const topics = [...new Set(courses.flatMap(course => course.topics))]
  return <>
    <h1>教材カタログ</h1>
    <p class="muted">手を動かしながら、シェルや HTTP サーバーの仕組みを学びます。</p>
    {courses.length ? <>
      <form class="filters" id="catalog-filters" aria-label="教材の絞り込み">
        <label>言語<select name="language"><option value="">すべて</option>
          {languages.map(language => <option key={language}>{language}</option>)}
        </select></label>
        <label>トピック<select name="topic"><option value="">すべて</option>
          {topics.map(topic => <option key={topic}>{topic}</option>)}
        </select></label>
        <label>難易度<select name="difficulty"><option value="">すべて</option>
          {Object.entries(levels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </form>
      <div class="grid">{courses.map(course => <article class="card" key={course.id} data-course=""
        data-language={course.language} data-topic={JSON.stringify(course.topics)} data-difficulty={course.difficulty}>
        <h2><a href={coursePath(course)}>{course.title}</a></h2>
        <p>{course.description}</p><Tags course={course} />
        <p class="muted">{course.stages.length} ステージ</p>
      </article>)}</div>
      <p id="no-matches" hidden role="status">条件に合う教材がありません。</p>
      <script src="/assets/catalog.js" defer />
    </> : <p>教材を準備中です。</p>}
  </>
}

export const catalogScript = `
const form = document.querySelector('#catalog-filters');
form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('change', () => {
  const filters = new FormData(form);
  let matches = 0;
  for (const card of document.querySelectorAll('[data-course]')) {
    const language = filters.get('language');
    const topic = filters.get('topic');
    const difficulty = filters.get('difficulty');
    card.hidden = Boolean((language && language !== card.dataset.language) ||
      (topic && !JSON.parse(card.dataset.topic).includes(topic)) ||
      (difficulty && difficulty !== card.dataset.difficulty));
    if (!card.hidden) matches++;
  }
  document.querySelector('#no-matches').hidden = matches > 0;
});`

export function Detail({ course, progress }: { course: Course; progress?: Progress }) {
  return <>
    <p><a href="/">教材カタログ</a></p><h1>{course.title}</h1><Tags course={course} />
    <p>{course.description}</p>
    {course.prerequisites && <p><strong>前提知識</strong>　{course.prerequisites}</p>}
    {course.estimated_hours !== null && <p><strong>想定時間</strong>　{course.estimated_hours} 時間</p>}
    <div class="panel"><h2>ステージ</h2><ol>{course.stages.map(stage =>
      <li key={stage.id}><a href={stageUrl(course, stage.doc)}>{stage.title}</a></li>)}</ol></div>
    {progress?.summary_status || progress?.fork_repo ? <p>
      {progress.summary_status && <>{statuses[progress.summary_status]} · {progress.passed}/{progress.total} テスト　</>}
      <a class="button" href="/me">マイ進捗を見る</a>
    </p> : <a class="button" href={forkUrl(course)}>GitHub で Fork して始める</a>}
    <p class="muted">進捗が反映されない場合は、Fork を最新化してください。</p>
  </>
}

export const refreshLabels: Record<string, string> = {
  imported: '結果を取り込みました。',
  already_imported: 'この結果は取り込み済みです。',
  not_started: '教材の Fork が見つかりませんでした。',
  no_runs: '採点の実行履歴がありません。Fork の Actions を有効にして push してください。',
  no_artifact: 'Artifact「result」がありません。Fork を最新化するか、結果をアップロードしてください。',
  artifact_unavailable: 'Artifact を取得できませんでした。結果をアップロードできます。',
  invalid_result: '採点結果を検証できませんでした。',
  throttled: '更新は教材ごとに 60 秒間隔で実行できます。',
  api_error: 'GitHub から結果を取得できませんでした。時間をおいて再度お試しください。',
}

export function Notices({ messages }: { messages: string[] }) {
  return messages.length > 0 && <ul class="notice" role="status">
    {messages.map((message, i) => <li key={i}>{message}</li>)}
  </ul>
}

export function Dashboard({ courses, progress, user, messages }: {
  courses: Course[]; progress: Map<string, Progress>; user: Session; messages: string[]
}) {
  return <>
    <h1>マイ進捗</h1><p class="muted">{user.login}</p><Notices messages={messages} />
    <div class="actions">
      {courses.length > 0 && <form action="/me/refresh" method="post"><button>すべて更新</button></form>}
      <a class="button secondary" href="/me/upload">結果をアップロード</a>
    </div>
    {courses.length === 0 && <p>教材を準備中です。</p>}
    {courses.map(course => {
      const row = progress.get(course.id)
      const stages = new Map<string, StageScore>((row?.stages ? JSON.parse(row.stages) as StageScore[] : [])
        .map(stage => [stage.id, stage]))
      return <section class="panel" key={course.id} style="margin-top:1rem">
        <h2><a href={coursePath(course)}>{course.title}</a></h2>
        {row?.refresh_state && !['imported', 'already_imported', 'not_started'].includes(row.refresh_state) &&
          <p>{refreshLabels[row.refresh_state]} {['no_artifact', 'artifact_unavailable'].includes(row.refresh_state) &&
            <a href="/me/upload">アップロードへ</a>}</p>}
        {!row?.fork_repo && !row?.summary_status && <p>未開始 · <a href={forkUrl(course)}>Fork して始める</a></p>}
        {row?.summary_status && <>
          <p><strong>ベスト進捗</strong>　{statuses[row.summary_status]} · {row.passed}/{row.total} テスト</p>
          <table><thead><tr><th scope="col">ステージ</th><th scope="col">状態</th><th scope="col">合格数</th></tr></thead>
            <tbody>{course.stages.map(stage => {
              const score = stages.get(stage.id)
              return <tr key={stage.id}><th scope="row">{stage.title}</th>
                <td>{score ? statuses[score.status] : '未着手'}</td>
                <td>{score ? score.passed + '/' + score.total : '–'}</td></tr>
            })}</tbody></table>
          <p class="muted">最終取り込み　{row.last_source === 'upload' ? 'アップロード' : 'GitHub Actions'}
            {row.last_graded_at && <> · <time datetime={row.last_graded_at}>{row.last_graded_at}</time></>}
            {row.last_run_url && <> · <a href={row.last_run_url}>採点 run</a></>}
            {row.last_commit && <> · <code>{row.last_commit.slice(0, 12)}</code></>}</p>
        </>}
        <form method="post" action={'/me/refresh/' + course.id}><button class="secondary">この教材を更新</button></form>
      </section>
    })}
  </>
}

export function Upload({ courses, messages }: { courses: Course[]; messages: string[] }) {
  return <>
    <p><a href="/me">マイ進捗</a></p><h1>結果をアップロード</h1><Notices messages={messages} />
    {courses.length ? <form class="panel upload" method="post" action="/me/upload" enctype="multipart/form-data">
      <p>教材の採点で生成された result.json を選んでください。最大 1 MB です。</p>
      <label>教材<select name="courseId" required>
        {courses.map(course => <option value={course.id} key={course.id}>{course.title}</option>)}
      </select></label>
      <label>result.json<input type="file" name="result" accept=".json,application/json" required /></label>
      <button>アップロード</button>
    </form> : <p>教材を準備中です。</p>}
  </>
}
