/**
 * Gemini（gemini.google.com）选择器注册表 —— 单一事实来源
 *
 * Gemini 网页端基于 Angular / Lit Web Components 构建，
 * 优先使用语义化的自定义元素名（user-query / model-response / model-thoughts /
 * message-content / conversations-list / infinite-scroller）与 data-test-id / aria-*，
 * 避免依赖易变的混淆 CSS 类名。
 *
 * @file src/adapters/gemini.selectors.js
 */

export const gm = {
  /* ---------------- 消息流 ---------------- */
  /** 每条消息（优先直接匹配 user-query 与 model-response，自带明确角色） */
  messageContainer: [
    'user-query, model-response',
    '.conversation-container > user-query, .conversation-container > model-response',
    '[data-message-id]',
    '.conversation-container'
  ],
  userQuery: [
    'user-query',
    '.user-query-container',
    '[data-test-id="user-query"]'
  ],
  userText: [
    '.query-text',
    '.query-text-line',
    'user-query-content',
    '[data-test-id="query-text"]'
  ],
  modelResponse: [
    'model-response',
    '.model-response-container',
    '[data-test-id="model-response"]'
  ],

  /* ---------------- 思考过程与回答正文 ---------------- */
  thinkContent: [
    'model-thoughts',
    '[data-test-id="thoughts-container"]',
    '.thoughts-wrapper',
    '.thought-process',
    'mat-expansion-panel.thoughts-container'
  ],
  thinkBody: [
    'model-thoughts .thoughts-content',
    'model-thoughts .markdown',
    'model-thoughts .mat-expansion-panel-body',
    '[data-test-id="thoughts-content"]',
    '.thoughts-content'
  ],
  thinkToggle: [
    'model-thoughts button[data-test-id="thoughts-header-button"]',
    'model-thoughts .thoughts-header button',
    'model-thoughts mat-expansion-panel-header',
    'model-thoughts button',
    '[data-test-id="thoughts-container"] button'
  ],
  answerBody: [
    'message-content .markdown',
    'message-content',
    '.model-response-text .markdown',
    '.model-response-text',
    '.markdown'
  ],

  /* ---------------- 滚动容器 ---------------- */
  scrollArea: [
    'infinite-scroller.chat-history',
    'infinite-scroller',
    '.chat-history-scroll-container',
    '[data-test-id="chat-history-container"]'
  ],

  /* ---------------- 输入区（插入插件 UI 的锚点） ---------------- */
  composerAnchor: [
    '.input-area-container',
    'input-container',
    '.text-input-field',
    'rich-textarea'
  ],

  /* ---------------- 生成状态 ---------------- */
  stopButton: [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="停止"]',
    '.send-button.stop',
    'button:has(mat-icon[data-mat-icon-name="stop"])',
    'button:has(mat-icon[fonticon="stop"])'
  ],

  /* ---------------- 会话列表（批量导出） ---------------- */
  sessionList: [
    'conversations-list',
    '[data-test-id="conversations-list"]',
    'mat-nav-list',
    'nav'
  ],
  sessionRow: [
    'conversations-list a[href*="/app/"]',
    'conversations-list [data-test-id="conversation"]',
    '[data-test-id="conversation"]',
    'a[href*="/app/"]',
    'a[href*="/gem/"]'
  ],

  /* ---------------- 图片排除（头像 / UI 图标 / 装饰） ---------------- */
  imageUrlExcludePatterns: [
    /lh\d*\.googleusercontent\.com\/a\//i,
    /gstatic\.com\/.*(?:avatar|logo|icon|sparkle|bard|gemini)/i,
    /data:image\/svg\+xml/i,
    /avatar|favicon|emoji|badge/i
  ]
};

/**
 * 从 URL / pathname / href 中提取 Gemini 会话 id。
 * 支持：
 *   /app/<id>
 *   /u/0/app/<id>
 *   /gem/<gemId>/<id>
 * 注意：单独的 /app 或 /app/ 是新会话页，返回 ''。
 */
export function parseSessionId(hrefOrPath) {
  const s = String(hrefOrPath || '');
  const appMatch = s.match(/\/app\/([a-zA-Z0-9_-]{4,})(?:[/?#]|$)/);
  if (appMatch) return appMatch[1];
  const gemMatch = s.match(/\/gem\/[^/]+\/([a-zA-Z0-9_-]{4,})(?:[/?#]|$)/);
  if (gemMatch) return gemMatch[1];
  return '';
}

export function currentSessionId(loc = typeof location !== 'undefined' ? location : null) {
  return loc ? parseSessionId(loc.pathname || loc.href || '') : '';
}
