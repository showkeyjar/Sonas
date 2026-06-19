import type { Transcript } from '../types';

type TranscriptCallback = (transcript: Transcript) => void | Promise<void>;
type ErrorCallback = (error: Error) => void;
type StatusCallback = (status: LocalAsrQueueStatus) => void;
type Sensitivity = 'low' | 'medium' | 'high';
type AdaptiveMode = 'auto' | 'responsive' | 'balanced' | 'steady';

interface AudioChunk {
  data: Float32Array;
  durationMs: number;
}

interface PendingUpload {
  transcriptId: string;
  audioBase64: string;
  timestamp: number;
  attempts: number;
  flushReason: LocalAsrQueueStatus['lastFlushReason'];
}

interface LocalAsrQueueStatus {
  isListening: boolean;
  isUploading: boolean;
  pendingCount: number;
  queuedCount: number;
  inFlightCount: number;
  captureMode: 'audio-worklet' | 'script-processor';
  sessionStartedAt: number | null;
  streamReadyAt: number | null;
  reconnectCount: number;
  staleCount: number;
  fallbackCount: number;
  lowLatencyActive: boolean;
  lastFlushReason: 'silence' | 'rolling' | 'hard-limit' | 'manual-stop' | null;
  carryOverActive: boolean;
  adaptiveProfile: 'responsive' | 'balanced' | 'steady';
  adaptiveMode: AdaptiveMode;
  vadMode: 'adaptive-rms';
  noiseFloorRms: number;
  speechThresholdRms: number;
  transportMode: 'session-stream' | 'http-queue';
  transportState: 'streaming-connecting' | 'streaming-ready' | 'streaming-stale' | 'queue-fallback';
  backendQueueCount: number;
}

function floatTo16BitPCM(float32Array: Float32Array): Int16Array {
  const result = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, float32Array[i]));
    result[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return result;
}

function mergeFloat32Chunks(chunks: Float32Array[]): Float32Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return merged;
}

function createWavBase64(samples: Float32Array, sampleRate: number): string {
  const pcm = floatTo16BitPCM(samples);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, pcm.length * 2, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary);
}

function createPcm16Base64(samples: Float32Array): string {
  const pcm = floatTo16BitPCM(samples);
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function getSpeechThreshold(sensitivity: Sensitivity): number {
  if (sensitivity === 'high') return 0.012;
  if (sensitivity === 'low') return 0.03;
  return 0.02;
}

function calculateRms(samples: Float32Array): number {
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sumSquares += samples[i] * samples[i];
  }
  return Math.sqrt(sumSquares / Math.max(samples.length, 1));
}

function formatAsrError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'unknown local whisper error';
  }

  const message = error.message.trim();
  if (message.length <= 96) {
    return message;
  }

  return `${message.slice(0, 93)}...`;
}

class LocalSpeechRecognitionService {
  private readonly uploadArchiveLimit = 24;
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private monitorNode: GainNode | null = null;
  private transcriptCallback: TranscriptCallback | null = null;
  private errorCallback: ErrorCallback | null = null;
  private statusCallback: StatusCallback | null = null;
  private isListening = false;
  private isUploading = false;
  private pendingUploads: PendingUpload[] = [];
  private uploadArchive = new Map<string, PendingUpload>();
  private sampleRate = 16000;
  private language = 'zh-CN';
  private hotwords = '';
  private speechSensitivity: Sensitivity = 'medium';
  private silenceMsThreshold: 600 | 900 | 1200 = 900;
  private readonly minSpeechMs = 850;
  private readonly rollingChunkMs = 2600;
  private readonly rollingPauseMs = 180;
  private readonly hardChunkMs = 4200;
  private readonly maxSpeechMs = 9000;
  private readonly preRollMs = 260;
  private readonly carryOverMs = 320;
  private silenceMs = 0;
  private activeSpeechMs = 0;
  private isSpeechActive = false;
  private activeChunks: AudioChunk[] = [];
  private preRollChunks: AudioChunk[] = [];
  private lastFlushReason: LocalAsrQueueStatus['lastFlushReason'] = null;
  private carryOverActive = false;
  private adaptiveProfile: LocalAsrQueueStatus['adaptiveProfile'] = 'balanced';
  private adaptiveMode: AdaptiveMode = 'auto';
  private vadMode: LocalAsrQueueStatus['vadMode'] = 'adaptive-rms';
  private noiseFloorRms = 0.004;
  private speechThresholdRms = 0.02;
  private recentProcessingMs: number[] = [];
  private captureMode: LocalAsrQueueStatus['captureMode'] = 'script-processor';
  private transportMode: LocalAsrQueueStatus['transportMode'] = 'http-queue';
  private transportState: LocalAsrQueueStatus['transportState'] = 'queue-fallback';
  private sessionId: string | null = null;
  private sessionEvents: EventSource | null = null;
  private sessionWatchdogTimer: number | null = null;
  private lastSessionEventAt = 0;
  private sessionInputMode: 'segment-upload' | 'server-chunk-stream' = 'segment-upload';
  private sessionFallbackNotified = false;
  private sessionStaleNotified = false;
  private closeSessionAfterDrain = false;
  private remotePendingIds = new Set<string>();
  private backendQueueCount = 0;
  private activeBackendTranscriptId: string | null = null;
  private streamBatchChunks: Float32Array[] = [];
  private streamBatchDurationMs = 0;
  private sessionStartedAt: number | null = null;
  private streamReadyAt: number | null = null;
  private reconnectCount = 0;
  private staleCount = 0;
  private fallbackCount = 0;
  private readonly backendUrl =
    (import.meta.env.VITE_IMAGE_BACKEND_URL as string | undefined)?.trim() || 'http://127.0.0.1:8787';

