# dsh-qq-group-files

English | [中文](README.md)

A native Cordis plugin for DeepSeek Harness (DSH): through a local **OneBot v11 HTTP API** (NapCatQQ, LLOneBot, Lagrange, and similar), it checks the logged-in account, lists QQ groups and group folders, fetches direct file URLs, and downloads group files to a local directory.

Zero third-party dependencies: it uses only global `fetch` and Node.js built-ins `node:fs`, `node:path`, and `node:os`. No MCP subprocess is involved, and no credentials are stored.

## Features

- Registered natively through `ctx.tools.register`, exposing five `qq_*` tools directly to the model.
- No npm dependencies and no build step; `package.json` only declares `dsh.bundle.patch`.
- Shares the same OneBot v11 logic and tool names as `qq-group-files-mcp`.
- Configured through plugin `config` or environment variables, with portable defaults on Windows, macOS, and Linux.

## Requirements

- **Node.js 18 or newer** (uses built-in `fetch`, `AbortSignal.timeout`, and ESM).
- A running **OneBot v11** implementation that exposes the **HTTP API**, such as NapCatQQ, LLOneBot, or Lagrange.
  - Enable the HTTP server, usually listening on `http://127.0.0.1:3000`.
  - If OneBot uses an access token, set the same value in the plugin's `accessToken` config or in `ONEBOT_ACCESS_TOKEN`.
  - The QQ account logged into OneBot must already be a member of the groups you want to read.

## Installation

Install this directory into your DSH profile as a local plugin package. The recommended path is DSH's `plugin_manager`, with `target` set to the absolute path of this directory:

```text
plugin_manager(action="install_bundle", target="<absolute path to dsh-qq-group-files>")
```

You can also run `npm pack` inside this directory and install the resulting `dsh-qq-group-files-1.0.0.tgz`. Do not edit the profile's `package.json` / `cordis.patch.yml` or run `pnpm` by hand.

After activation, the plugin inventory should show the "QQ Group Files" title, description, and icon, and the model can call all five tools.

## Configuration

`cordis.patch.yml` inserts one Host plugin row with `onebotUrl` set. Override fields in that row's `config`:

| Field | Environment variable | Default | Description |
| --- | --- | --- | --- |
| `onebotUrl` | — | `http://127.0.0.1:3000` | Base URL of the OneBot v11 HTTP API. Trailing slashes are ignored. |
| `accessToken` | `ONEBOT_ACCESS_TOKEN` | *(empty)* | When set, sent as `Authorization: Bearer <token>`. Plugin `config` takes precedence over the environment variable. |
| `downloadDir` | `QQ_FILES_DOWNLOAD_DIR` | `~/Downloads/QQGroupFiles` | Default download directory, created on demand. Plugin `config` takes precedence over the environment variable. |

Example:

```yaml
- insert:
    - id: dsh-qq-group-files
      name: dsh-qq-group-files
      config:
        onebotUrl: http://127.0.0.1:3000
        downloadDir: "C:\\path\\to\\QQGroupFiles"
```

Keep real tokens in local configuration or environment variables, never in git.

## Available Tools

| Tool | Description |
| --- | --- |
| `qq_health_check` | Checks whether the OneBot v11 HTTP service is reachable and returns the login info, endpoint, and effective download directory. |
| `qq_list_groups` | Lists joined QQ groups, optionally filtered by group name or group number via `query`. |
| `qq_list_group_files` | Lists files and subfolders in a group's root or in a folder identified by `folder_id`, optionally filtered by `query`. |
| `qq_get_file_url` | Returns the direct download URL for a group file without downloading it. `busid` defaults to `102`. |
| `qq_download_group_file` | Resolves the file URL through OneBot and saves it to `dest_dir` (or `downloadDir`), returning the saved path and size. |

Typical flow: `qq_health_check` → `qq_list_groups` → `qq_list_group_files` → `qq_get_file_url` / `qq_download_group_file`.

## Differences from [qq-group-files-mcp](https://github.com/213846132-byte/qq-group-files-mcp)

- The native plugin needs no MCP stdio subprocess; tool names are plain `qq_*` (under DSH's MCP client they appear as `mcp__qq-group-files__qq_*`).
- To keep the strict zero-dependency allowlist (`fetch` plus `node:fs` / `node:path` / `node:os`), `qq_download_group_file` does not auto-extract `.zip` archives; use `qq-group-files-mcp` when you need `auto_extract_zip`.

## Development and Tests

```bash
node --check index.js
node --test
```

`tests/plugin.test.mjs` uses a mock context and a mock `fetch`; it never contacts a real OneBot service or writes to user directories.

## Notes

- All QQ data comes from your local OneBot endpoint. The plugin stores no credentials and never talks to QQ servers directly.
- OneBot implementations vary in which group file actions they support. The plugin uses `get_login_info`, `get_group_list`, `get_group_root_files`, `get_group_files_by_folder`, and `get_group_file_url`.
- Downloaded file names are sanitized before writing into the target directory. Make sure the DSH process can write there.
- Only download and read group files that you are authorized to access.

## License

MIT. See [LICENSE](LICENSE).
