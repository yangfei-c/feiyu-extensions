// 飞羽 · arXiv 论文助手 - Popup：主交互与反馈发送
(() => {
  'use strict';

  const F = window.FeiyuArxiv;
  const { PROVIDERS, FEEDBACK_ENDPOINT } = F;

  const showPanelCheck = document.getElementById('p-show-panel');
  const provSel = document.getElementById('p-provider');
  const modelSel = document.getElementById('p-model');
  const customWrap = document.getElementById('p-custom');
  const urlInp = document.getElementById('p-url');
  const keyInp = document.getElementById('p-key');
  const msgEl = document.getElementById('p-msg');
  const countEl = document.getElementById('h-count');
  const searchInp = document.getElementById('h-search');
  const historyListEl = document.getElementById('h-list');
  let cachedHistory = [];

  function getFilteredHistory() {
    const keyword = (searchInp?.value || '').trim().toLowerCase();
    if (!keyword) return cachedHistory;
    return cachedHistory.filter(
      (item) =>
        (item.title || '').toLowerCase().includes(keyword) ||
        (item.authors || '').toLowerCase().includes(keyword) ||
        (item.source || '').toLowerCase().includes(keyword)
    );
  }

  function renderHistoryList() {
    const filtered = getFilteredHistory();
    countEl.innerText = String(filtered.length);
    if (!historyListEl) return;
    historyListEl.innerHTML = '';
    if (!filtered.length) {
      historyListEl.innerHTML = '<div style="color:#94a3b8;padding:4px 0;">暂无匹配记录</div>';
      return;
    }
    filtered.slice(0, 30).forEach((item) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px dashed #e2e8f0;';
      const link = document.createElement('a');
      link.href = item.url || '#';
      link.target = '_blank';
      link.innerText = item.title || item.arxivId || '(无标题)';
      link.title = item.title || '';
      link.style.cssText = 'flex:1;color:#1e293b;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      const delBtn = document.createElement('button');
      delBtn.innerText = '删';
      delBtn.style.cssText = 'flex:none;width:auto;padding:2px 6px;font-size:10.5px;background:#f1f5f9;color:#64748b;margin:0;';
      delBtn.onclick = () => {
        cachedHistory = cachedHistory.filter((h) => h.arxivId !== item.arxivId);
        chrome.storage.local.set({ readingHistory: cachedHistory }, () => {
          renderHistoryList();
          msgEl.innerText = '已删除该条记录';
        });
      };
      row.append(link, delBtn);
      historyListEl.appendChild(row);
    });
  }

  if (searchInp) searchInp.addEventListener('input', renderHistoryList);

  function fillModels(prov, selected) {
    const cfg = PROVIDERS[prov] || PROVIDERS.deepseek;
    modelSel.innerHTML = '';
    cfg.models.forEach((m) => {
      const o = document.createElement('option');
      o.value = m;
      o.innerText = m;
      modelSel.appendChild(o);
    });
    if (selected && cfg.models.includes(selected)) modelSel.value = selected;
    customWrap.style.display = prov === 'custom' ? 'block' : 'none';
    if (prov !== 'custom') urlInp.value = cfg.url;
  }

  provSel.onchange = () => fillModels(provSel.value);

  chrome.storage.local.get(['showPanel', 'provider', 'apiUrl', 'model', 'apiKey', 'readingHistory'], (cfg) => {
    showPanelCheck.checked = cfg.showPanel !== false;
    const p = cfg.provider || 'deepseek';
    provSel.value = p;
    fillModels(p, cfg.model);
    urlInp.value = cfg.apiUrl || PROVIDERS[p]?.url || '';
    keyInp.value = cfg.apiKey || '';
    cachedHistory = Array.isArray(cfg.readingHistory) ? cfg.readingHistory : [];
    renderHistoryList();
  });

  showPanelCheck.onchange = () => {
    const visible = showPanelCheck.checked;
    chrome.storage.local.set({ showPanel: visible }, () => {
      msgEl.innerText = visible ? '已显示悬浮面板' : '已隐藏悬浮面板';
    });
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'FEIYU_TOGGLE_PANEL', visible }, () => {
          if (chrome.runtime.lastError) {
            msgEl.innerText = '已保存（若页面在更新前已打开，请刷新一次）';
          }
        });
      }
    });
  };

  document.getElementById('p-save').onclick = async () => {
    const p = provSel.value;
    const finalUrl = p === 'custom' ? urlInp.value.trim() : PROVIDERS[p].url;

    if (p === 'custom' && finalUrl) {
      try {
        const origin = new URL(finalUrl).origin + '/*';
        await chrome.permissions.request({ origins: [origin] });
      } catch {}
    }

    chrome.storage.local.set(
      { provider: p, apiUrl: finalUrl, model: modelSel.value, apiKey: keyInp.value.trim() },
      () => { msgEl.innerText = '已保存'; }
    );
  };

  // 导出已读论文（支持按搜索筛选结果导出）
  function runExport(exporter) {
    const result = exporter(getFilteredHistory());
    if (!result.ok) {
      msgEl.innerText = result.message;
      return;
    }
    F.export.downloadFile(result.filename, result.content, result.mimeType);
    msgEl.innerText = result.message;
  }

  document.getElementById('h-export-md').onclick = () => runExport(F.export.exportMarkdown);
  document.getElementById('h-export-obs').onclick = () => runExport(F.export.exportObsidian);
  document.getElementById('h-export-bib').onclick = () => runExport(F.export.exportBibTeX);

  document.getElementById('h-clear').onclick = (e) => {
    e.preventDefault();
    cachedHistory = [];
    chrome.storage.local.set({ readingHistory: [] }, () => {
      renderHistoryList();
      msgEl.innerText = '已清空阅读记录';
    });
  };

  const fbBox = document.getElementById('fb-box');
  const fbText = document.getElementById('fb-text');
  const fbContact = document.getElementById('fb-contact');
  const fbSend = document.getElementById('fb-send');
  const fbMsg = document.getElementById('fb-msg');

  document.getElementById('p-feedback-toggle').onclick = (e) => {
    e.preventDefault();
    fbBox.style.display = fbBox.style.display === 'none' ? 'block' : 'none';
  };

  fbSend.onclick = async () => {
    const content = fbText.value.trim();
    if (!content) {
      fbMsg.innerText = '请先填写反馈内容';
      return;
    }
    if (!FEEDBACK_ENDPOINT) {
      fbMsg.innerText = '尚未配置中转地址（请在 src/config/constants.js 中填入 Worker URL）';
      return;
    }

    fbSend.disabled = true;
    fbMsg.innerText = '正在发送...';

    let pageUrl = '';
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      pageUrl = tabs[0]?.url || '';
    } catch {}

    try {
      const res = await fetch(FEEDBACK_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          contact: fbContact.value.trim(),
          pageUrl,
          version: chrome.runtime.getManifest().version
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        fbText.value = '';
        fbContact.value = '';
        fbMsg.innerText = '反馈已发送，感谢你的建议';
      } else {
        fbMsg.innerText = data.error || '发送失败，请稍后重试';
      }
    } catch {
      fbMsg.innerText = '网络请求失败，请检查中转地址';
    } finally {
      fbSend.disabled = false;
    }
  };
})();
