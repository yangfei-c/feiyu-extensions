// 飞羽 · arXiv 论文助手 - Popup：Markdown 与 BibTeX 导出
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 导出全部已读论文为 Markdown 笔记合集
  function exportMarkdown(hist) {
    if (hist.length === 0) {
      return { ok: false, message: '暂无已读记录，请先在论文页生成导读' };
    }
    const md = hist
      .map((item) => {
        const timeStr = new Date(item.readAt).toLocaleString();
        return `# ${item.title}\n\n- 原文: ${item.url}\n- 阅读时间: ${timeStr}\n${item.codeRepo ? `- 开源代码: ${item.codeRepo}\n` : ''}\n${item.summary || ''}\n\n---\n`;
      })
      .join('\n');
    return {
      ok: true,
      filename: 'feiyu-arxiv-notes.md',
      content: md,
      mimeType: 'text/markdown;charset=utf-8',
      message: `已导出 ${hist.length} 篇 Markdown 笔记`
    };
  }

  // 简单转义 BibTeX 特殊字符，避免破坏条目结构
  function texEscape(s) {
    return (s || '').replace(/[&%$#_{}]/g, (ch) => '\\' + ch);
  }

  // 导出为 BibTeX 格式，可直接拖入 Zotero 导入文献库
  function exportBibTeX(hist) {
    if (hist.length === 0) {
      return { ok: false, message: '暂无已读记录' };
    }
    const bib = hist
      .map((item, idx) => {
        const id = (item.arxivId || `ref_${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '_');
        const title = texEscape(item.title);
        const author = texEscape(item.authors || '');
        const url = item.url || '';

        // ScienceDirect（或带 DOI/期刊名）：生成标准 @article
        if (item.source === 'sciencedirect' || item.doi || item.journal) {
          const fields = [
            `  title={${title}}`,
            `  author={${author}}`,
            item.journal ? `  journal={${texEscape(item.journal)}}` : '',
            item.year ? `  year={${item.year}}` : '',
            item.doi ? `  doi={${item.doi}}` : '',
            url ? `  url={${url}}` : ''
          ].filter(Boolean);
          return `@article{${id},\n${fields.join(',\n')}\n}`;
        }

        // arXiv：保留 eprint / archivePrefix
        const year = item.year || ((item.arxivId || '').match(/^(\d{2})/) ? '20' + item.arxivId.slice(0, 2) : '');
        const fields = [
          `  title={${title}}`,
          `  author={${author}}`,
          year ? `  year={${year}}` : '',
          `  eprint={${item.arxivId || ''}}`,
          `  archivePrefix={arXiv}`,
          url ? `  url={${url}}` : ''
        ].filter(Boolean);
        return `@article{${id},\n${fields.join(',\n')}\n}`;
      })
      .join('\n\n');
    return {
      ok: true,
      filename: 'feiyu-arxiv-papers.bib',
      content: bib,
      mimeType: 'text/plain;charset=utf-8',
      message: `已导出 ${hist.length} 篇 BibTeX，可导入 Zotero`
    };
  }

  // 导出为 Obsidian 友好格式（带 YAML Frontmatter，方便双链与属性检索）
  function exportObsidian(hist) {
    if (hist.length === 0) {
      return { ok: false, message: '暂无已读记录，请先在论文页生成导读' };
    }
    const yamlStr = (val) => JSON.stringify(String(val || ''));
    const md = hist
      .map((item) => {
        const dateIso = new Date(item.readAt || Date.now()).toISOString().slice(0, 10);
        const frontmatter = [
          '---',
          `title: ${yamlStr(item.title)}`,
          `authors: ${yamlStr(item.authors || '')}`,
          `source: ${yamlStr(item.source || 'arxiv')}`,
          item.year ? `year: ${item.year}` : '',
          item.journal ? `journal: ${yamlStr(item.journal)}` : '',
          item.doi ? `doi: ${yamlStr(item.doi)}` : '',
          `url: ${yamlStr(item.url || '')}`,
          item.codeRepo ? `code: ${yamlStr(item.codeRepo)}` : '',
          `read_date: ${dateIso}`,
          'tags: [paper, feiyu]',
          '---'
        ]
          .filter(Boolean)
          .join('\n');
        return `${frontmatter}\n\n# ${item.title}\n\n${item.summary || ''}\n`;
      })
      .join('\n---\n\n');
    return {
      ok: true,
      filename: 'feiyu-obsidian-papers.md',
      content: md,
      mimeType: 'text/markdown;charset=utf-8',
      message: `已导出 ${hist.length} 篇 Obsidian 笔记`
    };
  }

  F.export = {
    downloadFile,
    exportMarkdown,
    exportObsidian,
    exportBibTeX
  };
})();
