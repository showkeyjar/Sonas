import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { applyProjectEnv, derivePortFromAdapterUrl } from './env-loader.mjs';

applyProjectEnv();

const PORT = Number(process.env.PORT || derivePortFromAdapterUrl(process.env.VITE_IMAGE_BACKEND_URL) || 8787);
const COMFYUI_BASE_URL = (process.env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').replace(/\/$/, '');
const CHECKPOINT_NAME = process.env.COMFYUI_CHECKPOINT || 'sd_xl_base_1.0.safetensors';
const POLL_TIMEOUT_MS = Number(process.env.COMFYUI_POLL_TIMEOUT_MS || 90000);
const POLL_INTERVAL_MS = Number(process.env.COMFYUI_POLL_INTERVAL_MS || 900);
const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen3:8b';
const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS || 20000);
const PYTHON_BIN = process.env.PYTHON_BIN || 'python';
const WHISPER_LANGUAGE = process.env.WHISPER_LANGUAGE || 'zh';
const LOCAL_ASR_TIMEOUT_MS = Number(process.env.LOCAL_ASR_TIMEOUT_MS || 120000);
const LOCAL_ASR_SESSION_HEARTBEAT_MS = Number(process.env.LOCAL_ASR_SESSION_HEARTBEAT_MS || 5000);
const LOCAL_ASR_SESSION_IDLE_MS = Number(process.env.LOCAL_ASR_SESSION_IDLE_MS || 45000);
const OLLAMA_CATALOG_CACHE_MS = 15000;

let localAsrWorker = null;
const localAsrSessions = new Map();
let ollamaCatalogCache = {
  expiresAt: 0,
  data: null,
};

function normalizeWhisperModelFolderName(modelRef) {
  const raw = String(modelRef || '').trim().replace(/\\/g, '/');
  const leaf = raw.split('/').filter(Boolean).pop() || raw;
  return leaf.startsWith('faster-whisper-') ? leaf : `faster-whisper-${leaf}`;
}

async function listLocalWhisperModelCaches() {
  const modelsDir = path.join(process.cwd(), 'output', 'models');
  try {
    const entries = await fs.readdir(modelsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({
        name: entry.name,
        path: path.join(modelsDir, entry.name),
      }));
  } catch {
    return [];
  }
}

const STYLE_HINTS = {
  realistic: 'photo-realistic, natural light, realistic details',
  illustration: 'digital illustration, clear composition, coherent palette',
  '3d': 'cinematic 3D render, physically based materials',
  ink: 'traditional Chinese ink wash style, expressive brush strokes',
  cyberpunk: 'cyberpunk style, neon lights, futuristic city',
  flat: 'flat design, geometric composition, clean background',
  anime: 'anime style, clean lines, storytelling scene',
};

const NEGATIVE_PROMPT = 'low quality, blurry, artifacts, duplicated body parts, distorted face, text watermark, logo';

