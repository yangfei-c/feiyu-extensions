// 飞羽 · B站学习助手 - 悬浮面板 HTML 模板
(() => {
  'use strict';

  const F = (window.FeiyuBili = window.FeiyuBili || {});

  function buildPanelHtml(css) {
    return `
      <style>${css}</style>
      <div class="card" id="main-card">
        <div class="header" id="drag-header">
          <div class="title-wrap">
            <div class="title">飞羽 · B站学习助手</div>
            <div class="title-video" id="hdr-video">正在读取视频信息...</div>
          </div>
          <div class="actions">
            <span id="btn-wide" title="全高侧边栏 / 紧凑浮窗">⤢</span>
            <span id="btn-cfg" title="模型设置">⚙</span>
            <span id="btn-min" title="折叠">—</span>
            <span id="btn-hide" title="隐藏面板（可在右上角扩展图标重新开启）">✕</span>
          </div>
        </div>
        <div class="tabs" id="tabs">
          <button class="tab active" data-tab="summary">总结</button>
          <button class="tab" data-tab="reply">热评</button>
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

          <div class="video-info" id="video-info">
            <div class="vi-title" id="vi-title">正在读取视频信息...</div>
            <div class="vi-meta" id="vi-meta"></div>
          </div>

          <div class="tab-panel active" id="tab-summary">
            <div class="status" id="status-summary">就绪</div>
            <div class="hint" id="sub-hint">
              请先在 B 站右上角登录账号以读取 AI 字幕（或点击下方按钮尝试用弹幕生成概览）。
              <div><button class="hint-btn" id="btn-danmaku">用弹幕生成概览</button></div>
            </div>
            <div class="mode-row">
              <span class="mode-label">模式</span>
              <button class="mode-btn active" data-summary-mode="summary">学习笔记</button>
              <button class="mode-btn" data-summary-mode="quiz">自测复习题</button>
              <button class="mode-btn" data-summary-mode="steps">实操清单</button>
            </div>
            <button class="btn-primary btn-block" id="btn-summary">生成总结</button>
            <div class="summary-box" id="summary-box"></div>
            <div class="summary-actions" id="summary-actions">
              <button class="btn-green" id="btn-capture-frames" title="自动截取分段大纲对应时间点的视频 PPT 画面">补全 PPT 截图</button>
              <button class="btn-ghost" id="btn-insert-frame" title="把当前播放画面直接插入到讲义末尾">插当前帧</button>
              <button class="btn-ghost" id="btn-export-html" title="导出离线图文讲义 HTML（可打印存 PDF）">导出图文讲义</button>
              <button class="btn-outline" id="btn-copy-md">复制 Markdown</button>
            </div>
            <div class="debug-box" id="debug-box" style="display:none;">
              <div class="debug-head" id="debug-toggle">排查信息（点击展开）</div>
              <pre id="debug-content" style="display:none;"></pre>
            </div>
            <div class="subs-row" id="subs-row" style="display:none;">
              <button class="btn-ghost" id="btn-toggle-subs" style="flex:1;">查看原文字幕</button>
              <button class="btn-ghost" id="btn-copy-subs" style="flex:none;">复制全部</button>
            </div>
            <input id="subs-search" class="subs-search" type="text" placeholder="搜索字幕关键词，点击时间戳跳转..." style="display:none;" />
            <div class="subs-list" id="subs-list" style="display:none;"></div>
          </div>

          <div class="tab-panel" id="tab-reply">
            <div class="status" id="status-reply"></div>
            <button class="btn-primary btn-block" id="btn-load-comments">拉取高赞评论</button>
            <div class="comment-list" id="comment-list"></div>
            <button class="btn-ghost btn-block" id="btn-summarize-comments">AI 提炼课代表笔记</button>
            <div class="summary-box" id="reply-summary"></div>
          </div>

          <div class="tab-panel" id="tab-qa">
            <div class="status" id="status-qa"></div>
            <div class="qa-box">
              <div class="qa-head">
                <strong>视频问答</strong>
                <span id="qa-clear" style="cursor:pointer;color:#94a3b8;">✕</span>
              </div>
              <div class="qa-context" id="qa-context">已读取字幕后将作为问答上下文</div>
              <div class="qa-paste-hint">在输入框内按 Ctrl + V 可粘贴视频截图，随问题一起发送</div>
              <div class="qa-img-wrap" id="qa-img-wrap" style="display:none;">
                <img id="qa-img" class="qa-img-preview" alt="截图预览" />
                <span id="qa-img-clear" class="qa-img-clear">移除截图</span>
              </div>
              <div class="qa-input-row">
                <input id="qa-input" type="text" placeholder="就视频内容提问，如：第 3 分钟讲了什么" />
                <button class="btn-primary" id="qa-send">提问</button>
              </div>
              <div class="qa-answer" id="qa-answer"></div>
            </div>
          </div>

          <div class="footer-note">支持 bilibili.com 视频页 · 需自行配置模型 API Key</div>
        </div>
      </div>
    `;
  }

  F.panelTemplate = { buildPanelHtml };
})();
