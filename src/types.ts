export interface Env {
  DB: D1Database
  CATALOG_INDEX_URL: string
  BASE_URL?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  SESSION_SECRET?: string
}

export interface StageDefinition {
  id: string
  title: string
  doc: string
}

export interface Course {
  id: string
  repo: string
  project: string
  title: string
  description: string
  language: string
  topics: string[]
  difficulty: 'beginner' | 'intermediate' | 'advanced'
  prerequisites: string
  estimated_hours: number | null
  stages: StageDefinition[]
}

export type Status = 'pass' | 'fail' | 'build_error'
export interface Score {
  status: Status
  passed: number
  total: number
}
export interface StageScore extends Score {
  id: string
  graded_at?: string
}

export interface Result {
  schema_version: 2
  project: string
  run: {
    environment: 'local' | 'github-actions' | 'other-ci'
    commit?: string | null
    graded_at: string
    grader_version: string
  }
  build: { status: 'pass' | 'error'; reason: string | null; duration_seconds: number }
  summary: Score
  stages: (StageScore & {
    title: string
    duration_seconds: number
    tests: {
      name: string
      status: Status
      reason: string | null
      expected: string | null
      actual: string | null
      duration_seconds: number
    }[]
  })[]
  duration_seconds: number
}

export interface Session {
  id: string
  github_id: number
  login: string
  access_token: string
}

export interface Progress {
  course_id: string
  fork_repo: string | null
  summary_status: Status | null
  passed: number
  total: number
  stages: string | null
  last_run_url: string | null
  last_commit: string | null
  last_source: 'github-actions' | 'upload' | null
  last_graded_at: string | null
  last_refresh_at: string | null
  refresh_state: string | null
  revision: number
}
