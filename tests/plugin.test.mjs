import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply, inject, name } from '../index.js';

const EXPECTED_TOOLS = [
  'qq_health_check',
  'qq_list_groups',
  'qq_list_group_files',
  'qq_get_file_url',
  'qq_download_group_file',
];

const FILE_URL = 'http://files.example.test/download/file';

/* ------------------------------------------------------------------ */
/* Strict DSH JSON Schema subset checker (mirrors dsh-tools rules).    */
/* ------------------------------------------------------------------ */

const ALLOWED_KEYWORDS = new Set([
  'type',
  'oneOf',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'description',
  'title',
  'default',
  'examples',
]);
const SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const ONE_OF_SIBLINGS = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const'];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertStrictSchema(node, at = 'schema') {
  assert.ok(isPlainObject(node), `${at} must be a plain object`);
  for (const key of Object.keys(node)) {
    assert.ok(ALLOWED_KEYWORDS.has(key), `${at}.${key} is not in the DSH JSON Schema subset`);
  }
  if ('description' in node) assert.equal(typeof node.description, 'string', `${at}.description must be a string`);
  if ('title' in node) assert.equal(typeof node.title, 'string', `${at}.title must be a string`);

  const hasType = Object.hasOwn(node, 'type');
  const hasOneOf = Object.hasOwn(node, 'oneOf');
  assert.ok(!(hasType && hasOneOf), `${at} cannot declare both type and oneOf`);
  assert.ok(hasType || hasOneOf, `${at} must declare type or oneOf`);

  if (hasOneOf) {
    assert.ok(Array.isArray(node.oneOf) && node.oneOf.length >= 2, `${at}.oneOf must have at least two branches`);
    for (const key of ONE_OF_SIBLINGS) {
      assert.ok(!Object.hasOwn(node, key), `${at}.${key} is not supported beside oneOf`);
    }
    node.oneOf.forEach((branch, index) => assertStrictSchema(branch, `${at}.oneOf[${index}]`));
    return;
  }

  assert.equal(typeof node.type, 'string', `${at}.type must be a single string, not an array`);
  assert.ok(SCHEMA_TYPES.has(node.type), `${at}.type is not supported: ${node.type}`);

  if (node.type === 'object') {
    if ('properties' in node) {
      assert.ok(isPlainObject(node.properties), `${at}.properties must be an object`);
      for (const [key, child] of Object.entries(node.properties)) {
        assertStrictSchema(child, `${at}.properties.${key}`);
      }
    }
    if ('required' in node) {
      assert.ok(Array.isArray(node.required), `${at}.required must be an array`);
      const props = isPlainObject(node.properties) ? node.properties : {};
      for (const key of node.required) {
        assert.equal(typeof key, 'string', `${at}.required entries must be strings`);
        assert.ok(Object.hasOwn(props, key), `${at}.required names undeclared property ${key}`);
      }
    }
    if ('additionalProperties' in node) {
      assert.equal(typeof node.additionalProperties, 'boolean', `${at}.additionalProperties must be boolean`);
    }
  } else {
    for (const key of ['properties', 'required', 'additionalProperties']) {
      assert.ok(!Object.hasOwn(node, key), `${at}.${key} is only valid on objects`);
    }
  }

  if (node.type === 'array') {
    if ('items' in node) assertStrictSchema(node.items, `${at}.items`);
  } else {
    assert.ok(!Object.hasOwn(node, 'items'), `${at}.items is only valid on arrays`);
  }

  for (const key of ['enum', 'const']) {
    if (!Object.hasOwn(node, key)) continue;
    assert.ok(!['object', 'array'].includes(node.type), `${at}.${key} is not valid on ${node.type}`);
    const values = key === 'enum' ? node.enum : [node.const];
    if (key === 'enum') {
      assert.ok(Array.isArray(values) && values.length > 0, `${at}.enum must be a non-empty array`);
    }
    const matches = (value) => {
      if (node.type === 'string') return typeof value === 'string';
      if (node.type === 'number') return typeof value === 'number' && Number.isFinite(value);
      if (node.type === 'integer') return typeof value === 'number' && Number.isInteger(value);
      if (node.type === 'boolean') return typeof value === 'boolean';
      if (node.type === 'null') return value === null;
      return false;
    };
    for (const value of values) {
      assert.ok(matches(value), `${at}.${key} values must match type ${node.type}`);
    }
  }
}

