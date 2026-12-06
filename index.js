/**
 * GitHub repository tools for DeepSeek Harness.
 *
 * Links one account with a personal access token kept as a credential record,
 * then exposes repository create/list/get/update/delete and file-commit tools
 * over the GitHub REST API. The plugin declares no dependencies: it reaches the
 * network through the Host's global `fetch`.
 * @module dsh-github
 */

export const name = 'dsh-github'

export const inject = ['tools']

const DEFAULT_API_BASE = 'https://api.github.com'
const API_VERSION = '2022-11-28'
const TOKEN_RECORD = 'dsh-github/token'

/** Canonical repository projection shared by every repository tool. */
const REPOSITORY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    full_name: { type: 'string' },
    html_url: { type: 'string' },
    description: { type: 'string' },
    visibility: { type: 'string' },
    default_branch: { type: 'string' },
    private: { type: 'boolean' },
  },
  required: ['full_name', 'html_url', 'description', 'visibility', 'default_branch', 'private'],
}

/**
 * Project one GitHub repository onto the stable response shape.
 * @param repository - raw REST payload.
 * @returns the projected repository.
 */
function projectRepository(repository) {
  const isPrivate = repository?.private === true
  return {
    full_name: stringOf(repository?.full_name),
    html_url: stringOf(repository?.html_url),
    description: stringOf(repository?.description),
    visibility: stringOf(repository?.visibility) || (isPrivate ? 'private' : 'public'),
    default_branch: stringOf(repository?.default_branch) || 'main',
    private: isPrivate,
  }
}

/**
 * Model-facing text for one projected repository.
 * @param repository - projected repository.
 * @returns a short multi-line summary.
 */
function repositoryText(repository) {
  const lines = [
    `${repository.full_name} (${repository.visibility})`,
    repository.html_url,
    `default branch: ${repository.default_branch}`,
  ]
  if (repository.description !== '') lines.push(`description: ${repository.description}`)
  return lines.join('\n')
}

/**
 * Read a property as a trimmed string.
 * @param value - candidate value.
 * @returns the string, or an empty string.
 */
function stringOf(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * Wrap model-facing text in one content block.
 * @param value - text to deliver.
 * @returns the content blocks.
 */
function textOf(value) {
  return [{ type: 'text', text: value }]
}

/**
 * Require one non-empty string argument.
 * @param args - parsed arguments.
 * @param key - argument name.
 * @returns the trimmed value.
 */
function requireString(args, key) {
  const value = args?.[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`\`${key}\` is required and must be a non-empty string`)
  }
  return value.trim()
}

/**
 * Read one optional non-empty string argument.
 * @param args - parsed arguments.
 * @param key - argument name.
 * @returns the trimmed value, or undefined when absent or blank.
 */
