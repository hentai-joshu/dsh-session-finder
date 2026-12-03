/**
 * 定位落地后，虚拟列表的"测量回写"不能把目标挤走。
 *
 * 真实故障（有采样证据）：DSH 的对话列表是 TanStack Virtual 虚拟滚动，
 * 消息先按估算高度占位，滚到附近才真正渲染，再用 ResizeObserver 回写真实高度。
 * 回写时上方块变高，目标整体下移，而 DSH 的滚动容器带 `overflow-anchor: none`，
 * 浏览器不会替我们补偿：
 *
 *   h   86832 → 88063   (+1231)
 *   rT    323 →  1555   (+1232)   ← 高亮被挤出视口
 *   top  2987 →  2987   (没人滚动)
 *
 * 关键是它发生在**定位成功 3.6 秒之后**，所以任何"稳定 0.5~1 秒就收工"的实现都会漏掉。
 * 这个测试就守着这一点：先居中 → 稳定 3 秒 → 上方长高 1200px → 必须被拉回来。
 * 最后再模拟用户滚轮，断言此后不再抢控制权。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(here, '..', 'client.js');
const source = fs.readFileSync(clientPath, 'utf8');

/** 从源码里按花括号配对切出一个函数（或箭头函数常量）。 */
function sliceFunction(text, header) {
  const at = text.indexOf(header);
  if (at < 0) throw new Error(`client.js 里找不到 ${header}`);
  let depth = 0;
  let i = text.indexOf('{', at);
  const start = i;
  for (; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(at, i + 1);
    }
  }
  throw new Error(`${header} 的花括号没配平（起点 ${start}）`);
}

const implementation = [
  sliceFunction(source, 'const setScroll = (scrollport, value) =>'),
  sliceFunction(source, 'const placeInView = (scrollport, range) =>'),
  sliceFunction(source, 'const reveal = (scrollport, initialRange) =>'),
].join('\n\n');

for (const marker of ['setScroll', 'placeInView', 'reveal', 'const measured = height !== lastHeight', 'WATCH_MS = 12000']) {
  if (!implementation.includes(marker)) throw new Error(`抽出的实现里缺少 ${marker}`);
}
if (implementation.includes('stableTicks >= ')) {
  throw new Error('reveal 又出现了"稳定就提前收工"的判据——实测测量回写发生在第 3.6 秒，会被漏掉');
}

const html = `<!doctype html>
<meta charset="utf-8">
<style>
  body { margin: 0; }
  /* 关键：DSH 的滚动容器带 overflow-anchor:none（见其 CSS），
     所以上方内容变高时浏览器**不会**自动补偿 scrollTop，目标会被直接挤走。
     夹具必须保持一致，否则 Chrome 的滚动锚定会替我们"修好"，测不出问题。 */
  #port { height: 600px; overflow: auto; overflow-anchor: none; border: 1px solid #ccc; }
  #top, #bottom { height: 3000px; background: linear-gradient(#fafafa, #eee); }
  #target { height: 20px; line-height: 20px; background: #ffe; }
</style>
<script>
function ensureStyle() {}
let settleTimer = null;
const diagEntries = [];
function reportDiag(entry) { diagEntries.push(entry); }
const job = { sessionId: 'test-session', seq: 2045, query: 'SJ0' };
let turn = null;
function locateIn() { return { state: 'miss' }; }
function paint() { return 1; }
const traceRef = {
  events: [], startedAt: Date.now(), pendingSelf: 0, mutations: 0,
  range: null, lastSelfAt: 0, lastTop: null, userScrolled: false,
};
${implementation}
</script>
<body>
<div id="port" data-conversation-scroll>
  <div id="top"></div>
  <div id="target">命中文本 SJ0 在这里</div>
  <div id="bottom"></div>
</div>
<script>
const out = [];
function check(name, pass, detail) { out.push({ name, pass, detail }); }
const port = document.getElementById('port');
const target = document.getElementById('target');
const range = document.createRange();
range.selectNodeContents(target);

function offsetNow() {
  const rect = range.getBoundingClientRect();
  const box = port.getBoundingClientRect();
  return {
    offset: Math.round(rect.top + rect.height / 2 - (box.top + box.height / 2)),
    rectTop: Math.round(rect.top),
    rectBottom: Math.round(rect.bottom),
    boxTop: Math.round(box.top),
    boxBottom: Math.round(box.bottom),
    visible: rect.top >= box.top && rect.bottom <= box.bottom,
  };
}
function growAbove(px) {
  const block = document.createElement('div');
  block.style.height = px + 'px';
  // 插到最前面：模拟虚拟列表把上方块的估算高度回写成真实高度
  port.insertBefore(block, port.firstChild);
  return port.scrollHeight;
}

reveal(port, range);
const startState = offsetNow();
check('T1 初始居中', Math.abs(startState.offset) <= 8, 'offset=' + startState.offset);
const heightBefore = port.scrollHeight;

// 稳定 3 秒之后才发生测量回写——真实故障就发生在第 3.6 秒
setTimeout(() => {
  growAbove(1200);
  const grown = offsetNow();
  check('T2 长高后确实被挤走（故障复现）', grown.visible === false,
    'rectTop=' + grown.rectTop + ' boxBottom=' + grown.boxBottom);
}, 3600);

setTimeout(() => {
  const after = offsetNow();
  check('T3 稳定 3 秒后长高，仍被自动拉回可见区', after.visible === true,
    'offset=' + after.offset + ' rectTop=' + after.rectTop);
  check('T4 重新对齐后接近居中', Math.abs(after.offset) <= 60, 'offset=' + after.offset);
  check('T5 内容确实变高了（模拟生效）', port.scrollHeight > heightBefore,
    'h=' + port.scrollHeight + ' (was ' + heightBefore + ')');
  // 用户动滚轮：此后不该再抢控制权
  port.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
}, 4600);

setTimeout(() => {
  growAbove(1200);
}, 5000);

setTimeout(() => {
  const after = offsetNow();
  check('T6 用户滚轮后不再抢控制权', after.visible === false,
    'visible=' + after.visible + ' rectTop=' + after.rectTop);
  check('T7 记录到自动纠正', diagEntries.length > 0, 'diag=' + diagEntries.length);
  const pre = document.createElement('pre');
  pre.id = 'out';
  pre.textContent = JSON.stringify({ allPass: out.every((r) => r.pass), results: out }, null, 1);
  document.body.appendChild(pre);
}, 6600);
</script>
</body>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sss-settle-'));
const page = path.join(dir, 'settle.html');
fs.writeFileSync(page, html, 'utf8');

const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const dom = execFileSync(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--user-data-dir=${path.join(dir, 'profile')}`,
    '--window-size=1200,800',
    '--virtual-time-budget=16000',
    '--dump-dom',
    `file:///${page.replace(/\\/g, '/')}`,
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 90000 },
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
