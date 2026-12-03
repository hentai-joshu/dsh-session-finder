/**
 * 提示条必须自带样式。
 *
 * 真实故障：`.sss-toast` 的 CSS 原来写在 `ensureHighlightStyle()` 里，
 * 而子智能体命中只跳父会话、根本不走定位，那段样式就不会注入——
 * toast 变成了一个无样式的 div，被塞在 <body> 末尾、视口外，用户完全看不到。
 *
 * 这里直接抽 client.js 里的真实实现，在 headless Chrome 里跑一遍，
 * 断言托 toast 之后元素是 `position:fixed` 且落在视口内。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(here, '..', 'client.js');
const source = fs.readFileSync(clientPath, 'utf8');

/** 从源码里按花括号配对切出一个函数（含前面的常量声明）。 */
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

const pieces = [
  "const TOAST_STYLE_ID = 'sss-toast-style'",
  sliceFunction(source, 'function ensureToastStyle('),
  sliceFunction(source, 'function toast('),
];
const implementation = pieces.join('\n\n');

for (const fn of ['ensureToastStyle(', 'function toast(']) {
  if (!implementation.includes(fn)) throw new Error(`抽取结果缺少 ${fn}`);
}
if (!implementation.includes('.sss-toast{position:fixed')) {
  throw new Error('toast 的样式没有跟着被抽出来');
}

// 提示语不能再用「本页共 N 处」——DOM 里的数量随按需加载变化，
// 同一个词点两次数字都不一样，用户无法理解。改为报会话级（来自搜索结果）的总数。
if (source.includes('本页共')) {
  throw new Error('提示语还在数 DOM 里的命中数（本页共 N 处），应改为会话级统计');
}
if (!source.includes('本会话共')) {
  throw new Error('提示语缺少会话级命中数（本会话共 N 处）');
}

const html = `<!doctype html>
<meta charset="utf-8">
<style>body{margin:0;height:3000px}</style>
<script>
// ensureStyle 只负责面板 CSS，与 toast 无关；这里给个空实现，避免抽整块面板样式
function ensureStyle() {}
${implementation}
</script>
<body></body>
<script>
const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
}
try {
  toast('这条命中在子智能体「Survey off-tools」里，已跳到父会话');
  const el = document.querySelector('.sss-toast');
  check('toast 元素已插入', !!el, el ? 'ok' : 'null');
  if (el) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    check('position 是 fixed', cs.position === 'fixed', 'position=' + cs.position);
    check('落在视口内（不是被塞到 body 末尾）', rect.top > 0 && rect.top < innerHeight, 'top=' + Math.round(rect.top) + ' vh=' + innerHeight);
    check('有可见尺寸', rect.width > 40 && rect.height > 10, 'w=' + Math.round(rect.width) + ' h=' + Math.round(rect.height));
    check('居中偏下', Math.abs(rect.left + rect.width / 2 - document.documentElement.clientWidth / 2) < 4 && rect.top > document.documentElement.clientHeight / 2, 'left=' + Math.round(rect.left) + ' vw=' + document.documentElement.clientWidth);
    check('文字带上了子智能体名字', el.textContent.includes('Survey off-tools'), el.textContent.slice(0, 40));
  }
} catch (error) {
  results.push({ name: 'THROW', pass: false, detail: error.message });
}
setTimeout(() => {
  const pre = document.createElement('pre');
  pre.id = 'out';
  pre.textContent = JSON.stringify({ allPass: results.every((r) => r.pass), results }, null, 1);
  document.body.appendChild(pre);
}, 50);
</script>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sss-toast-'));
const page = path.join(dir, 'toast.html');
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
    '--virtual-time-budget=4000',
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
