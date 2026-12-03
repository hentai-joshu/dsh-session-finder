/**
 * 已删除的会话必须从搜索结果里消失。
 *
 * 故障背景：增量更新只追加语料，`state.json` 里的旧条目没人管。
 * 会话目录删掉之后，`corpus.bin` 里那些字节还在，搜索照样命中，
 * 点进去却是死链接（会话已经不存在）。
 *
 * 这里用一个临时 DSH_HOME 造两个真会话（zstd 多帧格式一致），
 * 删掉其中一个再增量刷新，断言：
 *   1. state.sessions 里那个会话被剪掉；
 *   2. 它的关键词搜不到了；
 *   3. 另一个会话完全不受影响。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sss-prune-'));
process.env.DSH_HOME = home;
fs.mkdirSync(path.join(home, 'cache'), { recursive: true });
fs.mkdirSync(path.join(home, 'storages'), { recursive: true });

/** 造一条与会话日志同构的 zstd 单帧内容。 */
function makeLog(id, text) {
  const lines =
    [
      JSON.stringify({ type: 'session', version: 4, id, createdAt: 1700000000000, cwd: 'C:\\work' }),
      JSON.stringify({
        type: 'user/message',
        seq: 1,
        time: 1700000000000,
        data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
      }),
    ].join('\n') + '\n';
  return zlib.zstdCompressSync(Buffer.from(lines, 'utf8'));
}

const gone = '11111111-1111-1111-1111-111111111111';
const kept = '22222222-2222-2222-2222-222222222222';
for (const [id, text] of [
  [gone, '剪枝测试关键词 ALPHA'],
  [kept, '剪枝测试关键词 BRAVO'],
]) {
  const dir = path.join(home, 'sessions', 'ws', `session-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), makeLog(id, text));
}

const plugin = await import(`file:///${path.join(root, 'index.js').replace(/\\/g, '/')}`);
const { refreshIndex, runSearch } = plugin.internals;

const stateFile = path.join(home, 'cache', 'session-search-panel', 'state.json');

await refreshIndex(true);
let state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
assert.equal(Object.keys(state.sessions).length, 2, '建库后应有两个会话');
assert.equal((await runSearch({ query: 'ALPHA', limit: 10, scope: 'main' })).total, 1, 'ALPHA 应能搜到');

// 删掉其中一个会话，再增量刷新
fs.rmSync(path.join(home, 'sessions', 'ws', `session-${gone}`), { recursive: true, force: true });
await refreshIndex(false);
state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));

assert.equal(Object.keys(state.sessions).length, 1, '删掉的会话应从 state 中剪掉');
assert.equal((await runSearch({ query: 'ALPHA', limit: 10, scope: 'main' })).total, 0, '删掉的会话不该再搜到');
assert.equal((await runSearch({ query: 'BRAVO', limit: 10, scope: 'main' })).total, 1, '另一个会话不受影响');

fs.rmSync(home, { recursive: true, force: true });
console.log('PASS  删除的会话被剪枝，不再出现在搜索结果里');
console.log('PASS  保留的会话不受影响');
console.log('\n全部通过');
