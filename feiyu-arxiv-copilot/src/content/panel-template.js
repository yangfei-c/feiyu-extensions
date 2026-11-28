// 飞羽 · 学术论文助手 - 悬浮面板 HTML 模板
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});

  function buildPanelHtml({ css, isPdfPage }) {
    const translateControlsHtml = isPdfPage
      ? `
        <div class="pdf-range-row">
          <span class="mode-label">页码</span>
          <input id="pdf-range" type="text" placeholder="如 1-2 或 1,3,5" />
        </div>
      `
      : `
        <div class="mode-row">
          <span class="mode-label">范围</span>
          <button class="mode-btn active" id="trans-visible" title="省钱推荐：仅翻译视口内未翻译段落">当前可见段</button>
          <button class="mode-btn" id="trans-sections" title="勾选要翻译的章节">按章节</button>
          <button class="mode-btn" id="trans-all" title="全篇逐段翻译">全篇</button>
        </div>
        <div class="section-list" id="section-list" style="display:none;"></div>
        <button class="btn-ghost btn-block" id="btn-toggle-trans" title="隐藏/显示译文">显隐</button>
      `;

    const translateOutputHtml = isPdfPage
      ? '<div class="pdf-trans-out" id="pdf-trans-out"></div>'
      : '<div class="trans-hint">译文将逐段显示在页面原文下方，可点「显隐」切换。</div>';

    return `
      <style>${css}</style>
      <div class="card" id="main-card">
        <div class="header" id="drag-header">
          <div class="title">飞羽 · 学术论文助手</div>
          <div class="actions">
            <span id="btn-wide" title="全高侧边栏 / 紧凑浮窗">⤢</span>
            <span id="btn-cfg" title="模型设置">⚙</span>
            <span id="btn-min" title="折叠">—</span>
            <span id="btn-hide" title="隐藏面板（可在右上角扩展图标重新开启）">✕</span>
          </div>
        </div>
        <div class="tabs" id="tabs">
          <button class="tab active" data-tab="summary">导读</button>
          <button class="tab" data-tab="trans">译文</button>
          <button class="tab" data-tab="qa">问答</button>
        </div>
        <div class="body" id="panel-body">
          <div class="cfg-box" id="cfg-box">
            <label>服务商</label>
            <select id="sel-provider">
              <option value="deepseek">DeepSeek</option>
              <option value="openai">OpenAI</option>
              <option value="custom">自定义接口</option>
            </select>

            <label>模型</label>
            <select id="sel-model"></select>

            <div id="custom-url-wrap" style="display:none;">
              <label>接口地址</label>
              <input id="inp-url" type="text" placeholder="https://xxx/v1/chat/completions" />
              <label>自定义模型名（留空则用上方所选）</label>
              <input id="inp-custom-model" type="text" placeholder="例如 deepseek-v4-pro" />
            </div>

            <label>API Key</label>
            <input id="inp-key" type="password" placeholder="sk-..." />
            <button class="btn-primary btn-block" id="btn-save-cfg">保存配置</button>
          </div>

          <div class="tab-panel active" id="tab-summary">
            <div class="mode-row">
              <span class="mode-label">导读</span>
              <button class="mode-btn active" id="guide-quick">摘要快读</button>
              <button class="mode-btn" id="guide-full">全文精读</button>
            </div>
            <div class="mode-row" style="margin-top:4px;">
              <span class="mode-label">视角</span>
              <button class="mode-btn active" data-perspective="standard">标准</button>
              <button class="mode-btn" data-perspective="reviewer">审稿挑刺</button>
              <button class="mode-btn" data-perspective="reproduce">复现清单</button>
              <button class="mode-btn" data-perspective="slides">组会提纲</button>
            </div>
            <div class="guide-hint" id="guide-hint">仅分析摘要，适合快速筛论文</div>
            <button class="btn-primary btn-block" id="btn-summary">生成导读</button>
            <div class="status" id="status-summary"></div>
            <div class="summary-box" id="summary-box"></div>
            <button class="btn-outline" id="btn-copy-md" style="display:none;">复制 Markdown 笔记</button>
          </div>

          <div class="tab-panel" id="tab-trans">
            ${translateControlsHtml}
            <button class="btn-green btn-block" id="btn-translate">开始翻译</button>
            <div class="status" id="status-trans"></div>
            ${translateOutputHtml}
          </div>

          <div class="tab-panel" id="tab-qa">
            <div class="qa-box" id="qa-box">
              <div class="qa-head">
                <strong>选区与多轮问答</strong>
                <span id="qa-close" title="清空当前问答与上下文">清空</span>
              </div>
              <div class="qa-img-wrap" id="qa-img-wrap">
                <img id="qa-img" class="qa-img-preview" />
                <span id="qa-clear-img" class="qa-clear-img" title="清除已粘贴的图片" style="display:none;">✕</span>
              </div>
              <button class="btn-ghost btn-block" id="qa-extract-latex" style="display:none;margin-bottom:6px;">一键提取图中公式 LaTeX 代码</button>
              <div class="qa-context" id="qa-context"></div>
              <div class="qa-input-row">
                <input id="qa-input" type="text" placeholder="输入问题（支持多轮追问，也可 Ctrl+V 粘贴公式截图）" />
                <button class="btn-primary" id="qa-send">提问</button>
              </div>
              <div class="status" id="status-qa"></div>
              <div class="qa-hint">支持在 PDF 中按 Win+Shift+S 截图后在此 Ctrl+V 粘贴识图 / 转 LaTeX</div>
              <div class="qa-answer" id="qa-answer"></div>
            </div>
          </div>

          <div class="footer-note">支持 arXiv / ScienceDirect / PubMed / Nature / IEEE / ACM / OpenReview / 本地 PDF</div>
        </div>
      </div>
    `;
  }

  F.panelTemplate = { buildPanelHtml };
})();
