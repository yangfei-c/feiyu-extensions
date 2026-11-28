// 飞羽 · B站学习助手 - AI 流式请求客户端与中断控制
(() => {
  'use strict';

  const F = (window.FeiyuBili = window.FeiyuBili || {});
  const activeStreams = { summary: null, reply: null, qa: null };

  function makeAbortError() {
    const err = new Error('已停止生成');
    err.name = 'AbortError';
    return err;
  }

  function abortStream(slot) {
    if (!activeStreams[slot]) return false;
    activeStreams[slot].abort();
    activeStreams[slot] = null;
    return true;
  }

  function abortAllStreams() {
    abortStream('summary');
    abortStream('reply');
    abortStream('qa');
  }

  function createThrottledRenderer(renderFn, delay = 80) {
    let timer = null;
    let latestText = '';
    return {
      push(text) {
        latestText = text;
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            renderFn(latestText);
          }, delay);
        }
      },
      cancel() {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      latestText() {
        return latestText;
      }
    };
  }

  function callAI(systemPrompt, userPrompt, imageDataUrl = null, options = {}) {
    const { onDelta, signal, history } = options || {};
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(makeAbortError());
        return;
      }

      chrome.storage.local.get(['provider', 'apiUrl', 'model', 'apiKey'], (cfg) => {
        if (signal?.aborted) {
          reject(makeAbortError());
          return;
        }
        const apiKey = (cfg.apiKey || '').trim();
        const provider = cfg.provider || 'deepseek';
        const url = (cfg.apiUrl || F.PROVIDERS[provider]?.url || F.PROVIDERS.deepseek.url).trim();
        const model = (cfg.model || F.PROVIDERS[provider]?.models[0] || 'deepseek-flash').trim();

        if (!apiKey) {
          reject(new Error('请先点击右上角设置填写 API Key'));
          return;
        }
        if (!url) {
          reject(new Error('请填写有效的接口地址'));
          return;
        }

        let settled = false;
        let port;
        try {
          port = chrome.runtime.connect({ name: 'FEIYU_AI_STREAM' });
        } catch (err) {
          reject(new Error(err?.message || '无法连接扩展后台，请刷新页面重试'));
          return;
        }

        const finish = (fn, arg) => {
          if (settled) return;
          settled = true;
          if (signal) signal.removeEventListener('abort', onAbort);
          try { port.disconnect(); } catch {}
          fn(arg);
        };

        const onAbort = () => {
          try { port.postMessage({ type: 'ABORT' }); } catch {}
          finish(reject, makeAbortError());
        };

        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        port.onMessage.addListener((msg) => {
          if (settled) return;
          if (msg?.type === 'DELTA') onDelta?.(msg.full || '', msg.delta || '');
          else if (msg?.type === 'DONE') finish(resolve, msg.content || '');
          else if (msg?.type === 'ABORTED') finish(reject, makeAbortError());
          else if (msg?.type === 'ERROR') finish(reject, new Error(msg.error || '请求失败'));
        });

        port.onDisconnect.addListener(() => {
          if (settled) return;
          finish(reject, new Error(chrome.runtime.lastError?.message || '连接中断，请重试'));
        });

        try {
          port.postMessage({
            type: 'START',
            payload: { url, apiKey, model, systemPrompt, userPrompt, imageDataUrl, history }
          });
        } catch (err) {
          finish(reject, new Error(err?.message || '发送请求失败'));
        }
      });
    });
  }

  F.aiClient = {
    activeStreams,
    abortStream,
    abortAllStreams,
    createThrottledRenderer,
    callAI
  };
})();
