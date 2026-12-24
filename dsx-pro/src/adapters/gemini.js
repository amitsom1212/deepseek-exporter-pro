/**
 * Gemini（gemini.google.com）站点适配器
 *
 * 职责：把 gemini.google.com 的 DOM 翻译成统一的 Turn 模型，
 * 并提供批量导出所需的「会话列表枚举 / 打开指定会话」能力。
 *
 * @file src/adapters/gemini.js
 */

import { gm, parseSessionId, currentSessionId } from './gemini.selectors.js';
import {
  findFirst, findAllFirstMatch, waitUntilOrNull, waitUntilStable,
  isVisible, isOwnUI, matchesAny
} from './shared/selectors.js';
import { domToMarkdown } from '../core/domToMarkdown.js';
import { createTurn, createImage, ROLE, SLOTS } from '../core/model.js';

const CONTROL_NODE_SELECTOR = 'button, svg, style, script, noscript, [aria-hidden="true"], mat-icon, elicitations-group, .elicitations-group, [data-test-id="elicitations"]';

function stripElicitations(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/<ElicitationsGroup\b[^>]*>[\s\S]*?<\/ElicitationsGroup>/gi, '')
    .replace(/<ElicitationsGroup\b[^>]*\/>/gi, '')
    .replace(/<Elicitation\b[^>]*\/>/gi, '')
    .trim();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 判断一条消息节点是用户还是 AI */
export function detectRoles(messages) {
  return messages.map((msg, i) => {
    const tag = (msg.tagName || '').toLowerCase();
    if (tag === 'user-query' || msg.matches?.('.user-query-container, [data-test-id="user-query"]')) {
      return ROLE.USER;
    }
    if (tag === 'model-response' || msg.matches?.('.model-response-container, [data-test-id="model-response"]')) {
      return ROLE.ASSISTANT;
    }
    if (msg.querySelector?.('user-query, .query-text')) return ROLE.USER;
    if (msg.querySelector?.('model-response, message-content')) return ROLE.ASSISTANT;
    return i % 2 === 0 ? ROLE.USER : ROLE.ASSISTANT;
  });
}

function stripControls(container) {
  try {
    const clone = container.cloneNode(true);
    clone.querySelectorAll(CONTROL_NODE_SELECTOR).forEach(el => el.remove());
    return clone;
  } catch (e) {
    return container;
  }
}

/** 收集内容根里的图片（排除 Google 头像与小图标） */
function collectImages(rootEl, slot) {
  if (!rootEl) return [];
  const out = [];
  rootEl.querySelectorAll('img').forEach(img => {
    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (!src) return;
    if (matchesAny(gm.imageUrlExcludePatterns, src)) return;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w && h && w < 24 && h < 24) return;
    out.push(createImage({
      src,
      alt: img.getAttribute('alt') || '',
      basename: '',
      slot,
      el: img
    }));
  });
  return out;
}

/** 提取思考块：若处于折叠且未渲染状态，先尝试点击展开 */
async function pickThinkingRoot(msgContainer) {
  const think = findFirst(gm.thinkContent, msgContainer);
  if (!think) return null;

  let body = findFirst(gm.thinkBody, think) || think;
  if ((body.textContent || '').trim().length > 0) {
    // 即使已有内容，若包含标题按钮且没有独立 body，也要去掉按钮节点
    return body === think ? stripThinkingHeader(think) : body;
  }

  // 折叠状态下尝试点开一次
  const toggle = findFirst(gm.thinkToggle, msgContainer) || think;
  const expanded = toggle.getAttribute?.('aria-expanded');
  if (expanded !== 'true') {
    try {
      toggle.click();
      await sleep(260);
    } catch (e) { /* 忽略 */ }
  }

  body = findFirst(gm.thinkBody, think) || think;
  if ((body.textContent || '').trim().length === 0) return null;
  return body === think ? stripThinkingHeader(think) : body;
}

function stripThinkingHeader(thinkEl) {
  try {
    const clone = thinkEl.cloneNode(true);
    clone.querySelectorAll('mat-expansion-panel-header, .thoughts-header, button, mat-icon, svg').forEach(el => el.remove());
    return clone;
  } catch (e) {
    return thinkEl;
  }
}