function optionalString(args, key) {
  const value = args?.[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * Read one optional boolean argument.
 * @param args - parsed arguments.
 * @param key - argument name.
 * @returns the boolean, or undefined when absent.
 */
function optionalBoolean(args, key) {
  const value = args?.[key]
  return typeof value === 'boolean' ? value : undefined
}

/**
 * Read one optional positive integer argument.
 * @param args - parsed arguments.
 * @param key - argument name.
 * @param fallback - value used when the argument is absent.
 * @param maximum - inclusive upper bound.
 * @returns the bounded integer.
 */
function optionalInteger(args, key, fallback, maximum) {
  const value = args?.[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`\`${key}\` must be a positive integer`)
  }
  return Math.min(value, maximum)
}

/**
 * Base64-encode UTF-8 text without assuming a specific runtime global.
 * @param value - text to encode.
 * @returns the base64 payload.
 */
function base64Of(value) {
  if (typeof Buffer !== 'undefined') return Buffer.from(value, 'utf8').toString('base64')
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Encode a repository path one segment at a time.
 * @param path - slash-separated repository path.
 * @returns the encoded path.
 */
function encodePath(path) {
  return path.split('/').filter(segment => segment !== '').map(encodeURIComponent).join('/')
}

/**
 * Install the GitHub tools on this plugin's context.
 * @param ctx - plugin context with the `tools` service injected.
 * @param config - plugin row configuration.
 */
export function apply(ctx, config) {
  const configuredBase = typeof config?.apiBaseUrl === 'string' ? config.apiBaseUrl.trim() : ''
  const apiBase = (configuredBase === '' ? DEFAULT_API_BASE : configuredBase).replace(/\/+$/, '')

  /**
   * One GitHub REST call with the token's authorization and cancellation.
   * @param token - personal access token.
   * @param call - method, path, optional body, and optional signal.
   * @returns the parsed body and response headers.
   */
  async function request(token, call) {
    if (typeof fetch !== 'function') {
      throw new Error('This Host exposes no global fetch, so GitHub cannot be reached')
    }
    const headers = {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': API_VERSION,
      'user-agent': 'dsh-github-plugin',
    }
    if (call.body !== undefined) headers['content-type'] = 'application/json'
    let response
    try {
      response = await fetch(`${apiBase}${call.path}`, {
        method: call.method ?? 'GET',
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: call.signal,
      })
    } catch (error) {
      if (call.signal?.aborted === true) throw new Error('The GitHub request was cancelled')
      throw new Error(`Cannot reach ${apiBase}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const raw = await response.text()
    let body
    if (raw !== '') {
      try {
        body = JSON.parse(raw)
      } catch {
        body = undefined
      }
    }
    if (!response.ok) {
      const detail = typeof body?.message === 'string' ? body.message : raw.slice(0, 300)
      const hint = response.status === 401
        ? ' The token is invalid or expired; link it again with github_login.'
        : response.status === 403
          ? ' The token may lack the required scope or be rate limited.'
          : ''
      throw new Error(`GitHub ${call.method ?? 'GET'} ${call.path} returned ${response.status}: ${detail}${hint}`)
    }
    return { body, headers: response.headers }
  }

  /**
   * Resolve the linked token from configuration, the credential record, or the environment.
   * @returns the token and where it came from, or undefined when unlinked.
   */
  async function currentToken() {
    const fromConfig = typeof config?.token === 'string' ? config.token.trim() : ''
    if (fromConfig !== '') return { token: fromConfig, source: 'plugin configuration' }
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      try {
        const record = await credentials.readRecord(TOKEN_RECORD)
        const payload = record !== undefined && record.kind === 'grant' ? record.payload : undefined
        const token = payload !== null && typeof payload === 'object' ? payload.token : undefined
        if (typeof token === 'string' && token !== '') return { token, source: 'stored credential record' }
      } catch {
        // An unreadable store falls through to the environment layers.
      }
    }
    for (const variable of ['GITHUB_TOKEN', 'GH_TOKEN']) {
      const value = process.env[variable]
      if (typeof value === 'string' && value.trim() !== '') {
        return { token: value.trim(), source: `environment ${variable}` }
      }
    }
    return undefined
  }

  /**
   * Resolve the linked token or explain how to link one.
   * @returns the token and its source.
   */
  async function requireToken() {
    const linked = await currentToken()
    if (linked === undefined) {
      throw new Error('No GitHub token is linked. Call github_login with a personal access token first.')
    }
    return linked
  }

  ctx.tools.register({
    name: 'github_login',
    description: 'Link a GitHub account by validating a personal access token and storing it for this plugin. Run this before any other GitHub tool. The token needs repository access: `repo` for a classic token, or repository read and write permission for a fine-grained token.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        token: {
          type: 'string',
          description: 'GitHub personal access token. It is validated against the linked account and then stored as a credential record, not in configuration.',
        },
      },
      required: ['token'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          login: { type: 'string' },
          name: { type: 'string' },
          html_url: { type: 'string' },
          scopes: { type: 'string' },
          source: { type: 'string' },
        },
        required: ['login', 'name', 'html_url', 'scopes', 'source'],
      },
      render(args, value) {
        return textOf(`Linked GitHub account ${value.login}${value.name === '' ? '' : ` (${value.name})`}.${value.scopes === '' ? '' : `\nToken scopes: ${value.scopes}`}`)
      },
    },
    async execute(args) {
      const token = requireString(args, 'token')
      const { body, headers } = await request(token, { path: '/user' })
      const login = stringOf(body?.login)
      if (login === '') throw new Error('GitHub returned no account for this token')
      const credentials = ctx.get('credentials')
      if (credentials === undefined) {
        throw new Error('The credentials service is unavailable, so the token cannot be stored. Set `token` in this plugin configuration instead.')
      }
      await credentials.modifyRecord(TOKEN_RECORD, async () => ({
        kind: 'grant',
        payload: { version: 1, token, login },
      }))
      return {
        login,
        name: stringOf(body?.name),
        html_url: stringOf(body?.html_url),
        scopes: (headers.get('x-oauth-scopes') ?? '').trim(),
        source: 'stored credential record',
      }
    },
  })

  ctx.tools.register({
    name: 'github_status',
    description: 'Report which GitHub account is linked and where the token comes from, without revealing the token.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          connected: { type: 'boolean' },
          login: { type: 'string' },
          name: { type: 'string' },
          scopes: { type: 'string' },
          source: { type: 'string' },
          problem: { type: 'string' },
        },
        required: ['connected', 'login', 'name', 'scopes', 'source'],
      },
      render(args, value) {
        if (!value.connected) {
          return textOf(value.problem === undefined
            ? 'No GitHub account is linked. Use github_login with a personal access token to link one.'
            : `No GitHub account is linked right now: ${value.problem}`)
        }
        return textOf(`Linked as ${value.login} (token from ${value.source})${value.scopes === '' ? '' : `\nToken scopes: ${value.scopes}`}`)
      },
    },
    async execute() {
      const linked = await currentToken()
      if (linked === undefined) {
        return { connected: false, login: '', name: '', scopes: '', source: '' }
      }
      try {
        const { body, headers } = await request(linked.token, { path: '/user' })
        return {
          connected: true,
          login: stringOf(body?.login),
          name: stringOf(body?.name),
          scopes: (headers.get('x-oauth-scopes') ?? '').trim(),
          source: linked.source,
        }
      } catch (error) {
        return {
          connected: false,
          login: '',
          name: '',
          scopes: '',
          source: linked.source,
          problem: error instanceof Error ? error.message : String(error),
        }
      }
    },
  })

  ctx.tools.register({
    name: 'github_logout',
    description: 'Unlink the stored GitHub token and remove the credential record. Tools keep working only when a token is supplied by plugin configuration or the environment.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          connected: { type: 'boolean' },
          removed: { type: 'boolean' },
        },
        required: ['connected', 'removed'],
      },
      render(args, value) {
        return textOf(value.removed
          ? 'Unlinked the stored GitHub token.'
          : 'No stored GitHub token was linked; nothing to unlink.')
      },
    },
    async execute() {
      const credentials = ctx.get('credentials')
      if (credentials === undefined) throw new Error('The credentials service is unavailable, so there is no stored token to remove')
      const existing = await credentials.readRecord(TOKEN_RECORD)
      if (existing === undefined) return { connected: false, removed: false }
      await credentials.deleteRecord(TOKEN_RECORD)
      return { connected: false, removed: true }
    },
  })

  ctx.tools.register({
    name: 'github_repo_create',
    description: 'Create a repository owned by the linked account or by an organization it can administer. Requires github_login first.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Repository name, for example `dsh-github-plugin`.' },
        owner: { type: 'string', description: 'Organization that owns the new repository. Omit to create it under the linked account.' },
        description: { type: 'string', description: 'Repository description shown on GitHub.' },
        homepage: { type: 'string', description: 'URL shown as the repository homepage.' },
        private: { type: 'boolean', description: 'Whether the repository is private. Defaults to true.' },
        auto_init: { type: 'boolean', description: 'Create an initial README commit, which makes the repository immediately clonable. Defaults to false.' },
      },
      required: ['name'],
    },
    output: {
      schema: REPOSITORY_SCHEMA,
      render(args, value) {
        return textOf(`Created ${repositoryText(value)}`)
      },
    },
    async execute(args, exec) {
      const repositoryName = requireString(args, 'name')
      const owner = optionalString(args, 'owner')
      const { token } = await requireToken()
      let path = '/user/repos'
      if (owner !== undefined) {
        const viewer = await request(token, { path: '/user', signal: exec.signal })
        if (owner !== stringOf(viewer.body?.login)) {
          path = `/orgs/${encodeURIComponent(owner)}/repos`
        }
      }
      const body = { name: repositoryName }
      const description = optionalString(args, 'description')
      if (description !== undefined) body.description = description
      const homepage = optionalString(args, 'homepage')
      if (homepage !== undefined) body.homepage = homepage
      const isPrivate = optionalBoolean(args, 'private')
      body.private = isPrivate === undefined ? true : isPrivate
      const autoInit = optionalBoolean(args, 'auto_init')
      if (autoInit !== undefined) body.auto_init = autoInit
      const created = await request(token, { method: 'POST', path, body, signal: exec.signal })
      return projectRepository(created.body)
    },
  })

  ctx.tools.register({
    name: 'github_repo_list',
    description: 'List repositories visible to the linked token. Without `owner` it lists the repositories the account can access, including private ones.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string', description: 'User or organization whose repositories to list. Omit for every repository the linked account can access.' },
        per_page: { type: 'integer', description: 'Repositories per page; defaults to 30, maximum 100.' },
        page: { type: 'integer', description: 'One-based page number; defaults to 1.' },
      },
      required: [],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          count: { type: 'integer' },
          page: { type: 'integer' },
          per_page: { type: 'integer' },
          repositories: { type: 'array', items: REPOSITORY_SCHEMA },
        },
        required: ['count', 'page', 'per_page', 'repositories'],
      },
      render(args, value) {
        if (value.count === 0) return textOf(`No repositories on page ${value.page}.`)
        const lines = value.repositories.map(repository => `- ${repository.full_name} (${repository.visibility}) ${repository.html_url}`)
        return textOf(`${value.count} repositories (page ${value.page}, ${value.per_page} per page):\n${lines.join('\n')}`)
      },
    },
    async execute(args, exec) {
      const owner = optionalString(args, 'owner')
      const perPage = optionalInteger(args, 'per_page', 30, 100)
      const page = optionalInteger(args, 'page', 1, 1000000)
      const { token } = await requireToken()
      const search = `?per_page=${perPage}&page=${page}`
      const candidates = owner === undefined
        ? ['/user/repos']
        : [`/orgs/${encodeURIComponent(owner)}/repos`, `/users/${encodeURIComponent(owner)}/repos`]
      let listing
      let failure
      for (const candidate of candidates) {
        try {
          const response = await request(token, { path: `${candidate}${search}`, signal: exec.signal })
          listing = Array.isArray(response.body) ? response.body : []
          break
        } catch (error) {
          failure = error
        }
      }
      if (listing === undefined) throw failure
      return {
        count: listing.length,
        page,
        per_page: perPage,
        repositories: listing.map(projectRepository),
      }
    },
  })

  ctx.tools.register({
    name: 'github_repo_get',
    description: 'Read one repository, including its default branch and visibility.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string', description: 'Account or organization that owns the repository.' },
        repo: { type: 'string', description: 'Repository name without the owner prefix.' },
      },
      required: ['owner', 'repo'],
    },
    output: { schema: REPOSITORY_SCHEMA, render(args, value) { return textOf(repositoryText(value)) } },
    async execute(args, exec) {
      const owner = requireString(args, 'owner')
      const repo = requireString(args, 'repo')
      const { token } = await requireToken()
      const response = await request(token, {
        path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        signal: exec.signal,
      })
      return projectRepository(response.body)
    },
  })

  ctx.tools.register({
    name: 'github_repo_update',
    description: 'Change settings on an existing repository, such as its description, homepage, visibility, or archived state. Pass at least one field to change.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string', description: 'Account or organization that owns the repository.' },
        repo: { type: 'string', description: 'Repository name without the owner prefix.' },
        description: { type: 'string', description: 'New description; an empty string clears it.' },
        homepage: { type: 'string', description: 'New homepage URL; an empty string clears it.' },
        private: { type: 'boolean', description: 'Whether the repository becomes private.' },
        archived: { type: 'boolean', description: 'Whether the repository becomes read-only.' },
        default_branch: { type: 'string', description: 'New default branch name; it must already exist.' },
      },
      required: ['owner', 'repo'],
    },
    output: { schema: REPOSITORY_SCHEMA, render(args, value) { return textOf(`Updated ${repositoryText(value)}`) } },
    async execute(args, exec) {
      const owner = requireString(args, 'owner')
      const repo = requireString(args, 'repo')
      const body = {}
      if (args?.description !== undefined) {
        if (typeof args.description !== 'string') throw new Error('`description` must be a string')
        body.description = args.description
      }
      if (args?.homepage !== undefined) {
        if (typeof args.homepage !== 'string') throw new Error('`homepage` must be a string')
        body.homepage = args.homepage
      }
      for (const key of ['private', 'archived']) {
        if (args?.[key] === undefined) continue
        if (typeof args[key] !== 'boolean') throw new Error(`\`${key}\` must be a boolean`)
        body[key] = args[key]
      }
      const defaultBranch = optionalString(args, 'default_branch')
      if (defaultBranch !== undefined) body.default_branch = defaultBranch
      if (Object.keys(body).length === 0) throw new Error('Pass at least one field to change')
      const { token } = await requireToken()
      const response = await request(token, {
        method: 'PATCH',
        path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        body,
        signal: exec.signal,
      })
      return projectRepository(response.body)
    },
  })

  ctx.tools.register({
    name: 'github_repo_delete',
    description: 'Permanently delete a repository and everything in it. This cannot be undone. Requires the token to administer the repository and an exact `owner/repo` confirmation.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string', description: 'Account or organization that owns the repository.' },
        repo: { type: 'string', description: 'Repository name without the owner prefix.' },
        confirm: { type: 'string', description: 'The exact `owner/repo` string. Any other value aborts the deletion without calling GitHub.' },
      },
      required: ['owner', 'repo', 'confirm'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          deleted: { type: 'boolean' },
          full_name: { type: 'string' },
        },
        required: ['deleted', 'full_name'],
      },
      render(args, value) {
        return textOf(`Deleted repository ${value.full_name}.`)
      },
    },
    async execute(args, exec) {
      const owner = requireString(args, 'owner')
      const repo = requireString(args, 'repo')
      const confirm = requireString(args, 'confirm')
      const fullName = `${owner}/${repo}`
      if (confirm !== fullName) {
        throw new Error(`Refusing to delete: confirm must be exactly "${fullName}"`)
      }
      const { token } = await requireToken()
      await request(token, {
        method: 'DELETE',
        path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        signal: exec.signal,
      })
      return { deleted: true, full_name: fullName }
    },
  })

  ctx.tools.register({
    name: 'github_file_put',
    description: 'Create or replace one file in a repository with a single commit. Use this to publish source files into an existing repository.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string', description: 'Account or organization that owns the repository.' },
        repo: { type: 'string', description: 'Repository name without the owner prefix.' },
        path: { type: 'string', description: 'Repository-relative file path, for example `src/index.js`.' },
        content: { type: 'string', description: 'Complete new file content as text; it is committed as UTF-8.' },
        message: { type: 'string', description: 'Commit message. Defaults to `Update <path>`.' },
        branch: { type: 'string', description: 'Branch to commit to. Omit for the repository default branch.' },
      },
      required: ['owner', 'repo', 'path', 'content'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          html_url: { type: 'string' },
          file_sha: { type: 'string' },
          commit_sha: { type: 'string' },
          branch: { type: 'string' },
        },
        required: ['path', 'html_url', 'file_sha', 'commit_sha', 'branch'],
      },
      render(args, value) {
        return textOf(`Committed ${value.path}${value.branch === '' ? '' : ` on ${value.branch}`} (commit ${value.commit_sha.slice(0, 7)}).\n${value.html_url}`)
      },
    },
    async execute(args, exec) {
      const owner = requireString(args, 'owner')
      const repo = requireString(args, 'repo')
      const path = encodePath(requireString(args, 'path'))
      if (path === '') throw new Error('`path` must name a file inside the repository')
      const content = typeof args?.content === 'string' ? args.content : undefined
      if (content === undefined) throw new Error('`content` is required and must be a string')
      const message = optionalString(args, 'message') ?? `Update ${path}`
      const branch = optionalString(args, 'branch')
      const { token } = await requireToken()
      const body = { message, content: base64Of(content) }
      if (branch !== undefined) body.branch = branch
      const response = await request(token, {
        method: 'PUT',
        path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`,
        body,
        signal: exec.signal,
      })
      return {
        path,
        html_url: stringOf(response.body?.content?.html_url),
        file_sha: stringOf(response.body?.content?.sha),
        commit_sha: stringOf(response.body?.commit?.sha),
        branch: branch ?? '',
      }
    },
  })
}