function json(res, code, payload) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function text(res, code, payload) {
  res.writeHead(code, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

function sse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.write('\n');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 20 * 1024 * 1024) {
        reject(new Error('request body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseOllamaSizeTag(modelName) {
  const match = String(modelName || '').toLowerCase().match(/(\d+(?:\.\d+)?)b\b/);
  return match ? Number(match[1]) : null;
}

const OLLAMA_MODEL_EQUIVALENTS = [
  ['qwen3:4b', 'gemma3n:e4b', 'gemma3:4b'],
  ['qwen3:8b', 'gemma3:12b'],
  ['qwen3:14b', 'gemma3:27b'],
];

function getEquivalentOllamaModels(configuredModel) {
  const normalizedConfigured = String(configuredModel || '').trim().toLowerCase();
  const group = OLLAMA_MODEL_EQUIVALENTS.find((items) => items.includes(normalizedConfigured));
  if (!group) {
    return [];
  }
  return group.filter((item) => item !== normalizedConfigured);
}

function pickBestOllamaModel(configuredModel, availableModels) {
  const configured = String(configuredModel || '').trim();
  if (!configured || availableModels.length === 0) {
    return { model: null, reason: null };
  }

  const normalizedConfigured = configured.toLowerCase();
  const exactMatch = availableModels.find((item) => item.toLowerCase() === normalizedConfigured);
  if (exactMatch) {
    return { model: exactMatch, reason: 'exact' };
  }

  const configuredFamily = normalizedConfigured.split(':')[0];
  const familyMatches = availableModels.filter((item) => item.startsWith(configuredFamily));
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

  const equivalentMatches = getEquivalentOllamaModels(configured)
    .map((candidate) => availableModels.find((item) => item.toLowerCase() === candidate))
    .filter(Boolean);
  if (equivalentMatches.length > 0) {
    return { model: equivalentMatches[0], reason: 'equivalent-tier' };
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

async function inspectOllamaCatalog(forceRefresh = false) {
  if (!forceRefresh && ollamaCatalogCache.data && Date.now() < ollamaCatalogCache.expiresAt) {
    return ollamaCatalogCache.data;
  }

  const response = await withTimeout(4000, (signal) => fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal }));
  if (!response.ok) {
    throw new Error(`status ${response.status}`);
  }

  const payload = await response.json();
  const availableModels = Array.isArray(payload?.models)
    ? payload.models
      .map((item) => String(item?.name || item?.model || '').trim().toLowerCase())
      .filter(Boolean)
    : [];
  const resolution = pickBestOllamaModel(OLLAMA_MODEL, availableModels);
  const resolvedModel = resolution.model;
  const configuredModelAvailable = availableModels.includes(OLLAMA_MODEL.toLowerCase());

  const data = {
    availableModels,
    configuredModel: OLLAMA_MODEL,
    configuredModelAvailable,
    resolvedModel: resolvedModel || OLLAMA_MODEL,
    suggestedModel: configuredModelAvailable ? null : resolvedModel,
    suggestedModelReason: configuredModelAvailable ? null : resolution.reason,
  };

  ollamaCatalogCache = {
    expiresAt: Date.now() + OLLAMA_CATALOG_CACHE_MS,
    data,
  };

  return data;
}

function normalizeLanguage(language) {
  return String(language || WHISPER_LANGUAGE).replace(/^(\w+)-.*/, '$1');
}

function floatLikeThreshold(sensitivity = 'medium') {
  if (sensitivity === 'high') return 0.012;
  if (sensitivity === 'low') return 0.03;
  return 0.02;
}

function runPythonJson(args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON_BIN, args, {
      cwd: process.cwd(),
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`python helper timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', () => {
      clearTimeout(timer);

      if (!stdout.trim()) {
        reject(new Error(stderr.trim() || 'python helper returned no output'));
        return;
      }

      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (error) {
        reject(new Error(`invalid python json: ${stdout.trim()} ${stderr.trim()} ${(error).message}`));
      }
    });
  });
}

function resetLocalAsrWorker(error) {
  if (!localAsrWorker) {
    return;
  }

  const pending = Array.from(localAsrWorker.pending.values());
  for (const item of pending) {
    clearTimeout(item.timer);
    item.reject(error);
  }

  if (localAsrWorker.child && !localAsrWorker.child.killed) {
    localAsrWorker.child.kill();
  }

  localAsrWorker = null;
}

function ensureLocalAsrWorker() {
  if (localAsrWorker?.child && !localAsrWorker.child.killed) {
    return localAsrWorker;
  }

  const child = spawn(PYTHON_BIN, ['server/local_asr.py', '--worker'], {
    cwd: process.cwd(),
    windowsHide: true,
  });

  localAsrWorker = {
    child,
    buffer: '',
    pending: new Map(),
  };

  child.stdout.on('data', (chunk) => {
    if (!localAsrWorker || child !== localAsrWorker.child) {
      return;
    }

    localAsrWorker.buffer += chunk.toString();
    const lines = localAsrWorker.buffer.split(/\r?\n/);
    localAsrWorker.buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let payload;
      try {
        payload = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const requestId = payload.id;
      if (!requestId || !localAsrWorker.pending.has(requestId)) {
        continue;
      }

      const pending = localAsrWorker.pending.get(requestId);
      localAsrWorker.pending.delete(requestId);
      clearTimeout(pending.timer);

      if (payload.ok === false) {
        pending.reject(new Error(payload.error || 'local ASR worker failed'));
      } else {
        pending.resolve(payload);
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    const message = chunk.toString().trim();
    if (message) {
      console.error(`[local-asr-worker] ${message}`);
    }
  });

  child.on('error', (error) => {
    resetLocalAsrWorker(error);
  });

  child.on('close', (code, signal) => {
    const reason = new Error(`local ASR worker exited (${code ?? 'null'}${signal ? `, ${signal}` : ''})`);
    resetLocalAsrWorker(reason);
  });

  return localAsrWorker;
}

function requestLocalAsrWorker(payload, timeoutMs = LOCAL_ASR_TIMEOUT_MS) {
  const worker = ensureLocalAsrWorker();
  const requestId = randomUUID();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (worker.pending.has(requestId)) {
        worker.pending.delete(requestId);
      }
      reject(new Error(`local ASR worker timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    worker.pending.set(requestId, { resolve, reject, timer });
    worker.child.stdin.write(`${JSON.stringify({ id: requestId, ...payload })}\n`);
  });
}

function createLocalAsrSession() {
  const session = {
    id: randomUUID(),
    queue: [],
    archive: new Map(),
    listeners: new Set(),
    processing: false,
    activeTranscriptId: null,
    segmenter: createSegmenterState(),
    closed: false,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
  };

  localAsrSessions.set(session.id, session);
  return session;
}

function rememberSessionArchive(session, upload) {
  session.archive.set(upload.transcriptId, upload);
  if (session.archive.size <= 24) {
    return;
  }

  const oldestKey = session.archive.keys().next().value;
  if (oldestKey) {
    session.archive.delete(oldestKey);
  }
}

function emitLocalAsrSessionEvent(session, payload) {
  session.lastActivityAt = Date.now();
  const message = `data: ${JSON.stringify(payload)}\n\n`;
  for (const listener of session.listeners) {
    if (listener.destroyed || listener.writableEnded) {
      session.listeners.delete(listener);
      continue;
    }

    listener.write(message);
  }
}

function closeLocalAsrSession(sessionId, reason = 'session closed') {
  const session = localAsrSessions.get(sessionId);
  if (!session) {
    return false;
  }

  session.closed = true;
  emitLocalAsrSessionEvent(session, {
    type: 'session-closing',
    sessionId,
    reason,
  });

  for (const listener of session.listeners) {
    if (!listener.writableEnded) {
      listener.end();
    }
  }

  session.listeners.clear();
  localAsrSessions.delete(sessionId);
  return true;
}

function getLocalAsrSession(sessionId) {
  const session = localAsrSessions.get(sessionId);
  if (!session || session.closed) {
    return null;
  }
  return session;
}

function touchLocalAsrSession(session) {
  session.lastActivityAt = Date.now();
}

function createSegmenterState() {
  const defaultThreshold = floatLikeThreshold('medium');
  return {
    sampleRate: 16000,
    speechSensitivity: 'medium',
    silenceMsThreshold: 900,
    minSpeechMs: 850,
    rollingChunkMs: 2600,
    rollingPauseMs: 180,
    hardChunkMs: 4200,
    maxSpeechMs: 9000,
    preRollMs: 260,
    carryOverMs: 320,
    silenceMs: 0,
    activeSpeechMs: 0,
    isSpeechActive: false,
    activeChunks: [],
    preRollChunks: [],
    carryOverActive: false,
    adaptiveProfile: 'balanced',
    adaptiveMode: 'auto',
    recentProcessingMs: [],
    lastFlushReason: null,
    vadMode: 'adaptive-rms',
    noiseFloorRms: Math.max(defaultThreshold * 0.28, 0.0035),
    speechThresholdRms: defaultThreshold,
    language: WHISPER_LANGUAGE,
    hotwords: '',
  };
}

function decodePcm16Base64(pcm16Base64) {
  const buffer = Buffer.from(String(pcm16Base64 || ''), 'base64');
  return new Int16Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
}

function encodeWavBase64FromPcm16(chunks, sampleRate) {
  const totalSamples = chunks.reduce((sum, chunk) => sum + chunk.samples.length, 0);
  const dataLength = totalSamples * 2;
  const buffer = Buffer.alloc(44 + dataLength);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataLength, 40);

  let offset = 44;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.samples.length; index += 1) {
      buffer.writeInt16LE(chunk.samples[index], offset);
      offset += 2;
    }
  }

  return buffer.toString('base64');
}

