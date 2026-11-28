// 飞羽 · B站学习助手 - Content Script：自动截 PPT 帧与离线图文讲义导出
// 独立职责模块：只负责 <video> 静默跳帧截取、面板内嵌图文卡片与自包含 HTML 讲义导出。
(() => {
  'use strict';

  const F = (window.FeiyuBili = window.FeiyuBili || {});
  const MAX_WIDTH = 960;
  const JPEG_QUALITY = 0.82;
  const SEEK_TIMEOUT_MS = 4000;
  const OFFSET_SECONDS = 2;

  function captureCurrentFrame(video) {
    if (!video || !video.videoWidth || !video.videoHeight) {
      throw new Error('视频画面尚未加载完成，请先播放一下视频再试');
    }
    const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  }

  function seekTo(video, targetSec, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('ABORTED'));
        return;
      }
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : targetSec + 1;
      const clamped = Math.min(Math.max(0, targetSec), Math.max(0, duration - 0.5));

      let done = false;
      const finish = (fn, arg) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        if (signal) signal.removeEventListener('abort', onAbort);
        fn(arg);
      };

      const onSeeked = () => {
        requestAnimationFrame(() => {
          setTimeout(() => finish(resolve), 120);
        });
      };
      const onAbort = () => finish(reject, new Error('ABORTED'));
      const timer = setTimeout(() => finish(resolve), SEEK_TIMEOUT_MS);

      video.addEventListener('seeked', onSeeked, { once: true });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      if (Math.abs(video.currentTime - clamped) < 0.2) {
        onSeeked();
      } else {
        video.currentTime = clamped;
      }
    });
  }

  // 从总结区域提取不重复的时间戳条目（间隔 < 4s 合并去重，避免重复截同一页 PPT）
  function collectOutlineTimestamps(containerEl, maxCount = 15) {
    if (!containerEl) return [];
    const btns = Array.from(containerEl.querySelectorAll('.ts-btn[data-sec]'));
    const items = [];
    const seenAnchors = new Set();

    for (const btn of btns) {
      if (items.length >= maxCount) break;
      const sec = Math.max(0, Number(btn.dataset.sec) || 0);
      const anchorEl = btn.closest('li, p') || btn.parentElement;
      if (!anchorEl || seenAnchors.has(anchorEl)) continue;
      if (items.some((it) => Math.abs(it.sec - sec) < 4)) continue;
      seenAnchors.add(anchorEl);
      items.push({ sec, anchorEl });
    }
    return items;
  }

  async function captureBatch(items, { onProgress, onFrame, signal } = {}) {
    const video = F.api.getVideoEl();
    if (!video) throw new Error('未找到页面视频播放器');
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('视频画面尚未加载，请先点击播放后再截帧');
    }

    const prevTime = video.currentTime;
    const prevPaused = video.paused;
    const prevMuted = video.muted;
    let captured = 0;

    video.muted = true;
    video.pause();

    try {
      for (let i = 0; i < items.length; i++) {
        if (signal?.aborted) break;
        const item = items[i];
        onProgress?.(i + 1, items.length, item.sec);
        await seekTo(video, item.sec + OFFSET_SECONDS, signal);
        if (signal?.aborted) break;
        try {
          const dataUrl = captureCurrentFrame(video);
          captured++;
          onFrame?.(item, dataUrl);
        } catch {
          // 单帧异常不阻塞后续节点
        }
      }
    } finally {
      try {
        video.currentTime = prevTime;
      } catch {}
      video.muted = prevMuted;
      if (!prevPaused) video.play().catch(() => {});
    }

    return { captured, total: items.length, aborted: Boolean(signal?.aborted) };
  }

  function mountFrameCard(anchorEl, sec, dataUrl, { onStatus } = {}) {
    if (!anchorEl) return;
    let card = anchorEl.querySelector('.frame-card');
    if (!card) {
      card = document.createElement('div');
      card.className = 'frame-card';
      card.innerHTML = `
        <img class="frame-img" alt="视频帧截图" />
        <div class="frame-actions">
          <span class="frame-time"></span>
          <button type="button" class="frame-act-btn" data-act="replace" title="把播放器拖到清晰画面后点此替换">用当前画面替换</button>
          <button type="button" class="frame-act-btn" data-act="remove">移除</button>
        </div>
      `;
      card.addEventListener('click', (e) => {
        const btn = e.target.closest('.frame-act-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        if (btn.dataset.act === 'remove') {
          card.remove();
          onStatus?.('已移除该张截图');
        } else if (btn.dataset.act === 'replace') {
          try {
            const video = F.api.getVideoEl();
            const fresh = captureCurrentFrame(video);
            const curSec = Math.floor(video.currentTime || 0);
            card.querySelector('.frame-img').src = fresh;
            card.querySelector('.frame-time').textContent = `画面 ${F.api.formatTime(curSec)}`;
            onStatus?.(`已替换为 ${F.api.formatTime(curSec)} 处的当前画面`);
          } catch (err) {
            onStatus?.(err.message || '替换失败', true);
          }
        }
      });
      anchorEl.appendChild(card);
    }
    card.querySelector('.frame-img').src = dataUrl;
    card.querySelector('.frame-time').textContent = `画面 ${F.api.formatTime(sec)}`;
  }

  function sanitizeFilename(name) {
    return String(name || '飞羽讲义')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }

  function exportHandoutHtml({ video, summaryEl }) {
    if (!summaryEl || !summaryEl.innerHTML.trim()) {
      throw new Error('请先生成视频总结');
    }
    const clone = summaryEl.cloneNode(true);
    clone.querySelectorAll('.frame-actions').forEach((el) => el.remove());

    const title = video?.title || 'B 站学习讲义';
    const upName = video?.upName || '未知';
    const url = video?.bvid
      ? `https://www.bilibili.com/video/${video.bvid}/${video.p > 1 ? '?p=' + video.p : ''}`
      : location.href;
    const esc = F.render.escapeHtml;

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)} - 飞羽图文讲义</title>
<style>
  body { margin: 0; background: #f8fafc; color: #0f172a; font: 15px/1.75 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .doc { max-width: 820px; margin: 28px auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px 36px; }
  h1 { margin: 0 0 10px; font-size: 22px; line-height: 1.4; }
  .meta { font-size: 13px; color: #64748b; padding-bottom: 16px; border-bottom: 1px solid #e2e8f0; margin-bottom: 20px; }
  .meta a { color: #2563eb; text-decoration: none; }
  h2 { font-size: 17px; margin: 22px 0 10px; padding-left: 10px; border-left: 3px solid #2b67ff; }
  ul, ol { padding-left: 20px; }
  li { margin: 10px 0; }
  .ts-btn { display: inline-block; background: #eef2ff; color: #2b67ff; border: 1px solid #c7d2fe; border-radius: 4px; padding: 0 6px; font-size: 12px; font-weight: 700; margin-right: 4px; }
  .frame-card { margin: 8px 0 14px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: #0f172a; break-inside: avoid; }
  .frame-img { display: block; width: 100%; height: auto; }
  .foot { margin-top: 28px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
  @media print {
    body { background: #fff; }
    .doc { margin: 0; border: none; padding: 0; max-width: none; }
  }
</style>
</head>
<body>
  <article class="doc">
    <h1>${esc(title)}</h1>
    <div class="meta">UP主：${esc(upName)}　·　原视频：<a href="${esc(url)}" target="_blank">${esc(url)}</a></div>
    ${clone.innerHTML}
    <div class="foot">由 飞羽 · B站学习助手 生成（可在浏览器按 Ctrl+P 另存为 PDF）</div>
  </article>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `飞羽讲义-${sanitizeFilename(title)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  }

  F.frames = {
    captureCurrentFrame,
    collectOutlineTimestamps,
    captureBatch,
    mountFrameCard,
    exportHandoutHtml
  };
})();