function validateValue(schema, value, at = '') {
  const violations = [];
  if (Object.hasOwn(schema, 'oneOf')) {
    const matches = schema.oneOf.filter((branch) => validateValue(branch, value, at).length === 0).length;
    if (matches !== 1) violations.push(`"${at || 'value'}" must match exactly one oneOf branch`);
    return violations;
  }
  switch (schema.type) {
    case 'object': {
      if (!isPlainObject(value)) return [`"${at || 'value'}" must be an object`];
      const props = schema.properties || {};
      for (const key of schema.required || []) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          violations.push(`missing required property "${at ? `${at}.${key}` : key}"`);
        }
      }
      for (const [key, child] of Object.entries(props)) {
        if (Object.hasOwn(value, key) && value[key] !== undefined) {
          violations.push(...validateValue(child, value[key], at ? `${at}.${key}` : key));
        }
      }
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(value)) {
          if (!Object.hasOwn(props, key)) violations.push(`"${at ? `${at}.${key}` : key}" is not a declared property`);
        }
      }
      return violations;
    }
    case 'array':
      if (!Array.isArray(value)) return [`"${at || 'value'}" must be an array`];
      if (schema.items) {
        value.forEach((entry, index) => violations.push(...validateValue(schema.items, entry, `${at}[${index}]`)));
      }
      return violations;
    case 'string':
      if (typeof value !== 'string') return [`"${at || 'value'}" must be a string`];
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`"${at || 'value'}" must be a number`];
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return [`"${at || 'value'}" must be an integer`];
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return [`"${at || 'value'}" must be a boolean`];
      break;
    case 'null':
      if (value !== null) return [`"${at || 'value'}" must be null`];
      break;
    default:
      return [`"${at || 'value'}" has unsupported schema type ${schema.type}`];
  }
  if (Object.hasOwn(schema, 'enum') && !schema.enum.includes(value)) {
    violations.push(`"${at || 'value'}" must be one of ${JSON.stringify(schema.enum)}`);
  }
  if (Object.hasOwn(schema, 'const') && value !== schema.const) {
    violations.push(`"${at || 'value'}" must be ${JSON.stringify(schema.const)}`);
  }
  return violations;
}

/* ------------------------------------------------------------------ */
/* Mocks                                                               */
/* ------------------------------------------------------------------ */

function createMockCtx() {
  const registered = new Map();
  const cleanups = [];
  const ctx = {
    tools: {
      register(definition) {
        assert.equal(registered.has(definition.name), false, `duplicate tool registration: ${definition.name}`);
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    effect(callback) {
      const cleanup = callback();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
      return cleanup;
    },
  };
  return {
    ctx,
    registered,
    dispose() {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    },
  };
}

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  const text = JSON.stringify(payload);
  return {
    ok,
    status,
    async json() {
      return payload;
    },
    async text() {
      return text;
    },
  };
}

function createMockFetch(overrides = {}) {
  const calls = [];
  const fetchMock = async (url, init = {}) => {
    const target = String(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: target, init, body });

    if (target === FILE_URL) {
      if (overrides.download) return overrides.download(target, init);
      const bytes = Buffer.from('hello qq file');
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
        async text() {
          return 'hello qq file';
        },
      };
    }

    const action = target.slice(target.lastIndexOf('/') + 1);
    if (overrides[action]) {
      return jsonResponse(overrides[action](body));
    }
    switch (action) {
      case 'get_login_info':
        return jsonResponse({ status: 'ok', retcode: 0, data: { user_id: 10001, nickname: 'Tester' } });
      case 'get_group_list':
        return jsonResponse({
          status: 'ok',
          retcode: 0,
          data: [
            { group_id: 123456, group_name: 'TRPG 跑团群', member_count: 42 },
            { group_id: 654321, group_name: 'Other Group', member_count: 7 },
          ],
        });
      case 'get_group_root_files':
        return jsonResponse({
          status: 'ok',
          retcode: 0,
          data: {
            folders: [{ folder_id: 'd1', folder_name: '模组', total_file_count: 3 }],
            files: [
              {
                file_id: 'f1',
                busid: 102,
                file_name: '焚天之战.pdf',
                file_size: 2048,
                uploader_name: 'Alice',
                upload_time: 1700000000,
              },
            ],
          },
        });
      case 'get_group_files_by_folder':
        return jsonResponse({
          status: 'ok',
          retcode: 0,
          data: {
            folders: [],
            files: [
              {
                file_id: 'f2',
                busid: 102,
                file_name: 'map.png',
                file_size: 512,
                uploader_name: 'Bob',
                upload_time: 1700000001,
              },
            ],
          },
        });
      case 'get_group_file_url':
        return jsonResponse({ status: 'ok', retcode: 0, data: { url: FILE_URL } });
      default:
        return jsonResponse({ status: 'failed', retcode: 1404, message: `unknown action ${action}` });
    }
  };
  fetchMock.calls = calls;
  return fetchMock;
}