function calculatePcm16Rms(samples) {
  if (!samples.length) return 0;

  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const normalized = samples[index] / 32768;
    sumSquares += normalized * normalized;
  }

  return Math.sqrt(sumSquares / samples.length);
}

function sumSegmentChunkDuration(chunks) {
  return chunks.reduce((sum, chunk) => sum + chunk.durationMs, 0);
}

function pushSegmenterPreRollChunk(segmenter, chunk) {
  segmenter.preRollChunks.push(chunk);

  let totalDuration = sumSegmentChunkDuration(segmenter.preRollChunks);
  while (segmenter.preRollChunks.length > 0 && totalDuration > segmenter.preRollMs) {
    const removed = segmenter.preRollChunks.shift();
    if (!removed) break;
    totalDuration -= removed.durationMs;
  }
}

function getSegmenterTailChunks(chunks, durationMs) {
  if (chunks.length === 0 || durationMs <= 0) {
    return [];
  }

  const selected = [];
  let total = 0;
  for (let index = chunks.length - 1; index >= 0; index -= 1) {
    const chunk = chunks[index];
    selected.unshift(chunk);
    total += chunk.durationMs;
    if (total >= durationMs) {
      break;
    }
  }

  return selected;
}

function resetSegmenterSpeechState(segmenter) {
  segmenter.silenceMs = 0;
  segmenter.activeSpeechMs = 0;
  segmenter.isSpeechActive = false;
  segmenter.activeChunks = [];
  segmenter.preRollChunks = [];
  segmenter.carryOverActive = false;
}

function getAdaptiveRollingChunkMs(segmenter) {
  if (segmenter.adaptiveProfile === 'responsive') return 2200;
  if (segmenter.adaptiveProfile === 'steady') return 3200;
  return segmenter.rollingChunkMs;
}

function getAdaptiveHardChunkMs(segmenter) {
  if (segmenter.adaptiveProfile === 'responsive') return 3600;
  if (segmenter.adaptiveProfile === 'steady') return 5000;
  return segmenter.hardChunkMs;
}

function getAdaptiveCarryOverMs(segmenter) {
  if (segmenter.adaptiveProfile === 'responsive') return 360;
  if (segmenter.adaptiveProfile === 'steady') return 260;
  return segmenter.carryOverMs;
}

function getSegmenterSpeechThreshold(segmenter) {
  const baseThreshold = floatLikeThreshold(segmenter.speechSensitivity);
  const noiseWeightedThreshold = segmenter.noiseFloorRms * 3.2 + 0.0025;
  const threshold = Math.max(baseThreshold, Math.min(baseThreshold * 2.2, noiseWeightedThreshold));
  segmenter.speechThresholdRms = threshold;
  return threshold;
}

function updateSegmenterNoiseFloor(segmenter, rms, isSpeechLike) {
  const floor = segmenter.noiseFloorRms;
  if (!isSpeechLike && !segmenter.isSpeechActive) {
    segmenter.noiseFloorRms = floor * 0.88 + rms * 0.12;
    return;
  }

  if (!isSpeechLike) {
    segmenter.noiseFloorRms = floor * 0.96 + rms * 0.04;
    return;
  }

  segmenter.noiseFloorRms = floor * 0.995 + Math.min(rms, floor) * 0.005;
}

function updateSegmenterAdaptiveProfile(segmenter, processingMs, backlogCount) {
  if (segmenter.adaptiveMode !== 'auto') {
    segmenter.adaptiveProfile = segmenter.adaptiveMode;
    return;
  }

  segmenter.recentProcessingMs.push(processingMs);
  if (segmenter.recentProcessingMs.length > 6) {
    segmenter.recentProcessingMs.shift();
  }

  const average = segmenter.recentProcessingMs.reduce((sum, item) => sum + item, 0) / segmenter.recentProcessingMs.length;
  if (average >= 2400 || backlogCount >= 2) {
    segmenter.adaptiveProfile = 'responsive';
  } else if (average <= 1300 && backlogCount === 0) {
    segmenter.adaptiveProfile = 'steady';
  } else {
    segmenter.adaptiveProfile = 'balanced';
  }
}

function applySegmenterOptions(segmenter, payload) {
  if (typeof payload.sampleRate === 'number' && Number.isFinite(payload.sampleRate) && payload.sampleRate > 0) {
    segmenter.sampleRate = payload.sampleRate;
  }

  if (payload.sensitivity === 'low' || payload.sensitivity === 'medium' || payload.sensitivity === 'high') {
    segmenter.speechSensitivity = payload.sensitivity;
  }

  if (payload.silenceMs === 600 || payload.silenceMs === 900 || payload.silenceMs === 1200) {
    segmenter.silenceMsThreshold = payload.silenceMs;
  }

  if (payload.adaptiveMode === 'auto' || payload.adaptiveMode === 'responsive' || payload.adaptiveMode === 'balanced' || payload.adaptiveMode === 'steady') {
    segmenter.adaptiveMode = payload.adaptiveMode;
    if (segmenter.adaptiveMode !== 'auto') {
      segmenter.adaptiveProfile = segmenter.adaptiveMode;
    }
  }

  if (payload.language) {
    segmenter.language = normalizeLanguage(payload.language);
  }

  if (typeof payload.hotwords === 'string') {
    segmenter.hotwords = payload.hotwords.trim();
  }
}

