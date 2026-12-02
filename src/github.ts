const api = 'https://api.github.com'

export class GitHubError extends Error {
  constructor(readonly status: number, readonly reset: string | null = null) {
    super('GitHub API returned ' + status)
  }
}

export async function githubRequest(token: string, path: string) {
  const response = await fetch(api + path, {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'BYOX-Platform',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok && response.status !== 302) {
    const reset = response.headers.get('x-ratelimit-remaining') === '0'
      ? response.headers.get('x-ratelimit-reset') : null
    throw new GitHubError(response.status, reset)
  }
  return response
}

export async function github<T>(token: string, path: string): Promise<T> {
  const response = await githubRequest(token, path)
  if (!response.ok) throw new GitHubError(response.status)
  return response.json<T>()
}

export async function* githubPages<T>(token: string, path: string, itemKey?: string) {
  let next: string | undefined = path
  while (next) {
    const response = await githubRequest(token, next)
    if (!response.ok) throw new GitHubError(response.status)
    const page = await response.json<T[] | Record<string, T[]>>()
    yield* (Array.isArray(page) ? page : page[itemKey ?? ''] ?? [])
    const url = response.headers.get('link')?.match(/<([^>]+)>; rel="next"/)?.[1]
    next = url?.startsWith(api + '/') ? url.slice(api.length) : undefined
  }
}

export async function exchangeCode(clientId: string, clientSecret: string, code: string, callback: string) {
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: callback }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new GitHubError(response.status)
  const result = await response.json<{ access_token?: string }>()
  if (!result.access_token) throw new GitHubError(400)
  return result.access_token
}
