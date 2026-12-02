import { describe, expect, it } from 'vitest'
import { sign, verify } from '../src/auth'
import { parseCourse, parseIndex } from '../src/catalog'
import { mergeProgress } from '../src/merge'
import { validateResult } from '../src/validate'
import shell from './fixtures/shell.json'
import buildError from './fixtures/shell-build-error.json'
import partial from './fixtures/httpd-partial.json'

const shellCourse = {
  project: shell.project,
  stages: shell.stages.map(({ id, title }) => ({ id, title, doc: 'docs/stage.md' })),
}
const httpdCourse = {
  project: partial.project,
  stages: [...partial.stages.map(({ id, title }) => ({ id, title, doc: 'docs/stage.md' })),
    { id: '02-request-routing', title: 'Routing', doc: 'docs/routing.md' }],
}

describe('result.json v2', () => {
  it('accepts real full, partial and build failure outputs', () => {
    expect(validateResult(shell, shellCourse)).toMatchObject({ ok: true })
    expect(validateResult(partial, httpdCourse)).toMatchObject({ ok: true })
    expect(buildError.summary.status).toBe('build_error')
    expect(validateResult(buildError, shellCourse)).toMatchObject({ ok: true })
  })

  it('rejects old schemas, mismatched projects, bad counts and unknown stages', () => {
    expect(validateResult({ ...shell, schema_version: 1 }, shellCourse)).toMatchObject({ ok: false })
    expect(validateResult(partial, shellCourse)).toMatchObject({ ok: false })
    expect(validateResult({ ...shell, summary: { status: 'fail', total: 1, passed: 2 } }, shellCourse))
      .toMatchObject({ ok: false })
    expect(validateResult({ ...shell, stages: [{ ...shell.stages[0], id: 'unknown' }] }, shellCourse))
      .toMatchObject({ ok: false })
  })

  it('warns about differences between tests and stage counts', () => {
    const changed = { ...shell, stages: [{ ...shell.stages[0], tests: [] }] }
    expect(validateResult(changed, shellCourse)).toMatchObject({ ok: true, warnings: [expect.any(String)] })
  })

  it('preserves better stages when a later run fails or omits them', () => {
    const failed = validateResult(buildError, shellCourse)
    if (!failed.ok) throw new Error(failed.errors.join(', '))
    const passed = { id: '1', status: 'pass' as const, passed: 4, total: 4 }
    const result = mergeProgress(shellCourse.stages, [passed], failed.result)
    expect(result.stages[0]).toEqual(passed)
    expect(result.summary).toMatchObject({ status: 'fail', passed: 4 })

    const subset = validateResult(partial, httpdCourse)
    if (!subset.ok) throw new Error(subset.errors.join(', '))
    const previous = { ...passed, id: '02-request-routing' }
    expect(mergeProgress(httpdCourse.stages, [previous], subset.result).stages[1]).toEqual(previous)
  })
})

describe('catalog', () => {
  const index = '- id: shell\n  repo: byoxp/shell'
  const course = `
id: shell
repo: byoxp/shell
project: build-your-own-shell
title: Shell
description: Build a shell
language: C
difficulty: beginner
stages:
  - id: "1"
    title: Execution
    doc: docs/execution.md
grader:
  command: make test
  result_file: result.json
  result_schema: 2
`
  it('parses the index and optional metadata', () => {
    const [entry] = parseIndex(index)
    expect(parseCourse(course, entry)).toMatchObject({ ...entry, topics: [], estimated_hours: null })
    expect(() => parseIndex(index + '\n' + index)).toThrow()
  })

  it('rejects invalid difficulty, paths, and duplicate stages', () => {
    const [entry] = parseIndex(index)
    expect(() => parseCourse(course.replace('beginner', 'expert'), entry)).toThrow()
    expect(() => parseCourse(course.replace('docs/execution.md', '../execution.md'), entry)).toThrow()
    expect(() => parseCourse(course.replace('grader:', '  - id: "1"\n    title: Duplicate\n    doc: docs/x.md\ngrader:'), entry)).toThrow()
  })
})

it('authenticates only sessions signed with the expected key', async () => {
  const signed = await sign('abcd', 'secret')
  expect(await verify(signed, 'secret')).toBe('abcd')
  expect(await verify(signed.replace('abcd', 'abcd0'), 'secret')).toBeUndefined()
  expect(await verify(signed, 'wrong')).toBeUndefined()
})