/** 提取 AI 回答正文（必须排除思考块内部节点） */
function pickAnswerRoot(msgContainer) {
  const think = findFirst(gm.thinkContent, msgContainer);
  const candidates = findAllFirstMatch(gm.answerBody, msgContainer);
  for (const cand of candidates) {
    if (think && think.contains(cand)) continue;
    return cand;
  }
  if (think) {
    try {
      const clone = stripControls(msgContainer);
      clone.querySelectorAll('model-thoughts, [data-test-id="thoughts-container"], .thoughts-wrapper, .thought-process').forEach(el => el.remove());
      return clone;
    } catch (e) { /* 忽略 */ }
  }
  return msgContainer;
}

/** 向上滚动加载长对话历史 */
async function loadAllMessages() {
  const scroller = findFirst(gm.scrollArea, document);
  let lastCount = findAllFirstMatch(gm.messageContainer, document).length;
  if (scroller && scroller.scrollHeight > scroller.clientHeight + 40) {
    let stable = 0;
    for (let i = 0; i < 20; i++) {
      if (scroller.scrollTop <= 2) break;
      scroller.scrollTop = 0;
      await sleep(300);
      const count = findAllFirstMatch(gm.messageContainer, document).length;
      if (count === lastCount) {
        stable++;
        if (stable >= 2) break;
      } else {
        stable = 0;
        lastCount = count;
      }
    }
  }
  return findAllFirstMatch(gm.messageContainer, document);
}

/** 会话标题 */
export function getTitle() {
  const raw = (document.title || '')
    .replace(/\s*[-|·]\s*(?:Google\s+)?Gemini.*$/i, '')
    .replace(/^(?:Google\s+)?Gemini\s*[-|·]\s*/i, '')
    .trim();
  if (raw && !/^(?:google\s+)?gemini$/i.test(raw)) return raw;

  const activeTitle = document.querySelector(
    'conversations-list [aria-current="page"], conversations-list .selected .conversation-title, [data-test-id="conversation-title"]'
  );
  if (activeTitle) {
    const t = (activeTitle.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 60);
  }

  const firstUser = findFirst(gm.userQuery, document) || findFirst(gm.messageContainer, document);
  if (firstUser) {
    const t = (firstUser.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 40);
  }
  return 'Gemini 对话';
}

function rowSessionId(row, idx) {
  const href = row.getAttribute('href') || row.querySelector('a[href]')?.getAttribute('href') || '';
  const fromHref = parseSessionId(href);
  if (fromHref) return { id: fromHref, href };

  const attrId = row.getAttribute('data-conversation-id') || row.getAttribute('data-id') || '';
  if (attrId) return { id: attrId, href: '' };

  const titleKey = (row.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return { id: `gm-row-${idx}-${titleKey}`, href: '' };
}

function findSessionRow(ref) {
  const rows = findAllFirstMatch(gm.sessionRow, document);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const info = rowSessionId(row, i);
    if (ref.id && info.id === ref.id) return row;
    if (ref.href && info.href && info.href === ref.href) return row;
  }
  // 标题回退匹配
  if (ref.title) {
    for (const row of rows) {
      const t = (row.textContent || '').replace(/\s+/g, ' ').trim();
      if (t && t.startsWith(ref.title.slice(0, 30))) return row;
    }
  }
  return null;
}

function fingerprint() {
  const msgs = findAllFirstMatch(gm.messageContainer, document);
  const first = msgs[0];
  const last = msgs[msgs.length - 1];
  return [
    msgs.length,
    first ? (first.textContent || '').replace(/\s+/g, '').slice(0, 40) : '',
    last ? (last.textContent || '').replace(/\s+/g, '').slice(0, 40) : ''
  ].join('|');
}

function findScrollableAncestor(el) {
  let cur = el;
  for (let i = 0; cur && i < 12; i++, cur = cur.parentElement) {
    if (cur === document.body) break;
    const st = window.getComputedStyle(cur);
    if (/(auto|scroll|overlay)/.test(st.overflowY) && cur.scrollHeight > cur.clientHeight + 20) return cur;
  }
  return null;
}

function pickComposerInput() {
  let best = null;
  let bestArea = 0;
  document.querySelectorAll('textarea, [contenteditable="true"], rich-textarea').forEach(el => {
    if (isOwnUI(el) || !isVisible(el)) return;
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    if (area > bestArea) {
      bestArea = area;
      best = el;
    }
  });
  return best;
}

