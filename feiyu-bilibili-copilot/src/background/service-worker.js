// 飞羽 · B站学习助手 - Background Service Worker
// 职责：代理 AI 请求（支持 SSE 流式输出）；代理 B 站接口请求（携带登录态 Cookie，规避内容脚本的跨域限制）。
const AI_TIMEOUT_MS = 90000;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'FEIYU_AI_REQUEST') {
    handleAiRequest(msg.payload, sendResponse);
    return true;
  }
  if (msg?.type === 'FEIYU_BILI_FETCH') {
    handleBiliFetch(msg.payload, sendResponse);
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

function validateAiUrl(rawUrl) {
  let target;
  try {
    target = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('请先填写有效的接口地址');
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
  // 图像输入需要支持视觉的模型；deepseek-v4-pro 不支持图片时回退到 deepseek-flash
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

// 允许代理的 B 站域名白名单（防止被任意地址利用）
const BILI_HOST_ALLOWLIST = ['api.bilibili.com', 'aisubtitle.hdslb.com'];

// 代理 B 站 / 字幕 JSON 请求。
// credentials: 'include' 用于复用用户在 bilibili.com 的登录 Cookie（字幕、评论依赖登录态）。
async function handleBiliFetch(payload, sendResponse) {
  try {
    const { url, responseType = 'json' } = payload || {};
    if (!url) {
      sendResponse({ ok: false, error: '缺少请求地址' });
      return;
    }

    let target;
    try {
      target = new URL(url);
    } catch {
      sendResponse({ ok: false, error: '请求地址无效' });
      return;
    }
    if (target.protocol !== 'https:' || !BILI_HOST_ALLOWLIST.includes(target.hostname)) {
      sendResponse({ ok: false, error: '该地址不在允许的请求白名单内' });
      return;
    }

    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { 'Accept': responseType === 'text' ? '*/*' : 'application/json' }
    });

    if (responseType === 'text') {
      const text = await res.text();
      sendResponse({ ok: res.ok, status: res.status, text });
      return;
    }

    const data = await res.json().catch(() => null);
    if (!data) {
      sendResponse({ ok: false, status: res.status, error: `接口返回非 JSON（HTTP ${res.status}）` });
      return;
    }
    sendResponse({ ok: true, status: res.status, data });
  } catch (err) {
    sendResponse({ ok: false, error: err?.message || '请求失败' });
  }
}
