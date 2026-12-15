/**
 * dsh-qq-group-files — native DSH Cordis plugin for browsing and downloading
 * QQ group files through the OneBot v11 HTTP API (NapCatQQ / LLOneBot / Lagrange).
 *
 * Zero external dependencies: uses only global fetch and Node.js built-ins
 * node:fs, node:path, node:os.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'dsh-qq-group-files';
export const inject = ['tools'];

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true };

function resolveRuntime(config = {}) {
  const cfg = config || {};
  const onebotUrl = String(cfg.onebotUrl || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const accessToken =
    cfg.accessToken !== undefined && cfg.accessToken !== null
      ? String(cfg.accessToken)
      : String(process.env.ONEBOT_ACCESS_TOKEN || '');
  const downloadDir = String(
    cfg.downloadDir ||
      process.env.QQ_FILES_DOWNLOAD_DIR ||
      path.join(os.homedir(), 'Downloads', 'QQGroupFiles'),
  );
  return { onebotUrl, accessToken, downloadDir };
}

async function onebotCall(runtime, action, params = {}) {
  const url = `${runtime.onebotUrl}/${action}`;
  const headers = { 'Content-Type': 'application/json' };
  if (runtime.accessToken) {
    headers.Authorization = `Bearer ${runtime.accessToken}`;
  }
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new Error(
      `无法连接 OneBot v11 服务 (${runtime.onebotUrl}): ${err?.message || String(err)}。请确认 NapCatQQ / OneBot HTTP 服务已启动并监听该地址。`,
    );
  }
  if (!res.ok) {
    throw new Error(`OneBot HTTP ${res.status} (${action}): ${await res.text()}`);
  }
  const json = await res.json();
  if (json.status === 'failed' || (typeof json.retcode === 'number' && json.retcode !== 0)) {
    throw new Error(
      `OneBot API 错误 (${action}, retcode=${json.retcode}): ${json.message || json.wording || JSON.stringify(json)}`,
    );
  }
  return json.data;
}

function sanitizeFilename(value) {
  return String(value).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'downloaded_file';
}

function formatBytes(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function handleToolCall(runtime, toolName, args = {}) {
  if (toolName === 'qq_health_check') {
    const info = await onebotCall(runtime, 'get_login_info');
    return {
      ok: true,
      endpoint: runtime.onebotUrl,
      download_dir: runtime.downloadDir,
      login_info: info,
    };
  }

  if (toolName === 'qq_list_groups') {
    const groups = (await onebotCall(runtime, 'get_group_list')) || [];
    const q = String(args.query || '').trim().toLowerCase();
    const filtered = q
      ? groups.filter(
          (g) =>
            String(g.group_id).includes(q) ||
            String(g.group_name || '').toLowerCase().includes(q),
        )
      : groups;
    return {
      total: groups.length,
      matched: filtered.length,
      groups: filtered.map((g) => ({
        group_id: g.group_id,
        group_name: g.group_name,
        member_count: g.member_count,
      })),
    };
  }

  if (toolName === 'qq_list_group_files') {
    const groupId = Number(args.group_id);
    const data = args.folder_id
      ? await onebotCall(runtime, 'get_group_files_by_folder', {
          group_id: groupId,
          folder_id: args.folder_id,
        })
      : await onebotCall(runtime, 'get_group_root_files', { group_id: groupId });
    const q = String(args.query || '').trim().toLowerCase();
    const files = (data?.files || []).filter(
      (f) => !q || String(f.file_name || '').toLowerCase().includes(q),
    );
    const folders = (data?.folders || []).filter(
      (d) => !q || String(d.folder_name || '').toLowerCase().includes(q),
    );
    return {
      group_id: groupId,
      folder_id: args.folder_id || '/',
      folders: folders.map((d) => ({
        folder_id: d.folder_id,
        folder_name: d.folder_name,
        total_file_count: d.total_file_count,
      })),
      files: files.map((f) => ({
        file_id: f.file_id,
        busid: f.busid,
        file_name: f.file_name,
        file_size: f.file_size,
        file_size_human: formatBytes(f.file_size),
        uploader_name: f.uploader_name,
        upload_time: f.upload_time,
      })),
    };
  }

  if (toolName === 'qq_get_file_url') {
    const data = await onebotCall(runtime, 'get_group_file_url', {
      group_id: Number(args.group_id),
      file_id: String(args.file_id),
      busid: args.busid ? Number(args.busid) : 102,
    });
    return { url: data?.url || '', raw: data };
  }

  if (toolName === 'qq_download_group_file') {
    const groupId = Number(args.group_id);
    const fileId = String(args.file_id);
    const busid = args.busid ? Number(args.busid) : 102;
    const safeName = sanitizeFilename(args.file_name);
    const destDir = path.resolve(args.dest_dir || runtime.downloadDir);
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, safeName);

    const data = await onebotCall(runtime, 'get_group_file_url', {
      group_id: groupId,
      file_id: fileId,
      busid,
    });
    const fileUrl = data?.url;
    if (!fileUrl) {
      throw new Error(`OneBot 未返回有效下载地址: ${JSON.stringify(data)}`);
    }

    const resp = await fetch(fileUrl, { signal: AbortSignal.timeout(120000) });
    if (!resp.ok) {
      throw new Error(`下载群文件失败: HTTP ${resp.status}`);
    }
    fs.writeFileSync(destPath, Buffer.from(await resp.arrayBuffer()));
    const stat = fs.statSync(destPath);

    return {
      ok: true,
      saved_path: destPath,
      size_bytes: stat.size,
      size_human: formatBytes(stat.size),
    };
  }

  throw new Error(`未知工具: ${toolName}`);
}

function toolDefinition(runtime, toolName, description, parameters) {
  return {
    name: toolName,
    description,
    parameters,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args) {
      return handleToolCall(runtime, toolName, args || {});
    },
  };
}

function createTools(runtime) {
  return [
    toolDefinition(
      runtime,
      'qq_health_check',
      '检查本地 OneBot v11 HTTP 服务（如 NapCatQQ）是否在线，并返回当前登录账号信息与下载目录。',
      {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    ),
    toolDefinition(
      runtime,
      'qq_list_groups',
      '列出当前 QQ 账号已加入的群列表，可按群名或群号关键词过滤。',
      {
        type: 'object',
        properties: {
          query: { type: 'string', description: '可选：按群名或群号过滤' },
        },
        additionalProperties: false,
      },
    ),
    toolDefinition(
      runtime,
      'qq_list_group_files',
      '列出指定 QQ 群根目录或子文件夹中的群文件与子文件夹，支持关键词过滤。',
      {
        type: 'object',
        properties: {
          group_id: { type: 'integer', description: 'QQ 群号' },
          folder_id: { type: 'string', description: '可选：子文件夹 ID；留空则查根目录' },
          query: { type: 'string', description: '可选：按文件名/文件夹名关键词过滤' },
        },
        required: ['group_id'],
        additionalProperties: false,
      },
    ),
    toolDefinition(
      runtime,
      'qq_get_file_url',
      '获取指定 QQ 群文件的直链下载地址（不直接下载）。',
      {
        type: 'object',
        properties: {
          group_id: { type: 'integer', description: 'QQ 群号' },
          file_id: { type: 'string', description: '文件 file_id（由 qq_list_group_files 返回）' },
          busid: { type: 'integer', description: '文件 busid（默认 102）', default: 102 },
        },
        required: ['group_id', 'file_id'],
        additionalProperties: false,
      },
    ),
    toolDefinition(
      runtime,
      'qq_download_group_file',
      '通过 OneBot v11 获取 QQ 群文件直链并下载到本地目录（默认配置的 downloadDir 或 ~/Downloads/QQGroupFiles）。',
      {
        type: 'object',
        properties: {
          group_id: { type: 'integer', description: 'QQ 群号' },
          file_id: { type: 'string', description: '文件 file_id' },
          file_name: { type: 'string', description: '保存文件名（如 焚天之战.pdf）' },
          busid: { type: 'integer', description: '文件 busid（默认 102）', default: 102 },
          dest_dir: {
            type: 'string',
            description: '可选：目标保存目录，默认使用插件配置的 downloadDir',
          },
        },
        required: ['group_id', 'file_id', 'file_name'],
        additionalProperties: false,
      },
    ),
  ];
}

export function apply(ctx, config = {}) {
  const runtime = resolveRuntime(config);

  const register = () => {
    const disposers = [];
    for (const tool of createTools(runtime)) {
      const dispose = ctx.tools.register(tool);
      if (typeof dispose === 'function') disposers.push(dispose);
    }
    return () => {
      for (const dispose of disposers.splice(0).reverse()) dispose();
    };
  };

  if (typeof ctx.effect === 'function') {
    ctx.effect(register);
  } else {
    register();
  }
}
