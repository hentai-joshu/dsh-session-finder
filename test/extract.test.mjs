/**
 * 抽取规则回归测试（宿主侧）。
 *
 * 直接从 ../index.js 里切出 `extractDocs` 的真实实现来跑，不复制逻辑。
 *
 * 覆盖两件事：
 *   1. 白名单：只有三类内容块能进索引（user / reply / reasoning），
 *      其余来源（time-context、agent-instructions、compact-checkpoint…）一律丢弃，
 *      未知 kind 也丢弃。
 *   2. 双维度标记：会话头里的 origin / parentSession / delegationDepth 被正确读出。
 *
 * 运行：node test/extract.test.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.resolve(here, '..', 'index.js');
const source = fs.readFileSync(indexPath, 'utf8');

/* ---------------- 按花括号配对切出 extractDocs ---------------- */

function sliceFunction(text, name) {
  const start = text.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`index.js 里找不到 ${name}`);
  let depth = 0;
  let seen = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') {
      depth += 1;
      seen = true;
    } else if (ch === '}') {
      depth -= 1;
      if (seen && depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error(`${name} 的花括号没有闭合`);
}

const extractDocs = new Function(`${sliceFunction(source, 'extractDocs')}; return extractDocs;`)();

/* ---------------- 用例 ---------------- */

const line = (obj) => JSON.stringify(obj);

// 一个混合了真实来源的真实形态日志
const jsonl = [
  line({
    type: 'session',
    version: 4,
    id: 'child-1',
    createdAt: 1791367910218,
    cwd: 'C:\\work',
    parentSession: 'session-parent-1',
    origin: 'subagent',
    delegationDepth: 1,
  }),
  line({ type: 'session/title', seq: 3, data: { title: '子任务：审查脚本' } }),
  // 子智能体自己的名字（列表里应该显示这个，而不是"第一条消息"）
  line({ type: 'subagent/descriptor', seq: 4, data: { version: 1, label: 'Survey off-the-shelf screening tools', mode: 'continuable' } }),
  line({ type: 'request/header', seq: 5, data: { header: { config: { model: 'acme/model-x' } } } }),

  // ✅ 真人输入
  line({ type: 'user/message', seq: 10, time: 1000, data: { source: { kind: 'user', rpcId: 'r1' }, content: [{ type: 'text', text: '我要的这句话' }] } }),
  // ❌ 各种注入，全都不该进索引
  line({ type: 'user/message', seq: 11, time: 1001, data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: '注入-时间快照' }] } }),
  line({ type: 'user/message', seq: 12, time: 1002, data: { source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: '注入-AGENTS规则' }] } }),
  line({ type: 'user/message', seq: 13, time: 1003, data: { source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '注入-技能目录' }] } }),
  line({ type: 'user/message', seq: 14, time: 1004, data: { source: { kind: 'compact-checkpoint' }, content: [{ type: 'text', text: '注入-压缩检查点' }] } }),
  line({ type: 'user/message', seq: 15, time: 1005, data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '注入-运行时上下文' }] } }),
  line({ type: 'user/message', seq: 16, time: 1006, data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: '注入-子代理消息' }] } }),
  line({ type: 'user/message', seq: 17, time: 1007, data: { source: { kind: 'subagent-settled' }, content: [{ type: 'text', text: '注入-子代理结束' }] } }),
  line({ type: 'user/message', seq: 18, time: 1008, data: { source: { kind: 'model-selection' }, content: [{ type: 'text', text: '注入-模型切换' }] } }),
  // ❌ 未来可能出现的新 kind，也必须默认丢弃
  line({ type: 'user/message', seq: 19, time: 1009, data: { source: { kind: 'brand-new-injection' }, content: [{ type: 'text', text: '注入-未知来源' }] } }),

  // ✅ 助手消息：text → reply，reasoning → reasoning，tool-call 不收
  line({
    type: 'assistant/message',
    seq: 30,
    time: 2000,
    data: {
      message: {
        content: [
          { type: 'reasoning', text: '我想一想这件事' },
          { type: 'text', text: '这是给你的回复' },
          { type: 'tool-call', id: 't1' },
        ],
      },
    },
  }),
  // ❌ 工具结果事件不收
  line({ type: 'tool/result', seq: 31, time: 2001, data: { content: [{ type: 'text', text: '工具输出内容' }] } }),
];

const result = extractDocs(jsonl.join('\n'), 'child-1');

/* ---------------- 断言 ---------------- */

const texts = result.docs.map((d) => d.text);
const blocks = result.docs.map((d) => d.block);

// 1. 只收到两类白名单内容（user + reply）；思考块必须被丢弃
assert.deepEqual(texts, ['我要的这句话', '这是给你的回复']);
assert.deepEqual(blocks, ['user', 'reply']);

// 2. 任何注入都不得出现
for (const injected of jsonl.filter((l) => l.includes('注入-'))) {
  const marker = JSON.parse(injected).data.content[0].text;
  assert.ok(!texts.includes(marker), `注入内容漏进索引: ${marker}`);
}
assert.ok(!texts.includes('工具输出内容'), '工具结果漏进索引');
// 思考（reasoning）已进黑名单
assert.ok(!texts.includes('我想一想这件事'), '思考块漏进索引');
assert.ok(!blocks.includes('reasoning'), 'block 里出现了 reasoning');

// 3. type 字段与 block 的对应关系（UI 兼容）
const byBlock = Object.fromEntries(result.docs.map((d) => [d.block, d]));
assert.equal(byBlock.user.type, 'user');
assert.equal(byBlock.reply.type, 'assistant');
assert.equal(byBlock.reply.model, 'acme/model-x');

// 4. 会话头解析：子智能体与父会话
assert.equal(result.origin, 'subagent');
assert.equal(result.parentSession, 'session-parent-1');
assert.equal(result.delegationDepth, 1);
assert.equal(result.cwd, 'C:\\work');
assert.equal(result.title, '子任务：审查脚本');
assert.equal(result.createdAt, 1791367910218);
// 子智能体的名字来自 subagent/descriptor 的 label
assert.equal(result.subagentLabel, 'Survey off-the-shelf screening tools');

// 5. 主会话（没有 origin）不会被误判成子会话
const main = extractDocs(
  line({ type: 'session', version: 4, id: 'main-1', createdAt: 1, cwd: 'C:\\m' }),
  'main-1',
);
assert.equal(main.origin, undefined);

// 6. 一条消息里的多处命中要能数出来（SJ01 / SJ02 这种）
const countOccurrences = new Function(`${sliceFunction(source, 'countOccurrences')}; return countOccurrences;`)();
assert.equal(countOccurrences('旧脚本 `SJ01_table1.R` / `SJ02_table2.R` 码写反了', 'SJ0', false), 2);
assert.equal(countOccurrences('ABC abc Abc', 'abc', true), 3);
assert.equal(countOccurrences('没有命中', 'SJ0', false), 0);

console.log('PASS  只收 user / reply 两类内容块');
console.log('PASS  思考（reasoning）已进黑名单');
console.log('PASS  8 种注入 + 1 种未知 kind 全部被丢弃');
console.log('PASS  工具结果不入库');
console.log('PASS  block ↔ type / model 对应正确');
console.log('PASS  子会话 origin / parentSession / delegationDepth 解析正确');
console.log('PASS  主会话不被误判');
console.log('PASS  单条消息内多处命中可计数');
console.log('\n全部通过');