function setup(mockFetch, config = {}) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  const mock = createMockCtx();
  apply(mock.ctx, config);
  return {
    ...mock,
    restore() {
      mock.dispose();
      globalThis.fetch = originalFetch;
    },
  };
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-qq-group-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

test('plugin exports expected Cordis metadata', () => {
  assert.equal(name, 'dsh-qq-group-files');
  assert.deepEqual(inject, ['tools']);
  assert.equal(typeof apply, 'function');
});

test('apply(mockCtx) registers all five tools with strict schemas and disposers', (t) => {
  const tmp = makeTempDir(t);
  const mockFetch = createMockFetch();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const mock = createMockCtx();
  apply(mock.ctx, { downloadDir: tmp });

  assert.deepEqual([...mock.registered.keys()].sort(), [...EXPECTED_TOOLS].sort());

  for (const toolName of EXPECTED_TOOLS) {
    const definition = mock.registered.get(toolName);
    assert.equal(definition.name, toolName);
    assert.equal(typeof definition.description, 'string');
    assert.ok(definition.description.length > 0);
    assert.equal(typeof definition.execute, 'function');

    assert.doesNotThrow(() => assertStrictSchema(definition.parameters, `${toolName}.parameters`));
    assert.doesNotThrow(() => assertStrictSchema(definition.output.schema, `${toolName}.output.schema`));
    assert.deepEqual(definition.output.schema, { type: 'object', additionalProperties: true });
    assert.equal(typeof definition.output.render, 'function');

    const sample = { ok: true, tool: toolName };
    const rendered = definition.output.render({}, sample);
    assert.ok(Array.isArray(rendered));
    assert.deepEqual(rendered, [{ type: 'text', text: JSON.stringify(sample, null, 2) }]);
  }

  const filesTool = mock.registered.get('qq_list_group_files');
  assert.deepEqual(validateValue(filesTool.parameters, { group_id: 123456 }), []);
  assert.deepEqual(validateValue(filesTool.parameters, { group_id: 123456, folder_id: 'd1', query: '封信' }), []);
  assert.ok(validateValue(filesTool.parameters, {}).length > 0, 'missing required group_id must fail');
  assert.ok(validateValue(filesTool.parameters, { group_id: '123456' }).length > 0, 'wrong type must fail');
  assert.ok(validateValue(filesTool.parameters, { group_id: 1, extra: true }).length > 0, 'extra property must fail');

  const urlTool = mock.registered.get('qq_get_file_url');
  assert.deepEqual(validateValue(urlTool.parameters, { group_id: 1, file_id: 'f1' }), []);
  const downloadTool = mock.registered.get('qq_download_group_file');
  assert.deepEqual(validateValue(downloadTool.parameters, { group_id: 1, file_id: 'f1', file_name: 'a.txt' }), []);

  mock.dispose();
  assert.equal(mock.registered.size, 0, 'effect cleanup should unregister every tool');
});