  setCallbacks(onTranscript: TranscriptCallback, onError: ErrorCallback) {
    this.transcriptCallback = onTranscript;
    this.errorCallback = onError;
  }

  setStatusCallback(onStatus: StatusCallback | null) {
    this.statusCallback = onStatus;
    this.emitStatus();
  }

  setLanguage(language: string) {
    this.language = language;
  }

  setHotwords(hotwords: string) {
    this.hotwords = hotwords.trim();
  }

  setSegmentationOptions(options: {
    sensitivity: Sensitivity;
    silenceMs: 600 | 900 | 1200;
    adaptiveMode?: AdaptiveMode;
  }) {
    this.speechSensitivity = options.sensitivity;
    this.silenceMsThreshold = options.silenceMs;
    this.adaptiveMode = options.adaptiveMode || 'auto';
    if (this.adaptiveMode !== 'auto') {
      this.adaptiveProfile = this.adaptiveMode;
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.backendUrl}/health`);
      if (!response.ok) return false;
      const data = await response.json() as { localAsr?: { ok?: boolean } };
      return Boolean(data.localAsr?.ok);
    } catch {
      return false;
    }
  }

  async retryTranscript(transcriptId: string): Promise<boolean> {
    const cachedUpload = this.uploadArchive.get(transcriptId);
    if (!cachedUpload) {
      if (this.sessionId && this.sessionInputMode === 'server-chunk-stream') {
        try {
          const response = await fetch(`${this.backendUrl}/api/asr/sessions/${this.sessionId}/retry`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ transcriptId }),
          });

          if (!response.ok) {
            return false;
          }

          await this.transcriptCallback?.({
            id: transcriptId,
            text: '正在重新尝试本地 Whisper 转写...',
            timestamp: Date.now(),
            isFinal: false,
            source: 'local',
            stage: 'pending',
          });
          this.trackRemotePending(transcriptId);
          return true;
        } catch {
          return false;
        }
      }

      return false;
    }

    const nextAttempt = cachedUpload.attempts + 1;
    const retryUpload: PendingUpload = {
      ...cachedUpload,
      attempts: nextAttempt,
    };

    await this.transcriptCallback?.({
      id: transcriptId,
      text: '正在重新尝试本地 Whisper 转写...',
      timestamp: cachedUpload.timestamp,
      isFinal: false,
      source: 'local',
      stage: 'pending',
      flushReason: cachedUpload.flushReason ?? undefined,
      attempts: nextAttempt,
    });

    this.pendingUploads.push(retryUpload);
    this.uploadArchive.set(transcriptId, retryUpload);
    this.emitStatus();
    void this.processPendingUploads();
    return true;
  }

  async reconnectStreamingSession(): Promise<boolean> {
    if (!this.isListening || !this.audioContext) {
      return false;
    }

    const currentSessionId = this.sessionId;
    this.streamBatchChunks = [];
    this.streamBatchDurationMs = 0;

    if (currentSessionId) {
      this.reconnectCount += 1;
      await this.failOrphanedRemotePending('本地流式会话已重连，未完成分段请按需重试。', 'streaming session restarted');
      await this.closeStreamingSession();
    }

    await this.ensureStreamingSession();
    this.emitStatus();
    return this.transportMode === 'session-stream';
  }

  async start(): Promise<boolean> {
    if (this.isListening) {
      return true;
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      this.resetSpeechState();
      this.sessionStartedAt = Date.now();
      this.streamReadyAt = null;
      this.reconnectCount = 0;
      this.staleCount = 0;
      this.fallbackCount = 0;
      this.audioContext = new AudioContext({ sampleRate: this.sampleRate });
      this.sampleRate = this.audioContext.sampleRate;
      this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.monitorNode = this.audioContext.createGain();
      this.monitorNode.gain.value = 0;

      const workletReady = await this.setupAudioWorkletCapture();
      if (!workletReady) {
        this.setupScriptProcessorCapture();
      }

      this.monitorNode.connect(this.audioContext.destination);
      this.closeSessionAfterDrain = false;
      await this.ensureStreamingSession();
      this.isListening = true;
      this.emitStatus();
      return true;
    } catch (error) {
      await this.closeStreamingSession();
      await this.disposeAudioResources();
      this.resetSpeechState();
      this.sessionStartedAt = null;
      this.streamReadyAt = null;
      this.closeSessionAfterDrain = false;
      this.stopSessionWatchdog();
      this.emitStatus();
      this.errorCallback?.(error instanceof Error ? error : new Error('无法启动本地录音'));
      return false;
    }
  }

  async stop() {
    this.isListening = false;
    if (this.shouldUseServerChunkStreaming()) {
      await this.flushStreamingAudioBuffer(true);
    } else {
      await this.flushSpeechBuffer(true);
    }
    this.closeSessionAfterDrain = true;
    await this.closeStreamingSessionIfIdle();
    await this.disposeAudioResources();
    this.resetSpeechState();
    this.sessionStartedAt = null;
    this.streamReadyAt = null;
    this.stopSessionWatchdog();
    this.emitStatus();
  }

  private resetSpeechState() {
    this.silenceMs = 0;
    this.activeSpeechMs = 0;
    this.isSpeechActive = false;
    this.activeChunks = [];
    this.preRollChunks = [];
    this.carryOverActive = false;
    this.streamBatchChunks = [];
    this.streamBatchDurationMs = 0;
    this.streamReadyAt = null;
  }

  private async disposeAudioResources() {
    this.processorNode?.disconnect();
    this.workletNode?.disconnect();
    this.monitorNode?.disconnect();
    this.sourceNode?.disconnect();
    this.mediaStream?.getTracks().forEach(track => track.stop());
    await this.audioContext?.close();

    this.processorNode = null;
    this.workletNode = null;
    this.monitorNode = null;
    this.sourceNode = null;
    this.mediaStream = null;
    this.audioContext = null;
  }

  private createTranscriptId() {
    return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private rememberUpload(upload: PendingUpload) {
    this.uploadArchive.set(upload.transcriptId, upload);

    if (this.uploadArchive.size <= this.uploadArchiveLimit) {
      return;
    }

    const oldestKey = this.uploadArchive.keys().next().value;
    if (oldestKey) {
      this.uploadArchive.delete(oldestKey);
    }
  }

  private emitStatus() {
    const queuedCount = this.pendingUploads.length;
    const backendProcessingCount = this.activeBackendTranscriptId ? 1 : 0;
    const inFlightCount = this.backendQueueCount + backendProcessingCount;
    const pendingCount = queuedCount + inFlightCount;

    this.statusCallback?.({
      isListening: this.isListening,
      isUploading: this.isUploading || pendingCount > 0,
      pendingCount,
      queuedCount,
      inFlightCount,
      captureMode: this.captureMode,
      sessionStartedAt: this.sessionStartedAt,
      streamReadyAt: this.streamReadyAt,
      reconnectCount: this.reconnectCount,
      staleCount: this.staleCount,
      fallbackCount: this.fallbackCount,
      lowLatencyActive: true,
      lastFlushReason: this.lastFlushReason,
      carryOverActive: this.carryOverActive,
      adaptiveProfile: this.adaptiveProfile,
      adaptiveMode: this.adaptiveMode,
      vadMode: this.vadMode,
      noiseFloorRms: this.noiseFloorRms,
      speechThresholdRms: this.speechThresholdRms,
      transportMode: this.transportMode,
      transportState: this.transportState,
      backendQueueCount: this.backendQueueCount,
    });
  }

  private async setupAudioWorkletCapture(): Promise<boolean> {
    if (!this.audioContext || !this.sourceNode || !this.monitorNode) {
      return false;
    }

    if (!('audioWorklet' in this.audioContext) || typeof this.audioContext.audioWorklet?.addModule !== 'function') {
      return false;
    }

    try {
      await this.audioContext.audioWorklet.addModule('/local-audio-capture.worklet.js');
      this.workletNode = new AudioWorkletNode(this.audioContext, 'local-audio-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!this.isListening) return;
        if (!(event.data instanceof Float32Array)) return;
        void this.handleAudioChunk(event.data);
      };

      this.sourceNode.connect(this.workletNode);
      this.workletNode.connect(this.monitorNode);
      this.captureMode = 'audio-worklet';
      return true;
    } catch {
      this.workletNode?.disconnect();
      this.workletNode = null;
      return false;
    }
  }

  private setupScriptProcessorCapture() {
    if (!this.audioContext || !this.sourceNode || !this.monitorNode) {
      return;
    }

    this.processorNode = this.audioContext.createScriptProcessor(4096, 1, 1);
    this.processorNode.onaudioprocess = (event) => {
      if (!this.isListening) return;
      const channel = event.inputBuffer.getChannelData(0);
      void this.handleAudioChunk(new Float32Array(channel));
    };

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.monitorNode);
    this.captureMode = 'script-processor';
  }

  private trackRemotePending(transcriptId: string) {
    this.remotePendingIds.add(transcriptId);
    this.emitStatus();
  }

  private async resolveRemotePending(transcriptId: string) {
    if (this.remotePendingIds.delete(transcriptId)) {
      this.emitStatus();
    }

    await this.closeStreamingSessionIfIdle();
  }

  private async ensureStreamingSession() {
    this.transportMode = 'http-queue';
    this.transportState = 'queue-fallback';
    this.sessionInputMode = 'segment-upload';
    this.sessionFallbackNotified = false;
    this.sessionStaleNotified = false;
    this.backendQueueCount = 0;
    this.activeBackendTranscriptId = null;
    this.lastSessionEventAt = 0;
    this.streamReadyAt = null;
    this.stopSessionWatchdog();
    this.emitStatus();

    if (typeof EventSource === 'undefined') {
      return;
    }

    try {
      const response = await fetch(`${this.backendUrl}/api/asr/sessions`, {
        method: 'POST',
      });

      if (!response.ok) {
        return;
      }

      const data = await response.json() as {
        sessionId?: string;
        inputMode?: string;
      };

      const sessionId = String(data.sessionId || '').trim();
      if (!sessionId) {
        return;
      }

      this.sessionId = sessionId;
      this.sessionInputMode = data.inputMode === 'server-chunk-stream' ? 'server-chunk-stream' : 'segment-upload';
      this.sessionEvents = new EventSource(`${this.backendUrl}/api/asr/sessions/${sessionId}/events`);
      this.transportState = 'streaming-connecting';
      this.lastSessionEventAt = Date.now();
      this.sessionEvents.onmessage = (event) => {
        void this.handleSessionEvent(event.data);
      };
      this.sessionEvents.onerror = () => {
        void this.handleSessionDisconnect();
      };
      this.transportMode = 'session-stream';
      this.startSessionWatchdog();
      this.emitStatus();
    } catch {
      this.transportMode = 'http-queue';
      this.transportState = 'queue-fallback';
      this.sessionInputMode = 'segment-upload';
      this.emitStatus();
    }
  }

  private async closeStreamingSession() {
    const sessionId = this.sessionId;
    const sessionEvents = this.sessionEvents;
    this.sessionId = null;
    this.sessionEvents = null;
    this.transportMode = 'http-queue';
    this.transportState = 'queue-fallback';
    this.sessionInputMode = 'segment-upload';
    this.backendQueueCount = 0;
    this.activeBackendTranscriptId = null;
    this.lastSessionEventAt = 0;
    this.sessionStaleNotified = false;
    this.streamReadyAt = null;
    this.stopSessionWatchdog();

    sessionEvents?.close();

    if (!sessionId) {
      return;
    }

    try {
      await fetch(`${this.backendUrl}/api/asr/sessions/${sessionId}`, {
        method: 'DELETE',
      });
    } catch {
      // Ignore cleanup failures; the server will eventually drop the session.
    }
  }

  private async failOrphanedRemotePending(message: string, errorDetail: string) {
    const orphanedIds = Array.from(this.remotePendingIds);

    for (const transcriptId of orphanedIds) {
      const cached = this.uploadArchive.get(transcriptId);
      await this.transcriptCallback?.({
        id: transcriptId,
        text: message,
        timestamp: cached?.timestamp || Date.now(),
        isFinal: true,
        source: 'local',
        stage: 'failed',
        flushReason: cached?.flushReason ?? undefined,
        processingMs: cached ? Date.now() - cached.timestamp : undefined,
        attempts: cached?.attempts,
        errorDetail,
      });
      await this.resolveRemotePending(transcriptId);
    }
  }

  private async closeStreamingSessionIfIdle() {
    if (!this.closeSessionAfterDrain || !this.sessionId) {
      return;
    }

    if (this.pendingUploads.length > 0 || this.remotePendingIds.size > 0) {
      return;
    }

    await this.closeStreamingSession();
    this.emitStatus();
  }

  private async handleSessionDisconnect() {
    this.sessionEvents?.close();
    this.sessionEvents = null;
    this.sessionId = null;
    this.stopSessionWatchdog();

    if (this.transportMode !== 'http-queue') {
      this.transportMode = 'http-queue';
    }
    this.transportState = 'queue-fallback';
    this.sessionInputMode = 'segment-upload';
    this.backendQueueCount = 0;
    this.activeBackendTranscriptId = null;
    this.lastSessionEventAt = 0;
    this.sessionStaleNotified = false;
    this.streamReadyAt = null;
    this.fallbackCount += 1;
    this.emitStatus();

    if (this.isListening && !this.sessionFallbackNotified) {
      this.sessionFallbackNotified = true;
      this.errorCallback?.(new Error('本地流式回传已断开，已回退到普通队列模式。'));
    }

    const queuedIds = new Set(this.pendingUploads.map((item) => item.transcriptId));
    const stalledIds = Array.from(this.remotePendingIds).filter((id) => !queuedIds.has(id));

    for (const transcriptId of stalledIds) {
      const cached = this.uploadArchive.get(transcriptId);
      await this.transcriptCallback?.({
        id: transcriptId,
        text: '本地流式回传已中断，该分段已停止等待，可手动重试。',
        timestamp: cached?.timestamp || Date.now(),
        isFinal: true,
        source: 'local',
        stage: 'failed',
        flushReason: cached?.flushReason ?? undefined,
        processingMs: cached ? Date.now() - cached.timestamp : undefined,
        attempts: cached?.attempts,
        errorDetail: 'streaming session disconnected',
      });
      await this.resolveRemotePending(transcriptId);
    }
  }

  private async handleSessionEvent(raw: string) {
    let payload: {
      type?: string;
      transcriptId?: string;
      text?: string;
      timestamp?: number;
      stage?: 'complete' | 'failed';
      flushReason?: PendingUpload['flushReason'];
      processingMs?: number;
      attempts?: number;
      errorDetail?: string;
      queueDepth?: number;
      activeTranscriptId?: string | null;
      inputMode?: string;
      adaptiveProfile?: LocalAsrQueueStatus['adaptiveProfile'];
      adaptiveMode?: AdaptiveMode;
      carryOverActive?: boolean;
      lastFlushReason?: LocalAsrQueueStatus['lastFlushReason'];
      vadMode?: LocalAsrQueueStatus['vadMode'];
      noiseFloorRms?: number;
      speechThresholdRms?: number;
    };

    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      return;
    }

    this.lastSessionEventAt = Date.now();
    if (this.transportState === 'streaming-stale') {
      this.transportState = 'streaming-ready';
    }
    this.sessionStaleNotified = false;

    if (payload.type === 'session-ready') {
      this.transportState = 'streaming-ready';
      this.streamReadyAt = Date.now();
      this.sessionInputMode = payload.inputMode === 'server-chunk-stream' ? 'server-chunk-stream' : 'segment-upload';
      this.backendQueueCount = typeof payload.queueDepth === 'number' ? payload.queueDepth : 0;
      this.activeBackendTranscriptId = payload.activeTranscriptId ? String(payload.activeTranscriptId) : null;
      if (payload.adaptiveProfile) {
        this.adaptiveProfile = payload.adaptiveProfile;
      }
      if (payload.adaptiveMode) {
        this.adaptiveMode = payload.adaptiveMode;
      }
      if (typeof payload.carryOverActive === 'boolean') {
        this.carryOverActive = payload.carryOverActive;
      }
      if (payload.lastFlushReason !== undefined) {
        this.lastFlushReason = payload.lastFlushReason;
      }
      if (payload.vadMode) {
        this.vadMode = payload.vadMode;
      }
      if (typeof payload.noiseFloorRms === 'number') {
        this.noiseFloorRms = payload.noiseFloorRms;
      }
      if (typeof payload.speechThresholdRms === 'number') {
        this.speechThresholdRms = payload.speechThresholdRms;
      }
      this.emitStatus();
      return;
    }

    if (payload.type === 'session-heartbeat') {
      this.backendQueueCount = typeof payload.queueDepth === 'number'
        ? payload.queueDepth
        : this.backendQueueCount;
      this.activeBackendTranscriptId = payload.activeTranscriptId
        ? String(payload.activeTranscriptId)
        : null;
      if (typeof payload.noiseFloorRms === 'number') {
        this.noiseFloorRms = payload.noiseFloorRms;
      }
      if (typeof payload.speechThresholdRms === 'number') {
        this.speechThresholdRms = payload.speechThresholdRms;
      }
      this.emitStatus();
      return;
    }

    if (payload.type === 'chunk-accepted') {
      this.backendQueueCount = typeof payload.queueDepth === 'number'
        ? payload.queueDepth
        : this.backendQueueCount;
      this.activeBackendTranscriptId = payload.activeTranscriptId
        ? String(payload.activeTranscriptId)
        : this.activeBackendTranscriptId;
      if (payload.vadMode) {
        this.vadMode = payload.vadMode;
      }
      if (typeof payload.noiseFloorRms === 'number') {
        this.noiseFloorRms = payload.noiseFloorRms;
      }
      if (typeof payload.speechThresholdRms === 'number') {
        this.speechThresholdRms = payload.speechThresholdRms;
      }
      this.emitStatus();
      return;
    }

    if (payload.type === 'processing-start' && payload.transcriptId) {
      this.activeBackendTranscriptId = payload.transcriptId;
      this.backendQueueCount = typeof payload.queueDepth === 'number'
        ? payload.queueDepth
        : Math.max(this.backendQueueCount - 1, 0);
      this.emitStatus();
      return;
    }

    if (payload.type === 'segment-created' && payload.transcriptId) {
      if (payload.adaptiveProfile) {
        this.adaptiveProfile = payload.adaptiveProfile;
      }
      if (payload.adaptiveMode) {
        this.adaptiveMode = payload.adaptiveMode;
      }
      if (typeof payload.carryOverActive === 'boolean') {
        this.carryOverActive = payload.carryOverActive;
      }
      if (payload.lastFlushReason !== undefined) {
        this.lastFlushReason = payload.lastFlushReason;
      } else if (payload.flushReason !== undefined) {
        this.lastFlushReason = payload.flushReason;
      }
      if (payload.vadMode) {
        this.vadMode = payload.vadMode;
      }
      if (typeof payload.noiseFloorRms === 'number') {
        this.noiseFloorRms = payload.noiseFloorRms;
      }
      if (typeof payload.speechThresholdRms === 'number') {
        this.speechThresholdRms = payload.speechThresholdRms;
      }

      await this.transcriptCallback?.({
        id: payload.transcriptId,
        text: '正在进行本地 Whisper 转写...',
        timestamp: Number(payload.timestamp || Date.now()),
        isFinal: false,
        source: 'local',
        stage: 'pending',
        flushReason: payload.flushReason ?? undefined,
        attempts: typeof payload.attempts === 'number' ? payload.attempts : 1,
      });
      this.trackRemotePending(payload.transcriptId);
      this.emitStatus();
      return;
    }

    if (payload.type !== 'transcript' || !payload.transcriptId) {
      return;
    }

    const text = String(payload.text || '').trim();
    const stage = payload.stage === 'failed' ? 'failed' : 'complete';
    this.backendQueueCount = typeof payload.queueDepth === 'number'
      ? payload.queueDepth
      : this.backendQueueCount;
    if (this.activeBackendTranscriptId === payload.transcriptId) {
      this.activeBackendTranscriptId = null;
    }
    await this.transcriptCallback?.({
      id: payload.transcriptId,
      text: text || (stage === 'failed' ? '本地 Whisper 转写失败，请继续说话或稍后重试。' : '未识别到清晰语音，可继续说话。'),
      timestamp: Number(payload.timestamp || Date.now()),
      isFinal: true,
      source: 'local',
      stage,
      flushReason: payload.flushReason ?? undefined,
      processingMs: typeof payload.processingMs === 'number' ? payload.processingMs : undefined,
      attempts: typeof payload.attempts === 'number' ? payload.attempts : undefined,
      errorDetail: payload.errorDetail || undefined,
    });

    if (typeof payload.processingMs === 'number') {
      this.updateAdaptiveProfile(payload.processingMs);
    }
    await this.resolveRemotePending(payload.transcriptId);
  }

  private startSessionWatchdog() {
    this.stopSessionWatchdog();

    this.sessionWatchdogTimer = window.setInterval(() => {
      if (!this.sessionId || this.transportMode !== 'session-stream') {
        return;
      }

      if (!this.lastSessionEventAt) {
        return;
      }

      const silentMs = Date.now() - this.lastSessionEventAt;
      if (silentMs < 15000) {
        return;
      }

      if (this.transportState !== 'streaming-stale') {
        this.transportState = 'streaming-stale';
        this.staleCount += 1;
        this.streamReadyAt = null;
        this.emitStatus();
      }

      if (this.isListening && !this.sessionStaleNotified) {
        this.sessionStaleNotified = true;
        this.errorCallback?.(new Error('本地流式回传长时间没有新事件，连接可能已失活。'));
      }
    }, 3000);
  }

  private stopSessionWatchdog() {
    if (this.sessionWatchdogTimer !== null) {
      window.clearInterval(this.sessionWatchdogTimer);
      this.sessionWatchdogTimer = null;
    }
  }

  private getAdaptiveRollingChunkMs(): number {
    if (this.adaptiveProfile === 'responsive') return 2200;
    if (this.adaptiveProfile === 'steady') return 3200;
    return this.rollingChunkMs;
  }

  private getAdaptiveHardChunkMs(): number {
    if (this.adaptiveProfile === 'responsive') return 3600;
    if (this.adaptiveProfile === 'steady') return 5000;
    return this.hardChunkMs;
  }

  private getAdaptiveCarryOverMs(): number {
    if (this.adaptiveProfile === 'responsive') return 360;
    if (this.adaptiveProfile === 'steady') return 260;
    return this.carryOverMs;
  }

  private updateAdaptiveProfile(processingMs: number) {
    if (this.adaptiveMode !== 'auto') {
      this.adaptiveProfile = this.adaptiveMode;
      return;
    }

    this.recentProcessingMs.push(processingMs);
    if (this.recentProcessingMs.length > 6) {
      this.recentProcessingMs.shift();
    }

    const average = this.recentProcessingMs.reduce((sum, item) => sum + item, 0) / this.recentProcessingMs.length;
    const backlogCount = this.pendingUploads.length + this.backendQueueCount + (this.activeBackendTranscriptId ? 1 : 0);
    if (average >= 2400 || backlogCount >= 2) {
      this.adaptiveProfile = 'responsive';
    } else if (average <= 1300 && backlogCount === 0) {
      this.adaptiveProfile = 'steady';
    } else {
      this.adaptiveProfile = 'balanced';
    }
  }

  private async handleAudioChunk(chunkData: Float32Array) {
    const durationMs = (chunkData.length / this.sampleRate) * 1000;
    if (this.shouldUseServerChunkStreaming()) {
      await this.handleServerStreamingAudioChunk(chunkData, durationMs);
      return;
    }

    const chunk: AudioChunk = {
      data: chunkData,
      durationMs,
    };
    const rms = calculateRms(chunkData);
    const threshold = getSpeechThreshold(this.speechSensitivity);
    const isSpeechLike = rms >= threshold;

    this.pushPreRollChunk(chunk);

    if (!this.isSpeechActive) {
      if (isSpeechLike) {
        this.isSpeechActive = true;
        this.activeChunks = [...this.preRollChunks, chunk];
        this.activeSpeechMs = this.sumChunkDuration(this.activeChunks);
        this.silenceMs = 0;
      }
      return;
    }

    this.activeChunks.push(chunk);
    this.activeSpeechMs += durationMs;

    if (isSpeechLike) {
      this.silenceMs = 0;
    } else {
      this.silenceMs += durationMs;
    }

    if (this.activeSpeechMs >= this.getAdaptiveHardChunkMs()) {
      await this.flushSpeechBuffer(false, 'hard-limit');
      return;
    }

    if (this.activeSpeechMs >= this.getAdaptiveRollingChunkMs() && this.silenceMs >= this.rollingPauseMs) {
      await this.flushSpeechBuffer(false, 'rolling');
      return;
    }

    if (this.activeSpeechMs >= this.maxSpeechMs) {
      await this.flushSpeechBuffer(false, 'hard-limit');
      return;
    }

    if (this.silenceMs >= this.silenceMsThreshold && this.activeSpeechMs >= this.minSpeechMs) {
      await this.flushSpeechBuffer(false, 'silence');
    }
  }

  private shouldUseServerChunkStreaming() {
    return this.transportMode === 'session-stream' && this.sessionInputMode === 'server-chunk-stream' && Boolean(this.sessionId);
  }

  private async handleServerStreamingAudioChunk(chunkData: Float32Array, durationMs: number) {
    this.streamBatchChunks.push(chunkData);
    this.streamBatchDurationMs += durationMs;

    if (this.streamBatchDurationMs < 720) {
      return;
    }

    await this.flushStreamingAudioBuffer(false);
  }

  private async flushStreamingAudioBuffer(final: boolean) {
    if (!this.sessionId || !this.shouldUseServerChunkStreaming()) {
      this.streamBatchChunks = [];
      this.streamBatchDurationMs = 0;
      return;
    }

    if (this.streamBatchChunks.length === 0 && !final) {
      return;
    }

    const merged = this.streamBatchChunks.length > 0 ? mergeFloat32Chunks(this.streamBatchChunks) : new Float32Array();
    const durationMs = this.streamBatchDurationMs;
    this.streamBatchChunks = [];
    this.streamBatchDurationMs = 0;

    try {
      const response = await fetch(`${this.backendUrl}/api/asr/sessions/${this.sessionId}/audio`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pcm16Base64: merged.length > 0 ? createPcm16Base64(merged) : '',
          durationMs,
          sampleRate: this.sampleRate,
          sensitivity: this.speechSensitivity,
          silenceMs: this.silenceMsThreshold,
          adaptiveMode: this.adaptiveMode,
          language: this.language,
          hotwords: this.hotwords,
          final,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`local streaming audio failed: ${response.status} ${errorText}`);
      }
    } catch (error) {
      if (!this.sessionFallbackNotified) {
        this.sessionFallbackNotified = true;
        this.errorCallback?.(error instanceof Error ? error : new Error('服务端分段上传失败'));
      }
    }
  }

  private pushPreRollChunk(chunk: AudioChunk) {
    this.preRollChunks.push(chunk);

    let totalDuration = this.sumChunkDuration(this.preRollChunks);
    while (this.preRollChunks.length > 0 && totalDuration > this.preRollMs) {
      const removed = this.preRollChunks.shift();
      if (!removed) break;
      totalDuration -= removed.durationMs;
    }
  }

  private sumChunkDuration(chunks: AudioChunk[]): number {
    return chunks.reduce((sum, chunk) => sum + chunk.durationMs, 0);
  }

  private getTailChunks(chunks: AudioChunk[], durationMs: number): AudioChunk[] {
    if (chunks.length === 0 || durationMs <= 0) {
      return [];
    }

    const selected: AudioChunk[] = [];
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

  private async flushSpeechBuffer(force: boolean, reason: LocalAsrQueueStatus['lastFlushReason'] = force ? 'manual-stop' : 'silence') {
    if (this.activeChunks.length === 0) {
      if (force) {
        this.resetSpeechState();
      }
      return;
    }

    const totalDuration = this.sumChunkDuration(this.activeChunks);
    if (!force && totalDuration < this.minSpeechMs) {
      return;
    }

    const uploadChunks = this.activeChunks.map(chunk => chunk.data);
    const carryOverChunks = !force ? this.getTailChunks(this.activeChunks, this.getAdaptiveCarryOverMs()) : [];
    const transcriptId = this.createTranscriptId();
    const transcriptTimestamp = Date.now();
    this.lastFlushReason = reason;
    this.resetSpeechState();
    if (!force && carryOverChunks.length > 0) {
      this.preRollChunks = carryOverChunks;
      this.carryOverActive = true;
    }

    try {
      const merged = mergeFloat32Chunks(uploadChunks);
      const audioBase64 = createWavBase64(merged, this.sampleRate);
      await this.transcriptCallback?.({
        id: transcriptId,
        text: '正在进行本地 Whisper 转写...',
        timestamp: transcriptTimestamp,
        isFinal: false,
        source: 'local',
        stage: 'pending',
        flushReason: this.lastFlushReason ?? undefined,
        attempts: 1,
      });
      this.pendingUploads.push({
        transcriptId,
        audioBase64,
        timestamp: transcriptTimestamp,
        attempts: 1,
        flushReason: reason,
      });
      this.rememberUpload({
        transcriptId,
        audioBase64,
        timestamp: transcriptTimestamp,
        attempts: 1,
        flushReason: reason,
      });
      this.trackRemotePending(transcriptId);
      this.emitStatus();
      void this.processPendingUploads();
    } catch (error) {
      this.errorCallback?.(error instanceof Error ? error : new Error('本地转写失败'));
    }
  }

  private async processPendingUploads() {
    if (this.isUploading || this.pendingUploads.length === 0) {
      return;
    }

    this.isUploading = true;
    this.emitStatus();

    try {
      while (this.pendingUploads.length > 0) {
        const nextUpload = this.pendingUploads.shift();
        if (!nextUpload) continue;
        this.emitStatus();

        try {
          if (this.transportMode === 'session-stream' && this.sessionId) {
            const response = await fetch(`${this.backendUrl}/api/asr/sessions/${this.sessionId}/chunk`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                transcriptId: nextUpload.transcriptId,
                audioBase64: nextUpload.audioBase64,
                timestamp: nextUpload.timestamp,
                attempts: nextUpload.attempts,
                flushReason: nextUpload.flushReason,
                language: this.language,
                hotwords: this.hotwords,
              }),
            });

            if (!response.ok) {
              const errorText = await response.text();
              throw new Error(`local ASR session failed: ${response.status} ${errorText}`);
            }
            continue;
          }

          const response = await fetch(`${this.backendUrl}/api/asr/transcribe`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              audioBase64: nextUpload.audioBase64,
              language: this.language,
              hotwords: this.hotwords,
            }),
          });

          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`local ASR failed: ${response.status} ${errorText}`);
          }

          const result = await response.json() as {
            text?: string;
          };

          const text = (result.text || '').trim();
          const processingMs = Date.now() - nextUpload.timestamp;

          await this.transcriptCallback?.({
            id: nextUpload.transcriptId,
            text: text || '未识别到清晰语音，可继续说话或稍后重试。',
            timestamp: nextUpload.timestamp,
            isFinal: true,
            source: 'local',
            stage: text ? 'complete' : 'failed',
            flushReason: nextUpload.flushReason ?? undefined,
            processingMs,
            attempts: nextUpload.attempts,
            errorDetail: text ? undefined : 'empty transcription result',
          });
          this.updateAdaptiveProfile(processingMs);
          await this.resolveRemotePending(nextUpload.transcriptId);
        } catch (error) {
          const errorDetail = formatAsrError(error);
          await this.transcriptCallback?.({
            id: nextUpload.transcriptId,
            text: '本地 Whisper 转写失败，请继续说话或稍后重试。',
            timestamp: nextUpload.timestamp,
            isFinal: true,
            source: 'local',
            stage: 'failed',
            flushReason: nextUpload.flushReason ?? undefined,
            processingMs: Date.now() - nextUpload.timestamp,
            attempts: nextUpload.attempts,
            errorDetail,
          });
          this.updateAdaptiveProfile(Date.now() - nextUpload.timestamp);
          await this.resolveRemotePending(nextUpload.transcriptId);
          this.errorCallback?.(error instanceof Error ? error : new Error('本地转写失败'));
        }
      }
    } finally {
      this.isUploading = false;
      this.emitStatus();

      if (this.pendingUploads.length > 0) {
        void this.processPendingUploads();
      }
    }
  }
}

export const localSpeechRecognitionService = new LocalSpeechRecognitionService();