function enqueueSegmentTranscript(session, reason) {
  const segmenter = session.segmenter;
  const uploadChunks = segmenter.activeChunks.slice();
  const carryOverChunks = reason !== 'manual-stop'
    ? getSegmenterTailChunks(segmenter.activeChunks, getAdaptiveCarryOverMs(segmenter))
    : [];
  const transcriptId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const timestamp = Date.now();
  segmenter.lastFlushReason = reason;
  resetSegmenterSpeechState(segmenter);

  if (reason !== 'manual-stop' && carryOverChunks.length > 0) {
    segmenter.preRollChunks = carryOverChunks;
    segmenter.carryOverActive = true;
  }

  const audioBase64 = encodeWavBase64FromPcm16(uploadChunks, segmenter.sampleRate);
  session.queue.push({
    sessionId: session.id,
    transcriptId,
    audioBase64,
    timestamp,
    attempts: 1,
    flushReason: reason,
    language: segmenter.language,
    hotwords: segmenter.hotwords,
  });
  rememberSessionArchive(session, session.queue[session.queue.length - 1]);

  emitLocalAsrSessionEvent(session, {
    type: 'segment-created',
    sessionId: session.id,
    transcriptId,
    timestamp,
    flushReason: reason,
    attempts: 1,
    queueDepth: session.queue.length,
    adaptiveProfile: segmenter.adaptiveProfile,
    adaptiveMode: segmenter.adaptiveMode,
    carryOverActive: segmenter.carryOverActive,
    vadMode: segmenter.vadMode,
    noiseFloorRms: segmenter.noiseFloorRms,
    speechThresholdRms: segmenter.speechThresholdRms,
  });
}

function flushSegmenterIfNeeded(session, force = false, reason = force ? 'manual-stop' : 'silence') {
  const segmenter = session.segmenter;
  if (segmenter.activeChunks.length === 0) {
    if (force) {
      resetSegmenterSpeechState(segmenter);
    }
    return;
  }

  const totalDuration = sumSegmentChunkDuration(segmenter.activeChunks);
  if (!force && totalDuration < segmenter.minSpeechMs) {
    return;
  }

  enqueueSegmentTranscript(session, reason);
  void processLocalAsrSessionQueue(session);
}

function handleSegmenterAudioChunk(session, payload) {
  const segmenter = session.segmenter;
  applySegmenterOptions(segmenter, payload);

  const samples = decodePcm16Base64(payload.pcm16Base64);
  if (!samples.length) {
    if (payload.final) {
      flushSegmenterIfNeeded(session, true, 'manual-stop');
    }
    return;
  }

  const durationMs = typeof payload.durationMs === 'number' && payload.durationMs > 0
    ? payload.durationMs
    : (samples.length / segmenter.sampleRate) * 1000;
  const chunk = {
    samples,
    durationMs,
  };

  pushSegmenterPreRollChunk(segmenter, chunk);

  const rms = calculatePcm16Rms(samples);
  const speechThreshold = getSegmenterSpeechThreshold(segmenter);
  const isSpeechLike = rms >= speechThreshold;
  updateSegmenterNoiseFloor(segmenter, rms, isSpeechLike);

  if (!segmenter.isSpeechActive) {
    if (isSpeechLike) {
      segmenter.isSpeechActive = true;
      segmenter.activeChunks = [...segmenter.preRollChunks, chunk];
      segmenter.activeSpeechMs = sumSegmentChunkDuration(segmenter.activeChunks);
      segmenter.silenceMs = 0;
    }
  } else {
    segmenter.activeChunks.push(chunk);
    segmenter.activeSpeechMs += durationMs;

    if (isSpeechLike) {
      segmenter.silenceMs = 0;
    } else {
      segmenter.silenceMs += durationMs;
    }

    if (segmenter.activeSpeechMs >= getAdaptiveHardChunkMs(segmenter)) {
      flushSegmenterIfNeeded(session, false, 'hard-limit');
    } else if (segmenter.activeSpeechMs >= getAdaptiveRollingChunkMs(segmenter) && segmenter.silenceMs >= segmenter.rollingPauseMs) {
      flushSegmenterIfNeeded(session, false, 'rolling');
    } else if (segmenter.activeSpeechMs >= segmenter.maxSpeechMs) {
      flushSegmenterIfNeeded(session, false, 'hard-limit');
    } else if (segmenter.silenceMs >= segmenter.silenceMsThreshold && segmenter.activeSpeechMs >= segmenter.minSpeechMs) {
      flushSegmenterIfNeeded(session, false, 'silence');
    }
  }

  if (payload.final) {
    flushSegmenterIfNeeded(session, true, 'manual-stop');
  }
}

async function processLocalAsrSessionQueue(session) {
  if (session.processing || session.closed) {
    return;
  }

  session.processing = true;

  try {
    while (!session.closed && session.queue.length > 0) {
      const nextUpload = session.queue.shift();
      if (!nextUpload) continue;
      session.activeTranscriptId = nextUpload.transcriptId;
      touchLocalAsrSession(session);
      emitLocalAsrSessionEvent(session, {
        type: 'processing-start',
        sessionId: session.id,
        transcriptId: nextUpload.transcriptId,
        queueDepth: session.queue.length,
      });

      try {
        const result = await transcribeWithLocalAsr({
          audioBase64: nextUpload.audioBase64,
          language: nextUpload.language,
          hotwords: nextUpload.hotwords,
        });

        const text = String(result.text || '').trim();
        emitLocalAsrSessionEvent(session, {
          type: 'transcript',
          sessionId: session.id,
          transcriptId: nextUpload.transcriptId,
          timestamp: nextUpload.timestamp,
          flushReason: nextUpload.flushReason,
          attempts: nextUpload.attempts,
          processingMs: Date.now() - nextUpload.timestamp,
          queueDepth: session.queue.length,
          stage: text ? 'complete' : 'failed',
          text: text || '未识别到清晰语音，可继续说话或稍后重试。',
          errorDetail: text ? undefined : 'empty transcription result',
        });
        updateSegmenterAdaptiveProfile(session.segmenter, Date.now() - nextUpload.timestamp, session.queue.length);
      } catch (error) {
        emitLocalAsrSessionEvent(session, {
          type: 'transcript',
          sessionId: session.id,
          transcriptId: nextUpload.transcriptId,
          timestamp: nextUpload.timestamp,
          flushReason: nextUpload.flushReason,
          attempts: nextUpload.attempts,
          processingMs: Date.now() - nextUpload.timestamp,
          queueDepth: session.queue.length,
          stage: 'failed',
          text: '本地 Whisper 转写失败，请继续说话或稍后重试。',
          errorDetail: error.message || 'local asr session failed',
        });
        updateSegmenterAdaptiveProfile(session.segmenter, Date.now() - nextUpload.timestamp, session.queue.length);
      } finally {
        session.activeTranscriptId = null;
      }
    }
  } finally {
    session.processing = false;
    if (!session.closed && session.queue.length > 0) {
      void processLocalAsrSessionQueue(session);
    }
  }
}