test('qq_health_check calls get_login_info with bearer token and reports runtime config', async (t) => {
  const tmp = makeTempDir(t);
  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, {
    onebotUrl: 'http://127.0.0.1:3000/',
    accessToken: 'example-token',
    downloadDir: tmp,
  });
  t.after(() => plugin.restore());

  const result = await plugin.registered.get('qq_health_check').execute({});
  assert.equal(result.ok, true);
  assert.equal(result.endpoint, 'http://127.0.0.1:3000');
  assert.equal(result.download_dir, tmp);
  assert.deepEqual(result.login_info, { user_id: 10001, nickname: 'Tester' });

  const call = mockFetch.calls.find((entry) => entry.url.endsWith('/get_login_info'));
  assert.ok(call, 'get_login_info should have been requested');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.Authorization, 'Bearer example-token');
  assert.deepEqual(call.body, {});
});

test('config falls back to env vars and documented defaults', async (t) => {
  const tmp = makeTempDir(t);
  const previousToken = process.env.ONEBOT_ACCESS_TOKEN;
  const previousDir = process.env.QQ_FILES_DOWNLOAD_DIR;
  process.env.ONEBOT_ACCESS_TOKEN = 'env-token';
  process.env.QQ_FILES_DOWNLOAD_DIR = tmp;
  t.after(() => {
    if (previousToken === undefined) delete process.env.ONEBOT_ACCESS_TOKEN;
    else process.env.ONEBOT_ACCESS_TOKEN = previousToken;
    if (previousDir === undefined) delete process.env.QQ_FILES_DOWNLOAD_DIR;
    else process.env.QQ_FILES_DOWNLOAD_DIR = previousDir;
  });

  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, {});
  t.after(() => plugin.restore());

  const result = await plugin.registered.get('qq_health_check').execute({});
  assert.equal(result.endpoint, 'http://127.0.0.1:3000');
  assert.equal(result.download_dir, tmp);
  const call = mockFetch.calls.find((entry) => entry.url.endsWith('/get_login_info'));
  assert.equal(call.init.headers.Authorization, 'Bearer env-token');

  delete process.env.ONEBOT_ACCESS_TOKEN;
  delete process.env.QQ_FILES_DOWNLOAD_DIR;
  const fallbackCalls = createMockFetch();
  const fallback = setup(fallbackCalls, {});
  t.after(() => fallback.restore());
  const fallbackResult = await fallback.registered.get('qq_health_check').execute({});
  assert.equal(fallbackResult.download_dir, path.join(os.homedir(), 'Downloads', 'QQGroupFiles'));
  assert.equal(fallbackCalls.calls[0].init.headers.Authorization, undefined);
});

test('qq_list_groups lists and filters groups by name or id', async (t) => {
  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, {});
  t.after(() => plugin.restore());
  const tool = plugin.registered.get('qq_list_groups');

  const all = await tool.execute({});
  assert.equal(all.total, 2);
  assert.equal(all.matched, 2);
  assert.equal(all.groups[0].group_id, 123456);

  const byName = await tool.execute({ query: '跑团' });
  assert.equal(byName.total, 2);
  assert.equal(byName.matched, 1);
  assert.equal(byName.groups[0].group_name, 'TRPG 跑团群');

  const byId = await tool.execute({ query: '654' });
  assert.equal(byId.matched, 1);
  assert.equal(byId.groups[0].group_id, 654321);
});

