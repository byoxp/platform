import type { Result, Score, StageDefinition, StageScore } from './types'

const rank = { pass: 2, fail: 1, build_error: 0 }

export function mergeProgress(definitions: StageDefinition[], current: StageScore[], incoming: Result) {
  const existing = new Map(current.map(stage => [stage.id, stage]))
  const updates = new Map(incoming.stages.map(stage => [stage.id, stage]))
  const stages: StageScore[] = []
  for (const { id } of definitions) {
    const previous = existing.get(id)
    const next = updates.get(id)
    if (!next) {
      if (previous) stages.push(previous)
      continue
    }
    const { status, passed, total } = next
    const graded_at = incoming.run.graded_at
    if (previous && (
      rank[previous.status] > rank[status] ||
      (previous.status === status && (previous.passed > passed ||
        (previous.passed === passed && Date.parse(previous.graded_at ?? '') > Date.parse(graded_at))))
    )) {
      stages.push(previous)
    } else {
      stages.push({ id, status, passed, total, graded_at })
    }
  }
  const summary: Score = {
    status: stages.length && stages.length === definitions.length && stages.every(stage => stage.status === 'pass')
      ? 'pass'
      : stages.length && stages.length === definitions.length && stages.every(stage => stage.status === 'build_error')
        ? 'build_error' : 'fail',
    passed: stages.reduce((sum, stage) => sum + stage.passed, 0),
    total: stages.reduce((sum, stage) => sum + stage.total, 0),
  }
  return { stages, summary }
}
