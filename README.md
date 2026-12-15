# dsh-qq-group-files

[English](README.en.md) | 中文

DeepSeek Harness（DSH）的原生 Cordis 插件：通过本机 **OneBot v11 HTTP API**（NapCatQQ、LLOneBot、Lagrange 等）检查登录账号、列出 QQ 群与群文件夹、获取群文件直链并下载到本地。

零第三方依赖：只用全局 `fetch` 与 Node.js 内置模块 `node:fs`、`node:path`、`node:os`；不需要 MCP 子进程，也不保存任何凭据。

## 功能特性

- 原生 `ctx.tools.register` 注册，模型可直接调用 5 个 `qq_*` 工具。
- 零 npm 依赖、无需构建；`package.json` 只声明 `dsh.bundle.patch`。
- 与 `qq-group-files-mcp` 使用同一套 OneBot v11 逻辑和工具名。
- 配置通过插件 `config` 或环境变量提供，默认值可移植，支持 Windows、macOS 和 Linux。

## 使用前准备

- **Node.js 18 或更高版本**（使用内置 `fetch`、`AbortSignal.timeout` 与 ESM）。
- 一个已启动并开放 **HTTP API** 的 **OneBot v11** 协议端，例如 NapCatQQ、LLOneBot 或 Lagrange。
  - 开启 HTTP Server，默认监听 `http://127.0.0.1:3000`。
  - 如果在 OneBot 中设置了 Access Token，请把同样的值填入插件配置 `accessToken` 或环境变量 `ONEBOT_ACCESS_TOKEN`。
  - OneBot 当前登录的 QQ 账号需要已经在目标群内。

## 安装

把本目录作为本地插件包安装到 DSH profile。推荐使用 DSH 的 `plugin_manager`，把 `target` 指向本目录的绝对路径：

```text
plugin_manager(action="install_bundle", target="<absolute path to dsh-qq-group-files>")
```

也可以在目录内运行 `npm pack`，再安装生成的 `dsh-qq-group-files-1.0.0.tgz`。不要在 profile 目录里手动修改 `package.json` / `cordis.patch.yml` 或运行 `pnpm`。

激活后，插件清单应显示「QQ 群文件」标题、说明和图标，模型可调用 5 个工具。

## 配置

`cordis.patch.yml` 默认插入一行 Host 插件并设置 `onebotUrl`。可在该行 `config` 中覆盖：

| 字段 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `onebotUrl` | — | `http://127.0.0.1:3000` | OneBot v11 HTTP API 基础地址，末尾斜杠会被忽略 |
| `accessToken` | `ONEBOT_ACCESS_TOKEN` | *（空）* | 设置后以 `Authorization: Bearer <token>` 发送；插件 `config` 优先于环境变量 |
| `downloadDir` | `QQ_FILES_DOWNLOAD_DIR` | `~/Downloads/QQGroupFiles` | 默认下载目录，不存在时自动创建；插件 `config` 优先于环境变量 |

示例：

```yaml
- insert:
    - id: dsh-qq-group-files
      name: dsh-qq-group-files
      config:
        onebotUrl: http://127.0.0.1:3000
        downloadDir: "C:\\path\\to\\QQGroupFiles"
```

真实 Token 只放在本机配置或环境变量里，不要提交到版本库。

## 提供的工具

| 工具 | 说明 |
| --- | --- |
| `qq_health_check` | 检查 OneBot v11 服务是否在线，返回登录账号信息、OneBot 地址与实际生效的下载目录 |
| `qq_list_groups` | 列出已加入的 QQ 群，可用 `query` 按群名或群号过滤 |
| `qq_list_group_files` | 列出指定群根目录或 `folder_id` 子文件夹中的文件与子文件夹，可用 `query` 按名称过滤 |
| `qq_get_file_url` | 获取指定群文件直链，不直接下载；`busid` 默认 `102` |
| `qq_download_group_file` | 通过 OneBot 获取直链并下载到 `dest_dir`（或 `downloadDir`），返回保存路径与大小 |

典型流程：`qq_health_check` → `qq_list_groups` → `qq_list_group_files` → `qq_get_file_url` / `qq_download_group_file`。

## 与 [qq-group-files-mcp](https://github.com/213846132-byte/qq-group-files-mcp) 的差异

- 原生插件不需要拉起 MCP stdio 子进程，工具名直接是 `qq_*`；在 DSH 的 MCP 客户端配置下工具名是 `mcp__qq-group-files__qq_*`。
- 为保持零依赖白名单（仅 `fetch` 与 `node:fs` / `node:path` / `node:os`），`qq_download_group_file` 不做 `.zip` 自动解压；需要 `auto_extract_zip` 时请使用 `qq-group-files-mcp`。

## 开发与测试

```bash
node --check index.js
node --test
```

`tests/plugin.test.mjs` 使用 mock 上下文与 mock `fetch`，不会访问真实 OneBot 服务，也不会写入用户目录。

## 注意事项

- 所有 QQ 数据都来自本机 OneBot 服务；插件不保存凭据，也不直接连接 QQ 服务器。
- 不同 OneBot 实现支持的群文件接口可能不同。本插件使用 `get_login_info`、`get_group_list`、`get_group_root_files`、`get_group_files_by_folder` 和 `get_group_file_url`。
- 下载时会对文件名做安全清理并写入目标目录，请确保 DSH 进程对该目录有写权限。
- 请只下载和读取你有权限访问的群文件。

## 许可证

MIT，详见 [LICENSE](LICENSE)。