test('qq_list_group_files handles root, subfolder, and query filtering', async (t) => {
  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, {});
  t.after(() => plugin.restore());
  const tool = plugin.registered.get('qq_list_group_files');

  const root = await tool.execute({ group_id: 123456 });
  assert.equal(root.group_id, 123456);
  assert.equal(root.folder_id, '/');
  assert.equal(root.folders.length, 1);
  assert.equal(root.folders[0].folder_id, 'd1');
  assert.equal(root.files.length, 1);
  assert.equal(root.files[0].file_id, 'f1');
  assert.equal(root.files[0].busid, 102);
  assert.equal(root.files[0].file_size_human, '2.0 KB');
  const rootCall = mockFetch.calls.find((entry) => entry.url.endsWith('/get_group_root_files'));
  assert.deepEqual(rootCall.body, { group_id: 123456 });

  const folder = await tool.execute({ group_id: 123456, folder_id: 'd1' });
  assert.equal(folder.folder_id, 'd1');
  assert.equal(folder.files[0].file_name, 'map.png');
  assert.equal(folder.files[0].file_size_human, '512 B');
  const folderCall = mockFetch.calls.find((entry) => entry.url.endsWith('/get_group_files_by_folder'));
  assert.deepEqual(folderCall.body, { group_id: 123456, folder_id: 'd1' });

  const filtered = await tool.execute({ group_id: 123456, query: '信' });
  assert.equal(filtered.files.length, 0);
  assert.equal(filtered.folders.length, 0);
});

test('qq_get_file_url returns the direct URL and defaults busid to 102', async (t) => {
  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, {});
  t.after(() => plugin.restore());
  const tool = plugin.registered.get('qq_get_file_url');

  const result = await tool.execute({ group_id: 123456, file_id: 'f1' });
  assert.equal(result.url, FILE_URL);
  assert.deepEqual(result.raw, { url: FILE_URL });
  const call = mockFetch.calls.find((entry) => entry.url.endsWith('/get_group_file_url'));
  assert.deepEqual(call.body, { group_id: 123456, file_id: 'f1', busid: 102 });

  await tool.execute({ group_id: 123456, file_id: 'f1', busid: 7 });
  const custom = mockFetch.calls.filter((entry) => entry.url.endsWith('/get_group_file_url')).at(-1);
  assert.equal(custom.body.busid, 7);
});

test('qq_download_group_file sanitizes names and writes to dest_dir', async (t) => {
  const tmp = makeTempDir(t);
  const mockFetch = createMockFetch();
  const plugin = setup(mockFetch, { downloadDir: tmp });
  t.after(() => plugin.restore());
  const tool = plugin.registered.get('qq_download_group_file');

  const result = await tool.execute({
    group_id: 123456,
    file_id: 'f1',
    file_name: 'notes:part/1.txt',
  });
  assert.equal(result.ok, true);
  assert.equal(result.saved_path, path.join(tmp, 'notes_part_1.txt'));
  assert.equal(result.size_bytes, 13);
  assert.equal(result.size_human, '13 B');
  assert.equal(fs.readFileSync(result.saved_path, 'utf8'), 'hello qq file');

  const urlCall = mockFetch.calls.find((entry) => entry.url.endsWith('/get_group_file_url'));
  assert.deepEqual(urlCall.body, { group_id: 123456, file_id: 'f1', busid: 102 });
  const fileCall = mockFetch.calls.find((entry) => entry.url === FILE_URL);
  assert.ok(fileCall, 'should fetch the resolved direct URL');

  const customDir = path.join(tmp, 'nested', 'out');
  const second = await tool.execute({
    group_id: 123456,
    file_id: 'f1',
    file_name: 'a.bin',
    dest_dir: customDir,
  });
  assert.equal(second.saved_path, path.join(customDir, 'a.bin'));
  assert.equal(fs.existsSync(path.join(customDir, 'a.bin')), true);
});

test('OneBot API failures and connection errors reject with readable messages', async (t) => {
  const failingFetch = createMockFetch({
    get_group_list: () => ({ status: 'failed', retcode: 100, message: 'bad token' }),
  });
  const plugin = setup(failingFetch, {});
  t.after(() => plugin.restore());
  await assert.rejects(
    () => plugin.registered.get('qq_list_groups').execute({}),
    /OneBot API 错误 \(get_group_list, retcode=100\): bad token/,
  );

  const offlineFetch = async () => {
    throw new TypeError('fetch failed');
  };
  const offline = setup(offlineFetch, {});
  t.after(() => offline.restore());
  await assert.rejects(
    () => offline.registered.get('qq_health_check').execute({}),
    /无法连接 OneBot v11 服务 \(http:\/\/127\.0\.0\.1:3000\): fetch failed/,
  );
});