function matchLocalAsrSessionRoute(url, suffix = '') {
  if (!url) return null;
  const pattern = suffix
    ? new RegExp(`^/api/asr/sessions/([^/]+)${suffix}$`)
    : /^\/api\/asr\/sessions\/([^/]+)$/;
  const match = pattern.exec(url);
  return match?.[1] || null;
}

function withTimeout(ms, fn) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  return fn(controller.signal).finally(() => clearTimeout(timeout));
}

function modeParams(mode = 'balanced') {
  if (mode === 'realtime') {
    return { steps: 10, cfg: 5, denoise: 0.42, width: 768, height: 768 };
  }
  if (mode === 'quality') {
    return { steps: 30, cfg: 7, denoise: 0.6, width: 1024, height: 1024 };
  }
  return { steps: 18, cfg: 6, denoise: 0.5, width: 896, height: 896 };
}

function buildPositivePrompt(prompt, style) {
  const hint = STYLE_HINTS[style] || STYLE_HINTS.realistic;
  return `${prompt}. style: ${hint}. keep strict semantic alignment with speech text.`;
}

function buildTxt2ImgWorkflow({ prompt, style, mode }) {
  const p = modeParams(mode);
  const seed = Math.floor(Math.random() * 2147483647);
  return {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: CHECKPOINT_NAME },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: buildPositivePrompt(prompt, style), clip: ['1', 1] },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: NEGATIVE_PROMPT, clip: ['1', 1] },
    },
    '4': {
      class_type: 'EmptyLatentImage',
      inputs: { width: p.width, height: p.height, batch_size: 1 },
    },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: p.steps,
        cfg: p.cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0],
      },
    },
    '6': {
      class_type: 'VAEDecode',
      inputs: { samples: ['5', 0], vae: ['1', 2] },
    },
    '7': {
      class_type: 'SaveImage',
      inputs: { images: ['6', 0], filename_prefix: 'sonas' },
    },
  };
}

function buildImg2ImgWorkflow({ prompt, style, mode, inputFilename }) {
  const p = modeParams(mode);
  const seed = Math.floor(Math.random() * 2147483647);
  return {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: CHECKPOINT_NAME },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: `${buildPositivePrompt(prompt, style)} preserve main subject continuity.`, clip: ['1', 1] },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: NEGATIVE_PROMPT, clip: ['1', 1] },
    },
    '4': {
      class_type: 'LoadImage',
      inputs: { image: inputFilename, upload: 'image' },
    },
    '5': {
      class_type: 'VAEEncode',
      inputs: { pixels: ['4', 0], vae: ['1', 2] },
    },
    '6': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: p.steps,
        cfg: p.cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: p.denoise,
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['5', 0],
      },
    },
    '7': {
      class_type: 'VAEDecode',
      inputs: { samples: ['6', 0], vae: ['1', 2] },
    },
    '8': {
      class_type: 'SaveImage',
      inputs: { images: ['7', 0], filename_prefix: 'sonas-edit' },
    },
  };
}

