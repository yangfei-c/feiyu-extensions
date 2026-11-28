// 飞羽 · 学术论文助手 - Background Service Worker
const AI_TIMEOUT_MS = 90000;
const PDF_TIMEOUT_MS = 45000;
const MAX_PDF_BYTES = 40 * 1024 * 1024;
const PDF_HOST_ALLOWLIST = new Set([
  'arxiv.org',
  'ar5iv.labs.arxiv.org',
  'www.sciencedirect.com',
  'ars.els-cdn.com',
  'www.nature.com',
  'ieeexplore.ieee.org',
  'dl.acm.org',
  'openreview.net'
]);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'FEIYU_AI_REQUEST') {
    handleAiRequest(msg.payload, sendResponse);
    return true;
  }
  if (msg?.type === 'FEIYU_FETCH_PDF') {
    handleFetchPdf(msg.payload, sendResponse);
    return true;
  }
  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'FEIYU_AI_STREAM') return;
  let controller = null;
  let disconnected = false;

  const safePost = (msg) => {
    if (disconnected) return;
    try {
      port.postMessage(msg);
    } catch {}
  };

  port.onDisconnect.addListener(() => {
    disconnected = true;
    controller?.abort();
  });

  port.onMessage.addListener(async (msg) => {
    if (msg?.type === 'ABORT') {
      controller?.abort();
      return;
    }
    if (msg?.type !== 'START') return;

    controller?.abort();
    controller = new AbortController();
    const active = controller;

    try {
      const content = await executeAiStream(msg.payload, active.signal, (delta, full) => {
        safePost({ type: 'DELTA', delta, full });
      });
      if (active.signal.aborted) {
        safePost({ type: 'ABORTED' });
      } else {
        safePost({ type: 'DONE', content });
      }
    } catch (err) {
      if (active.signal.aborted) {
        safePost({ type: 'ABORTED' });
      } else {
        safePost({ type: 'ERROR', error: formatAiError(err) });
      }
    }
  });
});

// 右键划词菜单（仅限学术论文网站与本地 PDF）
const CTX_DOC_PATTERNS = [
  'https://arxiv.org/*',
  'https://ar5iv.labs.arxiv.org/*',
  'https://www.sciencedirect.com/*',
  'https://*.sciencedirectassets.com/*',
  'https://pubmed.ncbi.nlm.nih.gov/*',
  'https://www.nature.com/*',
  'https://ieeexplore.ieee.org/*',
  'https://dl.acm.org/*',
  'https://openreview.net/*',
  'file:///*.pdf'
];

const CTX_MENUS = [
  { id: 'feiyu-ctx-translate', title: '飞羽：翻译选中内容' },
  { id: 'feiyu-ctx-ask', title: '飞羽：AI 解释/问答选中内容' }
];

function ensureContextMenus() {
  CTX_MENUS.forEach((m) => {
    chrome.contextMenus.create(
      {
        id: m.id,
        title: m.title,
        contexts: ['selection'],
        documentUrlPatterns: CTX_DOC_PATTERNS
      },
      () => {
        // 重复创建时忽略错误（菜单按 id 幂等）
        void chrome.runtime.lastError;
      }
    );
  });
}

chrome.runtime.onInstalled.addListener(ensureContextMenus);
ensureContextMenus();

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const text = (info.selectionText || '').trim();
  if (!text || !tab?.id) return;
  const action = info.menuItemId === 'feiyu-ctx-translate' ? 'translate' : 'ask';
  chrome.tabs.sendMessage(tab.id, {
    type: 'FEIYU_CONTEXT_ACTION',
    action,
    text
  }).catch(() => {});
});

function validateAiUrl(rawUrl) {
  let target;
  try {
    target = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('请填写有效的接口地址');
  }
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if (target.protocol !== 'https:' && !(isLocal && target.protocol === 'http:')) {
    throw new Error('接口地址须使用 HTTPS（本机调试可使用 HTTP）');
  }
  return target.href;
}

function formatHttpError(status) {
  if (status === 401 || status === 403) return '接口拒绝了请求，请检查 API Key 和模型权限';
  if (status === 429) return '接口限流，请稍后重试';
  if (status === 400 || status === 404 || status === 422) {
    return '接口未接受请求，请检查 API 地址、模型名称与图片输入支持';
  }
  return `模型接口返回 HTTP ${status}`;
}

