/**
 * dsh-search-plus — 客户端半边。
 *
 * Ctrl+F 打开一个浮窗，搜所有会话的正文（宿主侧建好的语料，见 ./index.js），
 * 命中按会话分组，点一条直接切到那个会话。
 *
 * 与 dsh-chat-find 的分工：chat-find 只搜「当前会话已渲染的 DOM」，
 * 这里搜「磁盘上所有会话的完整正文」，所以能命中还没加载出来的旧消息。
 */

window.__ModuleLoader__.load({
  id: 'dsh-search-plus',
  factory(require) {
    'use strict';

    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;

    const SLOT = 'conversation.session.header.utilities';
    const SLOT_ID = 'dsh-search-plus';
    const STYLE_ID = 'dsh-search-plus-style';
    const API = '/api/dsh-search-plus';
    /**
     * 诊断采样开关（默认关）。
     * 需要排查定位问题时在控制台执行：
     *   localStorage['dsh-session-search:trace'] = '1'
     * 之后每次定位会在 diag.log 里落一条 locate-trace。
     */
    const TRACE_ENABLED = (() => {
      try {
        return localStorage.getItem('dsh-session-search:trace') === '1';
      } catch {
        return false;
      }
    })();
    const DEBOUNCE_MS = 180;
    /** 每个会话组默认露出几条（搜索是搜全的，这只是展示折叠，像微信长消息） */
    const GROUP_PAGE_SIZE = 6;

    /** 把失败原因写到宿主的 diag.log，省得来回问「控制台里是什么」。 */
    function reportDiag(payload) {
      try {
        fetch(`${API}/diag`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }).catch(() => {})
      } catch {
        /* 诊断失败不影响主流程 */
      }
    }

    const COPY = {
      button: '搜索所有会话（Ctrl+F）',
      title: '搜索所有会话',
      placeholder: '输入关键词…',
      all: '所有会话',
      this: '仅此对话',
      titleOnly: '仅标题',
      empty: '没有找到匹配内容',
      hint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
      building: '正在建索引',
      failed: '搜索失败',
      recent: '最近搜过',
      recentSessions: '最近会话',
      allTime: '全部时间',
      today: '今天',
      week: '近 7 天',
      month: '近 30 天',
      allWorkspace: '全部工作区',
      custom: '自定义',
      from: '起',
      to: '止',
      clear: '清空',
      pressKey: '按下组合键…',
      shortcutTip: '点击可改快捷键',
      subagent: '子智能体',
      more: '展开其余',
      collapse: '收起',
    };

    const TIME_PRESETS = [
      { key: 'all', label: 'allTime' },
      { key: 'today', label: 'today' },
      { key: 'week', label: 'week' },
      { key: 'month', label: 'month' },
      { key: 'custom', label: 'custom' },
    ];

    /** 语料是 markdown 原文，DOM 是渲染结果：比对时把这些符号和空白一起去掉 */
    const FLAT_DROP = new Set(['*', '_', '`', '#', '>', '|', '~', '[', ']', '(', ')']);

    const RECENT_KEY = 'dsh-session-search:recent';

    const CSS_TEXT = `
.sss-overlay{
  position:fixed;inset:0;z-index:2147483100;display:flex;justify-content:center;align-items:flex-start;
  padding:11vh 16px 16px;background:var(--dsw-alias-bg-mask-1,rgba(15,23,42,.34));backdrop-filter:blur(2px);
}
.sss-panel{
  width:min(880px,92vw);max-height:78vh;display:flex;flex-direction:column;overflow:hidden;
  background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);
  border:1px solid var(--dsw-alias-border-l2);border-radius:14px;
  box-shadow:0 24px 64px -20px rgba(0,0,0,.45),0 2px 10px rgba(0,0,0,.12);
  font-family:var(--dsw-font-base-14-font-family,inherit);font-size:13px;line-height:1.5;
}
.sss-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sss-glyph{flex:none;display:inline-flex;width:20px;height:20px;color:var(--dsw-alias-label-tertiary)}
.sss-input{
  flex:1 1 auto;min-width:0;height:34px;border:0;background:transparent;color:inherit;
  font:inherit;font-size:16px;outline:none;
}
.sss-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.sss-kbd{
  flex:none;height:24px;padding:0 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:11px;font-variant-numeric:tabular-nums;cursor:pointer;
}
.sss-kbd:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sss-kbd[data-capturing="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.sss-scope{display:inline-flex;padding:2px;border-radius:8px;gap:2px;background:var(--dsw-alias-fill-l1)}
.sss-scope button{
  border:0;background:transparent;border-radius:6px;padding:3px 10px;font:inherit;font-size:12px;
  color:var(--dsw-alias-label-secondary);cursor:pointer;
}
.sss-scope button:hover{color:var(--dsw-alias-label-primary)}
.sss-scope button[aria-pressed="true"]{
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  box-shadow:0 1px 2px rgba(0,0,0,.16);
}
.sss-meta{
  display:flex;align-items:center;gap:10px;padding:6px 14px 4px;
  color:var(--dsw-alias-label-tertiary);font-size:12px;font-variant-numeric:tabular-nums;
}
.sss-meta .sss-flex{margin-left:auto}
.sss-filters{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 14px 9px;
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.sss-select{
  height:27px;max-width:46%;padding:0 6px 0 8px;border-radius:7px;font:inherit;font-size:12px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-primary);
  cursor:pointer;
}
.sss-select:hover{border-color:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2))}
.sss-select:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.sss-dates{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:12px}
.sss-dates input{
  height:27px;padding:0 8px;border-radius:7px;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-fill-l1);
}
.sss-dates input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
/* 两个正交维度的开关：子智能体 / 思考 */
.sss-toggle{
  display:inline-flex;align-items:center;gap:5px;height:27px;padding:0 10px;border-radius:7px;
  font:inherit;font-size:12px;cursor:pointer;
  border:1px dashed var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);
}
.sss-toggle:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2))}
.sss-toggle[aria-pressed="true"]{
  border-style:solid;border-color:var(--dsw-alias-brand-primary);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
  color:var(--dsw-alias-label-primary);font-weight:500;
}
.sss-toggle .sss-dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.35}
.sss-toggle[aria-pressed="true"] .sss-dot{opacity:1}
/* 结果行上的来源/内容标记 */
.sss-kind{
  display:inline-block;padding:0 5px;border-radius:4px;font-size:11px;line-height:16px;
  border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);
}
.sss-kind.is-user{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent)}
.sss-kind.is-sub{color:var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-secondary));border-style:dashed}
.sss-scroll{overflow:auto;padding:6px 8px 10px}
.sss-group{padding:9px 8px 6px;margin-top:5px;display:flex;gap:8px;align-items:baseline;
  position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-overlay);
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.sss-group:first-of-type{margin-top:0}
.sss-group b{font-weight:600;color:var(--dsw-alias-label-primary);font-size:12.5px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:56%;display:flex;align-items:baseline;gap:2px}
/* 子智能体分组：父会话 / 子智能体名 */
.sss-parent{font-weight:500;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sss-sep{color:var(--dsw-alias-label-tertiary);font-weight:400}
.sss-ws{flex:0 1 auto;font-size:11px;color:var(--dsw-alias-label-tertiary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:24%}
.sss-count{margin-left:auto;flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary);
  font-variant-numeric:tabular-nums}
.sss-items{margin:2px 0 4px 10px;padding-left:10px;border-left:1px solid var(--dsw-alias-border-l1)}
.sss-more{
  display:block;width:calc(100% - 20px);margin:0 0 8px 20px;padding:5px 0;border:0;border-radius:7px;
  background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;cursor:pointer;text-align:center;
}
.sss-more:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sss-row{
  display:block;width:100%;text-align:left;border:0;background:transparent;border-radius:9px;
  padding:7px 9px;font:inherit;color:inherit;cursor:pointer;
}
.sss-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sss-row[data-active="true"]{background:var(--dsw-alias-interactive-bg-active)}
.sss-line{display:flex;gap:8px;align-items:center;color:var(--dsw-alias-label-tertiary);font-size:11px}
.sss-tag{flex:0 0 auto;box-sizing:border-box;padding:0 6px;border-radius:4px;min-width:36px;
  font-size:10.5px;line-height:16px;font-weight:600;text-align:center;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-secondary)}
/* 结果行上的会话标题：比角色标签长，超出省略 */
.sss-hit-title{flex:0 1 auto;min-width:0;max-width:38ch;overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.sss-tag[data-kind="user"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);
  color:var(--dsw-alias-brand-primary)}
.sss-tag[data-kind="assistant"]{--sss-mc:var(--dsw-static-violet-600);
  background:color-mix(in srgb,var(--sss-mc) 15%,transparent);color:var(--sss-mc)}
body[data-ds-dark-theme] .sss-tag[data-kind="assistant"]{--sss-mc:var(--dsw-static-violet-400);
  background:color-mix(in srgb,var(--sss-mc) 18%,transparent)}
.sss-tag[data-kind="assistant"][data-mc="minimax"]{--sss-mc:var(--dsw-alias-state-success-primary)}
.sss-tag[data-kind="assistant"][data-mc="spark"]{--sss-mc:var(--dsw-alias-state-warn-primary)}
.sss-tag[data-kind="assistant"][data-mc="openai"]{--sss-mc:var(--dsw-static-blue-600)}
body[data-ds-dark-theme] .sss-tag[data-kind="assistant"][data-mc="openai"]{--sss-mc:var(--dsw-static-blue-400)}
.sss-tag[data-kind="assistant"][data-mc="doubao"]{--sss-mc:var(--dsw-static-red-600)}
body[data-ds-dark-theme] .sss-tag[data-kind="assistant"][data-mc="doubao"]{--sss-mc:var(--dsw-static-red-400)}
.sss-tag[data-kind="assistant"][data-mc="other"]{--sss-mc:var(--dsw-alias-label-secondary)}
.sss-tag[data-kind="title"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 16%,transparent);
  color:var(--dsw-alias-state-success-primary)}
.sss-snippet{margin-top:2px;color:var(--dsw-alias-label-primary);font-size:12.5px;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.sss-snippet mark{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 34%,transparent);
  color:inherit;border-radius:3px;padding:0 1px}
.sss-empty{padding:26px 14px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.sss-blank{padding:6px 14px 18px}
.sss-sec{margin-top:12px}
.sss-sec-h{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:6px}
.sss-sec-h .sss-flex{margin-left:auto}
.sss-link{border:0;background:transparent;padding:0;font:inherit;font-size:11px;cursor:pointer;
  color:var(--dsw-alias-label-tertiary);text-decoration:underline;text-underline-offset:2px}
.sss-link:hover{color:var(--dsw-alias-state-error-primary)}
.sss-chips{display:flex;flex-wrap:wrap;gap:6px}
.sss-chip{display:inline-flex;align-items:center;gap:2px;border-radius:999px;padding:0 4px 0 10px;
  background:var(--dsw-alias-fill-l1);color:var(--dsw-alias-label-primary);font-size:12px}
.sss-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sss-chip-t{border:0;background:transparent;padding:4px 0;font:inherit;font-size:12px;color:inherit;cursor:pointer}
.sss-chip-x{border:0;background:transparent;width:18px;height:18px;border-radius:50%;padding:0;line-height:1;
  font-size:13px;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sss-chip-x:hover{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.sss-recent{display:flex;align-items:baseline;gap:8px;width:100%}
.sss-recent-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;text-align:left}
.sss-recent-d{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sss-foot{display:flex;gap:10px;align-items:center;padding:7px 14px;border-top:1px solid var(--dsw-alias-border-l1);
  color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.sss-foot .sss-flex{margin-left:auto}
.sss-btn{
  display:inline-flex;align-items:center;justify-content:center;height:28px;min-width:28px;padding:0 7px;
  border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:12px;line-height:1;cursor:pointer;
}
.sss-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}

`

    /* ------------------------------------------------------------------ *
     * 状态
     * ------------------------------------------------------------------ */

    const state = {
      open: false,
      query: '',
      scope: 'all',
      hits: [],
      total: 0,
      /** 真实命中总数（可能大于返回的 total，用于提示被截断） */
      matched: 0,
      took: 0,
      loading: false,
      building: false,
      progress: { done: 0, total: 0 },
      error: null,
      active: 0,
      /** 时间范围：all / today / week / month */
      since: 'all',
      /** 工作区过滤：归一化后的 cwd，空串=全部 */
      cwd: '',
      /** 维度 A：是否把子智能体的会话也纳入（默认不纳入） */
      subagent: false,
      recentSessions: [],
      workspaces: [],
      recentQueries: [],
      /** 自定义时间范围（YYYY-MM-DD） */
      from: '',
      to: '',
      /** 当前快捷键组合，如 mod+f */
      shortcut: 'mod+f',
      /** 正在录制快捷键 */
      capturing: false,
      /** 建索引结束时 +1，用来触发一次重搜 */
      refresh: 0,
      /** 哪些会话组被展开了（键是 sessionId）——只影响展示，不影响搜索 */
      expandedGroups: {},
    }

    const listeners = new Set()

    function set(patch) {
      Object.assign(state, patch)
      for (const fn of listeners) fn()
    }

    function subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }

    function useStore() {
      const [, force] = React.useReducer((n) => n + 1, 0)
      React.useEffect(() => subscribe(() => force()), [])
      return state
    }

    /* ------------------------------------------------------------------ *
     * 数据
     * ------------------------------------------------------------------ */

    function currentSessionId() {
      const node = document.querySelector('[data-conversation-session]')
      const value = node && node.getAttribute('data-conversation-session')
      return value || ''
    }

    const SHORTCUT_KEY = 'dsh-session-search:shortcut'

    /** 快捷键存成 `mod+f` 这种形式（mod = Ctrl 或 Cmd）。 */
    function readShortcut() {
      try {
        const value = localStorage.getItem(SHORTCUT_KEY) || ''
        if (/^(mod|alt|shift)(\+(mod|alt|shift))*\+[a-z0-9]$/.test(value)) return value
      } catch {
        /* 忽略 */
      }
      return 'mod+f'
    }

    function saveShortcut(combo) {
      try {
        localStorage.setItem(SHORTCUT_KEY, combo)
      } catch {
        /* 忽略 */
      }
      set({ shortcut: combo, capturing: false })
    }

    /** 把一次按键压成 `mod+shift+k` 这种描述；不认识的键返回空串。 */
    function comboOf(event) {
      const key = String(event.key || '').toLowerCase()
      if (!/^[a-z0-9]$/.test(key)) return ''
      const parts = []
      if (event.ctrlKey || event.metaKey) parts.push('mod')
      if (event.altKey) parts.push('alt')
      if (event.shiftKey) parts.push('shift')
      parts.push(key)
      return parts.join('+')
    }

    function shortcutLabel(combo) {
      return String(combo || '')
        .split('+')
        .map((part) => (part === 'mod' ? 'Ctrl' : part === 'alt' ? 'Alt' : part === 'shift' ? 'Shift' : part.toUpperCase()))
        .join('+')
    }

    /** 时间范围 → 起止时间戳（0 = 不限）。自定义范围按整天算。 */
    function rangeOf(key, from, to) {
      const now = Date.now()
      if (key === 'today') {
        const day = new Date()
        day.setHours(0, 0, 0, 0)
        return { since: day.getTime(), until: 0 }
      }
      if (key === 'week') return { since: now - 7 * 86400000, until: 0 }
      if (key === 'month') return { since: now - 30 * 86400000, until: 0 }
      if (key === 'custom') {
        const start = from ? new Date(from + 'T00:00:00').getTime() : 0
        const end = to ? new Date(to + 'T23:59:59.999').getTime() : 0
        return { since: Number.isFinite(start) ? start : 0, until: Number.isFinite(end) ? end : 0 }
      }
      return { since: 0, until: 0 }
    }

    /** 浮层挂在 body 上，原生控件要跟上宿主主题，否则下拉列表会是另一套配色。 */
    function syncColorScheme(node) {
      if (!node || !document.body) return
      node.style.colorScheme = document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
    }

    function readRecent() {
      try {
        const value = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
        return Array.isArray(value) ? value.slice(0, 8) : []
      } catch {
        return []
      }
    }

    function writeRecent(list) {
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(list))
      } catch {
        /* 存不了就算了 */
      }
      set({ recentQueries: list })
      return list
    }

    function clearRecent() {
      writeRecent([])
    }

    function forgetQuery(query) {
      writeRecent(readRecent().filter((item) => item !== query))
    }

    /** 记住这次搜的词，返回新的列表（最新的在最前）。 */
    function rememberQuery(query) {
      const value = String(query || '').trim()
      if (value.length < 2) return readRecent()
      const list = [value, ...readRecent().filter((item) => item !== value)].slice(0, 8)
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(list))
      } catch {
        /* 存不了就算了 */
      }
      return list
    }

    /**
     * 内容块固定为 user + reply（思考与其余注入都在索引侧的黑名单里），
     * `layers.subagent` 决定层级是「只看主会话」还是「主会话 + 子智能体」。
     */
    async function search(query, scope, filters, layers) {
      const params = new URLSearchParams({ q: query, limit: '500' })
      const wantSub = !!(layers && layers.subagent)
      params.set('scope', wantSub || scope === 'this' ? 'all' : 'main')
      params.set('blocks', 'user,reply')
      if (scope === 'title') {
        params.set('mode', 'title')
      } else if (scope === 'this') {
        const id = currentSessionId()
        if (id) params.set('sessionId', canonical(id))
      }
      const range = rangeOf(filters && filters.since, filters && filters.from, filters && filters.to)
      if (range.since) params.set('since', String(range.since))
      if (range.until) params.set('until', String(range.until))
      if (filters && filters.cwd) params.set('cwd', filters.cwd)
      const response = await fetch(`${API}/search?${params}`, { headers: { accept: 'application/json' } })
      return await response.json()
    }

    function serviceProbe(ctx) {
      return ['uiWorkspace', 'workspaces', 'sessions', 'slots']
        .map((name) => `${name}:${serviceOf(ctx, name) ? 1 : 0}`)
        .join(',')
    }

    function serviceOf(ctx, name) {
      if (!ctx || typeof ctx.get !== 'function') return null
      try {
        return ctx.get(name) || null
      } catch {
        return null
      }
    }

    /**
     * DSH 客户端认的会话 id 带 `session-` 前缀（工作区记录里就是
     * `session-2f8df822-...` 这种），索引里存的是裸 uuid。切会话必须用带前缀的。
     */
    function canonical(id) {
      const value = String(id || '')
      if (!value) return ''
      return value.startsWith('session-') ? value : 'session-' + value
    }

    /** 当前打开的会话 id：DSH 把它写在对话根节点的 data-conversation-session 上。 */
    function visibleSessionId() {
      const root = document.querySelector('[data-conversation-session]')
      return root ? root.getAttribute('data-conversation-session') : null
    }

    /** 会话属于哪个工作区。搜索结果是跨工作区的，只能按 cwd 认。 */
    function workspaceFor(ctx, cwd) {
      const workspaces = serviceOf(ctx, 'workspaces')
      const snapshot = workspaces && workspaces.list && workspaces.list.getSnapshot
        ? workspaces.list.getSnapshot()
        : null
      const items = snapshot && snapshot.items
      if (!contextPath(cwd) || !Array.isArray(items)) return null
      const want = contextPath(cwd)
      return items.find((item) => contextPath(item.path) === want) || null
    }

    function contextPath(value) {
      if (!value) return ''
      return String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    /** 当前工作区：快照里没有「选中项」，只能用正开着的会话反查。 */
    function currentWorkspaceId(ctx) {
      const workspaces = serviceOf(ctx, 'workspaces')
      const snapshot = workspaces && workspaces.list && workspaces.list.getSnapshot
        ? workspaces.list.getSnapshot()
        : null
      const items = snapshot && snapshot.items
      const shown = visibleSessionId()
      if (!Array.isArray(items) || !shown) return null
      const hit = items.find((item) => Array.isArray(item.sessionIds) && item.sessionIds.includes(shown))
      return hit ? hit.workspaceId : null
    }

    /**
     * 子智能体命中：**只跳到它的父会话**，并告诉用户是哪个子智能体。
     *
     * DSH 不允许从外部打开子会话——`openSession({ parentSessionId, childSessionId, mode })`
     * 调下去不报错，但只给一个只读壳（「此子智能体暂时只读 · 父会话当前不在线」）。
     * 与其把用户扔进一个像"新建会话"的空页面，不如老实跳到父会话，
     * 并把他要看的子智能体名字报出来，方便去顶部「N 个子智能体」菜单里点。
     */
    async function openSubagent(hit) {
      const parentId = canonical(hit.parent)
      const parentOpen = await navigateTo({ ...hit, sub: false, sessionId: parentId, seq: 0, type: 'title' })
      if (!parentOpen.ok) {
        reportDiag({ stage: 'sub-parent-failed', reason: parentOpen.reason, sessionId: hit.sessionId })
        return { ok: false, reason: `父会话打不开：${parentOpen.reason}` }
      }
      const parentReady = await waitForSession(parentId, 8000)
      reportDiag({ stage: 'sub-parent-jump', sessionId: hit.sessionId, parentReady })
      if (!parentReady) return { ok: false, reason: '父会话没能显示出来' }
      return { ok: true, parentOnly: true }
    }


    /**
     * 切到某条命中所在的会话。
     *
     * 跨工作区必须单独处理：uiWorkspace.openSession 走 sessions.retain，
     * 而客户端只认识已连接工作区的会话，跨区会抛 `sessions.retain: unknown session`。
     * 所以失败时先把它所在的工作区连上，再切一次。
     */
    async function navigateTo(hit) {
      const ctx = ctxRef.current
      if (!ctx) return { ok: false, reason: '插件上下文没就绪' }
      const ui = serviceOf(ctx, 'uiWorkspace')
      if (!ui || typeof ui.openSession !== 'function') {
        return { ok: false, reason: '找不到 uiWorkspace 服务' }
      }
      // 客户端认带前缀的 id，但不同版本可能只认裸 uuid，两种都试。
      // 子会话不从这里走——它的打开方式见 openSubagent（只跳父会话）。
      const targets = [...new Set([canonical(hit.sessionId), String(hit.sessionId)])].filter(Boolean)
      let first = ''
      for (const target of targets) {
        try {
          ui.openSession(target)
          reportDiag({ stage: 'open-ok', sessionId: hit.sessionId, viaAddress: typeof target !== 'string' })
          return { ok: true }
        } catch (error) {
          if (!first) first = error && error.message ? error.message : String(error)
        }
      }
      // 可能是客户端会话列表还没追平：拉一次列表再试
      const listService = serviceOf(ctx, 'sessions')
      const listStore = listService && listService.list
      if (listStore && typeof listStore.refresh === 'function') {
        try {
          await listStore.refresh()
        } catch {
          /* 拉不动就继续走后面的兜底 */
        }
        for (const target of targets) {
          try {
            ui.openSession(target)
            reportDiag({ stage: 'open-ok-after-refresh', sessionId: hit.sessionId })
            return { ok: true }
          } catch (error) {
            if (!first) first = error && error.message ? error.message : String(error)
          }
        }
      }

      const workspace = workspaceFor(ctx, hit.cwd)
      if (!workspace) {
        reportDiag({ stage: 'open-failed', reason: first, probe: serviceProbe(ctx), sessionId: hit.sessionId, cwd: hit.cwd })
        return { ok: false, reason: first }
      }
      if (workspace.workspaceId === currentWorkspaceId(ctx)) {
        reportDiag({ stage: 'open-failed', reason: first, probe: serviceProbe(ctx), sessionId: hit.sessionId, cwd: hit.cwd, sameWorkspace: true })
        return { ok: false, reason: first }
      }
      try {
        reportDiag({ stage: 'connect-workspace', workspaceId: workspace.workspaceId, sessionId: hit.sessionId })
        if (typeof ui.connectWorkspace === 'function') await ui.connectWorkspace(workspace.workspaceId)
      } catch (error) {
        return { ok: false, reason: `连接工作区失败：${error && error.message ? error.message : error}` }
      }
      for (const target of targets) {
        try {
          ui.openSession(target)
          reportDiag({ stage: 'open-ok-after-connect', sessionId: hit.sessionId })
          return { ok: true, switchedWorkspace: true }
        } catch (error) {
          if (!first) first = error && error.message ? error.message : String(error)
        }
      }
      reportDiag({
        stage: 'open-failed-after-connect',
        reason: first,
        sessionId: canonical(hit.sessionId),
        workspaceId: workspace.workspaceId,
      })
      return { ok: false, reason: first }
    }

    /**
     * 等对话区真的换成目标会话（切工作区会有几秒延迟）。
     * 子智能体按地址打开时，对话区可能显示**父会话**、子会话嵌在里面，
     * 所以允许一组可接受的 id。
     */
    function waitForSession(sessionId, timeoutMs, accepted) {
      return new Promise((resolve) => {
        const started = Date.now()
        const want = new Set([canonical(sessionId), ...(accepted || []).map(canonical)].filter(Boolean))
        const tick = () => {
          if (want.has(canonical(visibleSessionId()))) return resolve(true)
          if (Date.now() - started > timeoutMs) return resolve(false)
          window.setTimeout(tick, 120)
        }
        tick()
      })
    }

    /* ------------------------------------------------------------------ *
     * 切过去之后，把命中那句话滚到屏幕中间并高亮
     * ------------------------------------------------------------------ */

    const HIGHLIGHT = 'sss-hit'
    const HIGHLIGHT_ALL = 'sss-hit-all'
    const locateJobs = new Map()
    /** 定位收尾后"盯着目标别被挤走"的定时器，同一时刻只留一个 */
    let settleTimer = null

    function ensureHighlightStyle() {
      if (document.getElementById('sss-highlight-style')) return
      const style = document.createElement('style')
      style.id = 'sss-highlight-style'
      style.textContent =
        // 全部命中：淡黄；点中的那一处：实心琥珀 + 深色字，保证两种主题下都读得清
        `::highlight(${HIGHLIGHT_ALL}){background-color:rgba(255,196,0,.28)}` +
        `::highlight(${HIGHLIGHT}){background-color:rgba(255,152,0,.88);color:#1f1500}`
      document.head.appendChild(style)
    }

    /**
     * 提示条。
     *
     * 样式必须自己保证已注入——子智能体命中只跳父会话、不会走定位，
     * 定位那套 `ensureHighlightStyle()` 就不会执行；以前 toast 的样式写在那里，
     * 结果 div 是个无样式的行内元素，被塞到 `<body>` 末尾、视口外，等于看不见。
     */
    function toast(text) {
      ensureStyle()
      ensureToastStyle()
      const el = document.createElement('div')
      el.className = 'sss-toast'
      el.textContent = text
      document.body.appendChild(el)
      // 长提示（比如"子智能体打不开"）多给点时间读
      window.setTimeout(() => el.remove(), String(text).length > 22 ? 5000 : 2800)
    }

    const TOAST_STYLE_ID = 'sss-toast-style'

    function ensureToastStyle() {
      if (document.getElementById(TOAST_STYLE_ID)) return
      const style = document.createElement('style')
      style.id = TOAST_STYLE_ID
      style.textContent =
        '.sss-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483000;' +
        'max-width:min(560px,calc(100vw - 48px));text-align:center;' +
        'background:var(--dsw-alias-bg-overlay,#1c1c1e);color:var(--dsw-alias-label-primary,#f5f5f7);' +
        'border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));' +
        'padding:9px 15px;border-radius:10px;font-size:13px;line-height:1.55;' +
        'box-shadow:0 10px 30px rgba(0,0,0,.18)}'
      document.head.appendChild(style)
    }

    /** 去掉空白和 markdown 控制符，返回扁平串和每个字符在原文里的下标。 */
    function flatten(text) {
      const source = String(text || '')
      let out = ''
      const map = []
      for (let i = 0; i < source.length; i += 1) {
        const ch = source[i]
        if (/\s/.test(ch) || FLAT_DROP.has(ch)) continue
        out += ch
        map.push(i)
      }
      return { text: out, map }
    }

    /** 把渲染后的对话原文拼起来，再压成扁平串；同时记住每个文本节点的起点。 */
    function collectText(root) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
      const nodes = []
      const offsets = []
      let raw = ''
      let node
      while ((node = walker.nextNode())) {
        const text = node.nodeValue
        if (!text) continue
        nodes.push(node)
        offsets.push(raw.length)
        raw += text
      }
      const flat = flatten(raw)
      return { raw, nodes, offsets, flat: flat.text, map: flat.map }
    }

    /** 原文下标 → 它落在哪个文本节点、节点内第几个字。 */
    function nodeAt(haystack, rawIndex) {
      const { offsets, nodes } = haystack
      if (!nodes.length || rawIndex < 0) return null
      let lo = 0
      let hi = offsets.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (offsets[mid] <= rawIndex) lo = mid
        else hi = mid - 1
      }
      const node = nodes[lo]
      return { node, offset: Math.min(rawIndex - offsets[lo], node.nodeValue.length) }
    }

    function rangeAt(haystack, start, end) {
      if (start < 0 || end <= start) return null
      const from = nodeAt(haystack, haystack.map[start])
      const to = nodeAt(haystack, haystack.map[end - 1])
      if (!from || !to) return null
      const range = document.createRange()
      try {
        range.setStart(from.node, from.offset)
        range.setEnd(to.node, Math.min(to.offset + 1, to.node.nodeValue.length))
      } catch {
        return null
      }
      return range
    }

    /**
     * 命中类型 → 这段文字该出现在哪种对话节点里。
     * `data-chat-flow-kind` 是 DSH 每条对话流节点上的 kind 标记（user / assistant-step / …）。
     * 有了它，「用户说了某句话、助手又复述一遍」这种二义就不会再跳错地方。
     */
    const KIND_FOR_TYPE = {
      user: ['user'],
      assistant: ['assistant-step', 'assistant'],
      tool: ['tool-call'],
    }

    /**
     * 模糊匹配的最低分（score = 2 + Dice × 8，所以 5 ≈ Dice 0.375）。
     * 实测噪声样本是 2.49（Dice 0.06），靠这个阈值挡掉"撞了个字就认成命中"。
     */
    const MIN_FUZZY = 5

    /** 两段扁平串的相似度（Dice 系数 / bigram 重合率），用于处理渲染造成的字符差异。 */
    function dice(a, b) {
      if (!a || !b) return 0
      const grams = (s) => {
        const map = new Map()
        for (let i = 0; i < s.length - 1; i += 1) {
          const g = s.slice(i, i + 2)
          map.set(g, (map.get(g) || 0) + 1)
        }
        return map
      }
      const A = grams(a)
      const B = grams(b)
      let hit = 0
      let total = 0
      for (const [g, n] of A) {
        total += n
        const other = B.get(g)
        if (other) hit += Math.min(n, other)
      }
      for (const n of B.values()) total += n
      return total === 0 ? 0 : (2 * hit) / total
    }

    /**
     * 在一个文本块里找命中的那句话，返回扁平串下标。
     *
     * 先试精确窗口（由长到短，能对上最可信，score = 窗口长度）；
     * 都对不上再按 query 出现的位置逐处算相似度，挑最像的那处。
     * 相似度得分封在 11 以下，所以永远排在精确匹配之后，但足够把
     * 「1327 那条」和别处的同款关键词区分开——这正是之前跳错的原因。
     */
    function matchIn(haystack, job) {
      if (!haystack || !haystack.flat) return null
      const query = flatten(job.query || '').text
      const anchor = flatten(job.anchor || '').text
      if (!query) return null

      if (anchor) {
        const at = anchor.indexOf(query)
        if (at >= 0) {
          for (const radius of [80, 60, 40, 26, 16, 10]) {
            const from = Math.max(0, at - radius)
            const to = Math.min(anchor.length, at + query.length + radius)
            const windowText = anchor.slice(from, to)
            if (windowText.length < query.length + 4) continue
            const found = haystack.flat.indexOf(windowText)
            if (found >= 0) {
              const start = found + (at - from)
              return { start, end: start + query.length, score: windowText.length, exact: true }
            }
          }
        }
      }

      let at = haystack.flat.indexOf(query)
      if (at < 0) return null
      if (!anchor) {
        return { start: at, end: at + query.length, score: 1, exact: false }
      }

      const rel = Math.max(0, anchor.indexOf(query))
      let best = null
      let guard = 0
      while (at >= 0 && guard < 500) {
        guard += 1
        const from = Math.max(0, at - rel)
        const windowText = haystack.flat.slice(from, from + anchor.length)
        const score = 2 + dice(anchor, windowText) * 8
        if (!best || score > best.score) best = { start: at, end: at + query.length, score, exact: false }
        at = haystack.flat.indexOf(query, at + query.length)
      }
      // 相似度太低的基本是噪声（实测 2.49 ≈ Dice 0.06，纯属撞字），宁可判为没找到
      if (!best || best.score < MIN_FUZZY) return null
      return best
    }

    /**
     * 某个 seq 属于「第几轮」。直接读宿主投影 `turnOutline`：
     * `{ turns: [{ turn, seq, prompt, response }] }`，`seq` 是该轮的 turn/start。
     * 这是 whole-log 投影，没加载的历史轮次也在里面。
     */
    const TURN_KEYS = ['turnOutline', 'session.turnOutline', 'turn-outline', '@deepseek-ai/dsh-session-turn-outline']
    let lastTurnProbe = null

    function turnOf(binding, seq) {
      lastTurnProbe = { keys: [] }
      try {
        const projections = binding && binding.session ? binding.session.projections : null
        if (!projections || typeof projections.faceOf !== 'function') {
          lastTurnProbe.keys.push('no-projections-face')
          return null
        }
        for (const key of TURN_KEYS) {
          let snap = null
          try {
            const face = projections.faceOf(key)
            snap = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : null
          } catch {
            snap = null
          }
          const turns = Array.isArray(snap)
            ? snap
            : snap && Array.isArray(snap.turns)
              ? snap.turns
              : null
          lastTurnProbe.keys.push(`${key}:${turns ? turns.length : snap ? 'no-turns' : 'empty'}`)
          if (!turns || !turns.length) continue
          let pick = null
          for (const item of turns) {
            const start = Number(item && item.seq)
            if (!Number.isFinite(start)) continue
            if (start <= seq && (!pick || start > pick.seq)) pick = { turn: item.turn, seq: start, key }
          }
          if (pick) return pick
        }
        return null
      } catch (error) {
        lastTurnProbe.keys.push(`error:${error && error.message ? error.message : String(error)}`)
        return null
      }
    }

    /** 取命中处前后一小段原文，用于「页面上是折叠的」这类提示里回显搜到的内容。 */
    function shortSnippet(job) {
      const anchor = String(job.anchor || '')
      const query = String(job.query || '')
      const at = query ? anchor.indexOf(query) : -1
      if (at < 0) return anchor.slice(0, 48) || query
      const from = Math.max(0, at - 18)
      const to = Math.min(anchor.length, at + query.length + 24)
      return `${from > 0 ? '…' : ''}${anchor.slice(from, to)}${to < anchor.length ? '…' : ''}`
    }

    /**
     * 在整屏里定位。优先级：
     *   1. 用 seq → turn 把范围收到「命中所在的那一轮」（DOM 上是 `data-chat-turn`）；
     *   2. 轮内逐条消息比 anchor，取匹配窗口最长的一条；
     *   3. **绝不跳到别的消息上**：轮内没匹配上就落在这一轮的第一个节点并如实说明，
     *      全局有多处二义时宁可放弃。
     *
     * 之前跳错就是因为兜底退化成「所有消息里第一个包含关键词的」。
     */
    function locateIn(scrollport, job, turn) {
      const all = Array.from(scrollport.querySelectorAll('[data-chat-flow-kind]'))
      if (!all.length) return { state: 'empty' }

      let pool = all
      if (turn != null) {
        pool = all.filter((el) => Number(el.getAttribute('data-chat-turn')) === Number(turn.turn))
        if (!pool.length) return { state: 'turn-missing', turn: turn.turn }
      }

      const wantKind = KIND_FOR_TYPE[job.type] || []
      let best = null
      let candidates = 0
      for (const item of pool) {
        const kind = item.getAttribute('data-chat-flow-kind') || ''
        const haystack = collectText(item)
        if (!haystack.flat) continue
        const found = matchIn(haystack, job)
        if (!found) continue
        candidates += 1
        const kindOk = wantKind.length === 0 || wantKind.includes(kind)
        const score = found.score * (kindOk ? 100 : 1)
        if (!best || score > best.score) best = { haystack, found, kind, score, item }
      }

      if (!best) {
        // 轮在 DOM 里，但这一段文本不存在 → 折叠了，交给上层尝试展开
        if (turn != null) return { state: 'turn-text-missing', element: pool[0], turn: turn.turn }
        return { state: 'not-found' }
      }

      const range = rangeAt(best.haystack, best.found.start, best.found.end)
      if (!range) return { state: 'not-found' }

      return {
        state: 'ok',
        range,
        element: best.item,
        kind: best.kind,
        window: best.found.score,
        exact: best.found.exact,
        inTurn: turn != null,
        candidates,
      }
    }

    /**
     * 点开**单条消息内部**的折叠开关。思考块（reasoning）就在回复同一条消息里，
     * 但默认收起——不展开的话虽然能匹配到文本，Range 的盒子尺寸却是 0，高亮看不见。
     */
    function expandInItem(item) {
      let clicked = 0
      try {
        const toggles = item.querySelectorAll('[aria-expanded="false"], details:not([open]) > summary')
        for (const toggle of toggles) {
          if (clicked >= 4) break
          try {
            toggle.click()
            clicked += 1
          } catch {
            /* 点不动就跳过 */
          }
        }
      } catch {
        /* 展开失败按没展开处理 */
      }
      return clicked
    }

    /**
     * 展开 DSH 的「过程区」折叠块。
     *
     * DSH 的 `useSearchableHidden` 是这样实现的：
     *   - 折叠时给节点设 `hidden="until-found"`；
     *   - `addEventListener('beforematch')` → `reveal()` → `setOpen(true)`。
     *
     * 关键：`beforematch` 只有浏览器**自己**在页内查找/锚点跳转命中时才派发。
     * 合成事件不可靠（实测没让内容真正展开），所以第一选择是
     * **让浏览器自己去"查找"这段文字**——`hidden="until-found"` 本就是为这个设计的，
     * 这条路径是可信事件，DSH 的 reveal 一定会被调用。
     *
     * @param {Element} item - 命中所在的消息节点。
     * @param {boolean} hard - 第二遍仍没展开时直接摘掉 hidden 属性兜底。
     * @param {string} needle - 用来触发浏览器查找的文字（取命中的 anchor）。
     * @returns {{touched: number, found: boolean}}
     */
    function revealHiddenContent(item, hard, needle) {
      const HIDDEN_SELECTOR = '[hidden="until-found"], [data-turn-process-hidden="true"]'

      // 1) 走浏览器原生查找：唯一能可靠触发 hidden="until-found" 展开的路径。
      //    先用长 anchor（大概率唯一），不行再退回关键词。
      let found = false
      try {
        const needles = (Array.isArray(needle) ? needle : [needle])
          .map((item) => String(item || '').replace(/\s+/g, ' ').trim())
          .filter((item) => item.length >= 2)
        for (const text of needles) {
          if (typeof window.find !== 'function') break
          if (window.find(text, false, false, true, false, false, false) === true) {
            found = true
            break
          }
        }
        const selection = window.getSelection && window.getSelection()
        if (selection) selection.removeAllRanges()
      } catch {
        found = false
      }

      const nodes = []
      try {
        // 自己 + 祖先：DSH 把 hidden 挂在被折叠的那个节点上
        if (item.matches && item.matches(HIDDEN_SELECTOR)) nodes.push(item)
        if (item.closest) {
          const ancestor = item.closest(HIDDEN_SELECTOR)
          if (ancestor && !nodes.includes(ancestor)) nodes.push(ancestor)
        }
        // 后代：命中的文字可能在一个更内层的折叠块里
        for (const node of item.querySelectorAll(HIDDEN_SELECTOR)) {
          if (!nodes.includes(node)) nodes.push(node)
        }
      } catch {
        /* 收集失败就按没有处理 */
      }

      let touched = 0
      for (const node of nodes) {
        if (touched >= 8) break
        try {
          // 2) 补一刀合成事件（某些结构下也会被采纳）
          node.dispatchEvent(new Event('beforematch'))
        } catch {
          /* 忽略 */
        }
        try {
          node.scrollIntoView({ block: 'center' })
        } catch {
          /* 忽略 */
        }
        if (hard) {
          try {
            node.removeAttribute('hidden')
          } catch {
            /* 忽略 */
          }
        }
        touched += 1
      }
      return { touched, found }
    }

    /** 命中所在节点是否被 DSH 的「过程区」折叠包着（`hidden="until-found"`）。 */
    function isCollapsedTarget(item) {
      try {
        return !!(item && item.closest && item.closest('[hidden="until-found"], [data-turn-process-hidden="true"]'))
      } catch {
        return false
      }
    }

    /**
     * 命中处的文本是否**真能看见**。
     *
     * 两道判断，缺一不可：
     *   1. `caretPositionFromPoint` 落在命中文本里——折叠/被遮挡的内容拿不到 caret；
     *   2. 退化的 `elementFromPoint`，且**只认文字自己的元素或其后代**
     *      （以前用 `hit.contains(host)`，折叠内容露出祖先元素就会被误判成"可见"）。
     */
    function isRangeVisible(scrollport, range) {
      try {
        const box = scrollport.getBoundingClientRect()
        const rect = range.getBoundingClientRect()
        if (!rect || (!rect.width && !rect.height)) return false
        if (rect.bottom < box.top + 2 || rect.top > box.bottom - 2) return false
        if (rect.right < box.left + 2 || rect.left > box.right - 2) return false
        const cx = Math.min(Math.max(rect.left + rect.width / 2, box.left + 2), box.right - 2)
        const cy = Math.min(Math.max(rect.top + rect.height / 2, box.top + 2), box.bottom - 2)

        const caret = typeof document.caretPositionFromPoint === 'function' ? document.caretPositionFromPoint(cx, cy) : null
        if (caret && caret.offsetNode && caret.offsetNode.nodeType === 3) {
          const probe = document.createRange()
          try {
            probe.setStart(caret.offsetNode, Math.min(caret.offset, caret.offsetNode.nodeValue.length))
            probe.collapse(true)
            return (
              range.compareBoundaryPoints(Range.START_TO_START, probe) <= 0 &&
              range.compareBoundaryPoints(Range.END_TO_END, probe) >= 0
            )
          } catch {
            /* 落到下面的 elementFromPoint */
          }
        }

        const hit = document.elementFromPoint(cx, cy)
        if (!hit) return false
        const host = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
        if (!host) return false
        // 只认文字自己的元素或其后代；`hit.contains(host)` 会放过"露出祖先"的折叠内容
        return hit === host || host.contains(hit)
      } catch {
        return false
      }
    }

    /**
     * 尝试把某一轮里折叠着的区域点开。
     *
     * 只点语义上就是「折叠开关」的东西：`[aria-expanded="false"]` 和
     * `details:not([open]) > summary`——它们只会展开，不会误触别的动作。
     * 最多点 4 个，点完由调用方等几帧重新匹配。
     */
    function expandInTurn(item, turn) {
      let clicked = 0
      try {
        const root = item.closest('[data-conversation-scroll]') || document
        const items = Array.from(root.querySelectorAll('[data-chat-flow-kind]')).filter(
          (el) => Number(el.getAttribute('data-chat-turn')) === Number(turn),
        )
        const seen = new Set()
        for (const el of items) {
          const toggles = el.querySelectorAll('[aria-expanded="false"], details:not([open]) > summary')
          for (const toggle of toggles) {
            if (clicked >= 4) break
            if (seen.has(toggle)) continue
            seen.add(toggle)
            try {
              toggle.click()
              clicked += 1
            } catch {
              /* 点不动就跳过 */
            }
          }
          if (clicked >= 4) break
        }
      } catch {
        /* 展开失败按没展开处理 */
      }
      return clicked
    }

    /**
     * 画高亮：整屏所有命中都涂淡黄，点中的那一处涂实心琥珀。
     * 这样即使同一句话在页面上出现多次，也能一眼看清「我点的是哪个、其余在哪」。
     * 返回本页命中总数。
     */
    function paint(scrollport, query, activeRange) {
      if (!window.CSS || !CSS.highlights || typeof Highlight !== 'function') return 0
      const ranges = []
      try {
        const haystack = collectText(scrollport)
        const needle = flatten(query || '').text
        if (needle) {
          let at = haystack.flat.indexOf(needle)
          let guard = 0
          while (at >= 0 && guard < 400) {
            guard += 1
            const range = rangeAt(haystack, at, at + needle.length)
            if (range) ranges.push(range)
            at = haystack.flat.indexOf(needle, at + needle.length)
          }
        }
      } catch {
        /* 高亮失败不影响定位本身 */
      }

      let all = null
      if (ranges.length) {
        try {
          all = new Highlight(...ranges)
          CSS.highlights.set(HIGHLIGHT_ALL, all)
        } catch {
          all = null
        }
      }
      let active = null
      try {
        active = new Highlight(activeRange)
        CSS.highlights.set(HIGHLIGHT, active)
      } catch {
        active = null
      }
      window.setTimeout(() => {
        if (all && CSS.highlights.get(HIGHLIGHT_ALL) === all) CSS.highlights.delete(HIGHLIGHT_ALL)
        if (active && CSS.highlights.get(HIGHLIGHT) === active) CSS.highlights.delete(HIGHLIGHT)
      }, 8000)
      return ranges.length
    }

    /**
     * 标题命中时只把会话正文露出来：滚到最新一条，不做文本定位。
     * 正文可能还在渲染，所以隔几帧再补一次。
     */
    function revealBody() {
      let tries = 0
      const timer = window.setInterval(() => {
        tries += 1
        const scrollport = document.querySelector('[data-conversation-scroll]')
        if (scrollport) {
          const atBottom = scrollport.scrollTop + scrollport.clientHeight >= scrollport.scrollHeight - 8
          if (!atBottom) scrollport.scrollTop = scrollport.scrollHeight
          if (tries >= 2) {
            window.clearInterval(timer)
            toast('已打开该会话')
          }
        }
        if (tries > 8) window.clearInterval(timer)
      }, 250)
    }

    /**
     * 打开某个会话并定位到一句话。
     *
     * 旧实现靠「每 0.7 秒把滚动条归零、赌分页触发加载」，长会话里要么等 28 秒放弃，
     * 要么在目标还没加载时先匹配到别处的同款文本。现在改成：
     *   1. 用宿主 API `ISession.loadThrough(seq)` 把目标事件确定地加载进来；
     *   2. 加载完成后逐条消息匹配（locateIn），不再全屏取第一个；
     *   3. 滚动后复核位置，防止被「自动跟随尾部」抢回去。
     * loadThrough 用不了时才退回老办法。
     */
    function startLocate(job) {
      ensureHighlightStyle()
      const prev = locateJobs.get(job.sessionId)
      if (prev) window.clearInterval(prev)
      // 新的一次定位要接管：停掉上一轮"盯着别被挤走"的定时器，别互相打架
      if (settleTimer) {
        window.clearInterval(settleTimer)
        settleTimer = null
      }

      const sessionKey = canonical(job.sessionId)
      // 子智能体按地址打开时，对话区可能显示父会话——两者都视为"到地方了"
      const acceptedShown = new Set([sessionKey])
      if (job.parent) acceptedShown.add(canonical(job.parent))
      const hasSeq = Number(job.seq) > 0
      const startedAt = Date.now()

      // bind（找 sessions 绑定）→ loading（等 loadThrough）→ search（逐条匹配）
      let phase = hasSeq ? 'bind' : 'search'
      let bindTries = 0
      let ticks = 0
      let finished = false
      let loadOk = false
      let binding = null
      let turn = null
      let expandTried = false
      let revealStage = 0
      let lastHeight = 0
      let sameHeight = 0
      let nudged = false

      const finish = (stage, message) => {
        if (finished) return
        finished = true
        window.clearInterval(timer)
        locateJobs.delete(job.sessionId)
        reportDiag({ stage, sessionId: job.sessionId, seq: job.seq || 0, ms: Date.now() - startedAt })
        if (message) toast(message)
      }

      /** 绑定会话 → 补投影算出「第几轮」→ 用宿主 API 把目标事件确定地加载进来。 */
      const prepare = () => {
        bindTries += 1
        const ctx = ctxRef.current
        const sessions = ctx ? serviceOf(ctx, 'sessions') : null
        let current = null
        try {
          current = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionKey) : null
        } catch {
          current = null
        }
        const session = current && current.session
        if (!session || typeof session.loadThrough !== 'function') {
          // 刚切会话时绑定还没就绪，给它几轮机会；一直拿不到就退回老办法
          if (bindTries >= 12) {
            phase = 'search'
            loadOk = false
            reportDiag({ stage: 'locate-through-unavailable', sessionId: job.sessionId, seq: job.seq })
          }
          return
        }
        binding = current
        phase = 'loading'
        const race = (promise, ms) =>
          Promise.race([
            Promise.resolve(promise).then(
              () => 'ok',
              () => 'fail',
            ),
            new Promise((resolve) => window.setTimeout(() => resolve('timeout'), ms)),
          ])
        ;(async () => {
          // 投影里带着 whole-log 的轮次表；拿不到就只能退回全屏文本匹配
          try {
            if (sessions && typeof sessions.refreshProjections === 'function') {
              await race(sessions.refreshProjections(sessionKey), 4000)
            }
          } catch {
            /* 没有投影就按无 turn 处理 */
          }
          if (finished) return
          turn = turnOf(binding, job.seq)
          reportDiag({
            stage: 'locate-projection',
            sessionId: job.sessionId,
            seq: job.seq,
            probe: lastTurnProbe,
            turn: turn ? turn.turn : null,
            turnKey: turn ? turn.key : null,
          })
          let result = 'skipped'
          try {
            result = await race(session.loadThrough(job.seq), 15000)
          } catch {
            result = 'fail'
          }
          if (finished) return
          loadOk = result === 'ok'
          phase = 'search'
          reportDiag({
            stage: loadOk ? 'locate-through-ok' : 'locate-through-failed',
            result,
            sessionId: job.sessionId,
            seq: job.seq,
            turn: turn ? turn.turn : null,
          })
        })()
      }

      /**
       * 定位过程的时间线尾巴：谁在滚、滚了多少、什么时候。
       *
       * 只用于诊断。装一个 scroll 监听 + MutationObserver，
       * 把我们自己写 scrollTop 的次数记成 `self`，剩下的就是"外面"滚的。
       * 收尾后 8 秒把整条时间线打成一条 locate-trace 写到 diag.log。
       */
      const traceRef = {
        events: [],
        startedAt: Date.now(),
        pendingSelf: 0,
        mutations: 0,
        range: null,
        lastSelfAt: 0,
        lastTop: null,
        // 用户自己滚走了就别再把他拽回来
        userScrolled: false,
      }

      const setScroll = (scrollport, value) => {
        traceRef.pendingSelf += 1
        traceRef.lastSelfAt = Date.now()
        traceRef.events.push({ dt: Date.now() - traceRef.startedAt, top: Math.round(value), self: 1 })
        scrollport.scrollTop = Math.max(0, value)
      }

      /** 把 range 滚到视口中间；返回它是否已经在视野里。 */
      const placeInView = (scrollport, range) => {
        const rect = range.getBoundingClientRect()
        const box = scrollport.getBoundingClientRect()
        if (!rect || (!rect.height && !rect.width)) return false
        if (rect.top >= box.top - 2 && rect.bottom <= box.bottom + 2) return true
        const delta = rect.top + rect.height / 2 - (box.top + box.height / 2)
        setScroll(scrollport, scrollport.scrollTop + delta)
        return false
      }

      /**
       * 把命中滚到视口中间，并在随后几秒内**持续盯住**它。
       *
       * 两个坑，都是实测踩出来的：
       *   1. 展开「过程区」会撑开布局，位置立刻失效；
       *   2. React 重渲染会**换掉文字节点**，旧 Range 变成孤儿（rect 变 0），
       *      此时既量不到位置、高亮也贴在已经不存在的节点上。
       *
       * 所以这里不是"滚一次就完"，而是：每 140ms 检查一次，
       * 发现 Range 失效就重新定位并重涂色；发现偏离中线就纠正；
       * 连续 8 次（约 1.1 秒）不用动手才算稳下来，最长跟 8.4 秒。
       * 单次纠正幅度限制在半屏以内，避免一次把页面甩出视野。
       */
      /**
       * 定位落地后的"跟着虚拟列表走"的校准循环。
       *
       * 根因（有实测证据）：DSH 的对话列表是 TanStack Virtual 虚拟滚动——
       * 消息先按**估算高度**占位，滚到附近才真正渲染，再用 ResizeObserver
       * 把真实高度回写。回写时上方块变高，目标元素的绝对位置就整体下移，
       * 而这一版配置没有做 scrollTop 补偿。实测采样：
       *
       *   h   86832 → 88063   (+1231  上方从估算高度变成真实高度)
       *   rT    323 →  1555   (+1232  目标跟着下移同样的量)
       *   top  2987 →  2987   (       没有任何滚动)
       *
       * 所以在虚拟列表"量完"之前，任何一次定位都可能被后续测量结果推翻。
       * 这里做的是：盯着 `scrollHeight` 是否还在变——
       *   - 还在变（有新测量回写）→ 立刻把目标重新拉回中央；
       *   - 连续 6 次（约 0.85 秒）不再变化且目标居中 → 收工；
       *   - 最长盯 9 秒，覆盖懒加载与图片/代码块延迟测量的尾巴。
       *
       * 唯一会主动放弃的情况：用户自己动了滚轮/鼠标/键盘——那不是 bug，
       * 是用户想去别处，跟他抢没有意义。
       */
      const reveal = (scrollport, initialRange) => {
        let range = initialRange
        traceRef.range = range
        placeInView(scrollport, range)
        if (settleTimer) window.clearInterval(settleTimer)

        let attempts = 0
        let corrected = 0
        let repainted = 0
        let lastHeight = scrollport.scrollHeight
        // 必须盯满整个窗口，**不能因为"看起来稳定了"就提前收工**——
        // 实测那次测量回写发生在第 3.6 秒，任何"稳定 0.5~1 秒就停"的判据都等不到它。
        const WATCH_MS = 12000
        const MAX_ATTEMPTS = Math.ceil(WATCH_MS / 140)

        // 用户真的动手了（滚轮/拖拽/触摸/按键）才算放弃，不看 scrollTop 的差值——
        // 虚拟列表的测量回写本身可能伴随 scroll 事件，那是别人的动作。
        const onUserInput = () => {
          traceRef.userScrolled = true
        }
        const inputEvents = ['wheel', 'pointerdown', 'touchstart', 'keydown']
        for (const name of inputEvents) {
          scrollport.addEventListener(name, onUserInput, { passive: true, once: true })
        }

        const stop = () => {
          window.clearInterval(timer)
          settleTimer = null
          for (const name of inputEvents) {
            try {
              scrollport.removeEventListener(name, onUserInput)
            } catch {
              /* 忽略 */
            }
          }
        }
        const done = () => {
          stop()
          if (corrected > 0 || repainted > 0) {
            reportDiag({
              stage: 'locate-recenter',
              sessionId: job.sessionId,
              seq: job.seq || 0,
              corrected,
              repainted,
              attempts,
            })
          }
        }

        const timer = window.setInterval(() => {
          attempts += 1
          try {
            if (traceRef.userScrolled) return done()

            let rect = range.getBoundingClientRect()
            // Range 失效（DOM 被重建）：重新定位一次，连高亮一起重涂
            if (!rect.width && !rect.height) {
              const again = locateIn(scrollport, job, turn)
              if (again.state === 'ok') {
                range = again.range
                traceRef.range = range
                rect = range.getBoundingClientRect()
                paint(scrollport, job.query, range)
                repainted += 1
              }
            }
            if (!rect.width && !rect.height) {
              if (attempts >= MAX_ATTEMPTS) return done()
              return
            }

            // 虚拟列表又回写了新高度：目标位置已经不可信，重新对齐
            const height = scrollport.scrollHeight
            const measured = height !== lastHeight
            lastHeight = height

            const box = scrollport.getBoundingClientRect()
            const offset = rect.top + rect.height / 2 - (box.top + box.height / 2)
            const visible = rect.top >= box.top + 8 && rect.bottom <= box.bottom - 8

            if (measured || !visible || Math.abs(offset) > 24) {
              // 半屏封顶：量到离谱的值时宁可多纠几次，也别一次甩飞
              const limit = Math.max(box.height / 2, 1)
              const delta = Math.max(Math.min(offset, limit), -limit)
              if (Math.abs(delta) >= 1) {
                traceRef.events.push({
                  dt: Date.now() - traceRef.startedAt,
                  tick: attempts,
                  action: 'fix',
                  offset: Math.round(offset),
                  delta: Math.round(delta),
                  rectTop: Math.round(rect.top),
                  boxTop: Math.round(box.top),
                  scrollH: Math.round(height),
                  measured,
                })
                setScroll(scrollport, scrollport.scrollTop + delta)
                corrected += 1
              }
            }

            // 只有"用户接手"或"窗口到期"才退出，稳定不下来不算理由
            if (attempts >= MAX_ATTEMPTS) return done()
          } catch {
            done()
          }
        }, 140)
        settleTimer = timer
      }

      const tick = () => {
        if (finished) return
        ticks += 1
        if (ticks > 240) return finish('locate-timeout', '定位超时，先切到该会话再手动翻一下')

        const scrollport = document.querySelector('[data-conversation-scroll]')
        const shown = canonical(currentSessionId())
        // 子智能体按地址打开时，对话区可能显示父会话，两者都接受
        if (!scrollport || (shown && !acceptedShown.has(shown))) {
          if (ticks > 90) finish('session-not-shown', '已切换到该会话（内容还在加载）')
          return
        }
        if (phase === 'bind') {
          prepare()
          return
        }
        if (phase === 'loading') return

        const found = locateIn(scrollport, job, turn)

        if (found.state === 'ok') {
          // DSH 的「过程区」用 hidden="until-found" 折叠：文本在 DOM 里、能匹配到，
          // 但不渲染。按属性直接判定最可靠，也避免拿它的占位盒子去滚屏。
          const collapsedTarget = isCollapsedTarget(found.element)
          if (collapsedTarget && revealStage < 2) {
            revealStage += 1
            const revealed = revealHiddenContent(found.element, revealStage >= 2, [job.anchor, job.query])
            const toggles = expandInItem(found.element)
            reportDiag({
              stage: 'locate-reveal',
              sessionId: job.sessionId,
              seq: job.seq || 0,
              block: job.block || '',
              round: revealStage,
              collapsed: true,
              hidden: revealed.touched,
              find: revealed.found,
              toggles,
            })
            // 展开会重建 DOM：本轮不涂色，下一轮重新定位后再高亮
            if (revealed.touched + toggles > 0 || revealed.found) return
          }
          finished = true
          window.clearInterval(timer)
          locateJobs.delete(job.sessionId)
          placeInView(scrollport, found.range)
          reveal(scrollport, found.range)
          const count = paint(scrollport, job.query, found.range)
          // 收尾只看「是否仍处于折叠状态」——几何命中测试在这类结构上会误判，
          // 实测出现过 beforematch 已展开、DOM 属性已消失，elementFromPoint 却仍说不可见。
          const stillCollapsed = isCollapsedTarget(found.element)
          const rect = found.range.getBoundingClientRect()
          const box = scrollport.getBoundingClientRect()
          reportDiag({
            stage: 'locate-ok',
            sessionId: job.sessionId,
            seq: job.seq || 0,
            kind: found.kind,
            block: job.block || '',
            window: found.window,
            exact: found.exact,
            candidates: found.candidates,
            marks: count,
            sessionHits: job.sessionHits || 0,
            sessionOccurrences: job.sessionOccurrences || 0,
            stillCollapsed,
            rectH: Math.round(rect.height || 0),
            inView: rect.top >= box.top - 2 && rect.bottom <= box.bottom + 2,
            revealStage,
            turn: turn ? turn.turn : null,
            inTurn: found.inTurn,
            ms: Date.now() - startedAt,
          })
          if (stillCollapsed) toast('已定位到这条命中，但它所在的「过程区」没能自动展开，点一下那一行的箭头即可看到')
          else if (job.sessionOccurrences > 1) {
            // 报「本会话」而不是「本页」：DOM 里的数量会随按需加载变化，
            // 同一个词点两次数字都不一样，纯属误导。会话级总数来自这次搜索的结果，稳定。
            const perMessage = job.sessionHits > 1 ? `（${job.sessionHits} 条消息）` : ''
            toast(`已定位到这一处 · 本会话共 ${job.sessionOccurrences} 处「${job.query}」${perMessage}，已全部高亮`)
          } else toast('已定位到命中的那句话')

          // ---- 诊断（默认关闭，需要时再打开）----
          // 打开方式：控制台执行
          //   localStorage['dsh-session-search:trace'] = '1'
          // 然后复现一次，12 秒后会在 diag.log 里落一条 locate-trace：
          // 目标相对视口位置(rT)、内容总高(h)、滚动位置(top) 的逐帧采样。
          if (TRACE_ENABLED) {
            const observer =
              typeof MutationObserver === 'function'
                ? new MutationObserver(() => {
                    traceRef.mutations += 1
                  })
                : null
            if (observer) {
              observer.observe(scrollport, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['hidden', 'style', 'class'],
              })
            }
            const samples = []
            const sampler = window.setInterval(() => {
              try {
                const live = traceRef.range || found.range
                const r = live.getBoundingClientRect()
                const box = scrollport.getBoundingClientRect()
                samples.push({
                  dt: Date.now() - traceRef.startedAt,
                  rT: Math.round(r.top - box.top),
                  h: Math.round(scrollport.scrollHeight),
                  top: Math.round(scrollport.scrollTop),
                })
              } catch {
                /* 采样失败就算了 */
              }
            }, 400)
            window.setTimeout(() => {
              try {
                window.clearInterval(sampler)
                if (observer) observer.disconnect()
              } catch {
                /* 忽略 */
              }
              reportDiag({
                stage: 'locate-trace',
                sessionId: job.sessionId,
                seq: job.seq || 0,
                scrollHeight: Math.round(scrollport.scrollHeight),
                boxH: Math.round(scrollport.getBoundingClientRect().height),
                mutations: traceRef.mutations,
                scrollEvents: traceRef.events.filter((item) => item.top !== undefined).length,
                events: traceRef.events.slice(0, 30),
                samples,
              })
            }, 12000)
          }
          return
        }
        if (found.state === 'turn-missing') {
          if (ticks > 90) finish('turn-not-loaded', '这一轮还没加载出来，稍等一下再点一次')
          return
        }
        if (found.state === 'turn-text-missing') {
          // 先试着把这一轮里折叠的区域点开，点开了再重新匹配
          if (!expandTried && ticks >= 3) {
            expandTried = true
            const toggles = expandInTurn(found.element, found.turn)
            reportDiag({ stage: 'locate-expand', sessionId: job.sessionId, turn: found.turn, toggles })
            if (toggles > 0) return
          }
          if (ticks < 16) return
          // 展开也救不回来：停在这一轮，并把搜到的原文回显出来
          const rect = found.element.getBoundingClientRect()
          const box = scrollport.getBoundingClientRect()
          scrollport.scrollTop = Math.max(0, scrollport.scrollTop + rect.top - box.top - box.height / 2 + rect.height / 2)
          finish(
            'locate-turn-only',
            `已定位到第 ${found.turn} 轮；这段文字在页面上没有渲染出来（在折叠/过程区，展开该轮试试）· 原文：${shortSnippet(job)}`,
          )
          return
        }
        if (found.state === 'empty') return

        // 宿主加载不可用时的兜底：滚到顶部触发分页加载
        if (!loadOk) {
          if (scrollport.scrollHeight === lastHeight) sameHeight += 1
          else sameHeight = 0
          lastHeight = scrollport.scrollHeight
          scrollport.scrollTop = 0
          if (!nudged && ticks >= 10) {
            nudged = true
            toast('正在加载更早的消息…')
          }
          if (sameHeight >= 12 || ticks > 200) finish('locate-timeout', '这条消息还没加载出来，往上翻几屏再点一次')
          return
        }
        // 已经确定加载到位却还匹配不上：是渲染差异，别再空转
        if (ticks > 45) finish('locate-mismatch', '这条消息已加载，但正文没匹配上（可能在折叠块里）')
      }

      // 定时器里任何一次异常都不该让定位线程空转
      const timer = window.setInterval(() => {
        try {
          tick()
        } catch (error) {
          if (!finished) finish('locate-error', `定位出错：${error && error.message ? error.message : error}`)
        }
      }, 200)

      locateJobs.set(job.sessionId, timer)
    }

    const ctxRef = React.createRef()

    /* ------------------------------------------------------------------ *
     * 图标
     * ------------------------------------------------------------------ */

    function Icon(props) {
      const size = props.size || 15
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        props.name === 'search'
          ? [h('circle', { key: 'c', cx: 7, cy: 7, r: 4.3 }), h('path', { key: 'l', d: 'M10.2 10.2 14 14' })]
          : null,
      )
    }

    /* ------------------------------------------------------------------ *
     * 高亮
     * ------------------------------------------------------------------ */

    /**
     * 模型族：同一家的模型共用一个色相。
     * 可用的语义色只有五六种，十几个模型必然撞色，按族分配比按模型名更稳定。
     */
    function modelFamily(model) {
      const value = String(model || '').toLowerCase()
      if (!value) return ''
      if (value.includes('deepseek')) return 'deepseek'
      if (value.includes('minimax')) return 'minimax'
      if (value.includes('spark')) return 'spark'
      if (value.includes('gpt') || value.includes('openai') || value.includes('o1-') || value.includes('o3-')) return 'openai'
      if (value.includes('doubao')) return 'doubao'
      return 'other'
    }

    /** 助手标签上显示的模型名：`deepseek-v4.1-flash` → `v4.1-flash`。 */
    function modelLabel(model) {
      const value = String(model || '').trim()
      if (!value) return TYPE_LABEL.assistant
      const short = value.replace(/^deepseek[-_]?/i, '')
      return short || value
    }

    /** 把片段里**所有**命中都涂上，而不是只涂第一处（一条消息常有 SJ01、SJ02 两处）。 */
    function highlight(text, query) {
      if (!query) return [text]
      const lower = text.toLowerCase()
      const needle = query.toLowerCase()
      if (lower.indexOf(needle) < 0) return [text]
      const parts = []
      let from = 0
      let at = lower.indexOf(needle)
      let key = 0
      while (at >= 0) {
        if (at > from) parts.push(text.slice(from, at))
        parts.push(h('mark', { key: `m${key}` }, text.slice(at, at + query.length)))
        key += 1
        from = at + query.length
        at = lower.indexOf(needle, from)
      }
      if (from < text.length) parts.push(text.slice(from))
      return parts
    }

    function timeLabel(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    const TYPE_LABEL = { user: '用户', assistant: '助手', title: '标题' }

    /** 工作区名：取 cwd 最后一段目录名。 */
    function wsLabel(cwd) {
      if (!cwd) return ''
      const parts = String(cwd).split(/[\\/]/).filter(Boolean)
      return parts.length ? parts[parts.length - 1] : String(cwd)
    }

    /* ------------------------------------------------------------------ *
     * 浮窗
     * ------------------------------------------------------------------ */

    function Panel() {
      const s = useStore()
      const inputRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const [local, setLocal] = React.useState('')

      React.useEffect(() => {
        if (inputRef.current) inputRef.current.focus()
      }, [])

      // 浮层挂在 body 上：主题切亮/切暗时，原生控件（下拉、日期）也要跟着换配色
      React.useEffect(() => {
        if (!s.open) return
        const node = panelRef.current
        syncColorScheme(node)
        if (!document.body || typeof MutationObserver !== 'function') return
        const observer = new MutationObserver(() => syncColorScheme(node))
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class'] })
        return () => observer.disconnect()
      }, [s.open])

      // 打开时拉一次「最近会话」和工作区列表，空白页与过滤器都用得到
      React.useEffect(() => {
        if (!s.open) return
        let cancelled = false
        ;(async () => {
          try {
            const status = await (await fetch(`${API}/status`)).json()
            const workspaces = await (await fetch(`${API}/workspaces`)).json()
            if (cancelled) return
            set({
              recentSessions: (status && status.recent) || [],
              workspaces: (workspaces && workspaces.items) || [],
            })
          } catch {
            /* 拉不到就先空着 */
          }
        })()
        return () => {
          cancelled = true
        }
      }, [s.open])

      React.useEffect(() => {
        if (s.open) set({ recentQueries: readRecent(), shortcut: readShortcut() })
      }, [s.open])

      // 防抖搜索
      React.useEffect(() => {
        if (!s.open) return
        const query = local.trim()
        if (!query) {
          set({ hits: [], total: 0, matched: 0, took: 0, active: 0, error: null })
          return
        }
        let cancelled = false
        const timer = setTimeout(async () => {
          set({ loading: true, error: null })
          try {
            const data = await search(
              query,
              s.scope,
              {
                since: s.since,
                from: s.from,
                to: s.to,
                cwd: s.cwd,
              },
              { subagent: s.subagent },
            )
            if (cancelled) return
            if (data.building) {
              set({
                loading: false,
                building: true,
                progress: { done: data.done || 0, total: data.total || 0 },
                hits: [],
                total: 0,
              })
              return
            }
            if (!data.ok) throw new Error(data.error || COPY.failed)
            set({
              loading: false,
              building: false,
              hits: data.hits || [],
              total: data.total || 0,
              matched: data.matched || data.total || 0,
              took: data.took || 0,
              active: 0,
              expandedGroups: {},
              recentQueries: data.hits && data.hits.length ? rememberQuery(query) : readRecent(),
            })
          } catch (error) {
            if (!cancelled) set({ loading: false, error: error.message || COPY.failed })
          }
        }, DEBOUNCE_MS)
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [local, s.open, s.scope, s.refresh, s.since, s.from, s.to, s.cwd, s.subagent])

      // 建索引期间轮询进度
      React.useEffect(() => {
        if (!s.open || !s.building) return
        const timer = setInterval(async () => {
          try {
            const data = await (await fetch(`${API}/status`)).json()
            const finished = s.building && !data.building
            set({
              building: !!data.building,
              progress: { done: data.done || 0, total: data.total || 0 },
              ...(finished ? { refresh: s.refresh + 1 } : {}),
            })
          } catch {
            /* 忽略 */
          }
        }, 800)
        return () => clearInterval(timer)
      }, [s.open, s.building, local])

      const groups = React.useMemo(() => {
        const map = new Map()
        s.hits.forEach((hit, index) => {
          const key = hit.sessionId
          if (!map.has(key)) {
            map.set(key, {
              id: key,
              title: hit.title || '未命名会话',
              parentTitle: hit.parentTitle || '',
              sub: !!hit.sub,
              cwd: hit.cwd,
              items: [],
            })
          }
          map.get(key).items.push({ ...hit, index })
        })
        return [...map.values()]
      }, [s.hits])

      const openHit = async (hit) => {
        if (!hit) return
        set({ open: false })

        // 这个会话在这次搜索里到底有多少命中：条数 + 处数。
        // 用它来报数，而不是数 DOM 里画了几处——DOM 是按需加载的，数出来每次都不同。
        const rows = s.hits.filter((row) => row.sessionId === hit.sessionId)
        const stats = {
          sessionHits: rows.length,
          sessionOccurrences: rows.reduce((sum, row) => sum + (Number(row.occurrences) || 1), 0),
        }

        // 已经站在这个会话里（典型：在子智能体里用「本会话」搜它自己）：
        // 不用切会话，直接定位、高亮、展开。
        const here = canonical(currentSessionId())
        if (here && here === canonical(hit.sessionId)) {
          reportDiag({ stage: 'already-there', sessionId: hit.sessionId, sub: !!hit.sub })
          if (hit.type === 'title') {
            revealBody()
            return
          }
          startLocate({
            sessionId: hit.sessionId,
            seq: hit.seq,
            type: hit.type,
            block: hit.block || '',
            anchor: hit.anchor || hit.snippet || '',
            query: local.trim(),
            ...stats,
          })
          return
        }

        const result = hit.sub && hit.parent ? await openSubagent(hit) : await navigateTo(hit)
        if (result.parentOnly) {
          // 把子智能体的名字报出来，用户才知道去顶部菜单里点哪一个
          const subName = hit.title || '子智能体'
          reportDiag({ stage: 'sub-parent-only', sessionId: hit.sessionId, name: subName })
          toast(`这条命中在子智能体「${subName}」里，已跳到父会话；用它顶部「N 个子智能体」菜单打开这个子智能体`)
          return
        }
        if (!result.ok) {
          console.warn('[dsh-search-plus] 切换会话失败：', result.reason)
          toast(`没能切到那条会话：${result.reason}`)
          return
        }
        const waitMs = result.switchedWorkspace ? 5000 : 1600
        const ready = await waitForSession(hit.sessionId, waitMs, hit.sub && hit.parent ? [hit.parent] : [])
        if (!ready) {
          reportDiag({ stage: 'no-switch', sessionId: hit.sessionId, shown: visibleSessionId() })
          toast('会话没打开，先在左侧切到它所在的工作区再试')
          return
        }
        reportDiag({ stage: 'switched', sessionId: hit.sessionId, sub: !!hit.sub, block: hit.block || '' })
        if (hit.type === 'title') {
          // 标题命中没有对应的消息位置：打开会话、停在正文即可，不再做文本定位。
          revealBody()
          return
        }
        startLocate({
          sessionId: hit.sessionId,
          parent: hit.sub ? hit.parent || '' : '',
          seq: hit.seq,
          type: hit.type,
          block: hit.block || '',
          anchor: hit.anchor || hit.snippet || '',
          query: local.trim(),
          ...stats,
        })
      }

      /** 没输入关键词时的空白页：最近搜过的词 + 最近打开的会话。 */
      const Blank = () =>
        h(
          'div',
          { className: 'sss-blank' },
          s.recentQueries.length
            ? h(
                'div',
                { className: 'sss-sec' },
                h(
                  'div',
                  { className: 'sss-sec-h' },
                  COPY.recent,
                  h('span', { className: 'sss-flex' }),
                  h(
                    'button',
                    { type: 'button', className: 'sss-link', onClick: () => clearRecent() },
                    COPY.clear,
                  ),
                ),
                h(
                  'div',
                  { className: 'sss-chips' },
                  s.recentQueries.map((item) =>
                    h(
                      'span',
                      { key: item, className: 'sss-chip' },
                      h(
                        'button',
                        { type: 'button', className: 'sss-chip-t', onClick: () => setLocal(item) },
                        item,
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sss-chip-x',
                          'aria-label': `删除 ${item}`,
                          onClick: () => forgetQuery(item),
                        },
                        '×',
                      ),
                    ),
                  ),
                ),
              )
            : null,
          s.recentSessions.length
            ? h(
                'div',
                { className: 'sss-sec' },
                h('div', { className: 'sss-sec-h' }, COPY.recentSessions),
                s.recentSessions.map((row) =>
                  h(
                    'button',
                    {
                      key: row.sessionId,
                      type: 'button',
                      className: 'sss-row sss-recent',
                      onClick: () =>
                        openHit({
                          sessionId: row.sessionId,
                          title: row.title || '未命名会话',
                          cwd: row.cwd,
                          type: 'title',
                          seq: 0,
                          anchor: '',
                          rel: -1,
                          time: row.time,
                        }),
                    },
                    h('span', { className: 'sss-recent-t' }, row.title || '未命名会话'),
                    row.cwd ? h('span', { className: 'sss-ws', title: row.cwd }, wsLabel(row.cwd)) : null,
                    h('span', { className: 'sss-recent-d' }, timeLabel(row.time)),
                  ),
                ),
              )
            : null,
          s.recentQueries.length || s.recentSessions.length
            ? null
            : h('div', { className: 'sss-empty' }, '试试搜一句台词、一个文件名、一个报错'),
        )

      // 界面上真正露出来的行（受「每组 6 条 + 展开」影响），键盘导航只在这上面走
      const visibleHits = groups.flatMap((group) =>
        s.expandedGroups[group.id] ? group.items : group.items.slice(0, GROUP_PAGE_SIZE),
      )

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          set({ open: false })
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!visibleHits.length) return
          const at = visibleHits.findIndex((item) => item.index === s.active)
          const step = event.key === 'ArrowDown' ? 1 : -1
          const next = at < 0 ? visibleHits[0] : visibleHits[Math.min(Math.max(at + step, 0), visibleHits.length - 1)]
          if (next) set({ active: next.index })
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          openHit(s.hits[s.active])
        }
      }

      const progressText = s.progress.total
        ? `${COPY.building} ${s.progress.done}/${s.progress.total}`
        : COPY.building

      return ReactDOM.createPortal(
        h(
          'div',
          {
            className: 'sss-overlay',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) set({ open: false })
            },
          },
          h(
            'div',
            { className: 'sss-panel', role: 'dialog', 'aria-label': COPY.title, onKeyDown, ref: panelRef },
            h(
              'div',
              { className: 'sss-head' },
              h('span', { className: 'sss-glyph' }, h(Icon, { name: 'search', size: 18 })),
              h('input', {
                ref: inputRef,
                className: 'sss-input',
                value: local,
                placeholder: COPY.placeholder,
                spellCheck: false,
                onChange: (event) => setLocal(event.target.value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'sss-kbd',
                  title: COPY.shortcutTip,
                  'data-capturing': s.capturing ? 'true' : 'false',
                  onClick: () => set({ capturing: !s.capturing }),
                },
                s.capturing ? COPY.pressKey : shortcutLabel(s.shortcut),
              ),
            ),
            h(
              'div',
              { className: 'sss-meta' },
              h(
                'span',
                { className: 'sss-scope' },
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': s.scope === 'all',
                    onClick: () => set({ scope: 'all' }),
                  },
                  COPY.all,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': s.scope === 'this',
                    onClick: () => set({ scope: 'this' }),
                  },
                  COPY.this,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': s.scope === 'title',
                    onClick: () => set({ scope: 'title' }),
                  },
                  COPY.titleOnly,
                ),
              ),
              h(
                'span',
                { className: 'sss-flex' },
                s.building
                  ? progressText
                  : s.loading
                    ? '搜索中…'
                    : s.total
                      ? s.matched > s.total
                        ? `${s.total} / 共 ${s.matched} 条 · ${s.took}ms`
                        : `${s.total} 条 · ${s.took}ms`
                      : '',
              ),
            ),
            h(
              'div',
              { className: 'sss-filters' },
              h(
                'select',
                {
                  className: 'sss-select',
                  value: s.since,
                  'aria-label': '时间范围',
                  onChange: (event) => set({ since: event.target.value }),
                },
                TIME_PRESETS.map((preset) =>
                  h('option', { key: preset.key, value: preset.key }, COPY[preset.label]),
                ),
              ),
              s.since === 'custom'
                ? h(
                    'span',
                    { className: 'sss-dates' },
                    h('input', {
                      type: 'date',
                      value: s.from,
                      'aria-label': '起始日期',
                      onChange: (event) => set({ from: event.target.value }),
                    }),
                    COPY.to,
                    h('input', {
                      type: 'date',
                      value: s.to,
                      'aria-label': '结束日期',
                      onChange: (event) => set({ to: event.target.value }),
                    }),
                  )
                : null,
              h(
                'select',
                {
                  className: 'sss-select',
                  value: s.cwd,
                  'aria-label': '工作区',
                  onChange: (event) => set({ cwd: event.target.value }),
                },
                h('option', { key: '', value: '' }, COPY.allWorkspace),
                s.workspaces.map((item) =>
                  h(
                    'option',
                    { key: item.cwd, value: contextPath(item.cwd) },
                    `${wsLabel(item.cwd)}（${item.count}）`,
                  ),
                ),
              ),
              // 两个维度独立开关：层级（子智能体）× 内容块（思考）
              h(
                'button',
                {
                  type: 'button',
                  className: 'sss-toggle',
                  'aria-pressed': s.subagent,
                  title: '把子智能体的会话也纳入搜索（默认只搜主对话）',
                  onClick: () => set({ subagent: !s.subagent }),
                },
                h('span', { className: 'sss-dot' }),
                COPY.subagent,
              ),
            ),
            h(
              'div',
              { className: 'sss-scroll' },
              s.error
                ? h('div', { className: 'sss-empty' }, `${COPY.failed}：${s.error}`)
                : groups.length === 0
                  ? local.trim()
                    ? h('div', { className: 'sss-empty' }, COPY.empty)
                    : Blank()
                  : groups.map((group) =>
                      h(
                        React.Fragment,
                        { key: group.id },
                        h(
                          'div',
                          { className: 'sss-group' },
                          h(
                            'b',
                            {
                              title: group.sub && group.parentTitle
                                ? `父会话：${group.parentTitle} / 子智能体：${group.title}`
                                : group.title || '未命名会话',
                            },
                            group.sub && group.parentTitle
                              ? h(
                                  React.Fragment,
                                  null,
                                  h('span', { className: 'sss-parent' }, group.parentTitle),
                                  h('span', { className: 'sss-sep' }, ' / '),
                                  group.title || '子智能体',
                                )
                              : group.title || '未命名会话',
                          ),
                          group.cwd
                            ? h('span', { className: 'sss-ws', title: group.cwd }, wsLabel(group.cwd))
                            : null,
                          h('span', { className: 'sss-count' }, `${group.items.length} 条`),
                        ),
                        h('div', { className: 'sss-items' }, (s.expandedGroups[group.id] ? group.items : group.items.slice(0, GROUP_PAGE_SIZE)).map((hit) =>
                          h(
                            'button',
                            {
                              key: `${hit.sessionId}:${hit.seq}:${hit.offset}:${hit.index}`,
                              type: 'button',
                              className: 'sss-row',
                              'data-active': hit.index === s.active,
                              onMouseEnter: () => set({ active: hit.index }),
                              onClick: () => openHit(hit),
                            },
                            h(
                              'div',
                              { className: 'sss-line' },
                              h(
                                'span',
                                {
                                  className: 'sss-tag',
                                  'data-kind': hit.type,
                                  title:
                                    hit.type === 'assistant' && hit.model
                                      ? `由 ${hit.model} 回答`
                                      : TYPE_LABEL[hit.type] || hit.type,
                                },
                                TYPE_LABEL[hit.type] || hit.type,
                              ),
                              h(
                                'span',
                                { className: 'sss-hit-title', title: hit.title || '未命名会话' },
                                hit.title || '未命名会话',
                              ),
                              h('span', null, timeLabel(hit.time)),
                              hit.seq ? h('span', null, `第 ${hit.seq} 条消息`) : null,
                              hit.occurrences > 1
                                ? h(
                                    'span',
                                    { className: 'sss-kind', title: `这条消息里有 ${hit.occurrences} 处命中` },
                                    `×${hit.occurrences}`,
                                  )
                                : null,
                              hit.sub
                                ? h(
                                    'span',
                                    {
                                      className: 'sss-kind is-sub',
                                      title: hit.parentTitle ? `来自子智能体 · 父会话：${hit.parentTitle}` : '来自子智能体',
                                    },
                                    '子智能体',
                                  )
                                : null,
                            ),
                            h('div', { className: 'sss-snippet' }, highlight(hit.snippet || '', local.trim())),
                          ),
                        )),
                        group.items.length > GROUP_PAGE_SIZE
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'sss-more',
                                onClick: () =>
                                  set({
                                    expandedGroups: {
                                      ...s.expandedGroups,
                                      [group.id]: !s.expandedGroups[group.id],
                                    },
                                  }),
                              },
                              s.expandedGroups[group.id]
                                ? COPY.collapse
                                : `${COPY.more} ${group.items.length - GROUP_PAGE_SIZE} 条`,
                            )
                          : null,
                      ),
                    ),
            ),
            h(
              'div',
              { className: 'sss-foot' },
              h('span', null, COPY.hint),
              h(
                'span',
                { className: 'sss-flex' },
                s.scope === 'this' ? COPY.this : s.scope === 'title' ? COPY.titleOnly : COPY.all,
              ),
            ),
          ),
        ),
        document.body,
      )
    }

    /* ------------------------------------------------------------------ *
     * 头部按钮 + 快捷键
     * ------------------------------------------------------------------ */

    function SearchWidget() {
      const s = useStore()
      return h(
        React.Fragment,
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'sss-btn',
            title: COPY.button,
            'aria-label': COPY.button,
            onClick: () => set({ open: !s.open }),
          },
          h(Icon, { name: 'search', size: 15 }),
        ),
        s.open ? h(Panel, null) : null,
      )
    }

    function inEditor(target) {
      if (!target || !target.closest) return false
      // 只让代码编辑器保留 Ctrl+F；对话输入框里按 Ctrl+F 仍然要打开浮窗
      return !!target.closest('.cm-editor,.cm-content,.monaco-editor,[data-dsh-editor]')
    }

    function onKeyDown(event) {
      // 录制模式：这一下按键就是新快捷键，不再触发打开/关闭
      if (state.capturing) {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') {
          set({ capturing: false })
          return
        }
        const combo = comboOf(event)
        if (combo) saveShortcut(combo)
        return
      }
      if (comboOf(event) === state.shortcut && !inEditor(event.target)) {
        event.preventDefault()
        event.stopPropagation()
        set({ open: !state.open })
        return
      }
      if (event.key === 'Escape' && state.open) {
        event.preventDefault()
        event.stopPropagation()
        set({ open: false })
      }
    }

    function ensureStyle() {
      if (typeof document === 'undefined') return
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS_TEXT
      document.head.appendChild(style)
    }

    function apply(ctx) {
      ctxRef.current = ctx
      ensureStyle()
      // 全局快捷键监听：插件卸载时要能摘掉，别留下野监听
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => {
          if (typeof document === 'undefined') return () => {}
          document.addEventListener('keydown', onKeyDown, true)
          return () => document.removeEventListener('keydown', onKeyDown, true)
        }, 'dsh-search-plus: shortcut')
      } else if (typeof document !== 'undefined') {
        document.addEventListener('keydown', onKeyDown, true)
      }
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register({ name: SLOT, id: SLOT_ID, order: 32, label: () => COPY.button }, SearchWidget),
      )
    }

    return { inject: ['slots'], apply }
  },
})
