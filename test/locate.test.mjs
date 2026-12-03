/**
 * 定位逻辑回归测试。
 *
 * 做法：把 ../client.js 里 flatten → expandInTurn 这整段**原样抽出来**
 * （不复制、不重写，按内容标记切片），在真实浏览器（Chrome headless）里
 * 对构造好的对话 DOM 跑断言。这样测的是线上跑的同一份代码。
 *
 * 用例来自一个真实故障：搜「SJ0」点 `seq 2137`，目标那一轮被折叠、
 * 文本不在 DOM 里，旧逻辑扩圈到 2 轮之外、用相似度 2.49（Dice 0.06）的
 * 噪声文本当成了命中，把用户送到了相邻轮次的另一条消息上。
 *
 * 运行：node test/locate.test.mjs
 * 依赖：本机 Chrome（可用 CHROME_PATH 覆盖路径）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(here, '..', 'client.js');

/* ---------------- 从 client.js 抽取真实实现 ---------------- */

const src = fs.readFileSync(clientPath, 'utf8').split(/\r?\n/);
const flatIdx = src.findIndex((l) => l.includes('const FLAT_DROP'));
const startIdx = src.findIndex((l) => l.includes('去掉空白和 markdown 控制符'));
const paintIdx = src.findIndex((l) => l.includes('画高亮：整屏'));
if (flatIdx < 0 || startIdx < 0 || paintIdx < 0) {
  throw new Error('client.js 结构变了：找不到抽取标记');
}
let endIdx = paintIdx - 1;
while (endIdx > startIdx && !src[endIdx].trim().endsWith('}')) endIdx -= 1;
const implementation = [src[flatIdx], ...src.slice(startIdx, endIdx + 1)].join('\n');

for (const fn of ['function flatten(', 'function matchIn(', 'function locateIn(', 'function expandInTurn(']) {
  if (!implementation.includes(fn)) throw new Error(`抽取结果缺少 ${fn}`);
}

/* ---------------- 用例数据（贴近真实故障的结构） ---------------- */

// 目标命中：seq 2137，turn 24，type=user
const TARGET = {
  sessionId: 'session-fixture',
  seq: 2137,
  type: 'user',
  query: 'SJ0',
  anchor:
    '...`08_replicate_04_05_06_miss_bothwaves.R`, `SJ01_table1.R`, `SJ02_table2.R` — pre-existing, DO NOT touch. - 后面的脚本编号从 09 开始 ...',
};

// 另一条命中：seq 2045，turn 22，assistant。它的 anchor 与目标不同，但同样含 SJ0
const NEIGHBOR = {
  sessionId: 'session-fixture',
  seq: 2045,
  type: 'assistant',
  query: 'SJ0',
  anchor:
    '...**没有改任何现有脚本**（00–08、SJ01/02 都原样）。编号用 09/10 是因为 07/08 已被 11-23 的脚本占用。 --- **下一步建议**：P1 ...',
};

