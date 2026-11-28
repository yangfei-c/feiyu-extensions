// 飞羽 · 学术论文助手 - 多学术站点适配器（PubMed / Nature / IEEE / ACM / OpenReview）
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});

  function detectSite() {
    const host = location.hostname.toLowerCase();
    if (location.protocol === 'file:' || host.includes('sciencedirectassets.com')) return 'pdf';
    if (host.includes('arxiv.org') || host.includes('ar5iv')) return 'arxiv';
    if (/(^|\.)sciencedirect\.com$/i.test(host)) return 'sciencedirect';
    if (host.includes('pubmed.ncbi.nlm.nih.gov')) return 'pubmed';
    if (host.includes('nature.com')) return 'nature';
    if (host.includes('ieeexplore.ieee.org')) return 'ieee';
    if (host.includes('dl.acm.org')) return 'acm';
    if (host.includes('openreview.net')) return 'openreview';
    return 'generic';
  }

  function getMetaAll(name) {
    return Array.from(document.querySelectorAll(`meta[name="${name}"]`))
      .map((el) => (el.content || '').trim())
      .filter(Boolean);
  }

  function getMeta(name) {
    return getMetaAll(name)[0] || '';
  }

  function getCleanText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll('.feiyu-inline-btn, .feiyu-fig-btn, .feiyu-bilingual-box').forEach((n) => n.remove());
    return (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function findAbstractEl(site) {
    const selectorsBySite = {
      pubmed: ['#eng-abstract', '.abstract-content', '#abstract'],
      nature: ['#Abs1-content', 'section[data-title="Abstract"]', '.c-article-section__content'],
      ieee: ['.abstract-text', 'div.abstract-text-view', '.u-mb-1'],
      acm: ['.abstractSection', '#abstract', 'section.abstract'],
      openreview: ['.note-content-value', '.forum-note .note-content']
    };
    const candidates = selectorsBySite[site] || ['[id*="abstract" i]', '[class*="abstract" i]'];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && getCleanText(el).length > 30) return el;
    }
    return null;
  }

  function findBodyNodes(site) {
    const rootSelectors = {
      nature: '.c-article-body',
      acm: '.hlFld-Fulltext, article',
      ieee: '#article-body, .article-body'
    };
    const root = document.querySelector(rootSelectors[site] || 'article, main');
    if (!root) return [];
    return Array.from(root.querySelectorAll('h2, h3, p')).filter((el) => {
      if (el.closest('header, nav, footer, .references, .bibliography, #feiyu-arxiv-host')) return false;
      const len = (el.innerText || '').trim().length;
      return len >= (/^H[1-6]$/.test(el.tagName) ? 3 : 30);
    });
  }

  function extractGenericPaperInfo(site, detectCodeRepos) {
    const title =
      getMeta('citation_title') ||
      getCleanText(document.querySelector('h1.heading-title, h1.c-article-title, h1.document-title, h1.citation__title, h1')) ||
      document.title;

    const metaAuthors = getMetaAll('citation_author');
    const domAuthors = Array.from(
      document.querySelectorAll('.authors-list .full-name, .c-article-author-list__item a, .loa__author-name')
    )
      .map((el) => getCleanText(el))
      .filter(Boolean);
    const pureAuthors = (metaAuthors.length ? metaAuthors : domAuthors).join(', ');

    const abstractEl = findAbstractEl(site);
    const abstractText = getCleanText(abstractEl).replace(/^Abstract[:\s]*/i, '').trim();

    const bodyNodes = findBodyNodes(site);
    const chunks = [];
    for (const el of bodyNodes) {
      const text = getCleanText(el);
      if (!text) continue;
      if (el.tagName === 'H2') chunks.push(`\n## ${text}`);
      else if (el.tagName === 'H3') chunks.push(`\n### ${text}`);
      else if (text.length >= 30) chunks.push(text);
    }
    const fullBodyText = chunks.join('\n\n').slice(0, 36000);

    const journal =
      getMeta('citation_journal_title') ||
      getMeta('citation_conference_title') ||
      (site === 'openreview' ? 'OpenReview' : '');
    const doi = getMeta('citation_doi') || getMeta('citation_pmid');
    const year = (getMeta('citation_publication_date').match(/(\d{4})/) || [])[1] || '';
    const arxivId =
      doi ||
      new URLSearchParams(location.search).get('id') ||
      location.pathname.replace(/^\/|\/$/g, '');

    return {
      arxivId,
      title,
      pureAuthors,
      authorsText: pureAuthors,
      abstractText,
      fullBodyText,
      codeRepos: detectCodeRepos ? detectCodeRepos() : [],
      journal,
      doi,
      year,
      source: site
    };
  }

  function extractGenericSections(site) {
    const sections = [];
    const abstractEl = findAbstractEl(site);
    if (abstractEl) sections.push({ id: 'abstract', title: 'Abstract', elements: [abstractEl] });

    let current = null;
    for (const el of findBodyNodes(site)) {
      if (el.tagName === 'H2') {
        if (current) sections.push(current);
        current = { id: `sec_${sections.length}`, title: getCleanText(el), elements: [el] };
      } else if (current) {
        current.elements.push(el);
      }
    }
    if (current) sections.push(current);
    return sections;
  }

  function getGenericTranslatableParagraphs(site) {
    const list = [];
    const titleEl = document.querySelector('h1');
    if (titleEl) list.push(titleEl);
    const abstractEl = findAbstractEl(site);
    if (abstractEl) list.push(abstractEl);
    for (const el of findBodyNodes(site)) {
      if (!list.includes(el)) list.push(el);
    }
    return list;
  }

  function getGenericPdfUrl(site) {
    const metaPdf = getMeta('citation_pdf_url');
    if (metaPdf) return metaPdf;
    if (site === 'openreview') {
      const id = new URLSearchParams(location.search).get('id');
      return id ? `https://openreview.net/pdf?id=${encodeURIComponent(id)}` : null;
    }
    return null;
  }

  F.siteAdapters = {
    detectSite,
    extractGenericPaperInfo,
    extractGenericSections,
    getGenericTranslatableParagraphs,
    getGenericPdfUrl
  };
})();
