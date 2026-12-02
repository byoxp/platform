import type { Course, Result } from './types'

export function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
}

const string = (value: unknown) => typeof value === 'string'
const nullableString = (value: unknown) => value === null || string(value)
const nonempty = (value: unknown) => typeof value === 'string' && value.trim().length > 0
const duration = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const status = (value: unknown) => value === 'pass' || value === 'fail' || value === 'build_error'
const utcDate = (value: unknown) => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value) &&
  Number.isFinite(Date.parse(value))

type Validation = { ok: true; result: Result; warnings: string[] } | { ok: false; errors: string[] }

export function validateResult(value: unknown, course: Pick<Course, 'project' | 'stages'>): Validation {
  const root = record(value)
  if (!root) return { ok: false, errors: ['result.json は JSON オブジェクトである必要があります。'] }
  if (root.schema_version !== 2) {
    return { ok: false, errors: ['schema_version は 2 のみ対応しています。最新の教材で再採点してください。'] }
  }
  const errors: string[] = []
  const warnings: string[] = []
  const check = (valid: boolean, field: string) => { if (!valid) errors.push(field + ' の値が不正です。') }

  function fields(value: unknown, path: string, rules: Record<string, (value: unknown) => boolean>) {
    const obj = record(value)
    if (!obj) {
      check(false, path)
      return
    }
    for (const [key, rule] of Object.entries(rules)) check(rule(obj[key]), path + '.' + key)
    return obj
  }

  const score = { status, passed: count, total: count }
  function checkScore(obj: Record<string, unknown> | undefined, path: string) {
    if (obj && typeof obj.passed === 'number' && typeof obj.total === 'number') {
      check(obj.passed <= obj.total, path + '.passed')
    }
  }

  check(root.project === course.project, 'project（選択した教材との一致）')
  check(duration(root.duration_seconds), 'duration_seconds')
  fields(root.run, 'run', {
    environment: v => v === 'local' || v === 'github-actions' || v === 'other-ci',
    commit: v => v === undefined || nullableString(v),
    graded_at: utcDate,
    grader_version: nonempty,
  })
  fields(root.build, 'build', {
    status: v => v === 'pass' || v === 'error',
    reason: nullableString,
    duration_seconds: duration,
  })
  checkScore(fields(root.summary, 'summary', score), 'summary')
  check(Array.isArray(root.stages), 'stages')
  const known = new Set(course.stages.map(stage => stage.id))
  const seen = new Set<string>()
  if (Array.isArray(root.stages)) root.stages.forEach((entry, index) => {
    const path = 'stages[' + index + ']'
    const stage = fields(entry, path, {
      ...score,
      id: v => typeof v === 'string' && known.has(v) && !seen.has(v),
      title: string,
      tests: Array.isArray,
      duration_seconds: duration,
    })
    if (!stage) return
    checkScore(stage, path)
    if (typeof stage.id === 'string') seen.add(stage.id)
    if (!Array.isArray(stage.tests)) return
    stage.tests.forEach((test, index) => fields(test, path + '.tests[' + index + ']', {
      name: string, status, reason: nullableString, expected: nullableString,
      actual: nullableString, duration_seconds: duration,
    }))
    if (stage.total !== stage.tests.length ||
        stage.passed !== stage.tests.filter(test => record(test)?.status === 'pass').length) {
      warnings.push(path + ' のテスト件数と集計値が一致しません。')
    }
  })
  return errors.length ? { ok: false, errors } : { ok: true, result: value as Result, warnings }
}