function climbToComposerRoot(el) {
  let cur = el.parentElement;
  for (let i = 0; cur && i < 8; i++, cur = cur.parentElement) {
    if (cur === document.body || cur === document.documentElement) break;
    const r = cur.getBoundingClientRect();
    if (cur.querySelector('button, [role="button"]') && r.width > 300 && r.bottom > window.innerHeight * 0.45) {
      return cur;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*                            适配器对象                                */
/* ------------------------------------------------------------------ */

export const geminiAdapter = {
  id: 'gemini',
  label: 'Gemini',
  siteLabel: 'gemini.google.com',

  match(loc = location) {
    return /^gemini\.google\.com$/i.test(loc.hostname || '');
  },

  async ready() {
    await waitUntilOrNull(
      () => findFirst(gm.messageContainer, document),
      { timeout: 15000, interval: 200, label: '等待 Gemini 消息渲染' }
    );
  },

  isGenerating() {
    const stop = findFirst(gm.stopButton, document);
    return !!(stop && isVisible(stop));
  },

  getTitle,
  getSessionId: currentSessionId,

  /** 把整段对话抽成 Turn[] */
  async collectTurns({ onProgress } = {}) {
    await this.ready();
    const messages = await loadAllMessages();
    if (messages.length === 0) return [];
    const roles = detectRoles(messages);
    const turns = [];

    for (let i = 0; i < messages.length; i++) {
      const el = messages[i];
      const role = roles[i];
      if (onProgress && i % 5 === 0) onProgress(i + 1, messages.length);

      const turn = createTurn({ index: i, role, id: `gm-${i}` });

      if (role === ROLE.USER) {
        const textRoot = findFirst(gm.userText, el) || el;
        const clone = stripControls(textRoot);
        turn.question = domToMarkdown(clone, { imagePlaceholder: () => '' });
        turn.images = collectImages(el, SLOTS.QUESTION);
      } else {
        const thinkRoot = await pickThinkingRoot(el);
        if (thinkRoot) {
          turn.thinking = domToMarkdown(thinkRoot, { imagePlaceholder: () => '' });
        }
        const answerRoot = pickAnswerRoot(el);
        if (answerRoot) {
          const clone = answerRoot === el ? stripControls(el) : answerRoot;
          turn.answer = stripElicitations(domToMarkdown(clone, { imagePlaceholder: () => '' }));
        }
        const thinkEl = findFirst(gm.thinkContent, el);
        turn.images = collectImages(answerRoot || el, SLOTS.ANSWER).filter(
          img => !(thinkEl && img.el && thinkEl.contains(img.el))
        );
        if (thinkRoot) {
          turn.images = turn.images.concat(
            collectImages(thinkRoot, SLOTS.THINKING).filter(
              img => !turn.images.some(x => x.src === img.src)
            )
          );
        }
      }

      if (!turn.question && !turn.thinking && !turn.answer && turn.images.length === 0) continue;
      turns.push(turn);
    }
    return turns;
  },

  /** 枚举侧边栏会话列表 */
  async listSessions({ onProgress } = {}) {
    const found = new Map();
    const curId = currentSessionId();

    const harvest = () => {
      const rows = findAllFirstMatch(gm.sessionRow, document);
      rows.forEach((row, idx) => {
        const { id, href } = rowSessionId(row, idx);
        if (!id || found.has(id)) return;
        const title = (row.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (!title) return;
        const absHref = href
          ? (href.startsWith('http') ? href : `${location.origin}${href.startsWith('/') ? '' : '/'}${href}`)
          : '';
        found.set(id, {
          id,
          title,
          href: absHref,
          active: (!!curId && id === curId)
            || row.getAttribute('aria-current') === 'page'
            || /selected|active/i.test(String(row.className || ''))
        });
      });
    };

    harvest();

    const listRoot = findFirst(gm.sessionList, document) || document.body;
    const scroller = findScrollableAncestor(listRoot) || listRoot;
    let last = found.size;
    let stable = 0;
    for (let i = 0; i < 40; i++) {
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 20) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      await sleep(220);
      harvest();
      if (found.size === last) {
        stable++;
        if (stable >= 3) break;
      } else {
        stable = 0;
        last = found.size;
      }
      if (onProgress) onProgress(found.size);
    }

    if (curId && !found.has(curId)) {
      found.set(curId, {
        id: curId,
        title: `${getTitle()}（当前）`,
        href: location.href,
        active: true
      });
    }

    return Array.from(found.values());
  },

  /** 打开指定会话 */
  async openSession(ref) {
    const before = fingerprint();
    const target = ref && ref.id ? ref.id : '';
    const row = findSessionRow(ref || {});
    if (row) {
      try {
        row.scrollIntoView({ block: 'center' });
        await sleep(120);
        row.click();
      } catch (e) {
        if (ref && ref.href) location.href = ref.href;
      }
    } else if (ref && ref.href) {
      location.href = ref.href;
    } else if (target && !target.startsWith('gm-row-')) {
      location.href = `${location.origin}/app/${target}`;
    } else {
      return false;
    }
    return await this.waitForSession(target, 30000, before);
  },

  async waitForSession(id, timeout = 30000, beforeFp = '') {
    const started = Date.now();
    await waitUntilOrNull(
      () => (id && !id.startsWith('gm-row-') && location.href.includes(id)) || fingerprint() !== beforeFp,
      { timeout: 8000, interval: 150, label: '等待 Gemini 会话切换' }
    );
    await waitUntilOrNull(
      () => findAllFirstMatch(gm.messageContainer, document).length > 0,
      { timeout: Math.max(4000, timeout - (Date.now() - started)), interval: 200, label: '等待 Gemini 消息渲染' }
    );
    await waitUntilStable(
      () => String(findAllFirstMatch(gm.messageContainer, document).length),
      { timeout: 12000, interval: 250, stableFor: 700, label: '等待 Gemini 内容稳定' }
    ).catch(() => null);

    if (this.isGenerating()) {
      await waitUntilOrNull(() => !this.isGenerating(), { timeout: 90000, interval: 500, label: '等待生成结束' });
    }
    return fingerprint() !== beforeFp || findAllFirstMatch(gm.messageContainer, document).length > 0;
  },

  resolveUiAnchor() {
    for (let i = 0; i < gm.composerAnchor.length; i++) {
      const bar = document.querySelector(gm.composerAnchor[i]);
      if (!bar || isOwnUI(bar)) continue;
      if (bar.parentElement && bar.tagName.toLowerCase() === 'rich-textarea') {
        const root = climbToComposerRoot(bar);
        if (root) return { root, before: null };
      }
      return { root: bar, before: bar.lastElementChild };
    }
    const ta = pickComposerInput();
    if (ta) {
      const root = climbToComposerRoot(ta);
      if (root) return { root, before: null };
    }
    return null;
  },

  homeUrl() {
    return `${location.origin}/app`;
  },

  async diagnose() {
    const report = {
      adapter: 'gemini',
      url: location.href,
      host: location.host,
      port: location.port,
      title: document.title,
      sessionId: currentSessionId(),
      selectors: {}
    };
    const probes = {
      messageContainer: gm.messageContainer,
      userQuery: gm.userQuery,
      modelResponse: gm.modelResponse,
      thinkContent: gm.thinkContent,
      answerBody: gm.answerBody,
      scrollArea: gm.scrollArea,
      sessionRow: gm.sessionRow,
      composerAnchor: gm.composerAnchor,
      stopButton: gm.stopButton
    };
    for (const [label, chain] of Object.entries(probes)) {
      report.selectors[label] = chain.map((sel, i) => {
        let count = 0;
        try {
          count = document.querySelectorAll(sel).length;
        } catch (e) {
          count = -1;
        }
        return { selector: sel, count, primary: i === 0 };
      });
    }
    try {
      const msgs = findAllFirstMatch(gm.messageContainer, document);
      report.messageCount = msgs.length;
      if (msgs.length) {
        const first = msgs[0];
        report.firstMessageSample = {
          role: detectRoles([first])[0],
          hasThink: !!findFirst(gm.thinkContent, first),
          hasAnswer: !!findFirst(gm.answerBody, first),
          hasKatex: first.querySelectorAll('.katex').length,
          hasDataMath: first.querySelectorAll('[data-math]').length,
          textHead: (first.textContent || '').replace(/\s+/g, ' ').slice(0, 160)
        };
      }
    } catch (e) {
      report.sampleError = String(e && e.message || e);
    }
    return report;
  }
};
