// 飞羽 · 学术论文助手 - Content Script：悬浮面板 UI 与交互调度
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});
  const { createThrottledRenderer } = F.prompts;

  async function mountPanel() {
    const { isScienceDirect, isPdfPage } = F.state;

    const host = document.createElement('div');
    host.id = 'feiyu-arxiv-host';
    host.style.cssText = 'position:fixed;top:64px;right:20px;z-index:2147483647;';
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: 'open' });
    let css = '';
    try {
      const res = await fetch(chrome.runtime.getURL('src/content/panel.css'));
      css = await res.text();
    } catch {}

    shadow.innerHTML = F.panelTemplate.buildPanelHtml({ css, isPdfPage });

    const $ = (selector) => shadow.querySelector(selector);
    const cardEl = $('#main-card');
    const panelBody = $('#panel-body');
    const cfgBox = $('#cfg-box');
    const providerSelect = $('#sel-provider');
    const modelSelect = $('#sel-model');
    const customUrlWrap = $('#custom-url-wrap');
    const apiUrlInput = $('#inp-url');
    const customModelInput = $('#inp-custom-model');
    const apiKeyInput = $('#inp-key');

    const statusEls = {
      summary: $('#status-summary'),
      trans: $('#status-trans'),
      qa: $('#status-qa')
    };
    const summaryBox = $('#summary-box');
    const summaryBtn = $('#btn-summary');
    const copyMdBtn = $('#btn-copy-md');
    const guideQuickBtn = $('#guide-quick');
    const guideFullBtn = $('#guide-full');
    const guideHintEl = $('#guide-hint');

    const transBtn = $('#btn-translate');
    const transVisibleBtn = $('#trans-visible');
    const transSectionsBtn = $('#trans-sections');
    const transAllBtn = $('#trans-all');
    const sectionList = $('#section-list');
    const pdfRangeInput = $('#pdf-range');
    const pdfTransOut = $('#pdf-trans-out');

    const qaBox = $('#qa-box');
    const qaImg = $('#qa-img');
    const qaClearBtn = $('#qa-clear-img');
    const qaExtractLatexBtn = $('#qa-extract-latex');
    const qaContext = $('#qa-context');
    const qaInput = $('#qa-input');
    const qaSendBtn = $('#qa-send');
    const qaAnswer = $('#qa-answer');
    const perspectiveButtons = Array.from(shadow.querySelectorAll('[data-perspective]'));

    const tabButtons = Array.from(shadow.querySelectorAll('.tab'));
    const tabPanels = {
      summary: $('#tab-summary'),
      trans: $('#tab-trans'),
      qa: $('#tab-qa')
    };

    let activeTab = 'summary';
    let latestMarkdown = '';
    let currentQaText = '';
    let currentQaImageEl = null;
    let currentQaImageDataUrl = null;
    let qaHistory = [];
    let qaAbortController = null;
    let summaryAbortController = null;
    let transAbortController = null;
    let translating = false;

    const setTabStatus = (tab, message, isError = false) => {
      const el = statusEls[tab];
      if (!el) return;
      el.className = isError ? 'status err' : 'status';
      el.innerText = message;
    };
    const setSummaryStatus = (message, isError = false) => setTabStatus('summary', message, isError);

    function switchTab(tabName) {
      activeTab = tabName;
      tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tabName));
      Object.entries(tabPanels).forEach(([key, el]) => {
        if (el) el.classList.toggle('active', key === tabName);
      });
    }
    tabButtons.forEach((btn) => { btn.onclick = () => switchTab(btn.dataset.tab); });

    function setActiveMode(buttons, activeButton) {
      buttons.forEach((btn) => btn.classList.remove('active'));
      activeButton.classList.add('active');
    }

    // —— 导读与译文模式切换 ——
    const GUIDE_HINTS = {
      quick: '仅分析摘要，适合快速筛论文',
      full: '读取整篇正文与公式，适合深入拆解方法与实验'
    };
    const updateGuideHint = () => {
      if (guideHintEl) guideHintEl.innerText = GUIDE_HINTS[F.state.guideMode] || GUIDE_HINTS.quick;
    };
    updateGuideHint();

    guideQuickBtn.onclick = () => {
      F.state.guideMode = 'quick';
      setActiveMode([guideQuickBtn, guideFullBtn], guideQuickBtn);
      updateGuideHint();
    };
    guideFullBtn.onclick = () => {
      F.state.guideMode = 'full';
      setActiveMode([guideQuickBtn, guideFullBtn], guideFullBtn);
      updateGuideHint();
    };
    perspectiveButtons.forEach((btn) => {
      btn.onclick = () => {
        F.state.guidePerspective = btn.dataset.perspective || 'standard';
        setActiveMode(perspectiveButtons, btn);
      };
    });

    function renderSectionList() {
      const sections = F.extractor.extractSections();
      sectionList.innerHTML = '';
      if (!sections.length) {
        sectionList.innerHTML = '<div style="font-size:11px;color:#94a3b8;padding:4px;">未识别到章节</div>';
        sectionList.style.display = 'block';
        return;
      }
      sections.forEach((section) => {
        const paraCount = section.elements.filter((el) => !/^H[1-6]$/.test(el.tagName)).length;
        const item = document.createElement('label');
        item.className = 'section-item';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.dataset.id = section.id;
        const label = document.createElement('span');
        label.innerText = `${section.title} (${paraCount}段)`;
        item.append(checkbox, label);
        sectionList.appendChild(item);
      });
      sectionList.style.display = 'block';
    }

    function getTargetParagraphs() {
      const mode = F.state.transMode;
      if (mode === 'all') return F.extractor.getTranslatableParagraphs();
      if (mode === 'sections') {
        const checkedIds = new Set(
          Array.from(sectionList.querySelectorAll('input:checked')).map((cb) => cb.dataset.id)
        );
        if (!checkedIds.size) return [];
        const seen = new Set();
        const result = [];
        for (const section of F.extractor.extractSections()) {
          if (!checkedIds.has(section.id)) continue;
          for (const el of section.elements) {
            if (!seen.has(el)) { seen.add(el); result.push(el); }
          }
        }
        return result;
      }
      return F.extractor.getTranslatableParagraphs().filter((el) => {
        if (el.dataset.feiyuTranslated === '1') return false;
        const rect = el.getBoundingClientRect();
        const buffer = window.innerHeight * 0.5;
        return rect.bottom >= -buffer && rect.top <= window.innerHeight + buffer;
      });
    }

    if (transVisibleBtn) {
      transVisibleBtn.onclick = () => {
        F.state.transMode = 'visible';
        setActiveMode([transVisibleBtn, transSectionsBtn, transAllBtn], transVisibleBtn);
        sectionList.style.display = 'none';
      };
      transSectionsBtn.onclick = () => {
        F.state.transMode = 'sections';
        setActiveMode([transVisibleBtn, transSectionsBtn, transAllBtn], transSectionsBtn);
        renderSectionList();
      };
      transAllBtn.onclick = () => {
        F.state.transMode = 'all';
        setActiveMode([transVisibleBtn, transSectionsBtn, transAllBtn], transAllBtn);
        sectionList.style.display = 'none';
      };
    }

    // —— 配置同步与保存 ——
    function populateModels(providerKey, selectedModelId) {
      const provider = F.PROVIDERS[providerKey] || F.PROVIDERS.deepseek;
      modelSelect.innerHTML = '';
      provider.models.forEach((modelName) => {
        const option = document.createElement('option');
        option.value = modelName;
        option.innerText = modelName;
        modelSelect.appendChild(option);
      });
      if (selectedModelId && provider.models.includes(selectedModelId)) modelSelect.value = selectedModelId;
      customUrlWrap.style.display = providerKey === 'custom' ? 'block' : 'none';
      if (providerKey !== 'custom') apiUrlInput.value = provider.url;
    }

    function applyStoredConfig(cfg) {
      const providerKey = cfg.provider || 'deepseek';
      providerSelect.value = providerKey;
      populateModels(providerKey, cfg.model);
      apiUrlInput.value = cfg.apiUrl || F.PROVIDERS[providerKey]?.url || '';
      if (providerKey === 'custom' && cfg.model && !F.PROVIDERS.custom.models.includes(cfg.model)) {
        customModelInput.value = cfg.model;
      }
      apiKeyInput.value = cfg.apiKey || '';
    }

    providerSelect.onchange = () => populateModels(providerSelect.value);

    chrome.storage.local.get(['showPanel', 'provider', 'apiUrl', 'model', 'apiKey'], (cfg) => {
      if (cfg.showPanel === false) host.style.display = 'none';
      applyStoredConfig(cfg);
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.showPanel) {
        const visible = changes.showPanel.newValue !== false;
        host.style.display = visible ? 'block' : 'none';
        if (visible) panelBody.style.display = '';
      }
      if (changes.provider || changes.apiUrl || changes.model || changes.apiKey) {
        chrome.storage.local.get(['provider', 'apiUrl', 'model', 'apiKey'], applyStoredConfig);
      }
    });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'FEIYU_TOGGLE_PANEL') {
        host.style.display = msg.visible ? 'block' : 'none';
        if (msg.visible) panelBody.style.display = '';
        sendResponse?.({ ok: true });
      }
      if (msg?.type === 'FEIYU_CONTEXT_ACTION') {
        const selectedText = (msg.text || '').trim();
        if (selectedText) {
          host.style.display = 'block';
          chrome.storage.local.set({ showPanel: true });
          panelBody.style.display = '';
          runSelectionAction(msg.action === 'translate' ? 'translate' : 'explain', selectedText, null);
        }
        sendResponse?.({ ok: true });
      }
    });

    $('#btn-save-cfg').onclick = async () => {
      const providerKey = providerSelect.value;
      const finalUrl = providerKey === 'custom' ? apiUrlInput.value.trim() : F.PROVIDERS[providerKey].url;
      const finalModel =
        providerKey === 'custom' && customModelInput.value.trim()
          ? customModelInput.value.trim()
          : modelSelect.value;

      if (providerKey === 'custom' && finalUrl) {
        try {
          await chrome.permissions.request({ origins: [new URL(finalUrl).origin + '/*'] });
        } catch {}
      }

      chrome.storage.local.set(
        { provider: providerKey, apiUrl: finalUrl, model: finalModel, apiKey: apiKeyInput.value.trim() },
        () => {
          cfgBox.style.display = 'none';
          setTabStatus(activeTab, `已保存 (${F.PROVIDERS[providerKey].label} · ${finalModel})`);
        }
      );
    };

    // —— 顶栏操作与拖拽 ——
    let savedHostStyle = null;
    $('#btn-wide').onclick = () => {
      const isSidebar = cardEl.classList.toggle('sidebar');
      if (isSidebar) {
        savedHostStyle = { left: host.style.left, top: host.style.top, right: host.style.right };
        host.style.left = 'auto';
        host.style.right = '12px';
        host.style.top = '12px';
        host.style.height = 'calc(100vh - 24px)';
      } else {
        host.style.height = '';
        host.style.left = savedHostStyle?.left || 'auto';
        host.style.top = savedHostStyle?.top || '64px';
        host.style.right = savedHostStyle?.right || '20px';
      }
    };
    $('#btn-cfg').onclick = () => {
      cfgBox.style.display = cfgBox.style.display === 'block' ? 'none' : 'block';
    };
    $('#btn-min').onclick = () => {
      panelBody.style.display = panelBody.style.display === 'none' ? '' : 'none';
    };
    $('#btn-hide').onclick = () => {
      host.style.display = 'none';
      chrome.storage.local.set({ showPanel: false });
    };

    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;
    $('#drag-header').addEventListener('mousedown', (e) => {
      if (cardEl.classList.contains('sidebar')) return;
      dragging = true;
      const rect = host.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging || cardEl.classList.contains('sidebar')) return;
      host.style.right = 'auto';
      host.style.left = `${Math.max(0, e.clientX - offsetX)}px`;
      host.style.top = `${Math.max(0, e.clientY - offsetY)}px`;
    });
    document.addEventListener('mouseup', () => { dragging = false; });

    const toggleTransBtn = $('#btn-toggle-trans');
    const DISPLAY_CYCLE = [
      { mode: 'bilingual', label: '显示：双语', status: '当前显示：双语对照' },
      { mode: 'transOnly', label: '显示：仅译文', status: '当前显示：仅译文（已隐藏已译原文）' },
      { mode: 'origOnly', label: '显示：仅原文', status: '当前显示：仅原文（已隐藏译文）' }
    ];
    if (toggleTransBtn) {
      toggleTransBtn.innerText = DISPLAY_CYCLE[0].label;
      toggleTransBtn.onclick = () => {
        const curIdx = DISPLAY_CYCLE.findIndex((x) => x.mode === F.state.transDisplayMode);
        const next = DISPLAY_CYCLE[(curIdx + 1) % DISPLAY_CYCLE.length];
        F.state.transDisplayMode = next.mode;
        F.state.translationsHidden = next.mode === 'origOnly';
        toggleTransBtn.innerText = next.label;

        document.querySelectorAll('.feiyu-bilingual-box').forEach((box) => {
          box.style.display = next.mode === 'origOnly' ? 'none' : 'block';
          const orig = box.previousElementSibling;
          if (orig && orig.dataset.feiyuTranslated === '1') {
            if (next.mode === 'transOnly') {
              if (!Object.prototype.hasOwnProperty.call(orig.dataset, 'feiyuOrigDisplay')) {
                orig.dataset.feiyuOrigDisplay = orig.style.display || '';
              }
              orig.style.display = 'none';
            } else if (Object.prototype.hasOwnProperty.call(orig.dataset, 'feiyuOrigDisplay')) {
              orig.style.display = orig.dataset.feiyuOrigDisplay;
            }
          }
        });
        setTabStatus('trans', next.status);
      };
    }

    // —— 选区问答与截图粘贴（支持多轮连续追问与公式转 LaTeX） ——
    function renderQaThread(pendingReplyHtml = '') {
      const blocks = qaHistory.map((turn) =>
        turn.role === 'user'
          ? `<div style="margin:8px 0 4px;padding:6px 8px;background:#eff6ff;border-radius:6px;font-size:12px;color:#1e3a8a;"><strong>问：</strong>${F.render.escapeHtml(turn.display || turn.content)}</div>`
          : `<div style="margin:0 0 10px;">${F.render.renderMarkdownToHTML(turn.content)}</div>`
      );
      if (pendingReplyHtml) blocks.push(`<div style="margin:0 0 10px;">${pendingReplyHtml}</div>`);
      qaAnswer.innerHTML = blocks.join('');
      qaAnswer.scrollTop = qaAnswer.scrollHeight;
    }

    $('#qa-close').onclick = () => {
      qaAbortController?.abort();
      qaHistory = [];
      qaAnswer.innerHTML = '';
      qaContext.innerText = '';
      qaContext.style.display = 'none';
      qaInput.value = '';
      currentQaText = '';
      currentQaImageEl = null;
      currentQaImageDataUrl = null;
      qaImg.style.display = 'none';
      if (qaClearBtn) qaClearBtn.style.display = 'none';
      if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'none';
      setTabStatus('qa', '已清空问答记录');
    };

    async function runSelectionAction(actionType, selectedText, imgEl, customQuestion = '', imgDataUrlOverride = null) {
      host.style.display = 'block';
      chrome.storage.local.set({ showPanel: true });
      panelBody.style.display = '';
      switchTab('qa');
      currentQaText = selectedText || '';
      currentQaImageEl = imgEl || null;

      if (imgDataUrlOverride) {
        qaImg.src = imgDataUrlOverride;
        qaImg.style.display = 'block';
        if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'block';
      } else if (imgEl?.src) {
        qaImg.src = imgEl.src;
        qaImg.style.display = 'block';
        if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'block';
      } else if (!currentQaImageDataUrl) {
        qaImg.style.display = 'none';
        if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'none';
      }

      if (currentQaText) {
        qaContext.innerText = currentQaText.slice(0, 260) + (currentQaText.length > 260 ? '...' : '');
        qaContext.style.display = 'block';
      } else {
        qaContext.innerText = '';
        qaContext.style.display = 'none';
      }

      if (actionType === 'focus') {
        qaInput.focus();
        return;
      }

      qaAbortController?.abort();
      const controller = new AbortController();
      qaAbortController = controller;
      qaSendBtn.innerText = '停止';
      setTabStatus('qa', actionType === 'latex' ? '正在提取公式 LaTeX...' : 'AI 正在思考...');

      const imgDataUrl = imgDataUrlOverride || (imgEl ? await F.app.imageToDataUrl(imgEl) : null);
      const sysPrompt = F.prompts.buildSelectionSystemPrompt(actionType);

      let userPrompt = '';
      let displayLabel = '';
      if (actionType === 'latex') {
        userPrompt = '请识别图片中的所有数学公式，输出标准 LaTeX 代码块并简述关键符号。';
        displayLabel = '提取图中公式 LaTeX';
      } else if (actionType === 'translate') {
        userPrompt = `请翻译以下选中内容：\n\n${currentQaText}`;
        displayLabel = '翻译选中内容';
      } else if (actionType === 'explain') {
        userPrompt =
          `请结合具体通俗的例子（举例说明），深入浅出地解释以下论文片段` +
          `${currentQaText ? `：\n\n${currentQaText}` : '中的图表流程与核心原理。'}`;
        displayLabel = '举例解释选中内容';
      } else {
        let cachedPdf = Array.isArray(F.state.pdfPages) ? F.state.pdfPages : [];
        if (!currentQaText && !cachedPdf.length && F.state.isPdfPage) {
          setTabStatus('qa', '正在按需解析 PDF 页面用于检索...');
          try {
            cachedPdf = await F.app.getPdfPages(location.href);
          } catch {
            cachedPdf = [];
          }
        }
        let pdfCtx = '';
        if (!currentQaText && cachedPdf.length) {
          const retrieved = F.pdfSearch.retrieveRelevantPages(cachedPdf, customQuestion, 4, 6000);
          if (retrieved.context) {
            pdfCtx = `\n\n（已按本轮问题检索最相关的 PDF 页面：第 ${retrieved.pageNumbers.join('、')} 页，回答时请用 [Page X] 标注出处页码）：\n${retrieved.context}\n\n`;
          }
        }
        userPrompt =
          qaHistory.length
            ? `${pdfCtx}追问：${customQuestion}`
            : `针对以下论文内容${currentQaText ? `：\n「${currentQaText}」\n\n` : '（见附图或检索页面）：\n\n'}${pdfCtx}请回答问题：${customQuestion}`;
        displayLabel = customQuestion;
      }

      const historySnapshot = qaHistory.map(({ role, content }) => ({ role, content }));
      qaHistory.push({ role: 'user', content: userPrompt, display: displayLabel });
      renderQaThread('<p>正在分析，请稍候...</p>');

      const streamRenderer = createThrottledRenderer((partial) => {
        renderQaThread(F.render.renderMarkdownToHTML(partial));
      });

      try {
        const reply = await F.app.callAI(sysPrompt, userPrompt, imgDataUrl, {
          signal: controller.signal,
          history: historySnapshot,
          onDelta: (full) => streamRenderer.push(full)
        });
        streamRenderer.cancel();
        qaHistory.push({ role: 'assistant', content: reply });
        if (qaHistory.length > 12) qaHistory = qaHistory.slice(-12);
        renderQaThread();
        if (actionType === 'ask') qaInput.value = '';
        setTabStatus('qa', '解答完成（可继续追问）');
      } catch (err) {
        streamRenderer.cancel();
        if (err?.name === 'AbortError') {
          const partial = streamRenderer.latestText();
          if (partial) {
            qaHistory.push({ role: 'assistant', content: partial });
            renderQaThread();
          } else {
            qaHistory.pop();
            renderQaThread('<p>已停止生成。</p>');
          }
          setTabStatus('qa', '已停止生成');
        } else {
          qaHistory.pop();
          renderQaThread(`<p style="color:#dc2626;">解答失败：${F.render.escapeHtml(err.message)}</p>`);
          setTabStatus('qa', err.message, true);
        }
      } finally {
        if (qaAbortController === controller) {
          qaAbortController = null;
          qaSendBtn.innerText = '提问';
        }
      }
    }

    if (qaExtractLatexBtn) {
      qaExtractLatexBtn.onclick = () => {
        if (!currentQaImageDataUrl && !currentQaImageEl) return;
        runSelectionAction('latex', '', currentQaImageEl, '', currentQaImageDataUrl);
      };
    }

    qaSendBtn.onclick = () => {
      if (qaAbortController) {
        qaAbortController.abort();
        setTabStatus('qa', '正在停止...');
        return;
      }
      let questionText = qaInput.value.trim();
      if (!questionText && !currentQaImageDataUrl) return;
      if (!questionText) questionText = F.prompts.DEFAULT_IMG_QUESTION;
      runSelectionAction('ask', currentQaText, currentQaImageEl, questionText, currentQaImageDataUrl);
    };
    qaInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !qaAbortController) qaSendBtn.click();
    });

    function handleQaPaste(e) {
      if (e.defaultPrevented) return;
      const imgItem = Array.from(e.clipboardData?.items || []).find((it) => it.type?.startsWith('image/'));
      if (!imgItem) return;
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        currentQaImageDataUrl = reader.result;
        qaImg.src = reader.result;
        qaImg.style.display = 'block';
        if (qaClearBtn) qaClearBtn.style.display = 'block';
        if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'block';
        if (!currentQaText) {
          qaContext.innerText = '';
          qaContext.style.display = 'none';
        }
        setTabStatus('qa', '已粘贴截图，可直接提问（如：解释图中公式）');
        qaInput.focus();
      };
      reader.readAsDataURL(file);
    }
    qaInput.addEventListener('paste', handleQaPaste);
    qaBox.addEventListener('paste', handleQaPaste);

    if (qaClearBtn) {
      qaClearBtn.onclick = () => {
        currentQaImageDataUrl = null;
        qaImg.src = '';
        qaImg.style.display = 'none';
        qaClearBtn.style.display = 'none';
        if (qaExtractLatexBtn) qaExtractLatexBtn.style.display = 'none';
        if (!currentQaText) {
          qaContext.innerText = '';
          qaContext.style.display = 'none';
        }
      };
    }

    // —— 结构化导读（PDF / HTML） ——
    async function runPdfSummary(controller) {
      const isQuick = F.state.guideMode === 'quick';
      setSummaryStatus(isQuick ? '正在下载并解析 PDF（快速导读）...' : '正在下载并解析 PDF（全文导读）...');
      switchTab('summary');
      summaryBox.innerHTML = '<p>正在解析 PDF，请稍候...</p>';

      let streamRenderer = null;
      try {
        const fullText = await F.app.getPdfText(location.href, (i, total) => {
          setSummaryStatus(`正在解析 PDF 第 ${i}/${total} 页...`);
        });
        if (controller.signal.aborted) return;

        let bodyContent;
        if (isQuick) {
          const parts = fullText.split(/\n\[Page \d+\]\n/).filter((t) => t.trim());
          const head = parts.slice(0, 2).map((t, i) => `[Page ${i + 1}]\n${t}`).join('\n\n');
          const tailStart = Math.max(0, parts.length - 2);
          const tail = parts.slice(tailStart).map((t, i) => `[Page ${tailStart + i + 1}]\n${t}`).join('\n\n');
          bodyContent = `（快速导读：以下为论文开头与结尾部分）\n${head}\n\n……\n\n${tail}`;
        } else {
          bodyContent = fullText.slice(0, 36000);
        }

        const title = (document.title || 'PDF 论文').replace(/\.pdf$/i, '');
        const sysPrompt = F.prompts.buildSummarySystemPrompt({
          includeCodeHint: false,
          perspective: F.state.guidePerspective
        });
        const userPrompt = `论文标题：${title}\n\nPDF 文本内容：\n${bodyContent}`;

        setSummaryStatus('AI 正在生成导读...');
        streamRenderer = createThrottledRenderer((partial) => {
          summaryBox.innerHTML = F.render.renderMarkdownToHTML(partial);
        });
        const reply = await F.app.callAI(sysPrompt, userPrompt, null, {
          signal: controller.signal,
          onDelta: (full) => streamRenderer.push(full)
        });
        streamRenderer.cancel();
        latestMarkdown = `# ${title}\n\n> 原文链接：${location.href}\n\n${reply}`;
        summaryBox.innerHTML = F.render.renderMarkdownToHTML(reply);
        copyMdBtn.style.display = 'block';
        setSummaryStatus('导读生成完成');
      } catch (err) {
        streamRenderer?.cancel();
        if (err?.name === 'AbortError') {
          const partial = streamRenderer?.latestText() || '';
          const title = (document.title || 'PDF 论文').replace(/\.pdf$/i, '');
          if (partial) {
            latestMarkdown = `# ${title}\n\n> 原文链接：${location.href}\n\n${partial}`;
            summaryBox.innerHTML = F.render.renderMarkdownToHTML(partial);
            copyMdBtn.style.display = 'block';
          } else {
            summaryBox.innerHTML = '<p>已停止生成。</p>';
          }
          setSummaryStatus('已停止生成');
          return;
        }
        summaryBox.innerHTML = `<p style="color:#dc2626;">生成失败：${F.render.escapeHtml(err.message)}</p>`;
        setSummaryStatus(err.message, true);
      }
    }

    summaryBtn.onclick = async () => {
      if (summaryAbortController) {
        summaryAbortController.abort();
        setSummaryStatus('正在停止...');
        return;
      }

      const controller = new AbortController();
      summaryAbortController = controller;
      summaryBtn.innerText = '停止生成';

      let streamRenderer = null;
      let codeBannerHtml = '';
      try {
        if (isPdfPage) {
          await runPdfSummary(controller);
          return;
        }

        const info = F.extractor.extractPaperInfo();
        const { arxivId, title, pureAuthors, authorsText, abstractText, codeRepos, journal, doi, year, source } = info;
        let fullBodyText = info.fullBodyText;

        if (!abstractText && !fullBodyText) {
          setSummaryStatus('未检测到论文正文：本页可能仅提供 PDF 全文，或内容尚未加载完成', true);
          return;
        }

        if (!fullBodyText && F.state.guideMode === 'full') {
          const pdfUrl = F.extractor.getPdfUrl();
          if (pdfUrl) {
            setSummaryStatus('未检测到 HTML 全文，正在通过 PDF 提取正文...');
            switchTab('summary');
            summaryBox.innerHTML = '<p>正在下载并解析 PDF，请稍候...</p>';
            try {
              fullBodyText = await F.app.getPdfText(pdfUrl, (i, total) => {
                setSummaryStatus(`正在解析 PDF 第 ${i}/${total} 页...`);
              });
            } catch {
              fullBodyText = '';
            }
          }
        }
        if (controller.signal.aborted) {
          setSummaryStatus('已停止生成');
          return;
        }

        const isAbstractOnly = !fullBodyText;
        const isQuick = F.state.guideMode === 'quick' && !isAbstractOnly;
        const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(title)}`;
        codeBannerHtml = codeRepos.length
          ? `<div class="code-banner"><span>开源代码</span><a href="${codeRepos[0]}" target="_blank" rel="noopener noreferrer">${codeRepos[0].replace(/^https?:\/\//, '')}</a></div>`
          : `<div class="code-banner none"><span>无代码链接</span><a href="${googleSearchUrl}" target="_blank" rel="noopener noreferrer">Google 搜索论文</a></div>`;

        let bodyContent = fullBodyText;
        if (isQuick) {
          const bodySections = F.extractor.extractSections().filter((s) => s.id !== 'abstract');
          const toc = bodySections.map((s) => s.title).filter(Boolean);
          const conclusion =
            bodySections.find((s) => /conclusion|concluding|summary|remarks/i.test(s.title)) ||
            bodySections[bodySections.length - 1];
          const conclusionBody = conclusion
            ? conclusion.elements.map((el) => F.extractor.getCleanText(el)).filter(Boolean).join('\n')
            : '';
          bodyContent = `章节目录：\n${toc.join('\n')}\n\n` + (conclusion ? `结论节（${conclusion.title}）正文：\n${conclusionBody}` : '');
        }

        setSummaryStatus(isQuick ? '正在快速导读（摘要+目录+结论）...' : isAbstractOnly ? '正在基于摘要生成导读（本页无 HTML 全文，全文见 PDF）...' : '正在生成导读...');
        switchTab('summary');
        summaryBox.innerHTML = `${codeBannerHtml}<p>${isQuick ? '快速导读进行中，请稍候...' : isAbstractOnly ? '本页仅提供摘要与 PDF，正在基于摘要分析，请稍候...' : '正在分析全文，请稍候...'}</p>`;

        const sysPrompt = F.prompts.buildSummarySystemPrompt({
          includeCodeHint: true,
          perspective: F.state.guidePerspective
        });
        const repoHint = codeRepos.length ? codeRepos.join(' , ') : '无代码链接';
        const userPrompt =
          `论文标题：${title}\n作者信息：${authorsText || '未提取到'}\n代码链接：${repoHint}\n\n摘要：\n${abstractText}\n\n` +
          (isQuick
            ? `（快速导读模式：请基于以下章节目录与结论节概述全文要点）\n${bodyContent}`
            : fullBodyText ? `论文全文内容：\n${fullBodyText}` : '（注：本页未提供 HTML 全文，仅有摘要，请基于摘要作答）');

        streamRenderer = createThrottledRenderer((partial) => {
          summaryBox.innerHTML = codeBannerHtml + F.render.renderMarkdownToHTML(partial);
        });
        const reply = await F.app.callAI(sysPrompt, userPrompt, null, {
          signal: controller.signal,
          onDelta: (full) => streamRenderer.push(full)
        });
        streamRenderer.cancel();

        const codeLine = codeRepos.length ? `> 开源代码：${codeRepos[0]}\n` : '';
        latestMarkdown = `# ${title}\n\n> 原文链接：${location.href}\n${codeLine}\n${reply}`;
        summaryBox.innerHTML = codeBannerHtml + F.render.renderMarkdownToHTML(reply);
        copyMdBtn.style.display = 'block';
        setSummaryStatus('导读生成完成（已自动记录到已读列表）');

        F.app.saveReadingHistory({
          arxivId, title, authors: pureAuthors, url: location.href,
          codeRepo: codeRepos[0] || '', summary: reply, readAt: Date.now(),
          journal, doi, year, source
        });
      } catch (err) {
        streamRenderer?.cancel();
        if (err?.name === 'AbortError') {
          const partial = streamRenderer?.latestText() || '';
          summaryBox.innerHTML = partial
            ? codeBannerHtml + F.render.renderMarkdownToHTML(partial)
            : `${codeBannerHtml}<p>已停止生成。</p>`;
          setSummaryStatus('已停止生成');
          return;
        }
        summaryBox.innerHTML = `${codeBannerHtml}<p style="color:#dc2626;">生成失败：${F.render.escapeHtml(err.message)}</p>`;
        setSummaryStatus(err.message, true);
      } finally {
        if (summaryAbortController === controller) {
          summaryAbortController = null;
          summaryBtn.innerText = '生成导读';
        }
      }
    };

    copyMdBtn.onclick = async () => {
      if (!latestMarkdown) return;
      await navigator.clipboard.writeText(latestMarkdown);
      setSummaryStatus('已复制 Markdown 笔记');
    };

    // —— 双语翻译（PDF 页码 / HTML 段落） ——
    async function runPdfPageRangeTranslate() {
      const setTransStatus = (msg, isErr) => setTabStatus('trans', msg, isErr);
      const pages = F.prompts.parsePageRange(pdfRangeInput ? pdfRangeInput.value.trim() : '');
      if (!pages.length) {
        setTransStatus('请输入页码范围，如 1-2 或 1,3,5', true);
        return;
      }

      translating = true;
      F.state.stopBatchFlag = false;
      transAbortController = new AbortController();
      const activeController = transAbortController;
      transBtn.innerText = '停止翻译';
      switchTab('trans');
      pdfTransOut.innerHTML = '<p>正在提取指定页文本...</p>';

      let outHtml = '';
      try {
        const allPages = await F.app.getPdfPages(location.href, (i, total) => {
          setTransStatus(`正在解析 PDF 第 ${i}/${total} 页...`);
        });
        const sysPrompt = F.prompts.buildPdfTranslateSystemPrompt();

        for (let i = 0; i < pages.length; i++) {
          if (F.state.stopBatchFlag || activeController.signal.aborted) break;
          const page = pages[i];
          setTransStatus(`正在翻译第 ${page} 页（${i + 1}/${pages.length}）...`);
          const chunks = F.prompts.splitTextChunks(allPages[page - 1] || '', 8000);
          const pagePrefix = `${outHtml}<div class="pdf-chunk"><div class="pdf-page-tag">第 ${page} 页</div>`;
          let pageChunksHtml = '';

          for (const chunk of chunks) {
            if (F.state.stopBatchFlag || activeController.signal.aborted) break;
            const streamRenderer = createThrottledRenderer((partial) => {
              pdfTransOut.innerHTML = `${pagePrefix}${pageChunksHtml}${F.render.renderMarkdownToHTML(partial)}</div>`;
            });
            try {
              const translated = await F.app.callAI(sysPrompt, chunk, null, {
                signal: activeController.signal,
                onDelta: (full) => streamRenderer.push(full)
              });
              streamRenderer.cancel();
              pageChunksHtml += F.render.renderMarkdownToHTML(translated);
              pdfTransOut.innerHTML = `${pagePrefix}${pageChunksHtml}</div>`;
            } catch (chunkErr) {
              streamRenderer.cancel();
              if (chunkErr?.name === 'AbortError') {
                const partial = streamRenderer.latestText();
                if (partial) pageChunksHtml += F.render.renderMarkdownToHTML(partial);
                break;
              }
              throw chunkErr;
            }
          }
          if (pageChunksHtml) {
            outHtml += `<div class="pdf-chunk"><div class="pdf-page-tag">第 ${page} 页</div>${pageChunksHtml}</div>`;
          }
        }
        pdfTransOut.innerHTML = outHtml || '<p>已停止</p>';
        setTransStatus(F.state.stopBatchFlag || activeController.signal.aborted ? '已暂停翻译' : '页码翻译完成');
      } catch (err) {
        pdfTransOut.innerHTML = `<p style="color:#dc2626;">翻译失败：${F.render.escapeHtml(err.message)}</p>`;
        setTransStatus(err.message, true);
      } finally {
        translating = false;
        if (transAbortController === activeController) transAbortController = null;
        transBtn.innerText = '开始翻译';
      }
    }

    transBtn.onclick = async () => {
      const setTransStatus = (msg, isErr) => setTabStatus('trans', msg, isErr);
      if (translating) {
        F.state.stopBatchFlag = true;
        transAbortController?.abort();
        setTransStatus('正在停止...');
        return;
      }
      if (isPdfPage) {
        await runPdfPageRangeTranslate();
        return;
      }

      const targets = getTargetParagraphs();
      if (!targets.length) {
        const mode = F.state.transMode;
        setTransStatus(
          mode === 'sections' ? '请先勾选要翻译的章节' : mode === 'visible' ? '当前可见范围内没有未翻译段落' : '未找到可翻译段落',
          true
        );
        return;
      }

      translating = true;
      F.state.stopBatchFlag = false;
      transAbortController = new AbortController();
      const activeController = transAbortController;
      transBtn.innerText = '停止翻译';

      const stopped = await F.app.translateBatch(
        targets,
        (i, total) => setTransStatus(`正在翻译第 ${i + 1} / ${total} 段...`),
        activeController.signal
      );

      translating = false;
      if (transAbortController === activeController) transAbortController = null;
      transBtn.innerText = '开始翻译';
      setTransStatus(stopped ? '已暂停翻译' : '翻译完成');
    };

    // 挂载页内划词悬浮条、图表解释按钮与 HTML 引用编号悬浮预览
    F.selectionTools.attachSelectionToolbar(runSelectionAction);
    F.selectionTools.attachFigureExplainButtons(isScienceDirect, runSelectionAction);
    if (F.state.isHtmlPaper) F.selectionTools.attachCitationPreview();
  }

  F.panel = {
    mountPanel,
    attachInlineTranslateTriggers: () => F.selectionTools.attachInlineTranslateTriggers()
  };
})();
