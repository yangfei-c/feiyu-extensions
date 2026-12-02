// 飞羽 · 学术论文助手 - 本地 PDF 按页相关性检索（零依赖轻量召回）
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});
  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
    'what', 'how', 'why', 'which', 'about', 'into', 'than', 'then', 'have', 'has',
    '论文', '请问', '一下', '什么', '怎么', '为什么', '哪里', '介绍', '说明', '解释'
  ]);

  function tokenize(text) {
    const raw = String(text || '').toLowerCase();
    const tokens = [];
    const englishWords = raw.match(/[a-z0-9][a-z0-9_-]{1,}/g) || [];
    for (const w of englishWords) {
      if (!STOP_WORDS.has(w)) tokens.push(w);
    }
    const cjkRuns = raw.match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (const run of cjkRuns) {
      if (!STOP_WORDS.has(run)) tokens.push(run);
      for (let i = 0; i < run.length - 1; i++) {
        const bi = run.slice(i, i + 2);
        if (!STOP_WORDS.has(bi)) tokens.push(bi);
      }
    }
    return Array.from(new Set(tokens));
  }

  function extractExplicitPages(question, totalPages) {
    const pages = new Set();
    const regex = /(?:第\s*(\d+)\s*页|\b(?:page|p\.)\s*(\d+)\b)/gi;
    let m;
    while ((m = regex.exec(String(question || '')))) {
      const p = parseInt(m[1] || m[2], 10);
      if (p >= 1 && p <= totalPages) pages.add(p);
    }
    return pages;
  }

  // 从缓存的 PDF 按页文本中召回与问题最相关的 topK 页，返回带 [Page X] 标注的上下文
  function retrieveRelevantPages(pages, question, topK = 4, maxChars = 6000) {
    if (!Array.isArray(pages) || !pages.length) return { context: '', pageNumbers: [] };

    const explicit = extractExplicitPages(question, pages.length);
    const terms = tokenize(question);

    const scored = pages.map((text, idx) => {
      const pageNum = idx + 1;
      const lower = String(text || '').toLowerCase();
      let score = explicit.has(pageNum) ? 1000 : 0;
      for (const term of terms) {
        if (lower.includes(term)) {
          score += term.length >= 4 ? 3 : 1.5;
        }
      }
      return { pageNum, text: String(text || ''), score };
    });

    scored.sort((a, b) => b.score - a.score || a.pageNum - b.pageNum);
    const picked = scored
      .slice(0, topK)
      .filter((item, idx) => item.score > 0 || idx < 2)
      .sort((a, b) => a.pageNum - b.pageNum);

    const perPageBudget = Math.floor(maxChars / Math.max(1, picked.length));
    const sliceAroundMatch = (text) => {
      if (text.length <= perPageBudget) return text;
      const lower = text.toLowerCase();
      let firstHit = -1;
      for (const term of terms) {
        const pos = lower.indexOf(term);
        if (pos !== -1 && (firstHit === -1 || pos < firstHit)) firstHit = pos;
      }
      if (firstHit === -1) return text.slice(0, perPageBudget);
      const half = Math.floor(perPageBudget / 2);
      const start = Math.max(0, Math.min(text.length - perPageBudget, firstHit - half));
      return (start > 0 ? '…' : '') + text.slice(start, start + perPageBudget);
    };

    const context = picked
      .map((item) => `[Page ${item.pageNum}]\n${sliceAroundMatch(item.text)}`)
      .join('\n\n');

    return {
      context,
      pageNumbers: picked.map((item) => item.pageNum)
    };
  }

  F.pdfSearch = { retrieveRelevantPages };
})();
