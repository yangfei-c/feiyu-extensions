'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const EXTENSIONS = ['feiyu-arxiv-copilot', 'feiyu-bilibili-copilot'];
let errors = 0;

function fail(msg) {
  console.error('[FAIL]', msg);
  errors++;
}

function ok(msg) {
  console.log('[OK]', msg);
}

function walkJs(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'lib') walkJs(full, list);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      list.push(full);
    }
  }
  return list;
}

function loadProviders(extDir) {
  const constantsPath = path.join(extDir, 'src/config/constants.js');
  const code = fs.readFileSync(constantsPath, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: constantsPath });
  const ns = Object.values(sandbox.window).find((v) => v && typeof v === 'object' && v.PROVIDERS);
  return ns ? ns.PROVIDERS : null;
}

const providerSnapshots = new Map();

for (const ext of EXTENSIONS) {
  const extDir = path.join(ROOT, ext);
  const manifestPath = path.join(extDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(`${ext}: 缺少 manifest.json`);
    continue;
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    fail(`${ext}: manifest.json 解析失败 (${err.message})`);
    continue;
  }

  if (manifest.manifest_version !== 3) {
    fail(`${ext}: manifest_version 必须为 3，当前为 ${manifest.manifest_version}`);
  } else {
    ok(`${ext}: manifest_version=3 (v${manifest.version})`);
  }

  // 校验 manifest 引用的所有本地文件存在
  const referenced = [];
  if (manifest.icons) referenced.push(...Object.values(manifest.icons));
  if (manifest.action?.default_popup) referenced.push(manifest.action.default_popup);
  if (manifest.action?.default_icon) referenced.push(...Object.values(manifest.action.default_icon));
  if (manifest.background?.service_worker) referenced.push(manifest.background.service_worker);
  for (const cs of manifest.content_scripts || []) {
    if (Array.isArray(cs.js)) referenced.push(...cs.js);
    if (Array.isArray(cs.css)) referenced.push(...cs.css);
  }
  for (const war of manifest.web_accessible_resources || []) {
    if (Array.isArray(war.resources)) referenced.push(...war.resources);
  }

  for (const rel of new Set(referenced)) {
    if (!fs.existsSync(path.join(extDir, rel))) {
      fail(`${ext}: manifest 引用了不存在的文件 -> ${rel}`);
    }
  }

  // 语法校验 src/ 下全部 JS
  const jsFiles = walkJs(path.join(extDir, 'src'));
  for (const file of jsFiles) {
    try {
      new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
    } catch (err) {
      fail(`${ext}: JS 语法错误 ${path.relative(ROOT, file)} -> ${err.message}`);
    }
  }
  ok(`${ext}: ${jsFiles.length} 个 JS 文件语法校验通过`);

  const providers = loadProviders(extDir);
  if (!providers) {
    fail(`${ext}: 未在 src/config/constants.js 中找到 PROVIDERS 定义`);
  } else {
    providerSnapshots.set(ext, JSON.stringify(providers));
  }
}

// 校验各扩展 PROVIDERS 配置一致，防止服务商/模型列表漂移
const uniqueProviders = new Set(providerSnapshots.values());
if (uniqueProviders.size > 1) {
  fail('各扩展的 PROVIDERS 模型配置不一致，请统一 src/config/constants.js 中的 PROVIDERS');
} else if (uniqueProviders.size === 1) {
  ok('各扩展 PROVIDERS 服务商与模型列表一致');
}

if (errors > 0) {
  console.error(`\n校验失败：共 ${errors} 项错误`);
  process.exit(1);
}
console.log('\n全部扩展校验通过');
