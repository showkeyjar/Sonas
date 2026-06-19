import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { applyProjectEnv, derivePortFromAdapterUrl, parseEnvFile } from './env-loader.mjs';

const { loadedFiles } = applyProjectEnv();

const rootDir = process.cwd();
const envLocalPath = path.join(rootDir, '.env.local');
const envExamplePath = path.join(rootDir, '.env.example');
const adapterUrl = String(process.env.VITE_IMAGE_BACKEND_URL || 'http://127.0.0.1:8787').trim();
const adapterEnabled = String(process.env.VITE_ENABLE_COMFY_ADAPTER || 'false').trim().toLowerCase() === 'true';
const openaiConfigured = Boolean(String(process.env.VITE_OPENAI_API_KEY || '').trim());
const unsplashConfigured = Boolean(String(process.env.VITE_UNSPLASH_ACCESS_KEY || '').trim());
const comfyBaseUrl = String(process.env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').trim();
const ollamaBaseUrl = String(process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim();
const ollamaModel = String(process.env.OLLAMA_MODEL || 'qwen3:8b').trim();
const pythonBin = String(process.env.PYTHON_BIN || 'python').trim();
const whisperModel = String(process.env.WHISPER_MODEL || 'large-v3-turbo').trim();
const whisperModelPath = String(process.env.WHISPER_MODEL_PATH || '').trim();
const whisperLanguage = String(process.env.WHISPER_LANGUAGE || 'zh').trim();
const comfyCheckpoint = String(process.env.COMFYUI_CHECKPOINT || 'sd_xl_base_1.0.safetensors').trim();
const expectedServerPort = derivePortFromAdapterUrl(adapterUrl) || 8787;
const jsonMode = process.argv.includes('--json');
const writeEnvLocalMode = process.argv.includes('--write-env-local');
const writeEnvPatchMode = process.argv.includes('--write-env-patch');
const applyEnvPatchMode = process.argv.includes('--apply-env-patch');
const recommendedEnvLocalPath = path.join(rootDir, '.env.local.sonas.recommended');
const recommendedEnvPatchPath = path.join(rootDir, '.env.local.sonas.patch');

function parseOllamaSizeTag(modelName) {
  const match = String(modelName || '').toLowerCase().match(/(\d+(?:\.\d+)?)b\b/);
  return match ? Number(match[1]) : null;
}

const OLLAMA_MODEL_EQUIVALENTS = [
  ['qwen3:4b', 'gemma3n:e4b', 'gemma3:4b'],
  ['qwen3:8b', 'gemma3:12b'],
  ['qwen3:14b', 'gemma3:27b'],
];

const MODEL_STRATEGY_CATALOG = {
  starter: {
    profileLabel: '极速试跑',
    deploymentTrack: 'mainline',
    deploymentLabel: '轻量落地主线',
    detail: '更适合新机器首跑、笔记本环境和先验证全链路的阶段，目标是今天就把 Sonas 稳定跑起来。',
  },
  balanced: {
    profileLabel: '推荐平衡',
    deploymentTrack: 'mainline',
    deploymentLabel: '默认单机主线',
    detail: '普通单机优先走这条主线最稳妥，先把持续彩排、可复现和好排障放在模型新旧之前。',
  },
  quality: {
    profileLabel: '质量优先',
    deploymentTrack: 'exploration',
    deploymentLabel: '高配探索路径',
    detail: '更适合强桌面机和高配实验环境，用来继续验证更高质量、更前沿的本地模型，而不是普通单机的第一默认值。',
  },
};

const DEFAULT_MAINLINE_RECOVERY = {
  whisperModel: 'large-v3-turbo',
  ollamaModel: 'qwen3:8b',
};

function inferModelStrategy(whisperModelName, ollamaModelName) {
  const whisper = String(whisperModelName || '').trim().toLowerCase();
  const ollama = String(ollamaModelName || '').trim().toLowerCase();

  let profileId = 'balanced';
  if (whisper.includes('distil-large-v3') || OLLAMA_MODEL_EQUIVALENTS[0].includes(ollama)) {
    profileId = 'starter';
  } else if ((!whisper.includes('turbo') && whisper.includes('large-v3')) || OLLAMA_MODEL_EQUIVALENTS[2].includes(ollama)) {
    profileId = 'quality';
  } else if (OLLAMA_MODEL_EQUIVALENTS[1].includes(ollama)) {
    profileId = 'balanced';
  }

  const profile = MODEL_STRATEGY_CATALOG[profileId];
  const title = profile.deploymentTrack === 'exploration'
    ? `当前更接近 ${profile.deploymentLabel}`
    : `当前建议优先走 ${profile.deploymentLabel}`;
  const summary = `${profile.profileLabel} · Whisper ${whisperModelName} · Ollama ${ollamaModelName || '未对齐'}`;
  const recommendation = profile.deploymentTrack === 'exploration'
    ? '先确认这台机器已经稳定跑顺 Sonas 的本地链路，再继续把更重或更新的本地模型放进这一档验证。'
    : '如果你的目标是尽快稳定彩排，优先继续收敛到这条主线，比直接追更重的前沿模型更划算。';

  return {
    profileId,
    profileLabel: profile.profileLabel,
    deploymentTrack: profile.deploymentTrack,
    deploymentLabel: profile.deploymentLabel,
    title,
    detail: profile.detail,
    summary,
    recommendation,
  };
}

function getEquivalentOllamaModels(configuredModel) {
  const normalizedConfigured = String(configuredModel || '').trim().toLowerCase();
  const group = OLLAMA_MODEL_EQUIVALENTS.find((items) => items.includes(normalizedConfigured));
  if (!group) {
    return [];
  }
  return group.filter((item) => item !== normalizedConfigured);
}

function pickBestOllamaModel(configuredModel, availableModels) {
  const configured = String(configuredModel || '').trim().toLowerCase();
  if (!configured || availableModels.length === 0) {
    return { model: null, reason: null };
  }

  const exactMatch = availableModels.find((item) => item === configured);
  if (exactMatch) {
    return { model: exactMatch, reason: 'exact' };
  }

  const family = configured.split(':')[0];
  const familyMatches = availableModels.filter((item) => item.startsWith(family));
  if (familyMatches.length > 0) {
    const configuredSize = parseOllamaSizeTag(configured);
    const familyModel = [...familyMatches]
      .sort((left, right) => {
        const leftSize = parseOllamaSizeTag(left);
        const rightSize = parseOllamaSizeTag(right);

        if (configuredSize !== null && leftSize !== null && rightSize !== null) {
          return Math.abs(leftSize - configuredSize) - Math.abs(rightSize - configuredSize);
        }

        if (configuredSize !== null && leftSize !== null) {
          return -1;
        }

        if (configuredSize !== null && rightSize !== null) {
          return 1;
        }

        return left.localeCompare(right);
      })[0];
    return { model: familyModel, reason: 'family' };
  }

  const equivalentMatches = getEquivalentOllamaModels(configured);
  const equivalentModel = equivalentMatches.find((item) => availableModels.includes(item));
  if (equivalentModel) {
    return { model: equivalentModel, reason: 'equivalent-tier' };
  }

  const configuredSize = parseOllamaSizeTag(configured);
  const fallbackModel = [...availableModels]
    .sort((left, right) => {
      const leftSize = parseOllamaSizeTag(left);
      const rightSize = parseOllamaSizeTag(right);

      if (configuredSize !== null && leftSize !== null && rightSize !== null) {
        return Math.abs(leftSize - configuredSize) - Math.abs(rightSize - configuredSize);
      }

      if (configuredSize !== null && leftSize !== null) {
        return -1;
      }

      if (configuredSize !== null && rightSize !== null) {
        return 1;
      }

      return left.localeCompare(right);
    })[0];

  return { model: fallbackModel, reason: 'closest-size' };
}

function withTimeout(promiseFactory, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${label} timeout after ${timeoutMs}ms`)), timeoutMs);

  return promiseFactory(controller.signal)
    .finally(() => clearTimeout(timer));
}

async function fetchJson(url, timeoutMs = 5000) {
  try {
    const response = await withTimeout(
      (signal) => fetch(url, { signal }),
      timeoutMs,
      url,
    );

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}`, status: response.status };
    }

    return {
      ok: true,
      data: await response.json(),
      status: response.status,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function runPythonHealthCheck() {
  const childEnv = { ...process.env };

  return new Promise((resolve) => {
    const child = spawn(pythonBin, ['server/local_asr.py', '--health'], {
      cwd: rootDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (payload) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(payload);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish({
        ok: false,
        error: 'python health check timeout',
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    }, 120000);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      finish({
        ok: false,
        error: error.message,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const trimmedStdout = stdout.trim();
      try {
        const parsed = trimmedStdout ? JSON.parse(trimmedStdout) : null;
        finish({
          ok: code === 0 && Boolean(parsed?.ok),
          code,
          data: parsed,
          stdout: trimmedStdout,
          stderr: stderr.trim(),
        });
      } catch {
        finish({
          ok: false,
          code,
          error: trimmedStdout || stderr.trim() || 'invalid health response',
          stdout: trimmedStdout,
          stderr: stderr.trim(),
        });
      }
    });
  });
}

function buildStatus(id, label, level, detail, actions = []) {
  return { id, label, level, detail, actions };
}

function buildRunbookStep(id, title, status, reason, commands = [], verify = null) {
  return { id, title, status, reason, commands, verify };
}

function buildBackupStamp() {
  const now = new Date();
  const parts = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ];
  return `${parts[0]}${parts[1]}${parts[2]}-${parts[3]}${parts[4]}${parts[5]}`;
}

function buildRecommendedEnvLocalContent(options) {
  const {
    modelStrategy,
    adapterUrl: nextAdapterUrl,
    adapterEnabled: nextAdapterEnabled,
    serverPort,
    comfyBaseUrl: nextComfyBaseUrl,
    comfyCheckpoint: nextComfyCheckpoint,
    ollamaBaseUrl: nextOllamaBaseUrl,
    ollamaModel: nextOllamaModel,
    whisperModel: nextWhisperModel,
    whisperModelPath: nextWhisperModelPath,
    whisperLanguage: nextWhisperLanguage,
    openaiConfigured: nextOpenaiConfigured,
    unsplashConfigured: nextUnsplashConfigured,
  } = options;

  return [
    '# Generated by Sonas doctor',
    '# Review and merge into .env.local as needed.',
    ...(modelStrategy
      ? [
          `# Strategy: ${modelStrategy.title}`,
          `# Track: ${modelStrategy.deploymentLabel}`,
          `# Detail: ${modelStrategy.detail}`,
          `# Recommendation: ${modelStrategy.recommendation}`,
        ]
      : []),
    `VITE_ENABLE_COMFY_ADAPTER=${nextAdapterEnabled ? 'true' : 'false'}`,
    `VITE_IMAGE_BACKEND_URL=${nextAdapterUrl}`,
    nextOpenaiConfigured ? 'VITE_OPENAI_API_KEY=<keep-your-current-openai-key>' : 'VITE_OPENAI_API_KEY=',
    nextUnsplashConfigured ? 'VITE_UNSPLASH_ACCESS_KEY=<keep-your-current-unsplash-key>' : 'VITE_UNSPLASH_ACCESS_KEY=',
    '',
    '# Backend runtime',
    `PORT=${serverPort}`,
    `COMFYUI_BASE_URL=${nextComfyBaseUrl}`,
    `COMFYUI_CHECKPOINT=${nextComfyCheckpoint}`,
    `OLLAMA_BASE_URL=${nextOllamaBaseUrl}`,
    `OLLAMA_MODEL=${nextOllamaModel}`,
    `WHISPER_MODEL=${nextWhisperModel}`,
    `WHISPER_MODEL_PATH=${nextWhisperModelPath}`,
    `WHISPER_LANGUAGE=${nextWhisperLanguage}`,
    'WHISPER_DEVICE=auto',
    'WHISPER_COMPUTE_TYPE=auto',
    '',
  ].join('\n');
}

function buildRecommendedEnvPatchContent(currentValues, recommendedValues, modelStrategy = null) {
  const optionalKeys = new Set([
    'VITE_OPENAI_API_KEY',
    'VITE_UNSPLASH_ACCESS_KEY',
  ]);
  const ignoredPlaceholderValues = new Set([
    '<keep-your-current-openai-key>',
    '<keep-your-current-unsplash-key>',
  ]);

  const changedEntries = Object.entries(recommendedValues)
    .filter(([key, value]) => !optionalKeys.has(key) && !ignoredPlaceholderValues.has(value))
    .filter(([key, value]) => String(currentValues[key] || '') !== value);

  if (changedEntries.length === 0) {
    return {
      content: [
        '# Sonas recommended patch',
        ...(modelStrategy
          ? [
              `# Strategy: ${modelStrategy.title}`,
              `# Track: ${modelStrategy.deploymentLabel}`,
            ]
          : []),
        '# Current .env.local already matches the machine-specific recommendation.',
        '',
      ].join('\n'),
      itemCount: 0,
    };
  }

  return {
    content: [
      '# Sonas recommended patch',
      ...(modelStrategy
        ? [
            `# Strategy: ${modelStrategy.title}`,
            `# Track: ${modelStrategy.deploymentLabel}`,
            `# Recommendation: ${modelStrategy.recommendation}`,
          ]
        : []),
      '# Apply only the keys below into .env.local.',
      ...changedEntries.map(([key, value]) => `${key}=${value}`),
      '',
    ].join('\n'),
    itemCount: changedEntries.length,
  };
}

function applyEnvAssignmentsToFile(filePath, assignments) {
  const originalExists = fs.existsSync(filePath);
  const originalContent = originalExists ? fs.readFileSync(filePath, 'utf8') : '';
  const originalLines = originalContent.length > 0 ? originalContent.split(/\r?\n/u) : [];
  const touchedKeys = new Set();

  const updatedLines = originalLines.map((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return rawLine;
    }

    const normalized = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const separatorIndex = normalized.indexOf('=');
    if (separatorIndex <= 0) {
      return rawLine;
    }

    const key = normalized.slice(0, separatorIndex).trim();
    if (!(key in assignments)) {
      return rawLine;
    }

    touchedKeys.add(key);
    return `${key}=${assignments[key]}`;
  });

  const missingEntries = Object.entries(assignments).filter(([key]) => !touchedKeys.has(key));
  const nextLines = [...updatedLines];

  if (missingEntries.length > 0 && nextLines.length > 0 && nextLines[nextLines.length - 1].trim().length > 0) {
    nextLines.push('');
  }
  for (const [key, value] of missingEntries) {
    nextLines.push(`${key}=${value}`);
  }

  const nextContent = `${nextLines.join('\n').replace(/\n+$/u, '')}\n`;
  if (nextContent === originalContent) {
    return {
      changed: false,
      backupPath: null,
      appliedCount: 0,
    };
  }

  let backupPath = null;
  if (originalExists) {
    backupPath = path.join(rootDir, `.env.local.sonas.backup-${buildBackupStamp()}`);
    fs.writeFileSync(backupPath, originalContent, 'utf8');
  }

  fs.writeFileSync(filePath, nextContent, 'utf8');
  return {
    changed: true,
    backupPath,
    appliedCount: Object.keys(assignments).length,
  };
}

function computeReadiness({ whisperOk, ollamaOk, comfyOk }) {
  let score = 5;
  score += whisperOk ? 35 : 0;
  score += ollamaOk ? 30 : openaiConfigured ? 18 : 0;
  score += comfyOk ? 25 : openaiConfigured ? 15 : unsplashConfigured ? 10 : 0;
  score += unsplashConfigured ? 5 : 0;

  if (whisperOk && ollamaOk && comfyOk) {
    return {
      score,
      label: '可直接彩排',
      detail: '本地语音、本地语义和本地图像链路都已就绪。',
    };
  }

  if ((whisperOk || openaiConfigured) && (ollamaOk || openaiConfigured) && (comfyOk || openaiConfigured || unsplashConfigured)) {
    return {
      score,
      label: '可试跑，建议补配置',
      detail: '核心链路基本能跑通，但仍有本地能力或回退链路需要补齐。',
    };
  }

  return {
    score,
    label: '仅基础可用',
    detail: '更适合先排障或用文本兜底，再开始正式彩排。',
  };
}

function printRunbook(report) {
  console.log('Runbook:');
  for (const [index, step] of report.runbook.entries()) {
    const marker = step.status === 'done' ? '[Done]' : step.status === 'optional' ? '[Optional]' : '[Do]';
    console.log(`${index + 1}. ${marker} ${step.title}`);
    console.log(`   ${step.reason}`);
    for (const command of step.commands) {
      console.log(`   Command: ${command}`);
    }
    if (step.verify) {
      console.log(`   Verify: ${step.verify}`);
    }
  }
  console.log('');
}

function printTextReport(report) {
  console.log('Sonas Doctor');
  console.log(`Root: ${report.rootDir}`);
  console.log(`Env Files: ${report.loadedFiles.length > 0 ? report.loadedFiles.join(', ') : 'none'}`);
  console.log(`Readiness: ${report.readiness.label} (${report.readiness.score}/100)`);
  console.log(report.readiness.detail);
  if (report.modelStrategy) {
    console.log(`Model Strategy: ${report.modelStrategy.title}`);
    console.log(`${report.modelStrategy.summary}`);
    console.log(report.modelStrategy.detail);
    console.log(`Recommendation: ${report.modelStrategy.recommendation}`);
  }
  console.log('');
  printRunbook(report);
  console.log('Checks:');
  for (const item of report.statuses) {
    const prefix = item.level === 'ok' ? '[OK]' : item.level === 'warn' ? '[WARN]' : item.level === 'fail' ? '[FAIL]' : '[INFO]';
    console.log(`${prefix} ${item.label}: ${item.detail}`);
    for (const action of item.actions) {
      console.log(`  - ${action}`);
    }
  }

  console.log('');
  console.log('Notes:');
  console.log('- doctor checks local runtime and backend health, but cannot verify browser Web Speech support from the terminal.');
  console.log(`- npm run server will follow VITE_IMAGE_BACKEND_URL port ${report.expectedServerPort} when PORT is not set.`);
  if (!report.generatedEnvLocal?.written && report.generatedEnvLocal?.command) {
    console.log(`- to generate a machine-specific env template, run ${report.generatedEnvLocal.command}.`);
  }
  if (!report.generatedEnvPatch?.written && report.generatedEnvPatch?.command) {
    console.log(`- to generate a minimal .env.local patch, run ${report.generatedEnvPatch.command}.`);
  }
  if (!report.appliedEnvPatch?.applied && report.appliedEnvPatch?.command) {
    console.log(`- to apply the minimal patch with an automatic backup, run ${report.appliedEnvPatch.command}.`);
  }
}

async function main() {
  const statuses = [];

  statuses.push(
    buildStatus(
      'env-local',
      '.env.local',
      fs.existsSync(envLocalPath) ? 'ok' : 'warn',
      fs.existsSync(envLocalPath)
        ? '已发现本机配置文件，前端与本地诊断会优先使用它。'
        : '.env.local 不存在，将主要依赖默认值或 shell 环境变量。',
      fs.existsSync(envLocalPath)
        ? []
        : fs.existsSync(envExamplePath)
          ? ['复制 .env.example 为 .env.local，再按机器情况补齐配置。']
          : ['手动创建 .env.local，并至少填入 VITE_IMAGE_BACKEND_URL / VITE_ENABLE_COMFY_ADAPTER。'],
    ),
  );

  const adapterHealth = adapterEnabled
    ? await fetchJson(`${adapterUrl.replace(/\/$/, '')}/health`, 5000)
    : { ok: false, error: 'adapter disabled' };
  const comfyHealth = await fetchJson(`${comfyBaseUrl.replace(/\/$/, '')}/system_stats`, 5000);
  const ollamaHealth = await fetchJson(`${ollamaBaseUrl.replace(/\/$/, '')}/api/tags`, 5000);
  const whisperHealth = await runPythonHealthCheck();

  const adapterReachable = adapterEnabled && adapterHealth.ok;
  const adapterPayload = adapterHealth.ok ? adapterHealth.data : null;
  const adapterWhisperOk = Boolean(adapterPayload?.localAsr?.ok);
  const adapterOllamaOk = Boolean(adapterPayload?.ollama?.ok);
  const adapterComfyOk = Boolean(adapterPayload?.comfyui?.ok);
  const adapterComfyCheckpointOk = adapterPayload?.comfyui?.checkpointAvailable !== false;
  const whisperOk = Boolean(whisperHealth.data?.ok);
  const comfyOk = comfyHealth.ok;
  const ollamaOk = ollamaHealth.ok;
  const availableOllamaModels = Array.isArray(ollamaHealth.data?.models)
    ? ollamaHealth.data.models
      .map((item) => String(item?.name || item?.model || '').trim().toLowerCase())
      .filter(Boolean)
    : [];
  const configuredOllamaModelAvailable = availableOllamaModels.includes(ollamaModel.toLowerCase());
  const ollamaResolution = pickBestOllamaModel(ollamaModel, availableOllamaModels);
  const suggestedOllamaModel = ollamaResolution.model;
  const effectiveOllamaModel = configuredOllamaModelAvailable ? ollamaModel : suggestedOllamaModel;
  const effectiveWhisperModel = String(whisperHealth.data?.default_model || whisperModel).trim();
  const effectiveWhisperModelPath = String(
    whisperHealth.data?.resolved_model_path
    || whisperModelPath
    || adapterPayload?.localAsr?.suggestedModelPath
    || path.join(rootDir, 'output', 'models', `faster-whisper-${effectiveWhisperModel}`)
  ).trim();
  const effectiveComfyCheckpoint = String(adapterPayload?.comfyui?.checkpoint || comfyCheckpoint).trim();
  const modelStrategy = inferModelStrategy(effectiveWhisperModel, effectiveOllamaModel || ollamaModel);
  const recommendedEnvLocalContent = buildRecommendedEnvLocalContent({
    modelStrategy,
    adapterUrl,
    adapterEnabled: adapterEnabled || adapterReachable || comfyOk,
    serverPort: expectedServerPort,
    comfyBaseUrl,
    comfyCheckpoint: effectiveComfyCheckpoint,
    ollamaBaseUrl,
    ollamaModel: effectiveOllamaModel || ollamaModel,
    whisperModel: effectiveWhisperModel,
    whisperModelPath: effectiveWhisperModelPath,
    whisperLanguage,
    openaiConfigured,
    unsplashConfigured,
  });
  const currentEnvValues = fs.existsSync(envLocalPath)
    ? parseEnvFile(fs.readFileSync(envLocalPath, 'utf8'))
    : {};
  const recommendedEnvValues = parseEnvFile(recommendedEnvLocalContent);
  const recommendedEnvPatch = buildRecommendedEnvPatchContent(currentEnvValues, recommendedEnvValues, modelStrategy);
  const recommendedEnvPatchValues = parseEnvFile(recommendedEnvPatch.content);
  const adapterComfyBaseUrl = adapterPayload?.comfyui?.baseUrl || comfyBaseUrl;

  statuses.push(
    buildStatus(
      'adapter-config',
      'Adapter Config',
      adapterEnabled ? 'ok' : 'warn',
      adapterEnabled
        ? `前端已启用本地 adapter，目标地址 ${adapterUrl}。`
        : '前端尚未启用本地 adapter，只能依赖浏览器语音和云端/静态回退。',
      adapterEnabled
        ? []
        : ['在 .env.local 中设置 VITE_ENABLE_COMFY_ADAPTER=true。'],
    ),
  );

  statuses.push(
    buildStatus(
      'adapter-health',
      'ComfyUI Adapter',
      adapterEnabled ? (adapterReachable ? 'ok' : 'fail') : 'info',
      !adapterEnabled
        ? '当前未启用本地 adapter。'
        : adapterReachable
          ? `后端在线，地址 ${adapterUrl}。Whisper=${adapterWhisperOk ? 'ok' : 'down'}，Ollama=${adapterOllamaOk ? 'ok' : 'down'}，ComfyUI=${adapterComfyOk ? (adapterComfyCheckpointOk ? 'ok' : 'checkpoint-missing') : 'down'}。`
          : `无法连到 ${adapterUrl}：${adapterHealth.error || 'unknown error'}`,
      !adapterEnabled
        ? []
        : adapterReachable
          ? adapterComfyOk && adapterComfyCheckpointOk
            ? []
            : adapterComfyOk
              ? [
                `ComfyUI 已在线，但当前 checkpoint ${adapterPayload?.comfyui?.checkpoint || 'unknown'} 不在可用列表里。`,
                ...(Array.isArray(adapterPayload?.comfyui?.availableCheckpoints) && adapterPayload.comfyui.availableCheckpoints.length > 0
                  ? [`可改用：${adapterPayload.comfyui.availableCheckpoints.slice(0, 3).join(' / ')}`]
                  : []),
              ]
              : [
              `adapter 已经在工作，但它转发的 ComfyUI 地址 ${adapterPayload?.comfyui?.baseUrl || comfyBaseUrl} 还不可达。`,
              '先启动 ComfyUI，再重新运行 npm run doctor。',
            ]
          : [
            '先运行 npm run server。',
            `若仍失败，确认 .env.local 里的 VITE_IMAGE_BACKEND_URL 与本地端口一致；当前默认会跟随端口 ${expectedServerPort}。`,
          ],
    ),
  );

  statuses.push(
    buildStatus(
      'whisper-direct',
      'Whisper ASR',
      whisperOk ? 'ok' : 'fail',
      whisperOk
        ? `本地模型可加载：${whisperHealth.data?.default_model || whisperModel}${whisperHealth.data?.resolved_model_path ? ` -> ${whisperHealth.data.resolved_model_path}` : whisperModelPath ? ` (${whisperModelPath})` : ''}。`
        : `本地转写未就绪：${whisperHealth.data?.error || whisperHealth.error || 'unknown error'}`,
      whisperOk
        ? []
        : [
          '先执行 pip install -r server/requirements-asr.txt。',
          whisperModelPath
            ? `确认 WHISPER_MODEL_PATH 指向的目录存在：${whisperModelPath}`
            : `若已下载模型，建议在 .env.local 中补上 WHISPER_MODEL_PATH；当前模型名 ${whisperModel}。`,
        ],
    ),
  );

  statuses.push(
    buildStatus(
      'ollama-direct',
      'Ollama',
      ollamaOk && effectiveOllamaModel ? 'ok' : 'fail',
      ollamaOk
        ? configuredOllamaModelAvailable
          ? `本地语义服务在线：${ollamaBaseUrl}，当前模型 ${ollamaModel}。`
          : effectiveOllamaModel
            ? `本地语义服务在线：${ollamaBaseUrl}，配置 ${ollamaModel} 未安装，Sonas 可直接改用已安装的 ${effectiveOllamaModel}${ollamaResolution.reason === 'equivalent-tier' ? '（同档位替代模型）' : ''}。`
            : `本地语义服务在线：${ollamaBaseUrl}，但当前没有可供 Sonas 使用的本地模型。`
        : `无法连到 ${ollamaBaseUrl}：${ollamaHealth.error || 'unknown error'}`,
      ollamaOk
        ? configuredOllamaModelAvailable || !effectiveOllamaModel
          ? []
          : [
            `建议把 .env.local 里的 OLLAMA_MODEL 改成 ${effectiveOllamaModel}。`,
            `也可以继续拉取原目标模型：ollama pull ${ollamaModel}`,
          ]
        : [`启动 Ollama 服务并准备模型：ollama serve / ollama pull ${ollamaModel}`],
    ),
  );

  statuses.push(
    buildStatus(
      'comfy-direct',
      'ComfyUI',
      comfyOk ? 'ok' : 'fail',
      comfyOk
        ? `图像后端在线：${comfyBaseUrl}。`
        : `无法连到 ${comfyBaseUrl}：${comfyHealth.error || 'unknown error'}`,
      comfyOk
        ? []
        : ['确认 ComfyUI 已启动，且 COMFYUI_BASE_URL 指向正确地址。'],
    ),
  );

  statuses.push(
    buildStatus(
      'openai-fallback',
      'OpenAI Fallback',
      openaiConfigured ? 'ok' : 'warn',
      openaiConfigured ? '已配置云端语义/图像兜底。' : '未配置 OpenAI，语义与图像回退能力有限。',
      openaiConfigured ? [] : ['如需更稳的兜底链路，可在 .env.local 中补上 VITE_OPENAI_API_KEY。'],
    ),
  );

  statuses.push(
    buildStatus(
      'unsplash-fallback',
      'Unsplash Fallback',
      unsplashConfigured ? 'ok' : 'info',
      unsplashConfigured ? '已配置动态图像检索回退。' : '未配置 Unsplash，将退回内置静态图库。',
      unsplashConfigured ? [] : [],
    ),
  );

  if (adapterReachable && whisperOk && !adapterWhisperOk) {
    statuses.push(
      buildStatus(
        'adapter-whisper-mismatch',
        'Adapter / Whisper Mismatch',
        'warn',
        '命令行 Whisper 已能加载，但 adapter 里的 Whisper 状态仍未就绪，说明后端进程可能没有用到同一份配置。',
        ['重启 npm run server，让它重新读取 .env.local。'],
      ),
    );
  }

  const readiness = computeReadiness({
    whisperOk: whisperOk && (!adapterEnabled || adapterWhisperOk || adapterReachable),
    ollamaOk: ollamaOk && (!adapterEnabled || adapterOllamaOk || adapterReachable),
    comfyOk: adapterEnabled ? adapterReachable && comfyOk : openaiConfigured || unsplashConfigured,
  });
  const shouldRecoverToMainline = modelStrategy.deploymentTrack === 'exploration' && readiness.label !== '可直接彩排';

  const runbook = [];

  if (!fs.existsSync(envLocalPath)) {
    runbook.push(
      buildRunbookStep(
        'create-env-local',
        '创建 .env.local',
        'needed',
        '先生成一份当前机器推荐模板，再决定是直接采用还是手工微调；这样比盲拷 .env.example 更不容易把端口、模型名和本地路径写错。',
        [
          'npm run doctor:env',
          'Copy-Item .env.local.sonas.recommended .env.local',
        ],
        'npm run doctor'
      ),
    );
  } else {
    runbook.push(
      buildRunbookStep(
        'env-local-ready',
        '.env.local 已就绪',
        'done',
        '当前机器已经有本机配置文件，后续命令会优先使用它。',
      ),
    );
    runbook.push(
      buildRunbookStep(
        'generate-env-patch',
        '生成最小修正片段',
        writeEnvPatchMode ? 'done' : 'optional',
        writeEnvPatchMode
          ? `已生成 ${recommendedEnvPatchPath}${recommendedEnvPatch.itemCount > 0 ? `，共 ${recommendedEnvPatch.itemCount} 项建议修正` : '，当前配置已基本对齐，无需额外改动'}。`
          : '如果你已经有一份可用的 .env.local，更稳的做法是先生成最小修正片段，只改动当前机器真正建议变更的键。',
        ['npm run doctor:patch'],
        recommendedEnvPatchPath
      ),
    );
    runbook.push(
      buildRunbookStep(
        'apply-env-patch',
        '应用最小修正片段到 .env.local',
        applyEnvPatchMode ? 'done' : 'optional',
        applyEnvPatchMode
          ? '已尝试把当前机器建议变更合并进 .env.local，并在需要时保留了一份备份。'
          : '如果你已经确认补丁内容可接受，可以让 doctor 先备份现有 .env.local，再把建议键位自动并回去。',
        ['npm run doctor:apply-patch'],
        envLocalPath
      ),
    );
  }

  runbook.push(
    buildRunbookStep(
      'model-strategy-track',
      modelStrategy.title,
      modelStrategy.deploymentTrack === 'exploration' ? 'optional' : 'done',
      `${modelStrategy.summary}。${modelStrategy.detail}`,
      [],
      modelStrategy.recommendation
    ),
  );

  if (shouldRecoverToMainline) {
    runbook.push(
      buildRunbookStep(
        'recover-mainline-track',
        '先收敛回默认单机主线',
        'needed',
        `当前机器已经走到 ${modelStrategy.deploymentLabel}，但基础链路还没稳定到“可直接彩排”。如果目标是先把 Sonas 稳定跑起来，先回到默认单机主线通常更省时间。`,
        [
          `WHISPER_MODEL=${DEFAULT_MAINLINE_RECOVERY.whisperModel}`,
          `OLLAMA_MODEL=${DEFAULT_MAINLINE_RECOVERY.ollamaModel}`,
          'npm run doctor:patch',
        ],
        '重新运行 npm run doctor，确认当前策略是否已回到默认单机主线，并继续补齐剩余依赖'
      ),
    );
  }

  if (!whisperOk) {
    runbook.push(
      buildRunbookStep(
        'prepare-whisper',
        '补齐 Whisper 本地转写',
        'needed',
        '本地语音链路还没完全就绪，建议先把 Python 依赖和模型路径补齐。',
        [
          'pip install -r server/requirements-asr.txt',
          whisperModelPath ? `Set WHISPER_MODEL_PATH to ${whisperModelPath}` : `Set WHISPER_MODEL_PATH=output/models/faster-whisper-${whisperModel}`,
        ],
        'npm run asr:health'
      ),
    );
  } else {
    runbook.push(
      buildRunbookStep(
        'whisper-ready',
        'Whisper 本地转写已就绪',
        'done',
        '当前机器已经能真实加载 faster-whisper 模型。',
        [],
        'npm run asr:health'
      ),
    );
  }

  if (!ollamaOk) {
    runbook.push(
      buildRunbookStep(
        'start-ollama',
        '启动 Ollama 与本地语义模型',
        'needed',
        '语义理解链路当前未在线，没有本地模型时 Sonas 会更依赖云端兜底。',
        [
          'ollama serve',
          `ollama pull ${ollamaModel}`,
        ],
        'npm run doctor'
      ),
    );
  } else if (!configuredOllamaModelAvailable && effectiveOllamaModel) {
    runbook.push(
      buildRunbookStep(
        'align-ollama-model',
        '对齐 Ollama 默认模型',
        'optional',
        `配置里的 ${ollamaModel} 还没装，但当前机器已有可直接使用的 ${effectiveOllamaModel}。`,
        [
          `OLLAMA_MODEL=${effectiveOllamaModel}`,
          `ollama pull ${ollamaModel}`,
        ],
        'npm run doctor'
      ),
    );
  } else {
    runbook.push(
      buildRunbookStep(
        'ollama-ready',
        'Ollama 本地语义已就绪',
        'done',
        `当前机器已经有 Sonas 可直接使用的本地语义模型${effectiveOllamaModel ? `：${effectiveOllamaModel}` : ''}。`,
      ),
    );
  }

  if (adapterEnabled && !comfyOk) {
    runbook.push(
      buildRunbookStep(
        'start-comfyui',
        '启动 ComfyUI 图像后端',
        'needed',
        `本地图像链路还没真正在线，Sonas 目前只能回退到 OpenAI、Unsplash 或内置图库。目标地址是 ${comfyBaseUrl}。`,
        [
          `Launch ComfyUI and expose ${comfyBaseUrl}`,
        ],
        'npm run doctor'
      ),
    );
  } else if (adapterEnabled) {
    runbook.push(
      buildRunbookStep(
        'comfyui-ready',
        'ComfyUI 图像后端已就绪',
        'done',
        `当前机器上的 ComfyUI 已经在 ${comfyBaseUrl} 可用。`,
      ),
    );
  }

  if (!adapterEnabled) {
    runbook.push(
      buildRunbookStep(
        'enable-adapter',
        '启用本地 adapter',
        'optional',
        '如果你希望优先走本地图像链路，需要先在 .env.local 里开启 VITE_ENABLE_COMFY_ADAPTER。',
        [
          'VITE_ENABLE_COMFY_ADAPTER=true',
          `VITE_IMAGE_BACKEND_URL=${adapterUrl}`,
        ],
        'npm run doctor'
      ),
    );
  } else if (!adapterReachable) {
    runbook.push(
      buildRunbookStep(
        'start-adapter',
        '启动 Sonas adapter',
        'needed',
        `前端已经指向 ${adapterUrl}，但 adapter 进程当前不在线。`,
        [
          'npm run server',
        ],
        'npm run doctor'
      ),
    );
  } else if (!adapterComfyOk) {
    runbook.push(
      buildRunbookStep(
        'adapter-online-wait-comfy',
        'adapter 已在线，等待 ComfyUI 接通',
        'needed',
        `adapter 已经在 ${adapterUrl} 在线，但它看到的 ComfyUI 地址 ${adapterComfyBaseUrl} 还不可达。`,
        [
          `Confirm COMFYUI_BASE_URL=${adapterComfyBaseUrl}`,
        ],
        'npm run doctor'
      ),
    );
  } else {
    runbook.push(
      buildRunbookStep(
        'adapter-ready',
        'Sonas adapter 已就绪',
        'done',
        `adapter 与它转发的 ComfyUI 都已在线：${adapterUrl} -> ${adapterComfyBaseUrl}。`,
      ),
    );
  }

  runbook.push(
    buildRunbookStep(
      'generate-recommended-env',
      '生成当前机器推荐配置模板',
      writeEnvLocalMode ? 'done' : 'optional',
      writeEnvLocalMode
        ? `已生成 ${recommendedEnvLocalPath}，可对照当前 .env.local 合并需要的条目。`
        : '先生成一份基于当前机器状态的推荐模板，再决定哪些条目要并入 .env.local，会比手工拼接更稳。',
      ['npm run doctor:env'],
      recommendedEnvLocalPath
    ),
  );

  runbook.push(
    buildRunbookStep(
      'final-verify',
      '最终复验',
      readiness.label === '可直接彩排' ? 'done' : 'needed',
      '在开始正式彩排前，最后再跑一轮体检，确认本机链路已经与当前配置一致。',
      [
        'npm run doctor',
        'npm run asr:health',
      ],
      'Readiness should become 可直接彩排 or at least keep 可试跑，建议补配置'
    ),
  );

  const report = {
    rootDir,
    loadedFiles,
    expectedServerPort,
    generatedEnvLocal: {
      path: recommendedEnvLocalPath,
      written: false,
      command: 'npm run doctor:env',
      strategyLabel: modelStrategy.deploymentLabel,
      strategyDetail: modelStrategy.detail,
    },
    generatedEnvPatch: {
      path: recommendedEnvPatchPath,
      written: false,
      command: 'npm run doctor:patch',
      itemCount: recommendedEnvPatch.itemCount,
      strategyLabel: modelStrategy.deploymentLabel,
      strategyDetail: modelStrategy.detail,
    },
    appliedEnvPatch: {
      targetPath: envLocalPath,
      applied: false,
      command: 'npm run doctor:apply-patch',
      backupPath: null,
      appliedCount: recommendedEnvPatch.itemCount,
      strategyLabel: modelStrategy.deploymentLabel,
    },
    config: {
      adapterEnabled,
      adapterUrl,
      comfyBaseUrl,
      ollamaBaseUrl,
      ollamaModel,
      pythonBin,
      whisperModel,
      whisperModelPath,
      whisperLanguage,
      openaiConfigured,
      unsplashConfigured,
    },
    modelStrategy,
    readiness,
    runbook,
    statuses,
    raw: {
      adapter: adapterHealth,
      comfy: comfyHealth,
      ollama: ollamaHealth,
      whisper: whisperHealth,
      ollamaModelResolution: {
        configuredModel: ollamaModel,
        configuredModelAvailable: configuredOllamaModelAvailable,
        suggestedModel: effectiveOllamaModel,
        suggestedModelReason: configuredOllamaModelAvailable ? null : ollamaResolution.reason,
        availableModels: availableOllamaModels,
      },
    },
  };

  if (writeEnvLocalMode) {
    fs.writeFileSync(recommendedEnvLocalPath, recommendedEnvLocalContent, 'utf8');
    report.generatedEnvLocal.written = true;
  }
  if (writeEnvPatchMode) {
    fs.writeFileSync(recommendedEnvPatchPath, recommendedEnvPatch.content, 'utf8');
    report.generatedEnvPatch.written = true;
  }
  if (applyEnvPatchMode) {
    const applyResult = applyEnvAssignmentsToFile(envLocalPath, recommendedEnvPatchValues);
    report.appliedEnvPatch.applied = applyResult.changed;
    report.appliedEnvPatch.backupPath = applyResult.backupPath;
    report.appliedEnvPatch.appliedCount = applyResult.appliedCount;
  }

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  printTextReport(report);
  if (writeEnvLocalMode) {
    console.log('');
    console.log(`Generated: ${recommendedEnvLocalPath}`);
    console.log('Next: review it, merge the needed keys into .env.local, then rerun npm run doctor.');
  }
  if (writeEnvPatchMode) {
    console.log('');
    console.log(`Generated: ${recommendedEnvPatchPath}`);
    console.log(
      recommendedEnvPatch.itemCount > 0
        ? `Next: apply the ${recommendedEnvPatch.itemCount} suggested keys into .env.local, then rerun npm run doctor.`
        : 'Next: no patch is currently needed; you can rerun npm run doctor after external services come online.'
    );
  }
  if (applyEnvPatchMode) {
    console.log('');
    if (report.appliedEnvPatch.applied) {
      console.log(`Applied patch to: ${envLocalPath}`);
      if (report.appliedEnvPatch.backupPath) {
        console.log(`Backup: ${report.appliedEnvPatch.backupPath}`);
      }
      console.log(`Next: rerun npm run doctor to confirm the updated .env.local is now aligned.`);
    } else {
      console.log('Applied patch skipped: current .env.local already matches the machine-specific recommendation.');
    }
  }
}

await main();