async function queuePrompt(workflow) {
  const response = await fetch(`${COMFYUI_BASE_URL}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`failed to queue prompt: ${response.status} ${detail}`);
  }
  const data = await response.json();
  if (!data.prompt_id) {
    throw new Error('missing prompt_id');
  }
  return data.prompt_id;
}

async function pollOutputImage(promptId) {
  const start = Date.now();
  while (Date.now() - start < POLL_TIMEOUT_MS) {
    const response = await fetch(`${COMFYUI_BASE_URL}/history/${promptId}`);
    if (response.ok) {
      const data = await response.json();
      const runInfo = data[promptId];
      if (runInfo?.outputs) {
        for (const value of Object.values(runInfo.outputs)) {
          const images = value?.images;
          if (Array.isArray(images) && images.length > 0) {
            return images[0];
          }
        }
      }
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error('timeout waiting for ComfyUI output');
}

async function fetchImageAsDataUrl(imageMeta) {
  const query = new URLSearchParams({
    filename: imageMeta.filename,
    subfolder: imageMeta.subfolder || '',
    type: imageMeta.type || 'output',
  });
  const response = await fetch(`${COMFYUI_BASE_URL}/view?${query.toString()}`);
  if (!response.ok) {
    throw new Error(`failed to fetch image output: ${response.status}`);
  }
  const contentType = response.headers.get('content-type') || 'image/png';
  const buffer = Buffer.from(await response.arrayBuffer());
  return `data:${contentType};base64,${buffer.toString('base64')}`;
}

async function checkComfyUI() {
  try {
    const [statsResponse, objectInfoResponse] = await Promise.all([
      withTimeout(4000, (signal) => fetch(`${COMFYUI_BASE_URL}/system_stats`, { signal })),
      withTimeout(4000, (signal) => fetch(`${COMFYUI_BASE_URL}/object_info/CheckpointLoaderSimple`, { signal })),
    ]);

    if (!statsResponse.ok) {
      throw new Error(`system_stats status ${statsResponse.status}`);
    }

    if (!objectInfoResponse.ok) {
      throw new Error(`object_info status ${objectInfoResponse.status}`);
    }

    const objectInfo = await objectInfoResponse.json();
    const checkpointChoices = objectInfo?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    const availableCheckpoints = Array.isArray(checkpointChoices)
      ? checkpointChoices.map((item) => String(item).trim()).filter(Boolean)
      : [];
    const checkpointAvailable = availableCheckpoints.includes(CHECKPOINT_NAME);

    return {
      ok: true,
      baseUrl: COMFYUI_BASE_URL,
      checkpoint: CHECKPOINT_NAME,
      checkpointAvailable,
      availableCheckpoints,
    };
  } catch (error) {
    return {
      ok: false,
      baseUrl: COMFYUI_BASE_URL,
      checkpoint: CHECKPOINT_NAME,
      checkpointAvailable: false,
      availableCheckpoints: [],
      error: error.message || 'unreachable',
    };
  }
}

async function checkOllama() {
  try {
    const catalog = await inspectOllamaCatalog();
    if (!catalog.resolvedModel) {
      return {
        ok: false,
        model: OLLAMA_MODEL,
        configuredModel: OLLAMA_MODEL,
        configuredModelAvailable: false,
        suggestedModel: null,
        availableModels: catalog.availableModels,
        baseUrl: OLLAMA_BASE_URL,
        error: 'no local ollama models available',
      };
    }
    return {
      ok: true,
      model: catalog.resolvedModel,
      configuredModel: catalog.configuredModel,
      configuredModelAvailable: catalog.configuredModelAvailable,
      suggestedModel: catalog.suggestedModel,
      suggestedModelReason: catalog.suggestedModelReason,
      availableModels: catalog.availableModels,
      baseUrl: OLLAMA_BASE_URL,
    };
  } catch (error) {
    return {
      ok: false,
      model: OLLAMA_MODEL,
      configuredModel: OLLAMA_MODEL,
      configuredModelAvailable: false,
      suggestedModel: null,
      suggestedModelReason: null,
      availableModels: [],
      baseUrl: OLLAMA_BASE_URL,
      error: error.message || 'unreachable',
    };
  }
}

async function checkLocalAsr() {
  const cachedModels = await listLocalWhisperModelCaches();
  try {
    const data = await requestLocalAsrWorker({ action: 'health' }, 20000);
    const suggestedModelPath = path.join(process.cwd(), 'output', 'models', normalizeWhisperModelFolderName(data.default_model));
    const suggestedModelPathExists = cachedModels.some((item) => item.path === suggestedModelPath);
    return {
      ...data,
      cachedModels,
      suggestedModelPath,
      suggestedModelPathExists,
    };
  } catch (error) {
    const defaultModel = process.env.WHISPER_MODEL || 'large-v3-turbo';
    const suggestedModelPath = path.join(process.cwd(), 'output', 'models', normalizeWhisperModelFolderName(defaultModel));
    const suggestedModelPathExists = cachedModels.some((item) => item.path === suggestedModelPath);
    return {
      ok: false,
      provider: 'faster-whisper',
      error: error.message || 'python helper failed',
      default_model: defaultModel,
      cachedModels,
      suggestedModelPath,
      suggestedModelPathExists,
    };
  }
}

function buildLanguageAnalysisPrompt(text, language) {
  const isZh = String(language || '').startsWith('zh');
  const schema = `{
  "corrected": "string",
  "scene": "string",
  "keywords": ["string"],
  "topics": ["technology|business|education|science|art|nature|food|travel|health|emotion|people|city|general"],
  "emotions": ["joy|sadness|anger|fear|love|surprise|calm|energy|neutral"],
  "sentiment": "positive|negative|neutral",
  "summary": "string"
}`;

  return isZh
    ? `你是一个本地实时演讲理解助手，负责把语音识别文本整理成适合视觉生成的结构化结果。
要求：
1. 纠正常见语音识别错误，但不要编造不存在的信息
2. 用简洁英文写出适合图像模型的视觉场景描述
3. 提取 3 到 8 个关键词
4. topics 只能从给定枚举中选择，最多 3 个
5. emotions 只能从给定枚举中选择，最多 3 个；若不明显则返回 ["neutral"]
6. summary 用一句简洁中文总结
7. 仅返回 JSON，不要解释

JSON Schema:
${schema}

原始文本:
${text}`
    : `You are a local real-time speech understanding assistant for a presentation visualization app.
Requirements:
1. Correct likely ASR mistakes without inventing facts
2. Write a concise English visual scene description for image generation
3. Extract 3 to 8 keywords
4. Choose up to 3 topics only from the allowed enum
5. Choose up to 3 emotions only from the allowed enum; use ["neutral"] when unclear
6. Write a short summary
7. Return JSON only

JSON Schema:
${schema}

Input:
${text}`;
}

async function enrichLanguageAnalysis({ text, language }) {
  const prompt = buildLanguageAnalysisPrompt(text, language);
  const ollamaRuntime = await inspectOllamaCatalog();

  if (!ollamaRuntime.resolvedModel) {
    throw new Error('no local ollama models available');
  }

  const response = await withTimeout(OLLAMA_TIMEOUT_MS, (signal) =>
    fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaRuntime.resolvedModel,
        stream: false,
        format: 'json',
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
        options: {
          temperature: 0.2,
        },
      }),
    })
  );

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`ollama chat failed: ${response.status} ${detail}`);
  }

  const data = await response.json();
  const rawContent = data?.message?.content;
  if (!rawContent) {
    throw new Error('ollama response missing message content');
  }

  const parsed = JSON.parse(rawContent);
  return {
    corrected: String(parsed.corrected || text).trim(),
    scene: String(parsed.scene || '').trim(),
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map((item) => String(item).trim()).filter(Boolean).slice(0, 8) : [],
    topics: Array.isArray(parsed.topics) ? parsed.topics.map((item) => String(item).trim()).filter(Boolean).slice(0, 3) : [],
    emotions: Array.isArray(parsed.emotions) ? parsed.emotions.map((item) => String(item).trim()).filter(Boolean).slice(0, 3) : [],
    sentiment: ['positive', 'negative', 'neutral'].includes(parsed.sentiment) ? parsed.sentiment : 'neutral',
    summary: String(parsed.summary || '').trim(),
    provider: `ollama:${ollamaRuntime.resolvedModel}`,
  };
}

async function transcribeWithLocalAsr({ audioBase64, language, hotwords }) {
  if (!audioBase64) {
    throw new Error('missing audioBase64');
  }

  const filePath = path.join(tmpdir(), `sonas-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
  const buffer = Buffer.from(audioBase64, 'base64');

  await fs.writeFile(filePath, buffer);

  try {
    let result;
    try {
      result = await requestLocalAsrWorker({
        action: 'transcribe',
        input: filePath,
        language: normalizeLanguage(language),
        hotwords: String(hotwords || ''),
      });
    } catch (workerError) {
      console.warn(`[local-asr-worker] fallback to one-shot helper: ${workerError.message || workerError}`);
      result = await runPythonJson(
        [
          'server/local_asr.py',
          '--input',
          filePath,
          '--language',
          normalizeLanguage(language),
          '--hotwords',
          String(hotwords || ''),
        ],
        LOCAL_ASR_TIMEOUT_MS
      );
    }

    if (!result.ok) {
      throw new Error(result.error || 'local ASR failed');
    }

    return result;
  } finally {
    await fs.unlink(filePath).catch(() => undefined);
  }
}

function parseDataUrl(dataUrl) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '');
  if (!match) {
    throw new Error('invalid data url');
  }
  const mimeType = match[1] || 'image/png';
  const buffer = Buffer.from(match[2], 'base64');
  return { mimeType, buffer };
}