function formatAiError(err) {
  if (!err) return '网络请求失败';
  if (err.name === 'TimeoutError') return '请求超时，请重试';
  if (err.name === 'TypeError') return '无法连接接口，请检查网络和 API 地址';
  if (err.name === 'SyntaxError') return '接口返回了无法识别的内容';
  return err.message || '网络请求失败';
}

function buildAiRequestBody(payload, stream) {
  const { model, systemPrompt, userPrompt, imageDataUrl, history } = payload || {};
  let targetModel = model || 'deepseek-flash';
  if (imageDataUrl && targetModel === 'deepseek-v4-pro') {
    targetModel = 'deepseek-flash';
  }
  const userContent = imageDataUrl
    ? [
        { type: 'text', text: userPrompt },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    : userPrompt;

  const historyMessages = Array.isArray(history)
    ? history
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-10)
    : [];

  return {
    model: targetModel,
    temperature: 0.2,
    stream,
    messages: [
      { role: 'system', content: systemPrompt },
      ...historyMessages,
      { role: 'user', content: userContent }
    ]
  };
}

async function executeAiStream(payload, abortSignal, onDelta) {
  const { url, apiKey } = payload || {};
  const validUrl = validateAiUrl(url);
  if (!apiKey) throw new Error('请先填写 API Key');

  const timeoutSignal = AbortSignal.timeout(AI_TIMEOUT_MS);
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;

  const res = await fetch(validUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'text/event-stream',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(buildAiRequestBody(payload, true)),
    signal
  });

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(formatHttpError(res.status));
  }

  let full = '';
  const append = (piece) => {
    if (typeof piece !== 'string' || !piece) return;
    full += piece;
    onDelta?.(piece, full);
  };

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const data = await res.json();
    append(data?.choices?.[0]?.message?.content);
  } else {
    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    let pending = '';

    const processEvent = (rawEvent) => {
      const dataStr = rawEvent
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
        .trim();
      if (!dataStr) return false;
      if (dataStr === '[DONE]') return true;
      const chunk = JSON.parse(dataStr);
      if (chunk.error) throw new Error('模型服务中断了回答，请重试');
      append(chunk?.choices?.[0]?.delta?.content);
      return false;
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const events = pending.split(/\r?\n\r?\n/);
        pending = events.pop() || '';
        if (events.some(processEvent)) break;
        if (done) {
          if (pending.trim()) processEvent(pending);
          break;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  const trimmed = full.trim();
  if (!trimmed) throw new Error('AI 返回内容为空');
  return trimmed;
}

async function handleAiRequest(payload, sendResponse) {
  try {
    const content = await executeAiStream(payload, null, null);
    sendResponse({ ok: true, content });
  } catch (err) {
    sendResponse({ ok: false, error: formatAiError(err) });
  }
}

function isAllowedPdfUrl(rawUrl) {
  let target;
  try {
    target = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (target.protocol !== 'https:') return false;
  return (
    PDF_HOST_ALLOWLIST.has(target.hostname) ||
    target.hostname.endsWith('.sciencedirectassets.com')
  );
}

// 代内容脚本下载 PDF 二进制（Service Worker 具备 host_permissions，可跨域抓取），
// 以 base64 返回，规避内容脚本的 CORS 限制。
async function handleFetchPdf(payload, sendResponse) {
  try {
    const { url } = payload || {};
    if (!url) {
      sendResponse({ ok: false, error: '缺少 PDF 地址' });
      return;
    }
    if (!isAllowedPdfUrl(url)) {
      sendResponse({ ok: false, error: '该 PDF 地址不在允许的学术域名白名单内' });
      return;
    }
    const res = await fetch(url, {
      credentials: 'omit',
      signal: AbortSignal.timeout(PDF_TIMEOUT_MS)
    });
    if (!res.ok) {
      sendResponse({ ok: false, error: `PDF 下载失败：HTTP ${res.status}` });
      return;
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_PDF_BYTES) {
      await res.body?.cancel().catch(() => {});
      sendResponse({ ok: false, error: 'PDF 文件超过 40 MB 上限，暂不支持在线解析' });
      return;
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_PDF_BYTES) {
      sendResponse({ ok: false, error: 'PDF 文件超过 40 MB 上限，暂不支持在线解析' });
      return;
    }
    sendResponse({
      ok: true,
      base64: arrayBufferToBase64(buf),
      contentType: res.headers.get('content-type') || ''
    });
  } catch (err) {
    sendResponse({
      ok: false,
      error: err?.name === 'TimeoutError' ? 'PDF 下载超时，请重试' : err?.message || 'PDF 下载失败'
    });
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
