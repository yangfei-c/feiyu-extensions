// 飞羽 · B站学习助手 - Popup：Markdown 批量导出
(() => {
  'use strict';

  const F = (window.FeiyuBili = window.FeiyuBili || {});

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 导出全部视频笔记为 Markdown 合集
  function exportMarkdown(notes) {
    if (!Array.isArray(notes) || notes.length === 0) {
      return { ok: false, message: '暂无笔记记录，请先在视频页生成总结' };
    }
    const md = notes
      .map((item) => {
        const timeStr = new Date(item.at || Date.now()).toLocaleString();
        const partInfo =
          item.p && item.p > 1 ? `\n- 分P：P${item.p}` : '';
        const sourceLabel = item.source === 'danmaku' ? '（基于弹幕概览）' : '';
        return (
          `# ${item.title || '(无标题)'}${sourceLabel}\n\n` +
          `- 视频：${item.url || ''}\n` +
          `- UP主：${item.upName || '未知'}${partInfo}\n` +
          `- 记录时间：${timeStr}\n\n` +
          `${item.summary || ''}\n\n---\n`
        );
      })
      .join('\n');
    return {
      ok: true,
      filename: 'feiyu-bilibili-notes.md',
      content: md,
      mimeType: 'text/markdown;charset=utf-8',
      message: `已导出 ${notes.length} 条 Markdown 笔记`
    };
  }

  // 按课程（bvid）归组、按分P排序，自动标出缺失分P并保留回跳链接
  function exportCourseHandout(notes) {
    if (!Array.isArray(notes) || notes.length === 0) {
      return { ok: false, message: '暂无笔记记录，请先在视频页生成总结' };
    }

    const groups = new Map();
    for (const item of notes) {
      const key = item.bvid || item.title || 'unknown';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }

    const sections = [];
    for (const [bvid, list] of groups.entries()) {
      const sorted = list.slice().sort((a, b) => (Number(a.p) || 1) - (Number(b.p) || 1));
      const first = sorted[0];
      const knownCounts = sorted.map((x) => Number(x.pageCount) || 0).filter((n) => n > 0);
      const maxSeenP = Math.max(...sorted.map((x) => Number(x.p) || 1));
      const totalPages = knownCounts.length ? Math.max(maxSeenP, ...knownCounts) : 0;
      const haveSet = new Set(sorted.map((x) => Number(x.p) || 1));
      const missing = [];
      if (totalPages > 0) {
        for (let p = 1; p <= totalPages; p++) {
          if (!haveSet.has(p)) missing.push(`P${p}`);
        }
      }

      const headerLines = [
        `# ${first.title || '(无标题)'}`,
        '',
        `- UP主：${first.upName || '未知'}`,
        `- BV号：${bvid}`,
        totalPages > 0
          ? `- 已整理分P：${sorted.length} / ${totalPages} 集`
          : `- 已整理分P：${sorted.length} 集（总集数未知）`
      ];
      if (missing.length) {
        const preview = missing.length > 15 ? `${missing.slice(0, 15).join('、')} 等共 ${missing.length} 集` : missing.join('、');
        headerLines.push(`- 待补全分P：${preview}`);
      }

      const escapeLinkText = (s) => String(s || '').replace(/[\[\]]/g, '\\$&');
      const toc = sorted
        .map((item) => {
          const p = Number(item.p) || 1;
          const partLabel = item.partTitle ? ` ${escapeLinkText(item.partTitle)}` : '';
          const link = item.url || `https://www.bilibili.com/video/${bvid}/${p > 1 ? '?p=' + p : ''}`;
          return `- [P${p}${partLabel}](${link})`;
        })
        .join('\n');

      const body = sorted
        .map((item) => {
          const p = Number(item.p) || 1;
          const partLabel = item.partTitle ? ` · ${item.partTitle}` : '';
          const link = item.url || `https://www.bilibili.com/video/${bvid}/${p > 1 ? '?p=' + p : ''}`;
          return `## P${p}${partLabel}\n\n> 原视频回跳：${link}\n\n${item.summary || ''}`;
        })
        .join('\n\n---\n\n');

      sections.push(`${headerLines.join('\n')}\n\n### 课程目录\n\n${toc}\n\n${body}`);
    }

    return {
      ok: true,
      filename: 'feiyu-bilibili-course-handout.md',
      content: sections.join('\n\n====================================\n\n'),
      mimeType: 'text/markdown;charset=utf-8',
      message: `已按课程合并导出 ${groups.size} 门课（共 ${notes.length} 集）`
    };
  }

  F.export = { downloadFile, exportMarkdown, exportCourseHandout };
})();