async function fetchImageBufferFromUrl(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`failed to fetch previous image: ${response.status}`);
  }
  const mimeType = response.headers.get('content-type') || 'image/png';
  const buffer = Buffer.from(await response.arrayBuffer());
  return { mimeType, buffer };
}

async function uploadImageToComfy({ mimeType, buffer }) {
  const ext = mimeType.includes('jpeg') ? 'jpg' : 'png';
  const filename = `sonas_input_${Date.now()}.${ext}`;
  const form = new FormData();
  form.append('image', new Blob([buffer], { type: mimeType }), filename);
  form.append('type', 'input');
  form.append('overwrite', 'true');

  const response = await fetch(`${COMFYUI_BASE_URL}/upload/image`, {
    method: 'POST',
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`upload image failed: ${response.status} ${detail}`);
  }

  const data = await response.json();
  return data.name || filename;
}

async function generateImage({ prompt, style, mode }) {
  const workflow = buildTxt2ImgWorkflow({ prompt, style, mode });
  const promptId = await queuePrompt(workflow);
  const imageMeta = await pollOutputImage(promptId);
  const imageUrl = await fetchImageAsDataUrl(imageMeta);
  return { imageUrl, mode: 'generate' };
}

async function editImage({ prompt, style, mode, previousImageUrl }) {
  if (!previousImageUrl) {
    return generateImage({ prompt, style, mode });
  }

  const imagePayload = previousImageUrl.startsWith('data:')
    ? parseDataUrl(previousImageUrl)
    : await fetchImageBufferFromUrl(previousImageUrl);
  const inputFilename = await uploadImageToComfy(imagePayload);
  const workflow = buildImg2ImgWorkflow({ prompt, style, mode, inputFilename });
  const promptId = await queuePrompt(workflow);
  const imageMeta = await pollOutputImage(promptId);
  const imageUrl = await fetchImageAsDataUrl(imageMeta);
  return { imageUrl, mode: 'edit' };
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (req.url === '/health' && req.method === 'GET') {
    const comfyui = await checkComfyUI();
    const ollama = await checkOllama();
    const localAsr = await checkLocalAsr();
    json(res, 200, {
      ok: true,
      service: 'comfy-adapter',
      comfyuiBaseUrl: COMFYUI_BASE_URL,
      checkpoint: CHECKPOINT_NAME,
      comfyui,
      ollama,
      localAsr,
    });
    return;
  }

  if (req.url === '/api/asr/transcribe' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await transcribeWithLocalAsr({
        audioBase64: String(body.audioBase64 || '').trim(),
        language: String(body.language || WHISPER_LANGUAGE).trim(),
        hotwords: String(body.hotwords || '').trim(),
      });
      json(res, 200, result);
    } catch (error) {
      json(res, 500, { error: error.message || 'asr transcription failed' });
    }
    return;
  }

  if (req.url === '/api/asr/sessions' && req.method === 'POST') {
    const session = createLocalAsrSession();
    json(res, 200, {
      ok: true,
      sessionId: session.id,
      transport: 'sse',
      inputMode: 'server-chunk-stream',
    });
    return;
  }

  const sessionEventId = matchLocalAsrSessionRoute(req.url, '/events');
  if (sessionEventId && req.method === 'GET') {
    const session = getLocalAsrSession(sessionEventId);
    if (!session) {
      text(res, 404, 'session not found');
      return;
    }

    sse(res);
    session.listeners.add(res);
    touchLocalAsrSession(session);
    emitLocalAsrSessionEvent(session, {
      type: 'session-ready',
      sessionId: session.id,
      createdAt: session.createdAt,
      queueDepth: session.queue.length,
      activeTranscriptId: session.activeTranscriptId,
      inputMode: 'server-chunk-stream',
      adaptiveProfile: session.segmenter.adaptiveProfile,
      adaptiveMode: session.segmenter.adaptiveMode,
      carryOverActive: session.segmenter.carryOverActive,
      lastFlushReason: session.segmenter.lastFlushReason,
      vadMode: session.segmenter.vadMode,
      noiseFloorRms: session.segmenter.noiseFloorRms,
      speechThresholdRms: session.segmenter.speechThresholdRms,
    });

    req.on('close', () => {
      session.listeners.delete(res);
    });
    return;
  }

  const sessionChunkId = matchLocalAsrSessionRoute(req.url, '/chunk');
  if (sessionChunkId && req.method === 'POST') {
    const session = getLocalAsrSession(sessionChunkId);
    if (!session) {
      json(res, 404, { error: 'session not found' });
      return;
    }

    try {
      const body = await readJsonBody(req);
      const chunk = {
        transcriptId: String(body.transcriptId || randomUUID()).trim(),
        audioBase64: String(body.audioBase64 || '').trim(),
        timestamp: Number(body.timestamp || Date.now()),
        attempts: Number(body.attempts || 1),
        flushReason: body.flushReason ? String(body.flushReason) : undefined,
        language: String(body.language || WHISPER_LANGUAGE).trim(),
        hotwords: String(body.hotwords || '').trim(),
      };

      if (!chunk.audioBase64) {
        json(res, 400, { error: 'missing audioBase64' });
        return;
      }

      session.queue.push(chunk);
      touchLocalAsrSession(session);
      emitLocalAsrSessionEvent(session, {
        type: 'chunk-accepted',
        sessionId: session.id,
        transcriptId: chunk.transcriptId,
        queueDepth: session.queue.length,
        activeTranscriptId: session.activeTranscriptId,
        vadMode: session.segmenter.vadMode,
        noiseFloorRms: session.segmenter.noiseFloorRms,
        speechThresholdRms: session.segmenter.speechThresholdRms,
      });
      void processLocalAsrSessionQueue(session);
      json(res, 202, {
        ok: true,
        sessionId: session.id,
        queued: session.queue.length,
        activeTranscriptId: session.activeTranscriptId,
      });
    } catch (error) {
      json(res, 500, { error: error.message || 'session chunk failed' });
    }
    return;
  }

  const sessionAudioId = matchLocalAsrSessionRoute(req.url, '/audio');
  if (sessionAudioId && req.method === 'POST') {
    const session = getLocalAsrSession(sessionAudioId);
    if (!session) {
      json(res, 404, { error: 'session not found' });
      return;
    }

    try {
      const body = await readJsonBody(req);
      handleSegmenterAudioChunk(session, {
        pcm16Base64: String(body.pcm16Base64 || '').trim(),
        durationMs: Number(body.durationMs || 0),
        sampleRate: Number(body.sampleRate || 0),
        sensitivity: String(body.sensitivity || 'medium').trim(),
        silenceMs: Number(body.silenceMs || 900),
        adaptiveMode: String(body.adaptiveMode || 'auto').trim(),
        language: String(body.language || WHISPER_LANGUAGE).trim(),
        hotwords: String(body.hotwords || '').trim(),
        final: Boolean(body.final),
      });

      json(res, 202, {
        ok: true,
        sessionId: session.id,
        queueDepth: session.queue.length,
        activeTranscriptId: session.activeTranscriptId,
      });
    } catch (error) {
      json(res, 500, { error: error.message || 'session audio chunk failed' });
    }
    return;
  }

  const sessionRetryId = matchLocalAsrSessionRoute(req.url, '/retry');
  if (sessionRetryId && req.method === 'POST') {
    const session = getLocalAsrSession(sessionRetryId);
    if (!session) {
      json(res, 404, { error: 'session not found' });
      return;
    }

    try {
      const body = await readJsonBody(req);
      const transcriptId = String(body.transcriptId || '').trim();
      const cached = session.archive.get(transcriptId);
      if (!cached) {
        json(res, 404, { error: 'transcript not found in session archive' });
        return;
      }

      const retryUpload = {
        ...cached,
        attempts: Number(cached.attempts || 1) + 1,
      };
      session.archive.set(transcriptId, retryUpload);
      session.queue.push(retryUpload);
      touchLocalAsrSession(session);
      emitLocalAsrSessionEvent(session, {
        type: 'segment-retry-queued',
        sessionId: session.id,
        transcriptId,
        attempts: retryUpload.attempts,
        queueDepth: session.queue.length,
        activeTranscriptId: session.activeTranscriptId,
      });
      void processLocalAsrSessionQueue(session);

      json(res, 202, {
        ok: true,
        sessionId: session.id,
        transcriptId,
        attempts: retryUpload.attempts,
        queueDepth: session.queue.length,
      });
    } catch (error) {
      json(res, 500, { error: error.message || 'session retry failed' });
    }
    return;
  }

  const sessionId = matchLocalAsrSessionRoute(req.url);
  if (sessionId && req.method === 'DELETE') {
    const closed = closeLocalAsrSession(sessionId, 'client requested shutdown');
    json(res, closed ? 200 : 404, { ok: closed });
    return;
  }

  if (req.url === '/api/analysis/enrich' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await enrichLanguageAnalysis({
        text: String(body.text || '').trim(),
        language: String(body.language || 'zh-CN').trim(),
      });
      json(res, 200, result);
    } catch (error) {
      json(res, 500, { error: error.message || 'language analysis failed' });
    }
    return;
  }

  if (req.url === '/api/image/generate' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await generateImage({
        prompt: String(body.prompt || '').trim(),
        style: String(body.style || 'realistic').trim(),
        mode: String(body.mode || 'balanced').trim(),
      });
      json(res, 200, result);
    } catch (error) {
      json(res, 500, { error: error.message || 'generation failed' });
    }
    return;
  }

  if (req.url === '/api/image/edit' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const result = await editImage({
        prompt: String(body.prompt || '').trim(),
        style: String(body.style || 'realistic').trim(),
        mode: String(body.mode || 'balanced').trim(),
        previousImageUrl: body.previousImageUrl ? String(body.previousImageUrl) : '',
      });
      json(res, 200, result);
    } catch (error) {
      json(res, 500, { error: error.message || 'edit failed' });
    }
    return;
  }

  text(res, 404, 'not found');
});