/* ---------------- 页面 ---------------- */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const html = `<!doctype html><meta charset="utf-8">
<pre id="out">pending</pre>
<div id="A" data-conversation-scroll>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="22">${esc(NEIGHBOR.anchor)}</div>
  <div data-chat-flow-kind="user" data-chat-turn="24">不对啊，第一个图，是以0.5为单位一个柱子</div>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="24" id="a24">代码已经跑完了，4 张图全部用修正后的版本重新生成。<button aria-expanded="false" id="toga">过程</button></div>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="26">这里只提到 SJ 与 0 两个字符，并不连续，属于噪声文本</div>
</div>
<div id="B" data-conversation-scroll>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="22">${esc(NEIGHBOR.anchor)}</div>
  <div data-chat-flow-kind="user" data-chat-turn="24">不对啊，第一个图，是以0.5为单位一个柱子</div>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="24" id="b24">代码已经跑完了，4 张图全部用修正后的版本重新生成。<button aria-expanded="false" id="togb">过程</button></div>
</div>
<div id="C" data-conversation-scroll>
  <div data-chat-flow-kind="assistant-step" data-chat-turn="30" id="c30"
       data-turn-process-hidden="true" hidden="until-found"><span>${esc(TARGET.anchor)}</span></div>
</div>
<script>
window.onerror = function (m, s, l, c) { document.getElementById('out').textContent = 'ERR: ' + m + ' @' + l + ':' + c; };
${implementation}

const TARGET = ${JSON.stringify(TARGET)};
const NEIGHBOR = ${JSON.stringify(NEIGHBOR)};
const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
try {
  const A = document.getElementById('A');
  const B = document.getElementById('B');

  // T1 目标轮里没有这段文本 → 必须如实报「文本不存在」，绝不能跳到别的轮次
  const r1 = locateIn(A, TARGET, { turn: 24 });
  check('T1 目标轮无此文本时不误跳', r1.state === 'turn-text-missing', r1.state);

  // T2 旧版事故的直接复现：目标 anchor 去比相邻轮的文本，必须判为不匹配
  const noise = matchIn(collectText(A.querySelector('[data-chat-turn="22"]')), TARGET);
  check('T2 低相似度噪声被拒绝', noise === null, noise ? 'score=' + noise.score.toFixed(2) : 'null');

  // T3 折叠块被点开后，应当精确命中
  document.getElementById('togb').addEventListener('click', () => {
    const span = document.createElement('span');
    span.textContent = ' ' + TARGET.anchor + ' ';
    B.querySelector('#b24').appendChild(span);
  });
  const before = locateIn(B, TARGET, { turn: 24 });
  const clicked = expandInTurn(B.querySelector('[data-chat-turn="24"]'), 24);
  const after = locateIn(B, TARGET, { turn: 24 });
  check(
    'T3 展开折叠后命中',
    before.state === 'turn-text-missing' && clicked === 1 && after.state === 'ok',
    'before=' + before.state + ' clicked=' + clicked + ' after=' + after.state,
  );

  // T4 正常路径不回归：同轮精确命中仍然是 ok
  const r4 = locateIn(A, NEIGHBOR, { turn: 22 });
  check('T4 同轮精确命中', r4.state === 'ok' && r4.exact === true, r4.state + ' exact=' + r4.exact);

  // T5 只看目标轮：turn 24 不会把 turn 22 的候选算进来
  const r5 = locateIn(A, { ...TARGET, query: 'SJ' }, { turn: 24 });
  check('T5 不跨轮取候选', r5.state === 'turn-text-missing', r5.state);

  // T6 DSH 的过程区用 hidden="until-found" 折叠（挂在**消息节点自己**身上）：
  //    文本在 DOM 里、能匹配到，但不可见。必须触发 beforematch
  //    （DSH 的 useSearchableHidden 监听到才会 setOpen(true)）才展开。
  const C = document.getElementById('C');
  const c30 = C.querySelector('[data-chat-turn="30"]');
  let beforematchFired = 0;
  c30.addEventListener('beforematch', () => {
    beforematchFired += 1;
    c30.removeAttribute('hidden'); // 模拟 React 展开
  });
  const hidden = locateIn(C, TARGET, { turn: 30 });
  C.scrollIntoView({ block: 'center' }); // 让可见性判断不受"区块在窗口外"干扰
  const notVisible = hidden.state === 'ok' ? isRangeVisible(C, hidden.range) === false : false;
  const revealed = revealHiddenContent(c30, false, [TARGET.anchor, 'SJ0']);
  const revealedCount = revealed && typeof revealed === 'object' ? revealed.touched : revealed;
  C.scrollIntoView({ block: 'center' });
  const shown = locateIn(C, TARGET, { turn: 30 });
  C.scrollIntoView({ block: 'center' });
  const shownRect = shown.state === 'ok' ? shown.range.getBoundingClientRect() : { width: 0, height: 0 };
  const visibleAfter = shown.state === 'ok' ? isRangeVisible(C, shown.range) : false;
  check(
    'T6 过程区展开后才有可见高亮',
    notVisible && revealedCount >= 1 && beforematchFired >= 1 && shown.state === 'ok' && shownRect.width > 0 && visibleAfter,
    'notVisible=' + notVisible + ' revealed=' + revealedCount + ' beforematch=' + beforematchFired +
      ' after=' + shown.state + ' w=' + Math.round(shownRect.width) + ' visibleAfter=' + visibleAfter,
  );
} catch (error) {
  results.push({ name: 'THROW', pass: false, detail: error.message });
}
document.getElementById('out').textContent = JSON.stringify({ allPass: results.every((r) => r.pass), results }, null, 1);
</script>`;

/* ---------------- 跑 Chrome ---------------- */

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const chrome = chromeCandidates.find((p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
});

if (!chrome) {
  console.error('找不到 Chrome，请用 CHROME_PATH 指定可执行文件路径');
  process.exit(2);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-locate-test-'));
const page = path.join(dir, 'test.html');
fs.writeFileSync(page, html, 'utf8');
const profile = path.join(dir, 'profile');

const dom = execFileSync(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--user-data-dir=${profile}`,
    '--virtual-time-budget=8000',
    '--dump-dom',
    `file:///${page.replace(/\\/g, '/')}`,
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 },
);

const matched = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
if (!matched) {
  console.error('页面没有输出结果');
  process.exit(1);
}

const raw = matched[1]
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>');

let report;
try {
  report = JSON.parse(raw);
} catch {
  console.error('输出不是 JSON：\n' + raw);
  process.exit(1);
}

for (const item of report.results) {
  console.log(`${item.pass ? 'PASS' : 'FAIL'}  ${item.name}  (${item.detail})`);
}
console.log(`\n${report.allPass ? '全部通过' : '存在失败用例'}`);
process.exit(report.allPass ? 0 : 1);
