// 飞羽 · 学术论文助手 - 页内交互入口（划词工具条 / 图表按钮 / 逐段翻译按钮）
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});

  function attachSelectionToolbar(onSelectionAction) {
    const toolbar = document.createElement('div');
    toolbar.id = 'feiyu-sel-toolbar';
    toolbar.style.cssText = `
      position: fixed; display: none; z-index: 2147483647;
      background: #1e293b; color: #fff; border-radius: 6px; padding: 3px 5px;
      box-shadow: 0 6px 18px rgba(0,0,0,0.22); gap: 3px; align-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 12px;
    `;

    const createButton = (label, onClick) => {
      const btn = document.createElement('button');
      btn.innerText = label;
      btn.style.cssText = `
        background: transparent; color: #f8fafc; border: none; padding: 4px 8px;
        border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: 500;
      `;
      btn.onmouseenter = () => { btn.style.background = '#334155'; };
      btn.onmouseleave = () => { btn.style.background = 'transparent'; };
      btn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
      btn.onclick = (e) => {
        e.stopPropagation();
        toolbar.style.display = 'none';
        onClick();
      };
      return btn;
    };

    let lastSelection = { text: '', imgEl: null };
    toolbar.appendChild(createButton('翻译', () => onSelectionAction('translate', lastSelection.text, lastSelection.imgEl)));
    toolbar.appendChild(createButton('举例解释', () => onSelectionAction('explain', lastSelection.text, lastSelection.imgEl)));
    toolbar.appendChild(createButton('问 AI', () => onSelectionAction('focus', lastSelection.text, lastSelection.imgEl)));
    document.body.appendChild(toolbar);

    document.addEventListener('mouseup', (e) => {
      if (e.target.closest('#feiyu-arxiv-host, #feiyu-sel-toolbar')) return;
      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
          toolbar.style.display = 'none';
          return;
        }
        const range = selection.getRangeAt(0);
        const { text, imgEl } = F.extractor.extractSelectionPayload(range);
        if (!text && !imgEl) {
          toolbar.style.display = 'none';
          return;
        }
        lastSelection = { text, imgEl };
        const rect = range.getBoundingClientRect();
        toolbar.style.left = `${Math.min(window.innerWidth - 200, Math.max(10, rect.left))}px`;
        toolbar.style.top = `${Math.max(10, rect.top - 38)}px`;
        toolbar.style.display = 'flex';
      }, 20);
    });

    document.addEventListener('mousedown', (e) => {
      if (!e.target.closest('#feiyu-sel-toolbar')) toolbar.style.display = 'none';
    });
  }

  function attachFigureExplainButtons(isScienceDirect, onSelectionAction) {
    const selector = isScienceDirect ? 'figure.figure' : 'figure.ltx_figure, figure.ltx_table';
    document.querySelectorAll(selector).forEach((figure) => {
      const img = figure.querySelector('img');
      const captionEl = figure.querySelector('figcaption') || (isScienceDirect ? figure.querySelector('p') : null);
      const caption = F.extractor.getCleanText(captionEl);
      if (!img && !caption) return;
      figure.style.position = 'relative';

      const button = document.createElement('button');
      button.className = 'feiyu-fig-btn';
      button.innerText = '解释此图';
      button.style.cssText = `
        position: absolute; top: 8px; right: 8px; z-index: 15;
        background: rgba(43, 103, 255, 0.9); color: #fff; border: none;
        padding: 4px 9px; border-radius: 5px; font-size: 11px; font-weight: 600;
        cursor: pointer; opacity: 0.25; transition: opacity 0.15s;
      `;
      figure.addEventListener('mouseenter', () => { button.style.opacity = '1'; });
      figure.addEventListener('mouseleave', () => { button.style.opacity = '0.25'; });
      button.onclick = (e) => {
        e.stopPropagation();
        onSelectionAction('explain', caption || '请结合附图解释该图表内容', img);
      };
      figure.appendChild(button);
    });
  }

  function attachInlineTranslateTriggers() {
    const paragraphs = F.extractor.getTranslatableParagraphs();
    for (const paragraph of paragraphs) {
      if (paragraph.dataset.feiyuBtnAttached === '1') continue;
      paragraph.dataset.feiyuBtnAttached = '1';
      paragraph.style.position = 'relative';

      const button = document.createElement('button');
      button.className = 'feiyu-inline-btn';
      button.innerText = '译';
      button.title = '翻译本段';
      button.style.cssText = `
        position: absolute; left: -26px; top: 2px; width: 20px; height: 20px;
        line-height: 18px; text-align: center; font-size: 11px;
        background: #eff6ff; color: #2b67ff; border: 1px solid #bfdbfe;
        border-radius: 4px; cursor: pointer; opacity: 0.35;
        transition: opacity 0.15s; padding: 0; z-index: 10;
      `;
      paragraph.addEventListener('mouseenter', () => { button.style.opacity = '1'; });
      paragraph.addEventListener('mouseleave', () => { button.style.opacity = '0.35'; });
      button.onclick = (e) => {
        e.stopPropagation();
        F.app.translateParagraph(paragraph);
      };
      paragraph.appendChild(button);
    }
  }

  // HTML 论文页（arXiv / ar5iv）：悬浮引用编号 [12] 时直显文末原参考文献条目（零 AI 成本、防串引）
  function attachCitationPreview() {
    const tooltip = document.createElement('div');
    tooltip.id = 'feiyu-cite-tooltip';
    tooltip.style.cssText = `
      position: fixed; display: none; z-index: 2147483646; max-width: 420px;
      background: #ffffff; color: #1e293b; border: 1px solid #cbd5e1;
      border-left: 3px solid #2b67ff; border-radius: 8px; padding: 8px 10px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16); font-size: 12px; line-height: 1.55;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    `;
    document.body.appendChild(tooltip);

    let hideTimer = null;
    const scheduleHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { tooltip.style.display = 'none'; }, 180);
    };
    tooltip.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tooltip.addEventListener('mouseleave', scheduleHide);

    document.addEventListener('mouseover', (e) => {
      const link = e.target.closest('.ltx_cite a[href^="#"], a.ltx_ref[href^="#bib"]');
      if (!link) return;
      const rawId = (link.getAttribute('href') || '').slice(1);
      if (!rawId) return;
      let targetId = rawId;
      try { targetId = decodeURIComponent(rawId); } catch {}
      const refEl = document.getElementById(targetId);
      if (!refEl) return;
      const text = (refEl.innerText || refEl.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;

      clearTimeout(hideTimer);
      tooltip.textContent = text.slice(0, 500) + (text.length > 500 ? '...' : '');
      tooltip.style.display = 'block';
      const rect = link.getBoundingClientRect();
      const tipW = tooltip.offsetWidth || 360;
      const tipH = tooltip.offsetHeight || 96;
      const left = Math.max(12, Math.min(window.innerWidth - tipW - 12, rect.left));
      const top = rect.bottom + tipH + 12 <= window.innerHeight
        ? rect.bottom + 8
        : Math.max(12, rect.top - tipH - 8);
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    });

    document.addEventListener('mouseout', (e) => {
      if (e.target.closest('.ltx_cite a[href^="#"], a.ltx_ref[href^="#bib"]')) scheduleHide();
    });
  }

  F.selectionTools = {
    attachSelectionToolbar,
    attachFigureExplainButtons,
    attachInlineTranslateTriggers,
    attachCitationPreview
  };
})();
