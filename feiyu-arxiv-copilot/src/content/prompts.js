// 飞羽 · 学术论文助手 - 提示词模板与文本分段工具
(() => {
  'use strict';

  const F = (window.FeiyuArxiv = window.FeiyuArxiv || {});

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

  function buildSummarySystemPrompt({ includeCodeHint = true, perspective = 'standard' } = {}) {
    if (perspective === 'reviewer') {
      return (
        '你是一名顶会资深审稿人，请以客观严谨的审稿视角评估这篇论文，用简体中文输出：\n' +
        '## 核心贡献与新意\n' +
        '## 主要问题与弱点（Major Concerns）\n' +
        '## 实验与基线漏洞\n' +
        '## 可验证的改进建议\n' +
        '要求：全部基于论文已有内容，不得臆造未出现的数据；行内公式用 $...$。' +
        F.PROMPT_DENOISE
      );
    }
    if (perspective === 'reproduce') {
      return (
        '你是一名算法复现工程师，请从这篇论文中提取一份可落地的复现清单，用简体中文输出：\n' +
        '## 代码与数据获取\n' +
        '## 模型结构与关键公式\n' +
        '## 超参数与训练细节（未披露项请明确标注“文中未给出”）\n' +
        '## 硬件与算力成本估算\n' +
        '## 复现避坑要点\n' +
        '要求：忠实于原文，不得编造数值；行内公式用 $...$。' +
        F.PROMPT_DENOISE
      );
    }
    if (perspective === 'slides') {
      return (
        '你是科研组会汇报助教，请把这篇论文整理成一份 6~8 页的组会 PPT 汇报大纲（简体中文）：\n' +
        '每页按「## 第 X 页：页面标题」组织，给出 3~4 条精炼要点以及建议配图/表格说明，结尾给出 2 个听众最可能追问的问题及应答思路。\n' +
        '要求：克制干练，不要套话；行内公式用 $...$。' +
        F.PROMPT_DENOISE
      );
    }

    const codeRule = includeCodeHint
      ? '3. 开源情况若有链接则给出，无则仅写“无代码链接”。作者背景需先列作者姓名，再结合已知学术背景及文中脚注补充所属机构与研究方向。\n' +
        '4. 行内数学符号请使用简洁规范的 $...$ 格式（避免复杂宏）。\n' +
        '5. '
      : '3. 行内数学符号请使用简洁规范的 $...$ 格式（避免复杂宏）。\n' +
        '4. ';

    return (
      '你是一名资深计算机与人工智能科研学者，请用自然、专业、克制的中文学术笔记风格总结这篇论文。' +
      '要求：\n' +
      '1. 严禁使用“一句话定位”“核弹级”等模板词汇，严禁在标题里带括号解释。\n' +
      '2. 严格按以下小节顺序输出：\n' +
      '## 开源情况\n' +
      '## 作者背景\n' +
      '## 研究动机\n' +
      '## 方法与核心公式\n' +
      '## 实验与消融分析\n' +
      '## 局限与后续思路\n' +
      codeRule +
      F.PROMPT_DENOISE
    );
  }

  function buildSelectionSystemPrompt(actionType) {
    if (actionType === 'latex') {
      return (
        '你是精准的 LaTeX 数学公式识别专家。请识别图片中的所有数学公式，严格输出可直接粘贴编译的标准 LaTeX 代码。\n' +
        '要求：\n' +
        '1. 先用 ```latex 代码块输出纯净公式代码，不要掺杂多余解释；\n' +
        '2. 若有多个公式，按顺序列出；\n' +
        '3. 代码块后可用 1~2 句话简述核心符号含义。'
      );
    }
    if (actionType === 'translate') {
      return (
        '你是学术论文翻译专家。请将选中的英文论文内容精准翻译为流畅严谨的简体中文。' +
        '约束：1. 保留 Transformer、Attention 等通用英文术语；2. 行内公式使用简洁的 $...$ 格式；3. 仅输出译文。' +
        F.PROMPT_REFERENCES
      );
    }
    return (
      '请直接切入核心内容作答，不要开场白、角色设定或套话。' +
      '严禁出现“作为你的科研导师”“掰开揉碎”“一句话大白话翻译”“导师拓展”等表述，也不要花哨标题或堆砌 emoji。' +
      '解释公式或段落时，用克制清晰的「核心含义 / 符号说明 / 实例演示」结构直接输出；' +
      '行内公式使用简洁的 $...$ 格式。'
    );
  }

  function buildPdfTranslateSystemPrompt() {
    return (
      '你是学术论文翻译专家。请将以下论文文本精准翻译为流畅严谨的简体中文，保留专有名词缩写，仅输出译文。' +
      F.PROMPT_DENOISE +
      F.PROMPT_REFERENCES
    );
  }

  // 解析页码范围（如 "1-2"、"1,3,5"、"3"），返回有序页码数组
  function parsePageRange(rangeText) {
    const pages = new Set();
    const parts = String(rangeText || '').split(/[,，\s]+/).filter(Boolean);
    for (const part of parts) {
      const match = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = parseInt(match[2], 10);
        for (let page = Math.min(start, end); page <= Math.max(start, end); page++) {
          pages.add(page);
        }
      } else if (/^\d+$/.test(part)) {
        pages.add(parseInt(part, 10));
      }
    }
    return Array.from(pages).sort((a, b) => a - b);
  }

  // 将文本按段落切块，避免单次请求过长
  function splitTextChunks(text, maxChunkSize) {
    const paragraphs = String(text || '').split(/\n+/).filter((line) => line.trim());
    const chunks = [];
    let current = '';
    for (const paragraph of paragraphs) {
      if ((current + paragraph).length > maxChunkSize && current) {
        chunks.push(current.trim());
        current = paragraph;
      } else {
        current = (current ? current + '\n' : '') + paragraph;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks.length ? chunks : [String(text || '').slice(0, maxChunkSize)];
  }

  F.prompts = {
    DEFAULT_IMG_QUESTION: '请识别并详细解释图中的公式或图表内容（若为公式请给出直观含义与推导说明）',
    createThrottledRenderer,
    buildSummarySystemPrompt,
    buildSelectionSystemPrompt,
    buildPdfTranslateSystemPrompt,
    parsePageRange,
    splitTextChunks
  };
})();
