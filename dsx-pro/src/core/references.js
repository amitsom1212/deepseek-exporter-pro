/**
 * 引用来源收集与规范化（URL 去重、全局递增编号、标准 References 渲染）
 *
 * 借鉴 AfterChat-Script 的 ReferenceCollector 设计，
 * 用于 DeepSeek 联网搜索（SEARCH / TOOL_SEARCH）与工具引用（references）的标准化输出。
 *
 * @file src/core/references.js
 */

const TRACKING_PARAMS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'spm', 'from', 'source', 'feature', 'ref', 'ref_src',
  'fbclid', 'gclid', 'msclkid', 'ved', 'ei'
];

/**
 * URL 规范化清洗：去 hash、去常见追踪参数、去非根路径冗余末尾斜杠。
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeRefUrl(rawUrl) {
  if (!rawUrl) return '';
  const str = String(rawUrl).trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    u.hash = '';
    for (const p of TRACKING_PARAMS) {
      u.searchParams.delete(p);
    }
    let res = u.toString();
    if (res.endsWith('/') && !res.endsWith('://')) res = res.slice(0, -1);
    return res;
  } catch (e) {
    return str.split('#')[0].trim().replace(/\/+$/, '');
  }
}

/**
 * 格式化单条 References 条目：标准 Markdown 链接。
 * @param {number} num
 * @param {string} title
 * @param {string} url
 * @returns {string}
 */
export function formatRefLine(num, title, url) {
  const normUrl = normalizeRefUrl(url);
  const cleanTitle = String(title || '').replace(/[\r\n]+/g, ' ').replace(/\[/g, '\\[').replace(/\]/g, '\\]').trim();
  const rawCleanTitle = String(title || '').replace(/[\r\n]+/g, ' ').trim();
  if (rawCleanTitle && rawCleanTitle !== normUrl && rawCleanTitle !== url) {
    return normUrl ? `- [${num}] [${cleanTitle}](${normUrl})` : `- [${num}] ${rawCleanTitle}`;
  }
  if (normUrl) {
    return `- [${num}] [${normUrl}](${normUrl})`;
  }
  return `- [${num}] ${rawCleanTitle || 'unknown'}`;
}

/**
 * 全局信源收集器：按规范化 URL 去重，分配单调递增编号。
 */
export class ReferenceCollector {
  constructor() {
    this.allRefs = [];
    this.urlToNum = new Map();
    this.nextNum = 1;
  }

  /**
   * 注册一条引用来源，返回分配的全局编号（1-based）。
   * @param {string} title
   * @param {string} rawUrl
   * @returns {number}
   */
  add(title, rawUrl) {
    const norm = normalizeRefUrl(rawUrl);
    const cleanTitle = String(title || '').replace(/[\r\n]+/g, ' ').trim();
    if (norm && this.urlToNum.has(norm)) {
      const num = this.urlToNum.get(norm);
      const existing = this.allRefs.find(r => r.num === num);
      if (existing && (!existing.title || existing.title === existing.url) && cleanTitle && cleanTitle !== norm) {
        existing.title = cleanTitle;
      }
      return num;
    }
    const num = this.nextNum++;
    if (norm) {
      this.urlToNum.set(norm, num);
    }
    this.allRefs.push({
      num,
      title: cleanTitle,
      url: norm || (rawUrl ? String(rawUrl).trim() : '')
    });
    return num;
  }

  /** @returns {boolean} */
  hasReferences() {
    return this.allRefs.length > 0;
  }

  /** @returns {Array<{num:number, title:string, url:string}>} */
  list() {
    return this.allRefs.slice();
  }

  /**
   * 渲染为标准 Markdown `### References` 段落数组。
   * @returns {string[]}
   */
  renderLines() {
    if (this.allRefs.length === 0) return [];
    const lines = ['### References', ''];
    for (const r of this.allRefs) {
      lines.push(formatRefLine(r.num, r.title, r.url));
    }
    lines.push('');
    return lines;
  }

  /** @returns {string} */
  renderMarkdown() {
    return this.renderLines().join('\n');
  }
}