const localAsrSessionMaintenanceTimer = setInterval(() => {
  const now = Date.now();

  for (const session of localAsrSessions.values()) {
    if (session.closed) {
      continue;
    }

    if (session.listeners.size > 0) {
      emitLocalAsrSessionEvent(session, {
        type: 'session-heartbeat',
        sessionId: session.id,
        timestamp: now,
        queueDepth: session.queue.length,
        activeTranscriptId: session.activeTranscriptId,
        vadMode: session.segmenter.vadMode,
        noiseFloorRms: session.segmenter.noiseFloorRms,
        speechThresholdRms: session.segmenter.speechThresholdRms,
      });
      continue;
    }

    const isIdle = !session.processing && session.queue.length === 0 && !session.activeTranscriptId;
    if (isIdle && now - session.lastActivityAt >= LOCAL_ASR_SESSION_IDLE_MS) {
      closeLocalAsrSession(session.id, 'session idle timeout');
    }
  }
}, LOCAL_ASR_SESSION_HEARTBEAT_MS);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(localAsrSessionMaintenanceTimer);
    resetLocalAsrWorker(new Error(`received ${signal}`));
    process.exit(0);
  });
}

server.listen(PORT, () => {
  console.log(`[comfy-adapter] listening on http://127.0.0.1:${PORT}`);
  console.log(`[comfy-adapter] forwarding to ${COMFYUI_BASE_URL}`);
});
