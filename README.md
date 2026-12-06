# dsh-github

GitHub repository tools for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Link one GitHub
account, then create, list, inspect, update, and delete repositories and commit files — all from chat, through the
GitHub REST API.

This is a DSH bundle: it registers Host tools and ships no Client code.

## What it adds

| Tool | What it does |
|---|---|
| `github_login` | Validates a personal access token against `/user` and stores it as a credential record. |
| `github_status` | Reports the linked account and where the token came from, never the token. |
| `github_logout` | Removes the stored credential record. |
| `github_repo_create` | Creates a repository under the linked account or an organization. Private by default. |
| `github_repo_list` | Lists accessible repositories, or one user's or organization's. |
| `github_repo_get` | Reads one repository. |
| `github_repo_update` | Changes description, homepage, visibility, archived state, or default branch. |
| `github_repo_delete` | Deletes a repository; requires the exact `owner/repo` string as confirmation. |
| `github_file_put` | Creates or replaces one file with a single commit — how you publish sources into a repository. |

## Install

Install the directory as a local bundle with **Plugins → Add plugin**, or let the agent run
`plugin_manager` with `action: install_bundle` and this directory as the target. The plugin is enabled with the
profile and its tools are available to every new session.

## Link an account

1. Create a token at <https://github.com/settings/tokens>.
   - Classic token: `repo` scope (add `delete_repo` to delete repositories).
   - Fine-grained token: repository read and write access; add administration access for `github_repo_delete`
     and `github_repo_update`.
2. Ask the agent to call `github_login` with the token. It is checked against GitHub and then written to the
   profile's credential store under `dsh-github/token` — never to `cordis.patch.yml`.
3. Run `github_status` to confirm which account is linked.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `apiBaseUrl` | `https://api.github.com` | GitHub API endpoint; point it at a GitHub Enterprise host when needed. |
| `token` | unset | Optional token used instead of the credential record. Prefer `github_login`; a token in configuration is readable in `cordis.patch.yml`. |

Token resolution order: plugin configuration, then the credential record, then the `GITHUB_TOKEN` or `GH_TOKEN`
environment variable.

## Publish this plugin to GitHub

Once an account is linked, this plugin can publish itself:

1. `github_repo_create` with `name` (for example `dsh-github-plugin`) and `private: false`.
2. `github_file_put` once per file, using the paths in this directory.
3. Open the returned `html_url`.

## Limits and risks

- Every call goes to the configured API host with the linked token. The token is never printed in tool results.
- `github_repo_delete` is irreversible. It refuses to call GitHub unless `confirm` equals `owner/repo` exactly.
- Turning the plugin off removes the tools; the credential record stays until you run `github_logout`.
- `github_file_put` replaces the whole file. It does not merge with existing content, and it does not read the
  current file first, so a stale overwrite is possible when someone else edits the same path concurrently.

## Layout

```
index.js            Host tools
cordis.patch.yml    Bundle patch that inserts the `dsh-github` row
locale/en.json      Display metadata (English)
locale/zh.json      Display metadata (Chinese)
icon.svg            Plugin row icon
docs/DETAIL.md      Feature image for the plugin detail page
docs/preview.svg    The image
```

## License

MIT.
