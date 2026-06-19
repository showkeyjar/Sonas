import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import {
  AppState,
  VisualStyle,
  Transcript,
  GeneratedImage,
  AppSettings,
  GenerationDecisionSnapshot,
  GenerationTimelineSnapshot,
  VISUAL_STYLES,
} from './types';
import {
  speechRecognitionService,
  localSpeechRecognitionService,
  applyGlossary,
  buildAsrHotwords,
  getDefaultGlossary,
  semanticService,
  imageGenerationService,
  speechCorrectionService,
  collectRuntimeDiagnostics,
  buildRuntimeEnvValidationReport,
  type RuntimeCommand,
  type RuntimeDiagnostics,
  type RuntimeEnvValidationReport,
} from './services';
import './styles/App.css';

interface MatchedImage extends GeneratedImage {
  matchedTopic: string;
}

interface DebugInfo {
  transcript: string;
  normalized: string;
  corrected: string;
  sceneDescription: string;
  wasModified: boolean;
  languageProvider: string;
  asrHotwords: string;
  glossaryReplacements: Array<{ from: string; to: string }>;
  prompt: string;
  keywords: string[];
  topics: string[];
  emotions: string[];
  matchedTopic: string;
}

interface SessionRecord {
  id: string;
  input: string;
  corrected: string;
  prompt: string;
  imageUrl: string;
  style: VisualStyle;
  matchedTopic: string;
  timestamp: number;
  generationDecision?: GenerationDecisionSnapshot;
}

interface ComfyFrameAsset {
  id: string;
  title: string;
  detail: string;
  imageUrl: string;
  prompt?: string;
  matchedTopic?: string;
  style?: VisualStyle;
  timestamp?: number;
  role: 'current' | 'previous' | 'history';
}

interface ContinuityStatus {
  mode: 'first-frame' | 'continue';
  title: string;
  detail: string;
  outcome: string;
}

interface ContinuityRecoveryHint {
  severity: 'watch' | 'recover';
  title: string;
  detail: string;
  rhythmDetail: string;
  suggestedDelay: AppSettings['generationDelay'];
  suggestedDelayLabel: string;
  currentDelayLabel: string;
  shouldOfferApply: boolean;
}

interface LocalAsrDiagnosticsSnapshot {
  capturedAt: string;
  sessionDurationMs: number;
  streamConnectedDurationMs: number | null;
  reconnectCount: number;
  staleCount: number;
  fallbackCount: number;
  captureMode: LocalAsrStatus['captureMode'];
  transportMode: LocalAsrStatus['transportMode'];
  transportState: LocalAsrStatus['transportState'];
  adaptiveProfile: LocalAsrStatus['adaptiveProfile'];
  adaptiveMode: LocalAsrStatus['adaptiveMode'];
  vadMode: LocalAsrStatus['vadMode'];
  noiseFloorRms: number;
  speechThresholdRms: number;
}

interface SessionExportArtifact {
  exportedAt: string;
  appVersion: string;
  currentStyle: VisualStyle;
  appState: AppState;
  settings: AppSettings;
  transcripts: Transcript[];
  currentImage: MatchedImage | null;
  debugInfo: DebugInfo | null;
  recentHistory: SessionRecord[];
  localAsrDiagnostics?: LocalAsrDiagnosticsSnapshot | null;
  continuityRecovery?: ContinuityRecoverySnapshot | null;
  generationBottleneck?: GenerationBottleneckSnapshot | null;
  recommendationAdoption?: RecommendationAdoptionSnapshot | null;
  recommendationHistory?: RecommendationAdoptionSnapshot[];
}

interface RuntimeDiagnosticsExportArtifact {
  exportType: 'runtime-diagnostics';
  exportedAt: string;
  appVersion: string;
  currentStyle: VisualStyle;
  settings: Pick<AppSettings, 'language' | 'speechMode' | 'generationDelay' | 'localAdaptiveMode'>;
  activePipeline: string;
  runtimeDiagnostics: RuntimeDiagnostics;
  localAsrDiagnostics: LocalAsrDiagnosticsSnapshot | null;
  envValidation: RuntimeEnvValidationSnapshot | null;
  envRecheck: EnvRecheckResult | null;
  autoRecovery: RuntimeAutoRecoverySnapshot | null;
  continuityRecovery?: ContinuityRecoverySnapshot | null;
  generationBottleneck?: GenerationBottleneckSnapshot | null;
  recommendationAdoption?: RecommendationAdoptionSnapshot | null;
  recommendationHistory?: RecommendationAdoptionSnapshot[];
  capabilitySummary?: RuntimeCapabilitySummary | null;
  strategySourceSummary?: StrategySourceSummary | null;
  strategySourceHistory?: StrategySourceHistoryEntry[];
  markdownReport: string;
}

interface ProductHealthReportArtifact {
  exportType: 'product-health-report';
  exportedAt: string;
  appVersion: string;
  currentStyle: VisualStyle;
  settings: Pick<AppSettings, 'language' | 'speechMode' | 'generationDelay' | 'localAdaptiveMode'>;
  activePipeline: string;
  readiness: RuntimeDiagnostics['readiness'];
  guidedPath: RuntimeDiagnostics['guidedPath'];
  workflow: RuntimeDiagnostics['workflow'];
  topActions: RuntimeDiagnostics['actions'];
  providers: RuntimeDiagnostics['providers'];
  starterKitLabel?: string;
  autoRecovery: RuntimeAutoRecoverySnapshot | null;
  continuityRecovery?: ContinuityRecoverySnapshot | null;
  generationBottleneck?: GenerationBottleneckSnapshot | null;
  recommendationAdoption?: RecommendationAdoptionSnapshot | null;
  recommendationHistory?: RecommendationAdoptionSnapshot[];
  capabilitySummary?: RuntimeCapabilitySummary | null;
  strategySourceSummary?: StrategySourceSummary | null;
  strategySourceHistory?: StrategySourceHistoryEntry[];
  localAsrDiagnostics: LocalAsrDiagnosticsSnapshot | null;
  markdownReport: string;
}

interface RecommendationAdoptionSnapshot {
  active: boolean;
  sourceLabel: string;
  dominantStage: GenerationBottleneckSummary['dominantStage'];
  recommendationLabel: string;
  adoptedAt: string;
  settings: Pick<AppSettings, 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'>;
}

interface RecommendationJourneySummary {
  active: boolean;
  title: string;
  detail: string;
  latest?: RecommendationAdoptionSnapshot;
  items: RecommendationAdoptionSnapshot[];
}

interface RehearsalProfileMemory {
  speechMode: AppSettings['speechMode'];
  generationDelay: AppSettings['generationDelay'];
  localGenerationMergeMs: AppSettings['localGenerationMergeMs'];
  localAdaptiveMode: AppSettings['localAdaptiveMode'];
  providerLabel: string;
  successCount: number;
  failureCount: number;
  updatedAt: string;
  lastFailureAt?: string | null;
}

interface TranscriptExportArtifact {
  exportType: 'chapter-storyboard';
  exportedAt: string;
  appVersion: string;
  currentStyle: VisualStyle;
  settings: AppSettings;
  localAsrDiagnostics?: LocalAsrDiagnosticsSnapshot | null;
  overview: {
    chapterCount: number;
    linkedImageCount: number;
    firstTranscriptAt: number;
    lastTranscriptAt: number;
    durationMs: number;
  };
  cover: {
    chapterTitle: string;
    summary: string;
    imageUrl?: string;
    matchedTopic?: string;
    topicLabel?: string;
  };
  chapterCount: number;
  chapters: ChapterExportItem[];
}

interface EnvRecheckResult {
  refreshedAt: number;
  title: string;
  detail: string;
  highlights: string[];
  improved: boolean;
  outcomeTone: 'ready' | 'partial' | 'repair';
  outcomeTitle: string;
  outcomeDetail: string;
  canDirectTrial: boolean;
  preferredTrialMode: AppSettings['speechMode'] | 'text';
  remainingBlockers: string[];
  unlocked: string[];
  nextTitle: string;
  nextDetail: string;
  nextCommands: RuntimeCommand[];
}

interface RuntimeLaunchpadMetric {
  label: string;
  value: string;
  tone: 'ready' | 'warn' | 'critical';
}

interface RuntimeLaunchpadSummary {
  title: string;
  badge: string;
  summary: string;
  nextTitle: string;
  nextDetail: string;
  blockers: string[];
  metrics: RuntimeLaunchpadMetric[];
  primaryCommands: RuntimeCommand[];
  verifyTitle: string;
  verifyDetail: string;
  verifyCommands: RuntimeCommand[];
  prefersEnvRepair: boolean;
}

interface RuntimeCapabilityItem {
  label: string;
  value: string;
  tone: 'ready' | 'warn' | 'critical';
}

interface RuntimeCapabilitySummary {
  tone: 'ready' | 'partial' | 'repair';
  title: string;
  detail: string;
  pipelineLabel: string;
  items: RuntimeCapabilityItem[];
  blocker?: string | null;
}

type RuntimeCapabilityActionKind =
  | 'env-import'
  | 'env-recheck'
  | 'mainline-recover'
  | 'workflow-apply'
  | 'workflow-trial'
  | 'text-trial';

interface RuntimeCapabilityAction {
  kind: RuntimeCapabilityActionKind;
  label: string;
}

interface RuntimeCapabilityActionPlan {
  primary: RuntimeCapabilityAction;
  secondary: RuntimeCapabilityAction[];
  hint?: string;
}

interface MainlineRecoveryFollowup {
  phase: 'copied' | 'validated';
  profileLabel: string;
  title: string;
  detail: string;
}

function isRuntimeCapabilitySummary(value: unknown): value is RuntimeCapabilitySummary {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<RuntimeCapabilitySummary>;
  return (candidate.tone === 'ready' || candidate.tone === 'partial' || candidate.tone === 'repair')
    && typeof candidate.title === 'string'
    && typeof candidate.detail === 'string'
    && typeof candidate.pipelineLabel === 'string'
    && Array.isArray(candidate.items)
    && candidate.items.every((item) => item
      && typeof item === 'object'
      && typeof (item as RuntimeCapabilityItem).label === 'string'
      && typeof (item as RuntimeCapabilityItem).value === 'string'
      && (((item as RuntimeCapabilityItem).tone === 'ready')
        || ((item as RuntimeCapabilityItem).tone === 'warn')
        || ((item as RuntimeCapabilityItem).tone === 'critical')))
    && (candidate.blocker === undefined || candidate.blocker === null || typeof candidate.blocker === 'string');
}

interface StrategySourceSummary {
  tone: 'machine' | 'remembered' | 'fallback' | 'manual';
  title: string;
  detail: string;
  policy: string;
}

interface StrategySourceHistoryEntry extends StrategySourceSummary {
  observedAt: string;
}

interface AutoRecoveryPlan {
  generationDelay: AppSettings['generationDelay'];
  localGenerationMergeMs: AppSettings['localGenerationMergeMs'];
  localAdaptiveMode: AppSettings['localAdaptiveMode'];
  severity: 'watch' | 'recover';
  reason: string;
}

interface RuntimeEnvValidationSnapshot {
  sourceName: string;
  score: number;
  summary: string;
  repairItemCount: number;
  nextCheckTitle: string;
  nextCheckDetail: string;
  mismatchedKeys: string[];
}

interface RuntimeAutoRecoverySnapshot {
  active: boolean;
  severity?: AutoRecoveryPlan['severity'];
  generationDelay?: AutoRecoveryPlan['generationDelay'];
  localGenerationMergeMs?: AutoRecoveryPlan['localGenerationMergeMs'];
  localAdaptiveMode?: AutoRecoveryPlan['localAdaptiveMode'];
  reason?: string;
}

interface ContinuityRecoverySnapshot {
  active: boolean;
  severity?: ContinuityRecoveryHint['severity'];
  title?: string;
  detail?: string;
  rhythmDetail?: string;
  suggestedDelay?: AppSettings['generationDelay'];
  currentDelay?: AppSettings['generationDelay'];
  suggestedDelayLabel?: string;
  currentDelayLabel?: string;
  shouldOfferApply?: boolean;
  autoManaged?: boolean;
  fallbackCount?: number;
  editCount?: number;
  observedWindow?: number;
  recentOutcomes?: string[];
}

function describeProviderRecheckTransition(before: RuntimeDiagnostics | null, after: RuntimeDiagnostics, providerId: 'localAsr' | 'ollama' | 'comfy'): string | null {
  const beforeProvider = before?.providers.find((provider) => provider.id === providerId);
  const afterProvider = after.providers.find((provider) => provider.id === providerId);
  if (!afterProvider) {
    return null;
  }

  if (!beforeProvider) {
    return `${afterProvider.label}: ${afterProvider.available ? '已在线' : '暂未在线'}`;
  }

  if (beforeProvider.available === afterProvider.available && beforeProvider.detail === afterProvider.detail) {
    return null;
  }

  return `${afterProvider.label}: ${beforeProvider.available ? '在线' : '未就绪'} -> ${afterProvider.available ? '在线' : '未就绪'}`;
}

function countActionableEnvIssues(report: RuntimeEnvValidationReport | null): number {
  if (!report) {
    return 0;
  }

  return report.items.filter((item) => item.status === 'missing' || item.status === 'different').length;
}

function prioritizeOneClickStartupCommand(commands: RuntimeCommand[], prefersEnvRepair = false): RuntimeCommand[] {
  if (!prefersEnvRepair || commands.length <= 1) {
    return commands;
  }

  const studioFixIndex = commands.findIndex((command) => command.command.trim() === 'npm run studio:fix');
  if (studioFixIndex <= 0) {
    return commands;
  }

  return [commands[studioFixIndex], ...commands.slice(0, studioFixIndex), ...commands.slice(studioFixIndex + 1)];
}

function pickRuntimeLaunchpadQuickCommands(launchpad: RuntimeLaunchpadSummary): RuntimeCommand[] {
  if (!launchpad.prefersEnvRepair) {
    return [];
  }

  const prioritized = prioritizeOneClickStartupCommand(launchpad.primaryCommands, true);
  const studioFix = prioritized.find((command) => command.command.trim() === 'npm run studio:fix');
  if (studioFix) {
    return [studioFix];
  }

  return prioritized.slice(0, 1);
}

function deriveRuntimeCapabilitySummary(
  runtimeDiagnostics: RuntimeDiagnostics,
  runtimeLaunchpad: RuntimeLaunchpadSummary | null,
  envRecheckResult: EnvRecheckResult | null
): RuntimeCapabilitySummary {
  const getProvider = (id: RuntimeDiagnostics['providers'][number]['id']) => (
    runtimeDiagnostics.providers.find((provider) => provider.id === id) ?? null
  );
  const localAsr = getProvider('localAsr');
  const speech = getProvider('speech');
  const ollama = getProvider('ollama');
  const comfy = getProvider('comfy');
  const openai = getProvider('openai');
  const unsplash = getProvider('unsplash');
  const gallery = getProvider('gallery');

  const voiceValue = localAsr?.available
    ? '本地 Whisper'
    : speech?.available
      ? '浏览器语音'
      : '文本兜底';
  const semanticsValue = ollama?.available
    ? '本地 Ollama'
    : openai?.available
      ? 'OpenAI 回退'
      : '规则分析';
  const imageValue = comfy?.available
    ? 'ComfyUI 本地链路'
    : openai?.available
      ? 'OpenAI 图像回退'
      : unsplash?.available
        ? 'Unsplash 素材回退'
        : gallery?.available
          ? '内置图库'
          : '图像链路待补齐';
  const trialValue = envRecheckResult?.preferredTrialMode === 'text'
    ? '先文本试跑'
    : runtimeDiagnostics.workflow.mode === 'local'
      ? '先本地语音'
      : runtimeDiagnostics.workflow.mode === 'browser'
        ? '先浏览器语音'
        : '先文本试跑';

  const tone = envRecheckResult
    ? envRecheckResult.outcomeTone === 'repair'
      ? 'repair'
      : envRecheckResult.outcomeTone === 'partial'
        ? 'partial'
        : 'ready'
    : runtimeDiagnostics.readiness.tone === 'ready'
      ? 'ready'
      : runtimeDiagnostics.readiness.tone === 'partial'
        ? 'partial'
        : 'repair';
  const title = envRecheckResult?.outcomeTitle
    ?? (runtimeDiagnostics.readiness.tone === 'ready'
      ? '本机已经可以直接试跑'
      : runtimeDiagnostics.workflow.mode === 'text'
        ? '本机当前先文本试跑更稳'
        : '本机还在接近可试跑状态');
  const detail = envRecheckResult?.outcomeDetail
    ?? runtimeLaunchpad?.summary
    ?? runtimeDiagnostics.readiness.detail;
  const blocker = envRecheckResult?.remainingBlockers[0]
    ?? runtimeLaunchpad?.blockers[0]
    ?? null;

  return {
    tone,
    title,
    detail,
    pipelineLabel: runtimeDiagnostics.activePipeline,
    items: [
      {
        label: '语音输入',
        value: voiceValue,
        tone: localAsr?.available || speech?.available ? 'ready' : 'warn',
      },
      {
        label: '语义理解',
        value: semanticsValue,
        tone: ollama?.available || openai?.available ? 'ready' : 'warn',
      },
      {
        label: '图像生成',
        value: imageValue,
        tone: comfy?.available || openai?.available || unsplash?.available || gallery?.available ? 'ready' : 'critical',
      },
      {
        label: '建议起跑',
        value: trialValue,
        tone: envRecheckResult?.canDirectTrial || runtimeDiagnostics.workflow.mode === 'text' ? 'ready' : 'warn',
      },
    ],
    blocker,
  };
}

function deriveRuntimeCapabilityActionPlan(
  runtimeDiagnostics: RuntimeDiagnostics,
  runtimeLaunchpad: RuntimeLaunchpadSummary | null,
  runtimeCapabilitySummary: RuntimeCapabilitySummary,
  envRecheckResult: EnvRecheckResult | null
): RuntimeCapabilityActionPlan {
  const actions: RuntimeCapabilityAction[] = [];
  const addAction = (kind: RuntimeCapabilityActionKind, label: string) => {
    if (!actions.some((action) => action.kind === kind && action.label === label)) {
      actions.push({ kind, label });
    }
  };
  const preferredTrialMode = envRecheckResult?.preferredTrialMode
    ?? (runtimeDiagnostics.workflow.mode === 'text'
      ? 'text'
      : runtimeDiagnostics.workflow.mode === 'local'
        ? 'local'
        : 'browser');
  const prefersEnvRepair = envRecheckResult
    ? envRecheckResult.outcomeTone === 'repair'
    : Boolean(runtimeLaunchpad?.prefersEnvRepair || runtimeCapabilitySummary.tone === 'repair');
  const canDirectTrial = envRecheckResult?.canDirectTrial
    ?? (runtimeCapabilitySummary.tone === 'ready' || preferredTrialMode === 'text');
  const activeModelProfile = runtimeDiagnostics.modelProfiles.find((profile) => profile.status === 'active') ?? null;
  const shouldRecoverMainline = Boolean(
    activeModelProfile
    && activeModelProfile.deploymentTrack === 'exploration'
    && runtimeDiagnostics.readiness.tone !== 'ready'
  );

  if (shouldRecoverMainline) {
    const activeProfileLabel = activeModelProfile?.deploymentLabel || '高配探索路径';
    addAction('mainline-recover', '先回默认单机主线');
    if (prefersEnvRepair) {
      addAction('env-import', '校验现有 .env.local');
      addAction('env-recheck', '修正后立即复验');
      addAction('text-trial', '直接文本试跑');
    } else {
      addAction('text-trial', '先用文本试跑');
      addAction('workflow-apply', runtimeDiagnostics.workflow.actionLabel);
      addAction('env-import', '校验现有 .env.local');
    }

    return {
      primary: actions[0],
      secondary: actions.slice(1),
      hint: `当前机器已经摸到${activeProfileLabel}，但主链路还没稳住。先收敛回默认单机主线，通常比继续顶着高配探索档排障更省时间。`,
    };
  }

  if (prefersEnvRepair) {
    addAction('env-import', '校验现有 .env.local');
    addAction('env-recheck', '修正后立即复验');
    addAction('text-trial', '直接文本试跑');
    if (preferredTrialMode !== 'text') {
      addAction('workflow-apply', '只切到推荐模式');
    }

    return {
      primary: actions[0],
      secondary: actions.slice(1),
      hint: '先把配置差异补齐，再回来复验；如果只是想先确认主链路，也可以直接走文本试跑。',
    };
  }

  if (canDirectTrial && preferredTrialMode === 'text') {
    addAction('text-trial', envRecheckResult ? '现在先文本试跑' : '先文本试跑');
    addAction('env-import', '校验现有 .env.local');

    return {
      primary: actions[0],
      secondary: actions.slice(1),
      hint: '当前更适合先验证文本到画面的主链路，等这一轮稳定后再补语音侧能力。',
    };
  }

  if (canDirectTrial) {
    addAction('workflow-trial', envRecheckResult ? '按推荐模式开始试跑' : '现在开始试跑');
    addAction('workflow-apply', runtimeDiagnostics.workflow.actionLabel);
    addAction('text-trial', '先用文本试跑');

    return {
      primary: actions[0],
      secondary: actions.slice(1),
      hint: '主链路已经够用，先开一轮试跑最能看出连续性、延迟和画面质量还有哪些细节需要打磨。',
    };
  }

  addAction('workflow-apply', runtimeDiagnostics.workflow.actionLabel);
  addAction('text-trial', '先用文本试跑');
  addAction('env-recheck', '立即复验');

  return {
    primary: actions[0],
    secondary: actions.slice(1),
    hint: runtimeCapabilitySummary.blocker
      ? `当前先处理这个瓶颈最划算：${runtimeCapabilitySummary.blocker}`
      : '先切到当前推荐工作流，再根据反馈继续补链路或复验配置。',
  };
}

function deriveRuntimeLaunchpad(
  runtimeDiagnostics: RuntimeDiagnostics,
  currentEnvValidation: RuntimeEnvValidationReport | null,
  importedEnvValidation: RuntimeEnvValidationReport | null
): RuntimeLaunchpadSummary {
  const preferredEnvValidation = importedEnvValidation?.repairItemCount
    ? importedEnvValidation
    : currentEnvValidation?.repairItemCount
      ? currentEnvValidation
      : importedEnvValidation ?? currentEnvValidation;
  const currentChecklistStep = runtimeDiagnostics.machineChecklist.steps.find((step) => step.status === 'current')
    ?? runtimeDiagnostics.machineChecklist.steps.find((step) => step.status !== 'done')
    ?? null;
  const verifyChecklistStep = runtimeDiagnostics.machineChecklist.steps.find((step) => step.id === 'machine-checklist-verify') ?? null;
  const envIssueCount = countActionableEnvIssues(preferredEnvValidation);
  const blockers: string[] = [];

  if (envIssueCount > 0 && preferredEnvValidation) {
    blockers.push(`配置还有 ${envIssueCount} 项待修正，优先对齐 ${preferredEnvValidation.sourceName}。`);
  }

  if (currentChecklistStep) {
    blockers.push(`启动闭环当前卡在“${currentChecklistStep.title}”，先把这一步做完最划算。`);
  }

  if (runtimeDiagnostics.readiness.tone === 'ready') {
    blockers.push('当前机器已经达到可试跑状态，接下来更适合直接开一轮语音或文本彩排。');
  } else {
    runtimeDiagnostics.actions.slice(0, 2).forEach((action) => {
      blockers.push(`${action.title}：${action.detail}`);
    });
  }

  const rawPrimaryCommands = envIssueCount > 0
    ? (preferredEnvValidation?.commands.length ? preferredEnvValidation.commands : currentChecklistStep?.commands ?? runtimeDiagnostics.guidedPath.commands)
    : (currentChecklistStep?.commands.length ? currentChecklistStep.commands : runtimeDiagnostics.guidedPath.commands);
  const primaryCommands = prioritizeOneClickStartupCommand(rawPrimaryCommands, envIssueCount > 0);
  const verifyCommands = preferredEnvValidation?.nextCheckCommands.length
    ? preferredEnvValidation.nextCheckCommands
    : verifyChecklistStep?.commands.length
      ? verifyChecklistStep.commands
      : runtimeDiagnostics.guidedPath.commands;
  const remainingSteps = runtimeDiagnostics.guidedPath.remainingSteps;

  return {
    title: remainingSteps > 0 ? '首启驾驶舱' : '试跑驾驶舱',
    badge: runtimeDiagnostics.readiness.label,
    summary: remainingSteps > 0
      ? `离这台机器稳定试跑还差 ${remainingSteps} 步，先压缩掉当前最大的安装或配置摩擦。`
      : '当前基础链路已经齐了，接下来更适合直接试跑并观察连续性、稳定性和画面质量。',
    nextTitle: envIssueCount > 0 && preferredEnvValidation
      ? `先修 ${preferredEnvValidation.sourceName}`
      : `先做 ${currentChecklistStep?.title ?? runtimeDiagnostics.guidedPath.nextStepLabel}`,
    nextDetail: envIssueCount > 0 && preferredEnvValidation
      ? preferredEnvValidation.summary
      : currentChecklistStep?.detail ?? runtimeDiagnostics.guidedPath.unlocks,
    blockers: blockers.slice(0, 3),
    metrics: [
      {
        label: '就绪度',
        value: `${runtimeDiagnostics.readiness.score} 分`,
        tone: runtimeDiagnostics.readiness.tone === 'ready' ? 'ready' : runtimeDiagnostics.readiness.tone === 'partial' ? 'warn' : 'critical',
      },
      {
        label: '剩余步骤',
        value: remainingSteps > 0 ? `${remainingSteps} 步` : '已达标',
        tone: remainingSteps === 0 ? 'ready' : remainingSteps <= 2 ? 'warn' : 'critical',
      },
      {
        label: '配置修正',
        value: envIssueCount > 0 ? `${envIssueCount} 项` : '已对齐',
        tone: envIssueCount === 0 ? 'ready' : envIssueCount <= 2 ? 'warn' : 'critical',
      },
    ],
    primaryCommands,
    verifyTitle: preferredEnvValidation?.nextCheckTitle ?? '执行后立即复验',
    verifyDetail: preferredEnvValidation?.nextCheckDetail
      ?? '完成当前步骤后，重新运行体检并回到 Sonas 观察就绪度、链路和推荐工作模式是否已经改善。',
    verifyCommands,
    prefersEnvRepair: envIssueCount > 0,
  };
}

function buildEnvRecheckResult(before: RuntimeDiagnostics | null, after: RuntimeDiagnostics): EnvRecheckResult {
  const providerHighlights = (['localAsr', 'ollama', 'comfy'] as const)
    .map((providerId) => describeProviderRecheckTransition(before, after, providerId))
    .filter((item): item is string => Boolean(item));
  const scoreDelta = before ? after.readiness.score - before.readiness.score : 0;
  const remainingStepDelta = before ? before.guidedPath.remainingSteps - after.guidedPath.remainingSteps : 0;
  const improved = scoreDelta > 0 || remainingStepDelta > 0 || providerHighlights.some((item) => item.endsWith('-> 在线'));
  const currentStep = after.machineChecklist.steps.find((step) => step.status === 'current')
    ?? after.machineChecklist.steps.find((step) => step.status !== 'done')
    ?? null;
  const currentEnvValidation = after.currentEnvValidation;
  const unlocked: string[] = [];
  const remainingBlockers: string[] = [];

  const highlights = [
    before
      ? `就绪度 ${before.readiness.score} -> ${after.readiness.score}`
      : `当前就绪度 ${after.readiness.score}/100`,
    ...providerHighlights,
  ];

  if (highlights.length === 1 && !improved) {
    highlights.push('关键 provider 状态暂未变化');
  }

  if (scoreDelta > 0) {
    unlocked.push(`整体就绪度提升了 ${scoreDelta} 分。`);
  }

  if (remainingStepDelta > 0) {
    unlocked.push(`首次启动路径减少了 ${remainingStepDelta} 步，当前还剩 ${after.guidedPath.remainingSteps} 步。`);
  }

  if (before?.readiness.tone !== 'ready' && after.readiness.tone === 'ready') {
    unlocked.push('当前机器已经达到可试跑状态，可以直接开始语音或文本彩排。');
  } else if (improved) {
    unlocked.push(after.guidedPath.unlocks);
  }

  if (unlocked.length === 0) {
    unlocked.push('这次复验没有解锁新的链路能力，优先继续检查当前步骤的配置或外部依赖。');
  }

  if (currentEnvValidation?.repairItemCount) {
    remainingBlockers.push(`配置里还有 ${currentEnvValidation.repairItemCount} 项待修正。`);
  }

  if (currentStep && after.readiness.tone !== 'ready') {
    remainingBlockers.push(`当前仍卡在“${currentStep.title}”。`);
  }

  if (remainingBlockers.length < 3) {
    after.actions.slice(0, 2).forEach((action) => {
      if (remainingBlockers.length >= 3) {
        return;
      }

      const summary = `${action.title}：${action.detail}`;
      if (!remainingBlockers.includes(summary)) {
        remainingBlockers.push(summary);
      }
    });
  }

  const preferredTrialMode = after.workflow.mode === 'text'
    ? 'text'
    : after.workflow.mode === 'local'
      ? 'local'
      : 'browser';
  const envNeedsRepair = Boolean(currentEnvValidation?.repairItemCount);
  const canDirectTrial = after.readiness.tone === 'ready'
    || (!envNeedsRepair && improved)
    || preferredTrialMode === 'text';
  const outcomeTone = after.readiness.tone === 'ready'
    ? 'ready'
    : envNeedsRepair
      ? 'repair'
      : canDirectTrial
        ? 'partial'
        : 'repair';
  const outcomeTitle = after.readiness.tone === 'ready'
    ? '现在可以直接开始试跑'
    : preferredTrialMode === 'text'
      ? '现在先文本试跑更稳'
      : canDirectTrial
        ? '现在可以开始一轮轻量试跑'
        : '还需要继续修配置或补外部依赖';
  const outcomeDetail = after.readiness.tone === 'ready'
    ? `当前已经进入“${after.readiness.label}”，可以直接按推荐模式开始这一轮彩排。`
    : preferredTrialMode === 'text'
      ? '当前更适合先验证文本到画面的主链路；等文本试跑稳定后，再继续补语音侧能力。'
      : canDirectTrial
        ? `当前运行状态已刷新为“${after.readiness.label}”。建议先按推荐模式跑一轮，边试边观察剩余小问题。`
        : envNeedsRepair
          ? '新的配置还没有完全对齐到当前机器推荐值，优先修完剩余键位后再复验。'
          : '关键外部依赖还未完全就绪，继续按当前步骤补齐后再回来复验。';

  const nextTitle = currentEnvValidation && currentEnvValidation.repairItemCount > 0
    ? currentEnvValidation.nextCheckTitle
    : currentStep
      ? `下一步：${currentStep.title}`
      : `下一步：${after.guidedPath.nextStepLabel}`;
  const nextDetail = currentEnvValidation && currentEnvValidation.repairItemCount > 0
    ? currentEnvValidation.nextCheckDetail
    : currentStep?.detail ?? after.guidedPath.unlocks;
  const nextCommands = currentEnvValidation && currentEnvValidation.repairItemCount > 0
    ? currentEnvValidation.nextCheckCommands
    : currentStep?.commands.length
      ? currentStep.commands
      : after.guidedPath.commands;

  return {
    refreshedAt: Date.now(),
    title: improved ? '复验发现状态改善' : '复验未发现明显变化',
    detail: improved
      ? `当前运行状态已刷新为“${after.readiness.label}”。如果刚刚应用了 .env.local，这说明配置已经开始生效。`
      : '刷新后关键状态没有明显改善。请确认是否已经应用新的 .env.local，并重启相关服务后再复验。',
    highlights,
    improved,
    outcomeTone,
    outcomeTitle,
    outcomeDetail,
    canDirectTrial,
    preferredTrialMode,
    remainingBlockers: remainingBlockers.slice(0, 3),
    unlocked,
    nextTitle,
    nextDetail,
    nextCommands,
  };
}

function deriveAutoRecoveryPlan(
  localAsrStatus: LocalAsrStatus,
  queuedGenerationCount: number,
  latencySummary: { average: number; latest: number; slowest: number } | null
): AutoRecoveryPlan | null {
  const severePressure = localAsrStatus.transportState === 'streaming-stale'
    || localAsrStatus.transportMode === 'http-queue'
    || localAsrStatus.pendingCount >= 4
    || queuedGenerationCount >= 3
    || localAsrStatus.reconnectCount >= 2
    || localAsrStatus.staleCount >= 1
    || localAsrStatus.fallbackCount >= 1
    || (latencySummary ? latencySummary.average >= 3200 || latencySummary.slowest >= 5200 : false);

  if (severePressure) {
    return {
      generationDelay: 'balanced',
      localGenerationMergeMs: 2200,
      localAdaptiveMode: 'steady',
      severity: 'recover',
      reason: '本地链路出现积压、重连或回退，先拉长成句和稳切节奏，优先把连续可用性保住。',
    };
  }

  const mildPressure = localAsrStatus.pendingCount >= 2
    || queuedGenerationCount >= 1
    || localAsrStatus.reconnectCount >= 1
    || (latencySummary ? latencySummary.average >= 1800 || latencySummary.latest >= 2600 : false);

  if (mildPressure) {
    return {
      generationDelay: 'balanced',
      localGenerationMergeMs: 1400,
      localAdaptiveMode: 'balanced',
      severity: 'watch',
      reason: '当前已经有轻微积压，先回到更稳的平衡节奏，避免继续把首帧和后续分段拖慢。',
    };
  }

  return null;
}

function buildEnvValidationSnapshot(report: RuntimeEnvValidationReport | null): RuntimeEnvValidationSnapshot | null {
  if (!report) {
    return null;
  }

  return {
    sourceName: report.sourceName,
    score: report.score,
    summary: report.summary,
    repairItemCount: report.repairItemCount,
    nextCheckTitle: report.nextCheckTitle,
    nextCheckDetail: report.nextCheckDetail,
    mismatchedKeys: report.items
      .filter((item) => item.status === 'missing' || item.status === 'different')
      .map((item) => item.key),
  };
}

function buildAutoRecoverySnapshot(plan: AutoRecoveryPlan | null): RuntimeAutoRecoverySnapshot | null {
  if (!plan) {
    return null;
  }

  return {
    active: true,
    severity: plan.severity,
    generationDelay: plan.generationDelay,
    localGenerationMergeMs: plan.localGenerationMergeMs,
    localAdaptiveMode: plan.localAdaptiveMode,
    reason: plan.reason,
  };
}

interface ChapterExportItem {
  transcriptId: string;
  chapterOrder: number;
  chapterTitle: string;
  text: string;
  timestamp: number;
  displayTime: string;
  source: string;
  stage: string;
  summary: string;
  processingMs?: number;
  attempts?: number;
  generated?: {
    imageUrl?: string;
    prompt?: string;
    matchedTopic?: string;
    topicLabel?: string;
    generatedAt?: number;
    decision?: GenerationDecisionSnapshot;
    decisionLabel?: string;
    timeline?: GenerationTimelineSnapshot;
    timelineLabel?: string;
    timelineDetail?: string;
  };
}

interface GenerationTimelineSeed {
  sourceKind: GenerationTimelineSnapshot['sourceKind'];
  sourceSegmentCount: number;
  sourceCapturedAt?: number;
}

interface GenerationBottleneckSummary {
  severity: 'healthy' | 'watch' | 'pressure';
  title: string;
  detail: string;
  recommendation: string;
  dominantStage: 'aggregation' | 'queue' | 'generation' | 'healthy';
}

interface GenerationBottleneckSnapshot {
  active: boolean;
  severity: GenerationBottleneckSummary['severity'];
  dominantStage: GenerationBottleneckSummary['dominantStage'];
  title: string;
  detail: string;
  recommendation: string;
}

interface SessionImportResult {
  restoredHistoryCount: number;
  restoredTranscriptCount: number;
}

interface ReplayState {
  active: boolean;
  paused: boolean;
  index: number;
  total: number;
}

interface LocalAsrStatus {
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
  adaptiveMode: 'auto' | 'responsive' | 'balanced' | 'steady';
  vadMode: 'adaptive-rms';
  noiseFloorRms: number;
  speechThresholdRms: number;
  transportMode: 'session-stream' | 'http-queue';
  transportState: 'streaming-connecting' | 'streaming-ready' | 'streaming-stale' | 'queue-fallback';
  backendQueueCount: number;
}

interface LocalAggregationStatus {
  isWaiting: boolean;
  pendingCount: number;
  draftText: string;
}

interface ProvenanceFocusState {
  ids: string[];
  label: string;
}

interface GenerationRequest {
  id: string;
  rawText: string;
  resumeState: 'idle' | 'listening';
  style: VisualStyle;
  language: string;
  generationDelay: 'realtime' | 'balanced' | 'quality';
  terminologyGlossary: string;
  signature: string;
  decisionSnapshot: GenerationDecisionSnapshot;
  enqueuedAt: number;
  timelineSeed: GenerationTimelineSeed;
  sourceTranscriptId?: string;
}

const SESSION_STORAGE_KEY = 'sonas-session-history';
const SETTINGS_STORAGE_KEY = 'sonas-settings';
const REHEARSAL_PROFILE_STORAGE_KEY = 'sonas-rehearsal-profile';
const STRATEGY_SOURCE_HISTORY_STORAGE_KEY = 'sonas-strategy-source-history';
const APP_VERSION = '0.0.1';
const LOCAL_GENERATION_MERGE_DEFAULT_MS = 1400;
const REHEARSAL_PROFILE_AUTO_ADOPT_THRESHOLD = 3;

function getDefaultSettings(): AppSettings {
  return {
    language: 'zh-CN',
    showTranscription: true,
    sensitivity: 'medium',
    generationDelay: 'balanced',
    imageDuration: 5,
    speechMode: 'browser',
    localSpeechSilenceMs: 900,
    localGenerationMergeMs: LOCAL_GENERATION_MERGE_DEFAULT_MS,
    localAdaptiveMode: 'auto',
    terminologyGlossary: getDefaultGlossary(),
  };
}

function readSettings(): AppSettings {
  const defaults = getDefaultSettings();

  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...defaults,
      ...parsed,
      terminologyGlossary: parsed.terminologyGlossary?.trim() ? parsed.terminologyGlossary : defaults.terminologyGlossary,
    };
  } catch {
    return defaults;
  }
}

function hasSavedSettings(): boolean {
  try {
    return Boolean(localStorage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return false;
  }
}

function isUsingInitialSmartPresetDefaults(settings: AppSettings): boolean {
  const defaults = getDefaultSettings();
  return settings.speechMode === defaults.speechMode
    && settings.generationDelay === defaults.generationDelay
    && settings.localGenerationMergeMs === defaults.localGenerationMergeMs
    && settings.localAdaptiveMode === defaults.localAdaptiveMode;
}

function matchesRuntimePreset(
  settings: Pick<AppSettings, 'speechMode' | 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'>,
  preset: Pick<AppSettings, 'speechMode' | 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'> | null
): boolean {
  if (!preset) {
    return false;
  }

  return settings.speechMode === preset.speechMode
    && settings.generationDelay === preset.generationDelay
    && settings.localGenerationMergeMs === preset.localGenerationMergeMs
    && settings.localAdaptiveMode === preset.localAdaptiveMode;
}

function getProviderAvailability(
  runtimeDiagnostics: RuntimeDiagnostics,
  providerId: RuntimeDiagnostics['providers'][number]['id']
): boolean {
  return runtimeDiagnostics.providers.find((provider) => provider.id === providerId)?.available ?? false;
}

function getRehearsalProfileConfidence(profile: RehearsalProfileMemory | null): number {
  if (!profile) {
    return 0;
  }

  const updatedAtMs = Number.isFinite(Date.parse(profile.updatedAt)) ? Date.parse(profile.updatedAt) : Date.now();
  const ageDays = Math.max(0, (Date.now() - updatedAtMs) / (1000 * 60 * 60 * 24));
  const agePenalty = ageDays >= 14 ? 2 : ageDays >= 7 ? 1 : 0;
  return Math.max(0, profile.successCount - profile.failureCount * 2 - agePenalty);
}

function getRehearsalProfileInvalidationReason(
  runtimeDiagnostics: RuntimeDiagnostics,
  rehearsalProfileMemory: RehearsalProfileMemory | null
): string | null {
  if (!rehearsalProfileMemory) {
    return null;
  }

  if (getRehearsalProfileConfidence(rehearsalProfileMemory) < REHEARSAL_PROFILE_AUTO_ADOPT_THRESHOLD) {
    return '最近稳定组合的可信度已经下降，当前会先回到这台机器最新的状态推荐。';
  }

  if (runtimeDiagnostics.workflow.mode === 'text') {
    return '当前机器暂时只建议文本试跑，最近稳定组合里的语音启动方式先不再优先沿用。';
  }

  if (rehearsalProfileMemory.speechMode === 'local' && !getProviderAvailability(runtimeDiagnostics, 'localAsr')) {
    return '最近稳定组合依赖本地 Whisper，但当前机器还没检测到可用本地 ASR，已回退到当前机器状态推荐。';
  }

  if (rehearsalProfileMemory.speechMode === 'browser' && !getProviderAvailability(runtimeDiagnostics, 'speech')) {
    return '最近稳定组合依赖浏览器语音，但当前浏览器语音不可用，已回退到当前机器状态推荐。';
  }

  if (runtimeDiagnostics.readiness.tone !== 'ready' && runtimeDiagnostics.workflow.mode !== rehearsalProfileMemory.speechMode) {
    return `最近稳定组合偏向${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'}，但这台机器当前更适合先走${runtimeDiagnostics.workflow.title}。`;
  }

  return null;
}

function canPreferRehearsalProfile(
  runtimeDiagnostics: RuntimeDiagnostics,
  rehearsalProfileMemory: RehearsalProfileMemory | null
): rehearsalProfileMemory is RehearsalProfileMemory {
  if (!rehearsalProfileMemory || rehearsalProfileMemory.successCount < REHEARSAL_PROFILE_AUTO_ADOPT_THRESHOLD) {
    return false;
  }

  if (getRehearsalProfileInvalidationReason(runtimeDiagnostics, rehearsalProfileMemory)) {
    return false;
  }

  if (runtimeDiagnostics.workflow.mode === rehearsalProfileMemory.speechMode) {
    return true;
  }

  return runtimeDiagnostics.readiness.tone === 'ready';
}

function deriveInitialRuntimePreset(
  runtimeDiagnostics: RuntimeDiagnostics,
  rehearsalProfileMemory: RehearsalProfileMemory | null
): Pick<AppSettings, 'speechMode' | 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'> | null {
  if (canPreferRehearsalProfile(runtimeDiagnostics, rehearsalProfileMemory)) {
    return {
      speechMode: rehearsalProfileMemory.speechMode,
      generationDelay: rehearsalProfileMemory.generationDelay,
      localGenerationMergeMs: rehearsalProfileMemory.localGenerationMergeMs,
      localAdaptiveMode: rehearsalProfileMemory.localAdaptiveMode,
    };
  }

  if (runtimeDiagnostics.workflow.mode === 'local') {
    if (runtimeDiagnostics.readiness.tone === 'ready') {
      return {
        speechMode: 'local',
        generationDelay: 'balanced',
        localGenerationMergeMs: 1400,
        localAdaptiveMode: 'auto',
      };
    }

    return {
      speechMode: 'local',
      generationDelay: 'realtime',
      localGenerationMergeMs: 900,
      localAdaptiveMode: 'responsive',
    };
  }

  if (runtimeDiagnostics.workflow.mode === 'browser') {
    return {
      speechMode: 'browser',
      generationDelay: runtimeDiagnostics.readiness.tone === 'setup' ? 'realtime' : 'balanced',
      localGenerationMergeMs: LOCAL_GENERATION_MERGE_DEFAULT_MS,
      localAdaptiveMode: 'auto',
    };
  }

  return null;
}

function deriveStrategySourceSummary(
  runtimeDiagnostics: RuntimeDiagnostics | null,
  settings: AppSettings,
  rehearsalProfileMemory: RehearsalProfileMemory | null,
  rehearsalProfileInvalidationReason: string | null,
  hadSavedSettingsOnLoad: boolean,
  hasAppliedInitialRuntimePreset: boolean
): StrategySourceSummary | null {
  if (!runtimeDiagnostics) {
    return null;
  }

  const rememberedPreset = rehearsalProfileMemory
    ? {
        speechMode: rehearsalProfileMemory.speechMode,
        generationDelay: rehearsalProfileMemory.generationDelay,
        localGenerationMergeMs: rehearsalProfileMemory.localGenerationMergeMs,
        localAdaptiveMode: rehearsalProfileMemory.localAdaptiveMode,
      }
    : null;
  const runtimePreset = deriveInitialRuntimePreset(runtimeDiagnostics, rehearsalProfileMemory);

  if (rehearsalProfileMemory && canPreferRehearsalProfile(runtimeDiagnostics, rehearsalProfileMemory) && matchesRuntimePreset(settings, rememberedPreset)) {
    return {
      tone: 'remembered',
      title: '当前默认策略来源：最近稳定组合',
      detail: `系统优先沿用了这台机器最近连续稳定的组合：${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${rehearsalProfileMemory.generationDelay === 'realtime' ? '实时出图' : rehearsalProfileMemory.generationDelay === 'balanced' ? '平衡出图' : '质量优先'}。`,
      policy: `可信度 ${getRehearsalProfileConfidence(rehearsalProfileMemory)} 分 · 连续成功 ${rehearsalProfileMemory.successCount} 轮 · 最近链路 ${rehearsalProfileMemory.providerLabel}`,
    };
  }

  if (rehearsalProfileMemory && rehearsalProfileInvalidationReason) {
    return {
      tone: 'fallback',
      title: '当前默认策略来源：安全回退',
      detail: rehearsalProfileInvalidationReason,
      policy: `最近稳定组合当前可信度 ${getRehearsalProfileConfidence(rehearsalProfileMemory)} 分，因此暂时回到当前机器状态推荐。`,
    };
  }

  if ((hadSavedSettingsOnLoad || !isUsingInitialSmartPresetDefaults(settings) || hasAppliedInitialRuntimePreset) && !matchesRuntimePreset(settings, runtimePreset)) {
    return {
      tone: 'manual',
      title: '当前默认策略来源：保留现有设置',
      detail: '系统检测到你已经保存或调整过当前设置，因此没有覆盖成新的自动预设。',
      policy: `当前保留：${settings.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${settings.generationDelay === 'realtime' ? '实时出图' : settings.generationDelay === 'balanced' ? '平衡出图' : '质量优先'} · 成句 ${settings.localGenerationMergeMs}ms`,
    };
  }

  return {
    tone: 'machine',
    title: '当前默认策略来源：机器状态推荐',
    detail: '系统按当前机器的实时就绪度、运行链路和推荐工作模式生成了这套默认策略。',
    policy: `当前推荐：${runtimeDiagnostics.workflow.title} · ${runtimeDiagnostics.readiness.label} · 就绪度 ${runtimeDiagnostics.readiness.score} 分`,
  };
}

function isStrategySourceSummary(value: unknown): value is StrategySourceSummary {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<StrategySourceSummary>;
  return (candidate.tone === 'machine' || candidate.tone === 'remembered' || candidate.tone === 'fallback' || candidate.tone === 'manual')
    && typeof candidate.title === 'string'
    && typeof candidate.detail === 'string'
    && typeof candidate.policy === 'string';
}

function saveSettings(settings: AppSettings) {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

function isRehearsalProfileMemory(value: unknown): value is RehearsalProfileMemory {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<RehearsalProfileMemory>;
  return (candidate.speechMode === 'browser' || candidate.speechMode === 'local')
    && (candidate.generationDelay === 'realtime' || candidate.generationDelay === 'balanced' || candidate.generationDelay === 'quality')
    && (candidate.localGenerationMergeMs === 900 || candidate.localGenerationMergeMs === 1400 || candidate.localGenerationMergeMs === 2200)
    && (candidate.localAdaptiveMode === 'auto' || candidate.localAdaptiveMode === 'responsive' || candidate.localAdaptiveMode === 'balanced' || candidate.localAdaptiveMode === 'steady')
    && typeof candidate.providerLabel === 'string'
    && typeof candidate.successCount === 'number'
    && typeof candidate.failureCount === 'number'
    && typeof candidate.updatedAt === 'string';
}

function readRehearsalProfileMemory(): RehearsalProfileMemory | null {
  try {
    const raw = localStorage.getItem(REHEARSAL_PROFILE_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw);
    return isRehearsalProfileMemory(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveRehearsalProfileMemory(profile: RehearsalProfileMemory) {
  localStorage.setItem(REHEARSAL_PROFILE_STORAGE_KEY, JSON.stringify(profile));
}

function isStrategySourceHistoryEntry(value: unknown): value is StrategySourceHistoryEntry {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<StrategySourceHistoryEntry>;
  return (candidate.tone === 'machine' || candidate.tone === 'remembered' || candidate.tone === 'fallback' || candidate.tone === 'manual')
    && typeof candidate.title === 'string'
    && typeof candidate.detail === 'string'
    && typeof candidate.policy === 'string'
    && typeof candidate.observedAt === 'string';
}

function readStrategySourceHistory(): StrategySourceHistoryEntry[] {
  try {
    const raw = localStorage.getItem(STRATEGY_SOURCE_HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isStrategySourceHistoryEntry).slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveStrategySourceHistory(entries: StrategySourceHistoryEntry[]) {
  localStorage.setItem(STRATEGY_SOURCE_HISTORY_STORAGE_KEY, JSON.stringify(entries.slice(0, 12)));
}

function readSessionHistory(): SessionRecord[] {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isSessionRecord).slice(0, 12).map(sanitizeSessionRecord) : [];
  } catch {
    return [];
  }
}

function saveSessionHistory(records: SessionRecord[]) {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(records.slice(0, 12)));
}

function describeMatchedTopic(matchedTopic: string): string {
  if (matchedTopic === 'comfyui-edit') return 'ComfyUI 连续编辑';
  if (matchedTopic === 'comfyui-generate') return 'ComfyUI 本地生成';
  if (matchedTopic === 'realtime-edit') return 'OpenAI 连续编辑';
  if (matchedTopic === 'realtime-generate') return 'OpenAI 实时生成';
  if (matchedTopic.startsWith('unsplash:')) return `Unsplash 检索: ${matchedTopic.split(':')[1]}`;
  return `内置图库: ${matchedTopic}`;
}

function isSameRehearsalProfile(
  left: Pick<RehearsalProfileMemory, 'speechMode' | 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'>,
  right: Pick<RehearsalProfileMemory, 'speechMode' | 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'>
): boolean {
  return left.speechMode === right.speechMode
    && left.generationDelay === right.generationDelay
    && left.localGenerationMergeMs === right.localGenerationMergeMs
    && left.localAdaptiveMode === right.localAdaptiveMode;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTranscriptTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeTranscriptSource(transcript: Transcript): string {
  if (transcript.source === 'manual' && transcript.origin === 'aggregation-draft') {
    return '文本输入 · 来自聚合草稿';
  }
  if (transcript.source === 'local') return 'Whisper 分段';
  if (transcript.source === 'manual') return '文本输入';
  if (transcript.source === 'replay') return '会话复盘';
  return '浏览器转写';
}

function describeTranscriptStage(transcript: Transcript): string {
  if (transcript.stage === 'failed') return '失败';
  if (transcript.stage === 'pending' || !transcript.isFinal) return '转写中';
  return '完成';
}

function describeLocalFlushReason(reason: LocalAsrStatus['lastFlushReason']): string {
  if (reason === 'rolling') return '微停顿预切';
  if (reason === 'hard-limit') return '长句快切';
  if (reason === 'manual-stop') return '停止收尾';
  if (reason === 'silence') return '静音切分';
  return '低延迟待命';
}

function describeLocalAdaptiveProfile(profile: LocalAsrStatus['adaptiveProfile']): string {
  if (profile === 'responsive') return '更快切';
  if (profile === 'steady') return '更稳切';
  return '平衡';
}

function describeLocalAdaptiveMode(mode: LocalAsrStatus['adaptiveMode'] | AppSettings['localAdaptiveMode']): string {
  if (mode === 'auto') return '自动';
  if (mode === 'responsive') return '更快切';
  if (mode === 'steady') return '更稳切';
  return '平衡';
}

function describeGenerationDelayMode(mode: AppSettings['generationDelay']): string {
  if (mode === 'realtime') return '实时';
  if (mode === 'quality') return '质量优先';
  return '平衡';
}

function describeLocalTransportMode(mode: LocalAsrStatus['transportMode']): string {
  return mode === 'session-stream' ? '流式回传' : '普通队列';
}

function describeLocalCaptureMode(mode: LocalAsrStatus['captureMode']): string {
  return mode === 'audio-worklet' ? 'AudioWorklet' : 'ScriptProcessor 回退';
}

function formatRmsLabel(value: number): string {
  return value.toFixed(3);
}

function formatDurationLabel(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remainMinutes = minutes % 60;
    return `${hours}h ${remainMinutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

function describeLocalTransportState(status: Pick<LocalAsrStatus, 'transportMode' | 'transportState'>): string {
  if (status.transportMode === 'http-queue') {
    return '已回退到普通队列';
  }

  if (status.transportState === 'streaming-connecting') {
    return '流式回传连接中';
  }

  if (status.transportState === 'streaming-stale') {
    return '流式回传疑似失活';
  }

  return '流式回传已连接';
}

function recommendLocalAdaptiveMode(
  summary: { average: number; latest: number; slowest: number } | null
): { mode: AppSettings['localAdaptiveMode']; reason: string } | null {
  if (!summary) {
    return null;
  }

  if (summary.average >= 2200 || summary.slowest >= 3200) {
    return {
      mode: 'responsive',
      reason: '最近转写偏慢，建议更早切段来压低等待时间',
    };
  }

  if (summary.average <= 1100 && summary.latest <= 1100) {
    return {
      mode: 'steady',
      reason: '最近转写比较轻松，可以换成更稳切减少碎段',
    };
  }

  return {
    mode: 'balanced',
    reason: '最近耗时比较均衡，保持平衡策略更稳',
  };
}

function buildLocalLatencySummary(transcripts: Transcript[]): {
  count: number;
  latest: number;
  average: number;
  slowest: number;
} | null {
  const recentLocalLatencySamples = transcripts
    .filter((item) => item.source === 'local' && typeof item.processingMs === 'number')
    .slice(-5);

  if (recentLocalLatencySamples.length === 0) {
    return null;
  }

  return {
    count: recentLocalLatencySamples.length,
    latest: recentLocalLatencySamples[recentLocalLatencySamples.length - 1].processingMs ?? 0,
    average: recentLocalLatencySamples.reduce((sum, item) => sum + (item.processingMs ?? 0), 0) / recentLocalLatencySamples.length,
    slowest: Math.max(...recentLocalLatencySamples.map((item) => item.processingMs ?? 0)),
  };
}

function describeTranscriptFlushReason(reason?: Transcript['flushReason']): string | null {
  if (!reason) return null;
  if (reason === 'rolling') return '预切';
  if (reason === 'hard-limit') return '快切';
  if (reason === 'manual-stop') return '收尾';
  if (reason === 'silence') return '静切';
  return null;
}

function downloadJsonFile(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadTextFile(filename: string, content: string, contentType: string) {
  const blob = new Blob([content], { type: `${contentType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadBlobFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
        return;
      }
      reject(new Error('failed to read blob as data url'));
    };
    reader.onerror = () => reject(reader.error || new Error('failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeGenerationText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function mergeTranscriptTexts(items: Transcript[]): string {
  return items
    .map(item => item.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldFlushLocalTranscriptGroup(text: string): boolean {
  return /[。！？!?…]$/.test(text.trim());
}

function normalizeStarredTranscripts(items: Transcript[]): Transcript[] {
  const starredItems = items
    .filter(item => item.starred)
    .sort((a, b) => (a.starOrder ?? Number.MAX_SAFE_INTEGER) - (b.starOrder ?? Number.MAX_SAFE_INTEGER) || a.timestamp - b.timestamp);

  const orderMap = new Map<string, { order: number; title: string }>();
  starredItems.forEach((item, index) => {
    const order = index + 1;
    orderMap.set(item.id, {
      order,
      title: item.chapterTitle?.trim() || `章节 ${order}`,
    });
  });

  return items.map(item => {
    if (!item.starred) {
      return {
        ...item,
        starOrder: undefined,
        chapterTitle: undefined,
      };
    }

    const normalized = orderMap.get(item.id);
    if (!normalized) {
      return item;
    }

    return {
      ...item,
      starOrder: normalized.order,
      chapterTitle: normalized.title,
    };
  });
}

function buildCompactSummary(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, maxLength - 1))}...`;
}

function buildImg2ImgChecklistLines(asset: ComfyFrameAsset): string[] {
  return [
    `1. 在 ComfyUI 导入 Sonas 的 img2img workflow 模板。`,
    `2. 把当前素材图放到 LoadImage 节点。`,
    `3. 把 CheckpointLoaderSimple 的 checkpoint 对齐到当前 .env.local 的 COMFYUI_CHECKPOINT。`,
    `4. 确认正向提示词与 Sonas 当前生成语义一致，再开始连续编辑。`,
    `5. 如果主体漂移，优先微调 denoise，不要先改复杂图结构。`,
    asset.role === 'current'
      ? '6. 这张图就是当前帧，最适合直接作为下一次连续编辑的上一帧输入。'
      : asset.role === 'previous'
        ? '6. 这张图是上一帧，适合复现最近一次连续编辑链路。'
        : '6. 这张图来自最近输出，适合做手动 img2img 连续编辑测试。',
  ];
}

function buildImg2ImgPreflightLines(asset: ComfyFrameAsset): string[] {
  return [
    '确认已经导入 Sonas 的 img2img workflow 模板，而不是 txt2img 模板。',
    '确认 LoadImage 节点里放的就是这张素材图，而不是上一轮测试残留图片。',
    '确认 CheckpointLoaderSimple 的 checkpoint 与当前 .env.local 的 COMFYUI_CHECKPOINT 一致。',
    '确认当前图的主体和你要延续的场景一致，再开始连续编辑。',
    asset.role === 'current'
      ? '当前帧最适合直接作为下一次连续编辑输入。'
      : asset.role === 'previous'
        ? '上一帧更适合复现最近一次连续编辑链路。'
        : '最近输出适合做手动连续编辑验证，但要先确认它确实是你要延续的那张图。',
  ];
}

function buildImg2ImgOperationPack(asset: ComfyFrameAsset): string {
  const promptSummary = summarizePrompt(asset.prompt) || asset.prompt || '(无 Sonas Prompt 记录)';
  const timestampLabel = asset.timestamp ? formatTime(asset.timestamp) : '未知时间';
  const checklistLines = buildImg2ImgChecklistLines(asset);
  const preflightLines = buildImg2ImgPreflightLines(asset);

  return [
    `# Sonas img2img Operation Pack`,
    ``,
    `- Asset Role: ${asset.role}`,
    `- Title: ${asset.title}`,
    `- Detail: ${asset.detail}`,
    `- Time: ${timestampLabel}`,
    `- Image URL: ${asset.imageUrl}`,
    `- Matched Topic: ${asset.matchedTopic ? describeMatchedTopic(asset.matchedTopic) : '(unknown)'}`,
    `- Style: ${asset.style || '(unknown)'}`,
    ``,
    `## Prompt Summary`,
    promptSummary,
    ``,
    `## Recommended Node`,
    `LoadImage`,
    ``,
    `## Checklist`,
    ...checklistLines.map((item) => `- ${item.replace(/^\d+\.\s*/, '')}`),
    ``,
    `## Preflight`,
    ...preflightLines.map((item) => `- ${item}`),
    ``,
    `## Notes`,
    `- If you do not yet have a previous frame, generate one with txt2img first.`,
    `- Keep the default Sonas img2img workflow structure stable before adding complex nodes.`,
  ].join('\n');
}

function buildContinuityStatus(
  currentImage: MatchedImage | null,
  previousImage: string | null,
  isGenerating: boolean
): ContinuityStatus {
  if (!currentImage && !previousImage) {
    return {
      mode: 'first-frame',
      title: '当前将从首帧开始',
      detail: isGenerating
        ? '系统正在准备第一张图，当前不会延续旧画面。'
        : '还没有可延续的上一帧，下一次生成会从首帧开始。',
      outcome: '最近还没有生成结果',
    };
  }

  if (previousImage) {
    const matchedTopic = currentImage?.matchedTopic || '';
    const continued = matchedTopic === 'comfyui-edit' || matchedTopic === 'realtime-edit';
    const regenerated = matchedTopic === 'comfyui-generate' || matchedTopic === 'realtime-generate';
    return {
      mode: 'continue',
      title: '当前优先走连续编辑',
      detail: isGenerating
        ? '系统正在基于上一帧尝试连续编辑；若后端不支持，会自动回退到新图生成。'
        : '下一次生成会优先把当前画面当作上一帧输入，延续主体和场景连续性。',
      outcome: continued
        ? `本次实际结果: ${describeMatchedTopic(matchedTopic)}`
        : regenerated
          ? `本次实际结果: 尝试延续后回到 ${describeMatchedTopic(matchedTopic)}`
          : currentImage
            ? `本次实际结果: ${describeMatchedTopic(matchedTopic)}`
            : '本次实际结果: 等待下一次生成',
    };
  }

  return {
    mode: 'first-frame',
    title: '当前已生成首帧',
    detail: '虽然已有当前画面，但还没有连续编辑上下文；下一次生成会先把这张图变成可延续的上一帧。',
    outcome: currentImage
      ? `本次实际结果: ${describeMatchedTopic(currentImage.matchedTopic)}`
      : '本次实际结果: 等待下一次生成',
  };
}

function buildContinuityRecoveryHint(
  sessionHistory: SessionRecord[],
  previousImage: string | null,
  settings: Pick<AppSettings, 'generationDelay'>,
  autoRecoveryPlan: AutoRecoveryPlan | null
): ContinuityRecoveryHint | null {
  if (!previousImage) {
    return null;
  }

  const recentItems = sessionHistory.slice(0, 3);
  if (recentItems.length < 2) {
    return null;
  }

  const fallbackCount = recentItems.filter((item) => (
    item.matchedTopic === 'comfyui-generate' || item.matchedTopic === 'realtime-generate'
  )).length;
  const editCount = recentItems.filter((item) => (
    item.matchedTopic === 'comfyui-edit' || item.matchedTopic === 'realtime-edit'
  )).length;
  const effectiveDelay = autoRecoveryPlan?.generationDelay ?? settings.generationDelay;
  const currentDelayLabel = `${describeGenerationDelayMode(effectiveDelay)}节奏`;
  const autoManaged = Boolean(autoRecoveryPlan);

  if (fallbackCount >= 3) {
    const suggestedDelay = autoRecoveryPlan?.generationDelay ?? (settings.generationDelay === 'realtime' ? 'balanced' : 'quality');
    const suggestedDelayLabel = `${describeGenerationDelayMode(suggestedDelay)}节奏`;
    const shouldOfferApply = !autoManaged && suggestedDelay !== settings.generationDelay;
    return {
      severity: 'recover',
      title: '连续编辑最近多次回退成新图生成',
      detail: autoManaged
        ? '当前机器已经在用自动恢复兜底，建议优先重置为首帧，先把主体重新稳定住，再继续走连续编辑。'
        : '建议先把出图节奏切稳，再决定是否继续沿用这一张上一帧；如果主体已经明显跑偏，就直接回到首帧重建上下文。',
      rhythmDetail: autoManaged
        ? `当前已由自动恢复接管为${suggestedDelayLabel}，不建议继续追求实时刷新，先保住连续可用性。`
        : `当前还是${currentDelayLabel}，建议临时切到${suggestedDelayLabel}，给模型更多时间维持主体和场景连续性。`,
      suggestedDelay,
      suggestedDelayLabel,
      currentDelayLabel,
      shouldOfferApply,
    };
  }

  if (fallbackCount >= 2 && editCount === 0) {
    const suggestedDelay = autoRecoveryPlan?.generationDelay ?? (settings.generationDelay === 'realtime' ? 'balanced' : settings.generationDelay);
    const suggestedDelayLabel = `${describeGenerationDelayMode(suggestedDelay)}节奏`;
    const shouldOfferApply = !autoManaged && suggestedDelay !== settings.generationDelay;
    return {
      severity: 'watch',
      title: '连续编辑最近更像在频繁回退',
      detail: shouldOfferApply
        ? '如果你想保留主体连续性，先别继续追求最快刷新，先把节奏放稳，再观察下一轮是否恢复为真正的连续编辑。'
        : '如果你想保留主体连续性，可以先检查上一帧是否合适；如果当前画面已经开始跑偏，再手动切回首帧模式。 ',
      rhythmDetail: shouldOfferApply
        ? `当前还是${currentDelayLabel}，建议先切到${suggestedDelayLabel}观察 1 到 2 轮。`
        : autoManaged
          ? `当前已由自动恢复接管为${suggestedDelayLabel}，这时优先检查上一帧是否适合作为连续编辑输入。`
          : `当前已经是${currentDelayLabel}，先观察上一帧是否清晰、主体是否居中，再决定要不要重置为首帧。`,
      suggestedDelay,
      suggestedDelayLabel,
      currentDelayLabel,
      shouldOfferApply,
    };
  }

  return null;
}

function buildContinuityRecoverySnapshot(
  hint: ContinuityRecoveryHint | null,
  sessionHistory: SessionRecord[],
  previousImage: string | null,
  settings: Pick<AppSettings, 'generationDelay'>,
  autoRecoveryPlan: AutoRecoveryPlan | null
): ContinuityRecoverySnapshot | null {
  if (!hint) {
    return null;
  }

  const recentItems = sessionHistory.slice(0, 3);
  const fallbackCount = recentItems.filter((item) => (
    item.matchedTopic === 'comfyui-generate' || item.matchedTopic === 'realtime-generate'
  )).length;
  const editCount = recentItems.filter((item) => (
    item.matchedTopic === 'comfyui-edit' || item.matchedTopic === 'realtime-edit'
  )).length;
  const effectiveDelay = autoRecoveryPlan?.generationDelay ?? settings.generationDelay;

  return {
    active: Boolean(previousImage),
    severity: hint.severity,
    title: hint.title,
    detail: hint.detail,
    rhythmDetail: hint.rhythmDetail,
    suggestedDelay: hint.suggestedDelay,
    currentDelay: effectiveDelay,
    suggestedDelayLabel: hint.suggestedDelayLabel,
    currentDelayLabel: hint.currentDelayLabel,
    shouldOfferApply: hint.shouldOfferApply,
    autoManaged: Boolean(autoRecoveryPlan),
    fallbackCount,
    editCount,
    observedWindow: recentItems.length,
    recentOutcomes: recentItems.map((item) => describeMatchedTopic(item.matchedTopic)),
  };
}

function buildGenerationDecisionSnapshot(
  requestedDelay: AppSettings['generationDelay'],
  effectiveDelay: AppSettings['generationDelay'],
  queueDepthAtEnqueue: number,
  previousImageAvailable: boolean,
  autoRecoveryPlan: AutoRecoveryPlan | null,
  continuityRecovery: ContinuityRecoverySnapshot | null
): GenerationDecisionSnapshot {
  return {
    requestedDelay,
    effectiveDelay,
    queueDepthAtEnqueue,
    previousImageAvailable,
    autoRecoveryActive: Boolean(autoRecoveryPlan),
    autoRecoverySeverity: autoRecoveryPlan?.severity,
    continuityRecoveryActive: Boolean(continuityRecovery?.active),
    continuityRecoverySeverity: continuityRecovery?.severity,
    continuityFallbackCount: continuityRecovery?.fallbackCount,
    continuitySuggestedDelay: continuityRecovery?.suggestedDelay,
  };
}

function describeGenerationDecision(snapshot?: GenerationDecisionSnapshot): string | null {
  if (!snapshot) {
    return null;
  }

  const parts = [
    `执行 ${describeGenerationDelayMode(snapshot.effectiveDelay)}`,
  ];

  if (snapshot.autoRecoveryActive && snapshot.autoRecoverySeverity) {
    parts.push(snapshot.autoRecoverySeverity === 'recover' ? '自动恢复接管' : '平衡恢复接管');
  }

  if (snapshot.continuityRecoveryActive && snapshot.continuityRecoverySeverity) {
    parts.push(snapshot.continuityRecoverySeverity === 'recover' ? '连续编辑恢复中' : '连续编辑观察中');
  }

  if (snapshot.queueDepthAtEnqueue > 0) {
    parts.push(`入队前 ${snapshot.queueDepthAtEnqueue} 段`);
  }

  return parts.join(' · ');
}

function buildGenerationDecisionDetail(snapshot?: GenerationDecisionSnapshot): string | null {
  if (!snapshot) {
    return null;
  }

  const parts = [
    `请求 ${describeGenerationDelayMode(snapshot.requestedDelay)}`,
    `执行 ${describeGenerationDelayMode(snapshot.effectiveDelay)}`,
  ];

  if (snapshot.previousImageAvailable) {
    parts.push('带上一帧上下文');
  } else {
    parts.push('首帧起步');
  }

  if (snapshot.continuityRecoveryActive && typeof snapshot.continuityFallbackCount === 'number') {
    parts.push(`连续回退 ${snapshot.continuityFallbackCount} 次`);
  }

  if (snapshot.continuitySuggestedDelay) {
    parts.push(`建议 ${describeGenerationDelayMode(snapshot.continuitySuggestedDelay)}`);
  }

  return parts.join(' · ');
}

function buildGenerationTimelineSnapshot(
  seed: GenerationTimelineSeed,
  enqueuedAt: number,
  generationStartedAt: number,
  generatedAt: number
): GenerationTimelineSnapshot {
  const preQueueMs = typeof seed.sourceCapturedAt === 'number'
    ? Math.max(0, enqueuedAt - seed.sourceCapturedAt)
    : undefined;
  const queueWaitMs = Math.max(0, generationStartedAt - enqueuedAt);
  const generationMs = Math.max(0, generatedAt - generationStartedAt);
  const totalLeadTimeMs = typeof seed.sourceCapturedAt === 'number'
    ? Math.max(0, generatedAt - seed.sourceCapturedAt)
    : undefined;

  return {
    sourceKind: seed.sourceKind,
    sourceSegmentCount: seed.sourceSegmentCount,
    sourceCapturedAt: seed.sourceCapturedAt,
    enqueuedAt,
    generationStartedAt,
    generatedAt,
    preQueueMs,
    queueWaitMs,
    generationMs,
    totalLeadTimeMs,
  };
}

function describeGenerationTimeline(snapshot?: GenerationTimelineSnapshot): string | null {
  if (!snapshot) {
    return null;
  }

  const parts = [
    snapshot.sourceKind === 'aggregated'
      ? `${snapshot.sourceSegmentCount} 段聚合`
      : snapshot.sourceKind === 'manual'
        ? '文本兜底'
        : '单段直出',
  ];

  if (typeof snapshot.preQueueMs === 'number') {
    parts.push(`聚合/准备 ${formatDuration(snapshot.preQueueMs)}`);
  }

  parts.push(`排队 ${formatDuration(snapshot.queueWaitMs)}`);
  parts.push(`出图 ${formatDuration(snapshot.generationMs)}`);

  if (typeof snapshot.totalLeadTimeMs === 'number') {
    parts.push(`总计 ${formatDuration(snapshot.totalLeadTimeMs)}`);
  }

  return parts.join(' · ');
}

function buildGenerationTimelineDetail(snapshot?: GenerationTimelineSnapshot): string | null {
  if (!snapshot) {
    return null;
  }

  const parts = [
    `入队 ${formatTranscriptTime(snapshot.enqueuedAt)}`,
    `开始生成 ${formatTranscriptTime(snapshot.generationStartedAt)}`,
    `完成 ${formatTranscriptTime(snapshot.generatedAt)}`,
  ];

  if (typeof snapshot.sourceCapturedAt === 'number') {
    parts.unshift(`源分段 ${formatTranscriptTime(snapshot.sourceCapturedAt)}`);
  }

  return parts.join(' · ');
}

function buildGenerationBottleneckSummary(
  transcripts: Transcript[],
  queuedGenerationCount: number,
  aggregationPendingCount: number
): GenerationBottleneckSummary | null {
  const recentTimelines = transcripts
    .map((item) => item.generatedTimeline)
    .filter((item): item is GenerationTimelineSnapshot => Boolean(item))
    .slice(-5);

  if (recentTimelines.length === 0) {
    if (queuedGenerationCount > 0) {
      return {
        severity: 'watch',
        dominantStage: 'queue',
        title: '当前主要卡在画面队列',
        detail: `还在等待 ${queuedGenerationCount} 段依次出图，说明前面的生成还没有消化完。`,
        recommendation: '先切到平衡或质量优先，减少继续堆积的新请求；如果只是试链路，先暂停连续输入更稳。',
      };
    }

    if (aggregationPendingCount > 0) {
      return {
        severity: 'watch',
        dominantStage: 'aggregation',
        title: '当前还在等一句话聚合完成',
        detail: `本地缓冲里还有 ${aggregationPendingCount} 段待合并，系统还没进入真正的出图阶段。`,
        recommendation: '如果你想更快看到画面，可以缩短成句等待，或直接点“立即出图”先验证链路。',
      };
    }

    return null;
  }

  const averagePreQueue = recentTimelines.reduce((sum, item) => sum + (item.preQueueMs ?? 0), 0) / recentTimelines.length;
  const averageQueue = recentTimelines.reduce((sum, item) => sum + item.queueWaitMs, 0) / recentTimelines.length;
  const averageGeneration = recentTimelines.reduce((sum, item) => sum + item.generationMs, 0) / recentTimelines.length;
  const averageTotal = recentTimelines.reduce((sum, item) => sum + (item.totalLeadTimeMs ?? (item.queueWaitMs + item.generationMs + (item.preQueueMs ?? 0))), 0) / recentTimelines.length;
  const aggregatedCount = recentTimelines.filter((item) => item.sourceKind === 'aggregated').length;

  if (queuedGenerationCount >= 2 || averageQueue >= 1800) {
    return {
      severity: queuedGenerationCount >= 3 || averageQueue >= 2600 ? 'pressure' : 'watch',
      dominantStage: 'queue',
      title: '最近主要卡在出图排队',
      detail: `最近 ${recentTimelines.length} 次里，平均排队 ${formatDuration(Math.round(averageQueue))}，比聚合和生成本身更占时间。`,
      recommendation: '优先降低新请求堆积，先用平衡节奏或暂停连续输入；如果本地链路已接管自动恢复，先让队列消化完再继续。',
    };
  }

  if ((aggregatedCount >= 2 && averagePreQueue >= 1400) || aggregationPendingCount >= 2) {
    return {
      severity: averagePreQueue >= 2200 ? 'pressure' : 'watch',
      dominantStage: 'aggregation',
      title: '最近主要卡在成句聚合',
      detail: `最近 ${recentTimelines.length} 次里，聚合/准备平均耗时 ${formatDuration(Math.round(averagePreQueue))}，说明系统更多在等一句话成形。`,
      recommendation: '可以先缩短成句等待或改成更快切；如果只是想尽快确认画面链路，直接用“立即出图”会更直观。',
    };
  }

  if (averageGeneration >= 4200) {
    return {
      severity: averageGeneration >= 6200 ? 'pressure' : 'watch',
      dominantStage: 'generation',
      title: '最近主要卡在图像生成本身',
      detail: `最近 ${recentTimelines.length} 次里，平均出图 ${formatDuration(Math.round(averageGeneration))}，排队和聚合都不是主因。`,
      recommendation: '优先切到更稳的平衡节奏，或改用更轻的本地模型档位；如果是连续编辑，先重置为首帧也常能减少回退重试。',
    };
  }

  return {
    severity: averageTotal <= 3500 ? 'healthy' : 'watch',
    dominantStage: 'healthy',
    title: averageTotal <= 3500 ? '最近链路整体比较顺' : '最近链路整体可用但还不算轻快',
    detail: `最近 ${recentTimelines.length} 次里，总链路平均 ${formatDuration(Math.round(averageTotal))}，暂时没有单一阶段明显拖后腿。`,
    recommendation: averageTotal <= 3500
      ? '当前更适合继续验证内容和连续性，不急着再调底层参数。'
      : '如果想再提速，优先从成句等待和出图节奏里选一个先微调，不建议同时改太多旋钮。',
  };
}

function buildGenerationBottleneckSnapshot(
  summary: GenerationBottleneckSummary | null
): GenerationBottleneckSnapshot | null {
  if (!summary) {
    return null;
  }

  return {
    active: true,
    severity: summary.severity,
    dominantStage: summary.dominantStage,
    title: summary.title,
    detail: summary.detail,
    recommendation: summary.recommendation,
  };
}

function summarizePrompt(prompt?: string): string | undefined {
  if (!prompt?.trim()) {
    return undefined;
  }

  return buildCompactSummary(prompt, 72);
}

function buildChapterSummary(transcript: Transcript): string {
  const promptSummary = summarizePrompt(transcript.generatedPrompt);
  if (promptSummary) {
    return promptSummary;
  }

  if (transcript.generatedMatchedTopic) {
    return `${describeMatchedTopic(transcript.generatedMatchedTopic)} · ${buildCompactSummary(transcript.text, 40)}`;
  }

  return buildCompactSummary(transcript.text, 56);
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }

  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s`;
  }

  return `${minutes}m ${seconds}s`;
}

function buildLocalAsrDiagnosticsSnapshot(
  status: LocalAsrStatus,
  now: number
): LocalAsrDiagnosticsSnapshot {
  return {
    capturedAt: new Date(now).toISOString(),
    sessionDurationMs: status.sessionStartedAt ? Math.max(0, now - status.sessionStartedAt) : 0,
    streamConnectedDurationMs: status.streamReadyAt ? Math.max(0, now - status.streamReadyAt) : null,
    reconnectCount: status.reconnectCount,
    staleCount: status.staleCount,
    fallbackCount: status.fallbackCount,
    captureMode: status.captureMode,
    transportMode: status.transportMode,
    transportState: status.transportState,
    adaptiveProfile: status.adaptiveProfile,
    adaptiveMode: status.adaptiveMode,
    vadMode: status.vadMode,
    noiseFloorRms: status.noiseFloorRms,
    speechThresholdRms: status.speechThresholdRms,
  };
}

function buildLocalAsrDiagnosticsMarkdown(snapshot: LocalAsrDiagnosticsSnapshot): string {
  return [
    '# Sonas Local ASR Diagnostics',
    '',
    `- Captured At: ${snapshot.capturedAt}`,
    `- Capture Mode: ${describeLocalCaptureMode(snapshot.captureMode)}`,
    `- Transport Mode: ${describeLocalTransportMode(snapshot.transportMode)}`,
    `- Transport State: ${describeLocalTransportState(snapshot)}`,
    `- Session Duration: ${formatDurationLabel(snapshot.sessionDurationMs)}`,
    `- Stream Connected: ${snapshot.streamConnectedDurationMs !== null ? formatDurationLabel(snapshot.streamConnectedDurationMs) : 'Not stably connected'}`,
    `- Reconnect Count: ${snapshot.reconnectCount}`,
    `- Stale Count: ${snapshot.staleCount}`,
    `- Fallback Count: ${snapshot.fallbackCount}`,
    `- Adaptive Profile: ${describeLocalAdaptiveProfile(snapshot.adaptiveProfile)}`,
    `- Adaptive Mode: ${describeLocalAdaptiveMode(snapshot.adaptiveMode)}`,
    `- VAD Mode: adaptive-rms`,
    `- Noise Floor RMS: ${formatRmsLabel(snapshot.noiseFloorRms)}`,
    `- Speech Threshold RMS: ${formatRmsLabel(snapshot.speechThresholdRms)}`,
  ].join('\n');
}

function buildRuntimeDiagnosticsExportArtifact(
  runtimeDiagnostics: RuntimeDiagnostics,
  settings: AppSettings,
  currentStyle: VisualStyle,
  localAsrDiagnostics: LocalAsrDiagnosticsSnapshot | null,
  envValidation: RuntimeEnvValidationReport | null,
  envRecheck: EnvRecheckResult | null,
  autoRecoveryPlan: AutoRecoveryPlan | null,
  continuityRecovery: ContinuityRecoverySnapshot | null,
  generationBottleneck: GenerationBottleneckSnapshot | null,
  recommendationAdoption: RecommendationAdoptionSnapshot | null,
  recommendationHistory: RecommendationAdoptionSnapshot[],
  capabilitySummary: RuntimeCapabilitySummary | null,
  strategySourceSummary: StrategySourceSummary | null,
  strategySourceHistory: StrategySourceHistoryEntry[]
): RuntimeDiagnosticsExportArtifact {
  const artifactBase = {
    exportType: 'runtime-diagnostics',
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    currentStyle,
    settings: {
      language: settings.language,
      speechMode: settings.speechMode,
      generationDelay: settings.generationDelay,
      localAdaptiveMode: settings.localAdaptiveMode,
    },
    activePipeline: runtimeDiagnostics.activePipeline,
    runtimeDiagnostics,
    localAsrDiagnostics,
    envValidation: buildEnvValidationSnapshot(envValidation),
    envRecheck,
    autoRecovery: buildAutoRecoverySnapshot(autoRecoveryPlan),
    continuityRecovery,
    generationBottleneck,
    recommendationAdoption,
    recommendationHistory,
    capabilitySummary,
    strategySourceSummary,
    strategySourceHistory,
  } as const;

  return {
    ...artifactBase,
    markdownReport: buildRuntimeDiagnosticsMarkdown({
      ...artifactBase,
      markdownReport: '',
    }),
  };
}

function buildProductHealthReportArtifact(
  runtimeDiagnostics: RuntimeDiagnostics,
  settings: AppSettings,
  currentStyle: VisualStyle,
  localAsrDiagnostics: LocalAsrDiagnosticsSnapshot | null,
  autoRecoveryPlan: AutoRecoveryPlan | null,
  continuityRecovery: ContinuityRecoverySnapshot | null,
  generationBottleneck: GenerationBottleneckSnapshot | null,
  recommendationAdoption: RecommendationAdoptionSnapshot | null,
  recommendationHistory: RecommendationAdoptionSnapshot[],
  capabilitySummary: RuntimeCapabilitySummary | null,
  strategySourceSummary: StrategySourceSummary | null,
  strategySourceHistory: StrategySourceHistoryEntry[]
): ProductHealthReportArtifact {
  const artifactBase = {
    exportType: 'product-health-report',
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    currentStyle,
    settings: {
      language: settings.language,
      speechMode: settings.speechMode,
      generationDelay: settings.generationDelay,
      localAdaptiveMode: settings.localAdaptiveMode,
    },
    activePipeline: runtimeDiagnostics.activePipeline,
    readiness: runtimeDiagnostics.readiness,
    guidedPath: runtimeDiagnostics.guidedPath,
    workflow: runtimeDiagnostics.workflow,
    topActions: runtimeDiagnostics.actions.slice(0, 5),
    providers: runtimeDiagnostics.providers,
    starterKitLabel: runtimeDiagnostics.starterKit.title,
    autoRecovery: buildAutoRecoverySnapshot(autoRecoveryPlan),
    continuityRecovery,
    generationBottleneck,
    recommendationAdoption,
    recommendationHistory,
    capabilitySummary,
    strategySourceSummary,
    strategySourceHistory,
    localAsrDiagnostics,
  } as const;

  return {
    ...artifactBase,
    markdownReport: buildProductHealthReportMarkdown({
      ...artifactBase,
      markdownReport: '',
    }),
  };
}

function buildProductHealthReportMarkdown(artifact: ProductHealthReportArtifact): string {
  const providerLines = artifact.providers
    .map((provider) => `- ${provider.label}: ${provider.available ? 'ready' : 'not-ready'} · ${provider.detail}`)
    .join('\n');
  const actionLines = artifact.topActions.length > 0
    ? artifact.topActions.map((action) => `- ${action.title}: ${action.detail}`).join('\n')
    : '- No urgent actions';
  const autoRecoveryLines = artifact.autoRecovery?.active
    ? [
        `- Severity: ${artifact.autoRecovery.severity}`,
        `- Delay: ${artifact.autoRecovery.generationDelay}`,
        `- Merge: ${artifact.autoRecovery.localGenerationMergeMs}`,
        `- Adaptive: ${artifact.autoRecovery.localAdaptiveMode}`,
        `- Reason: ${artifact.autoRecovery.reason}`,
      ].join('\n')
    : '- No auto recovery active.';
  const continuityLines = artifact.continuityRecovery?.active
    ? [
        `- Title: ${artifact.continuityRecovery.title}`,
        `- Detail: ${artifact.continuityRecovery.detail}`,
        `- Suggested Delay: ${artifact.continuityRecovery.suggestedDelayLabel}`,
        `- Current Delay: ${artifact.continuityRecovery.currentDelayLabel}`,
      ].join('\n')
    : '- No continuity recovery signal active.';
  const bottleneckLines = artifact.generationBottleneck?.active
    ? [
        `- Title: ${artifact.generationBottleneck.title}`,
        `- Dominant Stage: ${artifact.generationBottleneck.dominantStage}`,
        `- Detail: ${artifact.generationBottleneck.detail}`,
        `- Recommendation: ${artifact.generationBottleneck.recommendation}`,
      ].join('\n')
    : '- No clear bottleneck detected.';
  const adoptionLines = artifact.recommendationAdoption?.active
    ? [
        `- Source: ${artifact.recommendationAdoption.sourceLabel}`,
        `- Stage: ${artifact.recommendationAdoption.dominantStage}`,
        `- Recommendation: ${artifact.recommendationAdoption.recommendationLabel}`,
        `- Adopted At: ${artifact.recommendationAdoption.adoptedAt}`,
        `- Generation Delay: ${artifact.recommendationAdoption.settings.generationDelay}`,
        `- Local Merge: ${artifact.recommendationAdoption.settings.localGenerationMergeMs}`,
        `- Local Adaptive Mode: ${artifact.recommendationAdoption.settings.localAdaptiveMode}`,
      ].join('\n')
    : '- No recommendation adoption recorded yet.';
  const journeyLines = isRecommendationAdoptionSnapshotList(artifact.recommendationHistory)
    && artifact.recommendationHistory.length > 0
    ? artifact.recommendationHistory
      .slice(0, 5)
      .map((item) => `- ${item.adoptedAt}: ${item.sourceLabel} · ${item.recommendationLabel} · ${item.settings.generationDelay} / ${item.settings.localGenerationMergeMs}ms / ${item.settings.localAdaptiveMode}`)
      .join('\n')
    : '- No optimization journey recorded yet.';
  const strategySourceLines = artifact.strategySourceSummary
    ? [
        `- Title: ${artifact.strategySourceSummary.title}`,
        `- Detail: ${artifact.strategySourceSummary.detail}`,
        `- Policy: ${artifact.strategySourceSummary.policy}`,
      ].join('\n')
    : '- No strategy source summary recorded.';
  const strategyTimelineLines = artifact.strategySourceHistory && artifact.strategySourceHistory.length > 0
    ? artifact.strategySourceHistory
      .slice(0, 5)
      .map((item) => `- ${item.observedAt}: ${item.title} · ${item.policy}`)
      .join('\n')
    : '- No strategy source timeline recorded.';
  const capabilityLines = artifact.capabilitySummary
    ? [
        `- Title: ${artifact.capabilitySummary.title}`,
        `- Detail: ${artifact.capabilitySummary.detail}`,
        `- Pipeline: ${artifact.capabilitySummary.pipelineLabel}`,
        ...artifact.capabilitySummary.items.map((item) => `- ${item.label}: ${item.value}`),
        `- Blocker: ${artifact.capabilitySummary.blocker || 'none'}`,
      ].join('\n')
    : '- No capability summary recorded.';

  return [
    '# Sonas Product Health Report',
    '',
    `- Exported At: ${artifact.exportedAt}`,
    `- App Version: ${artifact.appVersion}`,
    `- Current Style: ${artifact.currentStyle}`,
    `- Speech Mode: ${artifact.settings.speechMode}`,
    `- Generation Delay: ${artifact.settings.generationDelay}`,
    `- Local Adaptive Mode: ${artifact.settings.localAdaptiveMode}`,
    `- Active Pipeline: ${artifact.activePipeline}`,
    '',
    '## Health Summary',
    '',
    `- Readiness: ${artifact.readiness.label} (${artifact.readiness.score}/100)`,
    `- Detail: ${artifact.readiness.detail}`,
    `- Workflow: ${artifact.workflow.title}`,
    `- Workflow Detail: ${artifact.workflow.detail}`,
    `- Guided Path: ${artifact.guidedPath.title}`,
    `- Next Step: ${artifact.guidedPath.nextStepLabel}`,
    `- Remaining Steps: ${artifact.guidedPath.remainingSteps}`,
    `- Unlocks: ${artifact.guidedPath.unlocks}`,
    ...(artifact.starterKitLabel ? [`- Starter Kit: ${artifact.starterKitLabel}`] : []),
    '',
    '## Providers',
    '',
    providerLines,
    '',
    '## Current Priorities',
    '',
    actionLines,
    '',
    '## Auto Recovery',
    '',
    autoRecoveryLines,
    '',
    '## Continuity Recovery',
    '',
    continuityLines,
    '',
    '## Bottleneck',
    '',
    bottleneckLines,
    '',
    '## Recommendation Adoption',
    '',
    adoptionLines,
    '',
    '## Optimization Journey',
    '',
    journeyLines,
    '',
    '## Strategy Source',
    '',
    strategySourceLines,
    '',
    '## Strategy Timeline',
    '',
    strategyTimelineLines,
    '',
    '## Capability Summary',
    '',
    capabilityLines,
    '',
    '## Local ASR',
    '',
    artifact.localAsrDiagnostics ? buildLocalAsrDiagnosticsMarkdown(artifact.localAsrDiagnostics) : '- No local ASR diagnostics captured.',
  ].join('\n');
}

function buildProductHealthReportHtml(artifact: ProductHealthReportArtifact): string {
  const providerCards = artifact.providers.map((provider) => `
    <div class="provider-card">
      <div class="provider-head">
        <span class="provider-title">${escapeHtml(provider.label)}</span>
        <span class="provider-badge ${provider.available ? 'ready' : 'offline'}">${provider.available ? 'Ready' : 'Not Ready'}</span>
      </div>
      <div class="provider-detail">${escapeHtml(provider.detail)}</div>
    </div>
  `).join('');

  const topActionCards = artifact.topActions.length > 0
    ? artifact.topActions.map((action) => `
      <div class="action-card">
        <div class="action-title">${escapeHtml(action.title)}</div>
        <div class="action-detail">${escapeHtml(action.detail)}</div>
      </div>
    `).join('')
    : '<div class="empty-card">当前没有额外的高优先级动作。</div>';

  const autoRecoveryBlock = artifact.autoRecovery?.active
    ? `
      <div class="signal-card">
        <div class="signal-title">自动恢复</div>
        <div class="signal-copy">${escapeHtml(`${artifact.autoRecovery.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${artifact.autoRecovery.generationDelay} · 成句 ${artifact.autoRecovery.localGenerationMergeMs}ms`)}</div>
        <div class="signal-copy">${escapeHtml(`${describeLocalAdaptiveMode(artifact.autoRecovery.localAdaptiveMode || 'auto')} · ${artifact.autoRecovery.reason || '无额外说明'}`)}</div>
      </div>
    `
    : '<div class="empty-card">当前没有自动恢复接管。</div>';

  const continuityBlock = artifact.continuityRecovery?.active
    ? `
      <div class="signal-card">
        <div class="signal-title">连续编辑恢复</div>
        <div class="signal-copy">${escapeHtml(artifact.continuityRecovery.title || '连续编辑恢复建议')}</div>
        <div class="signal-copy">${escapeHtml(artifact.continuityRecovery.rhythmDetail || artifact.continuityRecovery.detail || '无额外说明')}</div>
      </div>
    `
    : '<div class="empty-card">当前没有明显的连续编辑恢复信号。</div>';

  const bottleneckBlock = artifact.generationBottleneck?.active
    ? `
      <div class="signal-card">
        <div class="signal-title">链路瓶颈判断</div>
        <div class="signal-copy">${escapeHtml(artifact.generationBottleneck.title)}</div>
        <div class="signal-copy">${escapeHtml(artifact.generationBottleneck.detail)}</div>
        <div class="signal-copy emphasize">${escapeHtml(artifact.generationBottleneck.recommendation)}</div>
      </div>
    `
    : '<div class="empty-card">当前没有单一阶段明显拖慢链路。</div>';
  const adoptionBlock = artifact.recommendationAdoption?.active
    ? `
      <div class="signal-card">
        <div class="signal-title">建议采纳记录</div>
        <div class="signal-copy">${escapeHtml(`${artifact.recommendationAdoption.sourceLabel} · ${artifact.recommendationAdoption.recommendationLabel}`)}</div>
        <div class="signal-copy">${escapeHtml(`出图 ${artifact.recommendationAdoption.settings.generationDelay} · 成句 ${artifact.recommendationAdoption.settings.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(artifact.recommendationAdoption.settings.localAdaptiveMode)}`)}</div>
        <div class="signal-copy">${escapeHtml(`采纳时间 ${artifact.recommendationAdoption.adoptedAt}`)}</div>
      </div>
    `
    : '<div class="empty-card">当前还没有记录到建议采纳动作。</div>';
  const journeyBlock = isRecommendationAdoptionSnapshotList(artifact.recommendationHistory) && artifact.recommendationHistory.length > 0
    ? `
      <div class="signal-card">
        <div class="signal-title">最近优化历程</div>
        ${artifact.recommendationHistory.slice(0, 4).map((item) => `
          <div class="signal-copy">${escapeHtml(`${item.adoptedAt} · ${item.sourceLabel} · ${item.recommendationLabel}`)}</div>
        `).join('')}
      </div>
    `
    : '<div class="empty-card">当前还没有连续的优化历程记录。</div>';
  const strategySourceBlock = artifact.strategySourceSummary
    ? `
      <div class="signal-card">
        <div class="signal-title">${escapeHtml(artifact.strategySourceSummary.title)}</div>
        <div class="signal-copy">${escapeHtml(artifact.strategySourceSummary.detail)}</div>
        <div class="signal-copy emphasize">${escapeHtml(artifact.strategySourceSummary.policy)}</div>
      </div>
    `
    : '<div class="empty-card">当前没有默认策略来源摘要。</div>';
  const strategyTimelineBlock = artifact.strategySourceHistory && artifact.strategySourceHistory.length > 0
    ? `
      <div class="signal-card">
        <div class="signal-title">最近策略变更</div>
        ${artifact.strategySourceHistory.slice(0, 4).map((item) => `
          <div class="signal-copy">${escapeHtml(`${item.observedAt} · ${item.title} · ${item.policy}`)}</div>
        `).join('')}
      </div>
    `
    : '<div class="empty-card">当前没有策略变更时间线。</div>';
  const capabilityBlock = artifact.capabilitySummary
    ? `
      <div class="signal-card">
        <div class="signal-title">${escapeHtml(artifact.capabilitySummary.title)}</div>
        <div class="signal-copy">${escapeHtml(artifact.capabilitySummary.detail)}</div>
        ${artifact.capabilitySummary.items.map((item) => `
          <div class="signal-copy">${escapeHtml(`${item.label} · ${item.value}`)}</div>
        `).join('')}
        <div class="signal-copy emphasize">${escapeHtml(`当前链路 ${artifact.capabilitySummary.pipelineLabel}${artifact.capabilitySummary.blocker ? ` · 瓶颈 ${artifact.capabilitySummary.blocker}` : ''}`)}</div>
      </div>
    `
    : '<div class="empty-card">当前没有能力总览摘要。</div>';

  const localAsrGrid = artifact.localAsrDiagnostics
    ? `
      <div class="metric-grid">
        <div class="metric-card"><span>会话时长</span><strong>${escapeHtml(formatDurationLabel(artifact.localAsrDiagnostics.sessionDurationMs))}</strong></div>
        <div class="metric-card"><span>流式已连</span><strong>${escapeHtml(artifact.localAsrDiagnostics.streamConnectedDurationMs !== null ? formatDurationLabel(artifact.localAsrDiagnostics.streamConnectedDurationMs) : '未稳定连上')}</strong></div>
        <div class="metric-card"><span>重连次数</span><strong>${artifact.localAsrDiagnostics.reconnectCount}</strong></div>
        <div class="metric-card"><span>失活次数</span><strong>${artifact.localAsrDiagnostics.staleCount}</strong></div>
        <div class="metric-card"><span>回退次数</span><strong>${artifact.localAsrDiagnostics.fallbackCount}</strong></div>
        <div class="metric-card"><span>VAD 阈值</span><strong>${escapeHtml(formatRmsLabel(artifact.localAsrDiagnostics.speechThresholdRms))}</strong></div>
      </div>
    `
    : '<div class="empty-card">当前没有本地 ASR 诊断快照。</div>';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sonas Product Health Report</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #07111f;
      --panel: rgba(15, 23, 42, 0.84);
      --panel-soft: rgba(15, 23, 42, 0.62);
      --line: rgba(148, 163, 184, 0.18);
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --ok: #4ade80;
      --warn: #f59e0b;
      --danger: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background:
        radial-gradient(circle at top left, rgba(56, 189, 248, 0.18), transparent 28%),
        radial-gradient(circle at top right, rgba(74, 222, 128, 0.12), transparent 24%),
        linear-gradient(180deg, #020617 0%, #07111f 100%);
      color: var(--text);
    }
    .page {
      max-width: 1120px;
      margin: 0 auto;
      padding: 28px 20px 40px;
    }
    .hero {
      padding: 22px 24px;
      border-radius: 24px;
      background: linear-gradient(145deg, rgba(14, 116, 144, 0.22), rgba(15, 23, 42, 0.92));
      border: 1px solid rgba(56, 189, 248, 0.22);
      box-shadow: 0 24px 56px rgba(2, 6, 23, 0.38);
    }
    .eyebrow {
      color: #67e8f9;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    h1 {
      margin: 10px 0 8px;
      font-size: clamp(28px, 4vw, 42px);
      line-height: 1.1;
    }
    .lead {
      margin: 0;
      color: #cbd5e1;
      font-size: 15px;
      line-height: 1.7;
      max-width: 760px;
    }
    .hero-pills {
      margin-top: 16px;
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .pill {
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(255,255,255,0.08);
      color: #e0f2fe;
      font-size: 12px;
      font-weight: 700;
    }
    .section {
      margin-top: 18px;
      padding: 18px 20px;
      border-radius: 20px;
      background: var(--panel);
      border: 1px solid var(--line);
    }
    .section-title {
      margin: 0 0 12px;
      font-size: 18px;
      font-weight: 700;
    }
    .section-copy {
      color: var(--muted);
      font-size: 14px;
      line-height: 1.7;
    }
    .metric-grid, .provider-grid, .action-grid, .signal-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    .metric-card, .provider-card, .action-card, .signal-card, .empty-card {
      padding: 14px 16px;
      border-radius: 16px;
      background: var(--panel-soft);
      border: 1px solid rgba(148, 163, 184, 0.14);
    }
    .metric-card span {
      display: block;
      color: var(--muted);
      font-size: 12px;
    }
    .metric-card strong {
      display: block;
      margin-top: 8px;
      font-size: 18px;
      color: var(--text);
    }
    .provider-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .provider-title, .action-title, .signal-title {
      font-size: 14px;
      font-weight: 700;
    }
    .provider-badge {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .provider-badge.ready {
      background: rgba(74, 222, 128, 0.14);
      color: #bbf7d0;
    }
    .provider-badge.offline {
      background: rgba(248, 113, 113, 0.14);
      color: #fecaca;
    }
    .provider-detail, .action-detail, .signal-copy, .empty-card {
      margin-top: 8px;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.65;
    }
    .signal-copy.emphasize {
      color: #fef3c7;
    }
    footer {
      margin-top: 22px;
      color: var(--muted);
      text-align: center;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="eyebrow">Sonas Health</div>
      <h1>${escapeHtml(artifact.readiness.label)}</h1>
      <p class="lead">${escapeHtml(artifact.readiness.detail)}</p>
      <div class="hero-pills">
        <span class="pill">${escapeHtml(`就绪度 ${artifact.readiness.score}/100`)}</span>
        <span class="pill">${escapeHtml(`链路 ${artifact.activePipeline}`)}</span>
        <span class="pill">${escapeHtml(`工作流 ${artifact.workflow.title}`)}</span>
        <span class="pill">${escapeHtml(`下一步 ${artifact.guidedPath.nextStepLabel}`)}</span>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">健康摘要</h2>
      <div class="metric-grid">
        <div class="metric-card"><span>语音模式</span><strong>${escapeHtml(artifact.settings.speechMode)}</strong></div>
        <div class="metric-card"><span>出图节奏</span><strong>${escapeHtml(artifact.settings.generationDelay)}</strong></div>
        <div class="metric-card"><span>切段策略</span><strong>${escapeHtml(artifact.settings.localAdaptiveMode)}</strong></div>
        <div class="metric-card"><span>首次推荐档位</span><strong>${escapeHtml(artifact.starterKitLabel || '未提供')}</strong></div>
      </div>
      <p class="section-copy">${escapeHtml(`${artifact.guidedPath.title} · ${artifact.guidedPath.unlocks}`)}</p>
    </section>

    <section class="section">
      <h2 class="section-title">Provider 状态</h2>
      <div class="provider-grid">${providerCards}</div>
    </section>

    <section class="section">
      <h2 class="section-title">当前最该处理</h2>
      <div class="action-grid">${topActionCards}</div>
    </section>

    <section class="section">
      <h2 class="section-title">恢复与瓶颈</h2>
      <div class="signal-grid">
        ${autoRecoveryBlock}
        ${continuityBlock}
        ${bottleneckBlock}
        ${adoptionBlock}
        ${journeyBlock}
        ${strategySourceBlock}
        ${strategyTimelineBlock}
        ${capabilityBlock}
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">本地 ASR 快照</h2>
      ${localAsrGrid}
    </section>

    <footer>Generated by Sonas ${escapeHtml(artifact.appVersion)} · ${escapeHtml(artifact.exportedAt)}</footer>
  </main>
</body>
</html>`;
}

function buildRuntimeDiagnosticsMarkdown(artifact: RuntimeDiagnosticsExportArtifact): string {
  const guidedPath = artifact.runtimeDiagnostics.guidedPath;
  const readiness = artifact.runtimeDiagnostics.readiness;
  const providerLines = artifact.runtimeDiagnostics.providers
    .map((provider) => `- ${provider.label}: ${provider.available ? 'ready' : 'not-ready'} · ${provider.detail}`)
    .join('\n');
  const actionLines = artifact.runtimeDiagnostics.actions.length > 0
    ? artifact.runtimeDiagnostics.actions.map((item) => `- ${item.title}: ${item.detail}`).join('\n')
    : '- No pending actions';
  const onboardingLines = artifact.runtimeDiagnostics.onboarding
    .map((step) => `- ${step.title}: ${step.status} · ${step.unlocks}`)
    .join('\n');
  const profileLines = artifact.runtimeDiagnostics.modelProfiles
    .map((profile) => `- ${profile.label} [${profile.deploymentLabel}]: ${profile.asrModel} / ${profile.llmModel} / ${profile.imageModel}`)
    .join('\n');
  const envValidationLines = artifact.envValidation
    ? [
        `- Source: ${artifact.envValidation.sourceName}`,
        `- Score: ${artifact.envValidation.score}/100`,
        `- Repair Items: ${artifact.envValidation.repairItemCount}`,
        `- Summary: ${artifact.envValidation.summary}`,
        `- Next Check: ${artifact.envValidation.nextCheckTitle}`,
        `- Next Detail: ${artifact.envValidation.nextCheckDetail}`,
        ...(artifact.envValidation.mismatchedKeys.length > 0
          ? artifact.envValidation.mismatchedKeys.map((item) => `- Mismatch: ${item}`)
          : ['- Mismatch: none']),
      ].join('\n')
    : '- No imported env validation snapshot.';
  const envRecheckLines = artifact.envRecheck
    ? [
        `- Title: ${artifact.envRecheck.title}`,
        `- Improved: ${artifact.envRecheck.improved ? 'yes' : 'no'}`,
        `- Detail: ${artifact.envRecheck.detail}`,
        ...artifact.envRecheck.highlights.map((item) => `- Highlight: ${item}`),
      ].join('\n')
    : '- No env recheck result captured.';
  const autoRecoveryLines = artifact.autoRecovery?.active
    ? [
        `- Severity: ${artifact.autoRecovery.severity}`,
        `- Generation Delay: ${artifact.autoRecovery.generationDelay}`,
        `- Local Merge: ${artifact.autoRecovery.localGenerationMergeMs}`,
        `- Adaptive Mode: ${artifact.autoRecovery.localAdaptiveMode}`,
        `- Reason: ${artifact.autoRecovery.reason}`,
      ].join('\n')
    : '- No auto recovery snapshot captured.';
  const continuityRecoveryLines = artifact.continuityRecovery?.active
    ? [
        `- Severity: ${artifact.continuityRecovery.severity}`,
        `- Suggested Delay: ${artifact.continuityRecovery.suggestedDelay}`,
        `- Current Delay: ${artifact.continuityRecovery.currentDelay}`,
        `- Suggested Delay Label: ${artifact.continuityRecovery.suggestedDelayLabel}`,
        `- Current Delay Label: ${artifact.continuityRecovery.currentDelayLabel}`,
        `- Auto Managed: ${artifact.continuityRecovery.autoManaged ? 'yes' : 'no'}`,
        `- Should Offer Apply: ${artifact.continuityRecovery.shouldOfferApply ? 'yes' : 'no'}`,
        `- Observed Window: ${artifact.continuityRecovery.observedWindow}`,
        `- Fallback Count: ${artifact.continuityRecovery.fallbackCount}`,
        `- Edit Count: ${artifact.continuityRecovery.editCount}`,
        `- Detail: ${artifact.continuityRecovery.detail}`,
        `- Rhythm Detail: ${artifact.continuityRecovery.rhythmDetail}`,
        ...(artifact.continuityRecovery.recentOutcomes?.map((item) => `- Recent Outcome: ${item}`) ?? []),
      ].join('\n')
    : '- No continuity recovery snapshot captured.';
  const generationBottleneckLines = artifact.generationBottleneck?.active
    ? [
        `- Severity: ${artifact.generationBottleneck.severity}`,
        `- Dominant Stage: ${artifact.generationBottleneck.dominantStage}`,
        `- Title: ${artifact.generationBottleneck.title}`,
        `- Detail: ${artifact.generationBottleneck.detail}`,
        `- Recommendation: ${artifact.generationBottleneck.recommendation}`,
      ].join('\n')
    : '- No generation bottleneck snapshot captured.';
  const recommendationAdoptionLines = artifact.recommendationAdoption?.active
    ? [
        `- Source: ${artifact.recommendationAdoption.sourceLabel}`,
        `- Stage: ${artifact.recommendationAdoption.dominantStage}`,
        `- Recommendation: ${artifact.recommendationAdoption.recommendationLabel}`,
        `- Adopted At: ${artifact.recommendationAdoption.adoptedAt}`,
        `- Generation Delay: ${artifact.recommendationAdoption.settings.generationDelay}`,
        `- Local Merge: ${artifact.recommendationAdoption.settings.localGenerationMergeMs}`,
        `- Local Adaptive Mode: ${artifact.recommendationAdoption.settings.localAdaptiveMode}`,
      ].join('\n')
    : '- No recommendation adoption captured.';
  const recommendationHistoryLines = isRecommendationAdoptionSnapshotList(artifact.recommendationHistory)
    && artifact.recommendationHistory.length > 0
    ? artifact.recommendationHistory
      .slice(0, 5)
      .map((item) => `- ${item.adoptedAt}: ${item.sourceLabel} · ${item.recommendationLabel} · ${item.settings.generationDelay} / ${item.settings.localGenerationMergeMs}ms / ${item.settings.localAdaptiveMode}`)
      .join('\n')
    : '- No recommendation history captured.';
  const strategySourceLines = artifact.strategySourceSummary
    ? [
        `- Title: ${artifact.strategySourceSummary.title}`,
        `- Detail: ${artifact.strategySourceSummary.detail}`,
        `- Policy: ${artifact.strategySourceSummary.policy}`,
      ].join('\n')
    : '- No strategy source summary captured.';
  const strategyTimelineLines = artifact.strategySourceHistory && artifact.strategySourceHistory.length > 0
    ? artifact.strategySourceHistory
      .slice(0, 5)
      .map((item) => `- ${item.observedAt}: ${item.title} · ${item.policy}`)
      .join('\n')
    : '- No strategy source timeline captured.';
  const capabilityLines = artifact.capabilitySummary
    ? [
        `- Title: ${artifact.capabilitySummary.title}`,
        `- Detail: ${artifact.capabilitySummary.detail}`,
        `- Pipeline: ${artifact.capabilitySummary.pipelineLabel}`,
        ...artifact.capabilitySummary.items.map((item) => `- ${item.label}: ${item.value}`),
        `- Blocker: ${artifact.capabilitySummary.blocker || 'none'}`,
      ].join('\n')
    : '- No capability summary captured.';

  return [
    '# Sonas Runtime Diagnostics',
    '',
    `- Exported At: ${artifact.exportedAt}`,
    `- App Version: ${artifact.appVersion}`,
    `- Current Style: ${artifact.currentStyle}`,
    `- Speech Mode: ${artifact.settings.speechMode}`,
    `- Language: ${artifact.settings.language}`,
    `- Generation Delay: ${artifact.settings.generationDelay}`,
    `- Local Adaptive Mode: ${artifact.settings.localAdaptiveMode}`,
    '',
    '## Readiness',
    '',
    `- Score: ${readiness.score}/100`,
    `- Label: ${readiness.label}`,
    `- Detail: ${readiness.detail}`,
    `- Active Pipeline: ${artifact.activePipeline}`,
    '',
    '## Guided Path',
    '',
    `- Title: ${guidedPath.title}`,
    `- Detail: ${guidedPath.detail}`,
    `- Remaining Steps: ${guidedPath.remainingSteps}`,
    `- Next Step: ${guidedPath.nextStepLabel}`,
    `- Unlocks: ${guidedPath.unlocks}`,
    ...guidedPath.rationale.map((item) => `- Why: ${item}`),
    '',
    '## Providers',
    '',
    providerLines,
    '',
    '## Pending Actions',
    '',
    actionLines,
    '',
    '## Onboarding',
    '',
    onboardingLines,
    '',
    '## Model Paths',
    '',
    profileLines,
    '',
    '## Env Validation',
    '',
    envValidationLines,
    '',
    '## Env Recheck',
    '',
    envRecheckLines,
    '',
    '## Auto Recovery',
    '',
    autoRecoveryLines,
    '',
    '## Continuity Recovery',
    '',
    continuityRecoveryLines,
    '',
    '## Generation Bottleneck',
    '',
    generationBottleneckLines,
    '',
    '## Recommendation Adoption',
    '',
    recommendationAdoptionLines,
    '',
    '## Optimization Journey',
    '',
    recommendationHistoryLines,
    '',
    '## Strategy Source',
    '',
    strategySourceLines,
    '',
    '## Strategy Timeline',
    '',
    strategyTimelineLines,
    '',
    '## Capability Summary',
    '',
    capabilityLines,
    '',
    '## Local ASR',
    '',
    artifact.localAsrDiagnostics ? buildLocalAsrDiagnosticsMarkdown(artifact.localAsrDiagnostics) : '- No local ASR diagnostics captured yet.',
  ].join('\n');
}

function formatLatencyMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }

  return `${(durationMs / 1000).toFixed(1)}s`;
}

function buildChapterExportItem(transcript: Transcript): ChapterExportItem {
  return {
    transcriptId: transcript.id,
    chapterOrder: transcript.starOrder ?? 0,
    chapterTitle: transcript.chapterTitle?.trim() || `章节 ${transcript.starOrder ?? 0}`,
    text: transcript.text,
    timestamp: transcript.timestamp,
    displayTime: formatTranscriptTime(transcript.timestamp),
    source: describeTranscriptSource(transcript),
    stage: describeTranscriptStage(transcript),
    summary: buildChapterSummary(transcript),
    processingMs: transcript.processingMs,
    attempts: transcript.attempts,
    generated: transcript.generatedImageUrl || transcript.generatedPrompt || transcript.generatedMatchedTopic || transcript.generatedAt || transcript.generatedDecision || transcript.generatedTimeline
      ? {
          imageUrl: transcript.generatedImageUrl,
          prompt: transcript.generatedPrompt,
          matchedTopic: transcript.generatedMatchedTopic,
          topicLabel: transcript.generatedMatchedTopic ? describeMatchedTopic(transcript.generatedMatchedTopic) : undefined,
          generatedAt: transcript.generatedAt,
          decision: transcript.generatedDecision,
          decisionLabel: describeGenerationDecision(transcript.generatedDecision) || undefined,
          timeline: transcript.generatedTimeline,
          timelineLabel: describeGenerationTimeline(transcript.generatedTimeline) || undefined,
          timelineDetail: buildGenerationTimelineDetail(transcript.generatedTimeline) || undefined,
        }
      : undefined,
  };
}

function buildTranscriptExportArtifact(
  chapterItems: ChapterExportItem[],
  currentStyle: VisualStyle,
  settings: AppSettings,
  localAsrDiagnostics?: LocalAsrDiagnosticsSnapshot | null
): TranscriptExportArtifact {
  const coverChapter = chapterItems.find(item => item.generated?.imageUrl) ?? chapterItems[0];
  const firstTimestamp = chapterItems[0]?.timestamp ?? Date.now();
  const lastTimestamp = chapterItems[chapterItems.length - 1]?.timestamp ?? firstTimestamp;

  return {
    exportType: 'chapter-storyboard',
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    currentStyle,
    settings,
    localAsrDiagnostics: localAsrDiagnostics ?? null,
    overview: {
      chapterCount: chapterItems.length,
      linkedImageCount: chapterItems.filter(item => item.generated?.imageUrl).length,
      firstTranscriptAt: firstTimestamp,
      lastTranscriptAt: lastTimestamp,
      durationMs: Math.max(0, lastTimestamp - firstTimestamp),
    },
    cover: {
      chapterTitle: coverChapter.chapterTitle,
      summary: coverChapter.summary,
      imageUrl: coverChapter.generated?.imageUrl,
      matchedTopic: coverChapter.generated?.matchedTopic,
      topicLabel: coverChapter.generated?.topicLabel,
    },
    chapterCount: chapterItems.length,
    chapters: chapterItems,
  };
}

function buildStoryboardHtml(artifact: TranscriptExportArtifact): string {
  const coverImage = artifact.cover.imageUrl
    ? `<img class="cover-image" src="${escapeHtml(artifact.cover.imageUrl)}" alt="${escapeHtml(artifact.cover.chapterTitle)}" />`
    : '<div class="cover-image placeholder">Sonas</div>';
  const diagnosticsBlock = artifact.localAsrDiagnostics
    ? `<section class="diagnostics-card">
        <div class="eyebrow">Local ASR Diagnostics</div>
        <div class="diagnostics-grid">
          <div class="overview-item"><span class="overview-label">采集模式</span><span class="overview-value">${escapeHtml(describeLocalCaptureMode(artifact.localAsrDiagnostics.captureMode))}</span></div>
          <div class="overview-item"><span class="overview-label">传输状态</span><span class="overview-value">${escapeHtml(describeLocalTransportState(artifact.localAsrDiagnostics))}</span></div>
          <div class="overview-item"><span class="overview-label">会话时长</span><span class="overview-value">${escapeHtml(formatDurationLabel(artifact.localAsrDiagnostics.sessionDurationMs))}</span></div>
          <div class="overview-item"><span class="overview-label">流式已连</span><span class="overview-value">${escapeHtml(artifact.localAsrDiagnostics.streamConnectedDurationMs !== null ? formatDurationLabel(artifact.localAsrDiagnostics.streamConnectedDurationMs) : '未稳定连上')}</span></div>
          <div class="overview-item"><span class="overview-label">重连次数</span><span class="overview-value">${artifact.localAsrDiagnostics.reconnectCount}</span></div>
          <div class="overview-item"><span class="overview-label">失活次数</span><span class="overview-value">${artifact.localAsrDiagnostics.staleCount}</span></div>
          <div class="overview-item"><span class="overview-label">回退次数</span><span class="overview-value">${artifact.localAsrDiagnostics.fallbackCount}</span></div>
          <div class="overview-item"><span class="overview-label">VAD 阈值</span><span class="overview-value">${escapeHtml(formatRmsLabel(artifact.localAsrDiagnostics.speechThresholdRms))}</span></div>
        </div>
      </section>`
    : '';

  const chapterCards = artifact.chapters.map((chapter) => {
    const imageBlock = chapter.generated?.imageUrl
      ? `<img class="chapter-image" src="${escapeHtml(chapter.generated.imageUrl)}" alt="${escapeHtml(chapter.chapterTitle)}" />`
      : '<div class="chapter-image placeholder">No image</div>';
    const promptBlock = chapter.generated?.prompt
      ? `<div class="meta-row"><span class="meta-label">Prompt</span><span class="meta-value">${escapeHtml(chapter.generated.prompt)}</span></div>`
      : '';
    const topicBlock = chapter.generated?.topicLabel
      ? `<div class="meta-row"><span class="meta-label">主题</span><span class="meta-value">${escapeHtml(chapter.generated.topicLabel)}</span></div>`
      : '';
    const generatedAtBlock = chapter.generated?.generatedAt
      ? `<div class="meta-row"><span class="meta-label">出图时间</span><span class="meta-value">${escapeHtml(formatTranscriptTime(chapter.generated.generatedAt))}</span></div>`
      : '';
    const decisionBlock = chapter.generated?.decisionLabel
      ? `<div class="meta-row"><span class="meta-label">调度策略</span><span class="meta-value">${escapeHtml(chapter.generated.decisionLabel)}</span></div>`
      : '';
    const decisionDetailBlock = chapter.generated?.decision
      ? `<div class="meta-row"><span class="meta-label">策略细节</span><span class="meta-value">${escapeHtml(buildGenerationDecisionDetail(chapter.generated.decision) || '无额外说明')}</span></div>`
      : '';
    const timelineBlock = chapter.generated?.timelineLabel
      ? `<div class="meta-row"><span class="meta-label">链路耗时</span><span class="meta-value">${escapeHtml(chapter.generated.timelineLabel)}</span></div>`
      : '';
    const timelineDetailBlock = chapter.generated?.timelineDetail
      ? `<div class="meta-row"><span class="meta-label">时间线</span><span class="meta-value">${escapeHtml(chapter.generated.timelineDetail)}</span></div>`
      : '';
    const processingBlock = typeof chapter.processingMs === 'number'
      ? `<div class="meta-row"><span class="meta-label">处理耗时</span><span class="meta-value">${escapeHtml(formatDuration(chapter.processingMs))}</span></div>`
      : '';
    const attemptsBlock = typeof chapter.attempts === 'number' && chapter.attempts > 1
      ? `<div class="meta-row"><span class="meta-label">重试次数</span><span class="meta-value">${chapter.attempts}</span></div>`
      : '';

    return `
      <section class="chapter-card">
        <div class="chapter-media">${imageBlock}</div>
        <div class="chapter-content">
          <div class="chapter-kicker">Chapter ${chapter.chapterOrder}</div>
          <h2>${escapeHtml(chapter.chapterTitle)}</h2>
          <p class="chapter-summary">${escapeHtml(chapter.summary)}</p>
          <p class="chapter-text">${escapeHtml(chapter.text)}</p>
          <div class="meta-grid">
            <div class="meta-row"><span class="meta-label">时间</span><span class="meta-value">${escapeHtml(chapter.displayTime)}</span></div>
            <div class="meta-row"><span class="meta-label">来源</span><span class="meta-value">${escapeHtml(chapter.source)}</span></div>
            <div class="meta-row"><span class="meta-label">状态</span><span class="meta-value">${escapeHtml(chapter.stage)}</span></div>
            ${processingBlock}
            ${attemptsBlock}
            ${topicBlock}
            ${generatedAtBlock}
            ${decisionBlock}
            ${decisionDetailBlock}
            ${timelineBlock}
            ${timelineDetailBlock}
            ${promptBlock}
          </div>
        </div>
      </section>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(artifact.cover.chapterTitle)} · Sonas Storyboard</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f4efe6;
      --ink: #1c1a17;
      --muted: #645c52;
      --card: rgba(255,255,255,0.88);
      --line: rgba(28,26,23,0.12);
      --accent: #c55c3b;
      --accent-soft: rgba(197,92,59,0.14);
      --shadow: 0 24px 70px rgba(40, 27, 12, 0.14);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif;
      color: var(--ink);
      background:
        radial-gradient(circle at top, rgba(197,92,59,0.16), transparent 28%),
        linear-gradient(180deg, #fbf8f2 0%, var(--bg) 100%);
    }
    .page {
      max-width: 1120px;
      margin: 0 auto;
      padding: 48px 24px 72px;
    }
    .hero {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(280px, 0.8fr);
      gap: 24px;
      align-items: stretch;
      margin-bottom: 28px;
    }
    .hero-card, .overview-card, .chapter-card {
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 28px;
      box-shadow: var(--shadow);
      backdrop-filter: blur(10px);
    }
    .hero-card {
      padding: 32px;
    }
    .eyebrow {
      font-size: 12px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 18px;
    }
    h1, h2, p { margin: 0; }
    h1 {
      font-size: clamp(32px, 6vw, 54px);
      line-height: 0.98;
      margin-bottom: 16px;
    }
    .lead {
      font-size: 17px;
      line-height: 1.7;
      color: var(--muted);
      margin-bottom: 24px;
    }
    .hero-meta, .overview-grid, .meta-grid {
      display: grid;
      gap: 12px;
    }
    .hero-meta {
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    }
    .pill {
      border-radius: 999px;
      background: var(--accent-soft);
      color: var(--accent);
      padding: 10px 14px;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
    }
    .overview-card {
      overflow: hidden;
    }
    .cover-image, .chapter-image {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .cover-image.placeholder, .chapter-image.placeholder {
      min-height: 240px;
      display: grid;
      place-items: center;
      background: linear-gradient(135deg, #f2d0b9, #eedfc8);
      color: #7b4432;
      font-size: 28px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    .overview-body {
      padding: 20px 22px 24px;
    }
    .overview-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      margin-top: 16px;
    }
    .overview-item, .meta-row {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      justify-content: space-between;
      border-top: 1px solid var(--line);
      padding-top: 12px;
    }
    .overview-item:first-child, .meta-row:first-child {
      border-top: 0;
      padding-top: 0;
    }
    .overview-label, .meta-label {
      color: var(--muted);
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      flex: 0 0 92px;
    }
    .overview-value, .meta-value {
      text-align: right;
      line-height: 1.6;
    }
    .chapter-list {
      display: grid;
      gap: 22px;
      margin-top: 22px;
    }
    .diagnostics-card {
      margin-bottom: 24px;
      padding: 22px 24px;
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 24px;
      box-shadow: var(--shadow);
    }
    .diagnostics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin-top: 12px;
    }
    .chapter-card {
      display: grid;
      grid-template-columns: minmax(240px, 0.72fr) minmax(0, 1fr);
      overflow: hidden;
    }
    .chapter-media {
      min-height: 300px;
      background: #efe5d5;
    }
    .chapter-content {
      padding: 28px;
      display: grid;
      gap: 16px;
    }
    .chapter-kicker {
      color: var(--accent);
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
    }
    .chapter-summary {
      font-size: 18px;
      line-height: 1.7;
      color: var(--ink);
    }
    .chapter-text {
      font-size: 15px;
      line-height: 1.8;
      color: var(--muted);
      white-space: pre-wrap;
    }
    .meta-grid {
      gap: 10px;
    }
    footer {
      margin-top: 28px;
      color: var(--muted);
      font-size: 13px;
      text-align: center;
    }
    @media (max-width: 860px) {
      .hero, .chapter-card {
        grid-template-columns: 1fr;
      }
      .overview-grid {
        grid-template-columns: 1fr;
      }
      .overview-value, .meta-value {
        text-align: left;
      }
      .overview-item, .meta-row {
        flex-direction: column;
      }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <article class="hero-card">
        <div class="eyebrow">Sonas Storyboard</div>
        <h1>${escapeHtml(artifact.cover.chapterTitle)}</h1>
        <p class="lead">${escapeHtml(artifact.cover.summary)}</p>
        <div class="hero-meta">
          <span class="pill">${escapeHtml(`风格 · ${artifact.currentStyle}`)}</span>
          <span class="pill">${escapeHtml(`章节 · ${artifact.overview.chapterCount}`)}</span>
          <span class="pill">${escapeHtml(`画面资产 · ${artifact.overview.linkedImageCount}`)}</span>
          <span class="pill">${escapeHtml(`时长 · ${formatDuration(artifact.overview.durationMs)}`)}</span>
        </div>
      </article>
      <aside class="overview-card">
        ${coverImage}
        <div class="overview-body">
          <div class="eyebrow">Overview</div>
          <div class="overview-grid">
            <div class="overview-item"><span class="overview-label">导出时间</span><span class="overview-value">${escapeHtml(formatTranscriptTime(new Date(artifact.exportedAt).getTime()))}</span></div>
            <div class="overview-item"><span class="overview-label">语言</span><span class="overview-value">${escapeHtml(artifact.settings.language)}</span></div>
            <div class="overview-item"><span class="overview-label">开始</span><span class="overview-value">${escapeHtml(formatTranscriptTime(artifact.overview.firstTranscriptAt))}</span></div>
            <div class="overview-item"><span class="overview-label">结束</span><span class="overview-value">${escapeHtml(formatTranscriptTime(artifact.overview.lastTranscriptAt))}</span></div>
            <div class="overview-item"><span class="overview-label">封面主题</span><span class="overview-value">${escapeHtml(artifact.cover.topicLabel || '未关联')}</span></div>
            <div class="overview-item"><span class="overview-label">版本</span><span class="overview-value">${escapeHtml(artifact.appVersion)}</span></div>
          </div>
        </div>
      </aside>
    </section>
    ${diagnosticsBlock}
    <section class="chapter-list">
      ${chapterCards}
    </section>
    <footer>Generated by Sonas ${escapeHtml(artifact.appVersion)} · 离线故事板导出</footer>
  </main>
</body>
</html>`;
}

function isVisualStyle(value: unknown): value is VisualStyle {
  return VISUAL_STYLES.some(style => style.value === value);
}

function isAppState(value: unknown): value is AppState {
  return value === 'idle' || value === 'listening' || value === 'processing' || value === 'generating';
}

function isTranscript(value: unknown): value is Transcript {
  if (!value || typeof value !== 'object') return false;
  const transcript = value as Partial<Transcript>;
  return typeof transcript.id === 'string'
    && typeof transcript.text === 'string'
    && typeof transcript.timestamp === 'number'
    && typeof transcript.isFinal === 'boolean';
}

function isSessionRecord(value: unknown): value is SessionRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<SessionRecord>;
  return typeof record.id === 'string'
    && typeof record.input === 'string'
    && typeof record.corrected === 'string'
    && typeof record.prompt === 'string'
    && typeof record.imageUrl === 'string'
    && typeof record.timestamp === 'number'
    && typeof record.matchedTopic === 'string'
    && isVisualStyle(record.style);
}

function isGenerationDecisionSnapshot(value: unknown): value is GenerationDecisionSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<GenerationDecisionSnapshot>;
  return (candidate.requestedDelay === 'realtime' || candidate.requestedDelay === 'balanced' || candidate.requestedDelay === 'quality')
    && (candidate.effectiveDelay === 'realtime' || candidate.effectiveDelay === 'balanced' || candidate.effectiveDelay === 'quality')
    && typeof candidate.queueDepthAtEnqueue === 'number'
    && typeof candidate.previousImageAvailable === 'boolean'
    && typeof candidate.autoRecoveryActive === 'boolean'
    && (candidate.autoRecoverySeverity === undefined || candidate.autoRecoverySeverity === 'watch' || candidate.autoRecoverySeverity === 'recover')
    && typeof candidate.continuityRecoveryActive === 'boolean'
    && (candidate.continuityRecoverySeverity === undefined || candidate.continuityRecoverySeverity === 'watch' || candidate.continuityRecoverySeverity === 'recover')
    && (candidate.continuityFallbackCount === undefined || typeof candidate.continuityFallbackCount === 'number')
    && (candidate.continuitySuggestedDelay === undefined
      || candidate.continuitySuggestedDelay === 'realtime'
      || candidate.continuitySuggestedDelay === 'balanced'
      || candidate.continuitySuggestedDelay === 'quality');
}

function sanitizeSessionRecord(record: SessionRecord): SessionRecord {
  return {
    ...record,
    generationDecision: isGenerationDecisionSnapshot(record.generationDecision)
      ? record.generationDecision
      : undefined,
  };
}

function buildGenerationTimelineSeed(
  sourceTranscriptId: string | undefined,
  transcripts: Transcript[]
): GenerationTimelineSeed {
  if (!sourceTranscriptId) {
    return {
      sourceKind: 'manual',
      sourceSegmentCount: 1,
    };
  }

  const sourceTranscript = transcripts.find((item) => item.id === sourceTranscriptId);
  if (!sourceTranscript) {
    return {
      sourceKind: 'single',
      sourceSegmentCount: 1,
    };
  }

  const originIds = sourceTranscript.originTranscriptIds?.filter(Boolean) ?? [];
  if (sourceTranscript.origin === 'aggregation-draft' && originIds.length > 0) {
    const originTimestamps = transcripts
      .filter((item) => originIds.includes(item.id))
      .map((item) => item.timestamp)
      .filter((timestamp) => typeof timestamp === 'number');
    const sourceCapturedAt = originTimestamps.length > 0
      ? Math.min(...originTimestamps)
      : sourceTranscript.timestamp;

    return {
      sourceKind: 'aggregated',
      sourceSegmentCount: originIds.length,
      sourceCapturedAt,
    };
  }

  return {
    sourceKind: sourceTranscript.source === 'manual' ? 'manual' : 'single',
    sourceSegmentCount: 1,
    sourceCapturedAt: sourceTranscript.timestamp,
  };
}

function isLocalAsrDiagnosticsSnapshot(value: unknown): value is LocalAsrDiagnosticsSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<LocalAsrDiagnosticsSnapshot>;
  return typeof candidate.capturedAt === 'string'
    && typeof candidate.sessionDurationMs === 'number'
    && (candidate.streamConnectedDurationMs === null || typeof candidate.streamConnectedDurationMs === 'number')
    && typeof candidate.reconnectCount === 'number'
    && typeof candidate.staleCount === 'number'
    && typeof candidate.fallbackCount === 'number'
    && (candidate.captureMode === 'audio-worklet' || candidate.captureMode === 'script-processor')
    && (candidate.transportMode === 'session-stream' || candidate.transportMode === 'http-queue')
    && (candidate.transportState === 'streaming-connecting'
      || candidate.transportState === 'streaming-ready'
      || candidate.transportState === 'streaming-stale'
      || candidate.transportState === 'queue-fallback')
    && (candidate.adaptiveProfile === 'responsive' || candidate.adaptiveProfile === 'balanced' || candidate.adaptiveProfile === 'steady')
    && (candidate.adaptiveMode === 'auto'
      || candidate.adaptiveMode === 'responsive'
      || candidate.adaptiveMode === 'balanced'
      || candidate.adaptiveMode === 'steady')
    && candidate.vadMode === 'adaptive-rms'
    && typeof candidate.noiseFloorRms === 'number'
    && typeof candidate.speechThresholdRms === 'number';
}

function isContinuityRecoverySnapshot(value: unknown): value is ContinuityRecoverySnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ContinuityRecoverySnapshot>;
  return typeof candidate.active === 'boolean'
    && (candidate.severity === undefined || candidate.severity === 'watch' || candidate.severity === 'recover')
    && (candidate.title === undefined || typeof candidate.title === 'string')
    && (candidate.detail === undefined || typeof candidate.detail === 'string')
    && (candidate.rhythmDetail === undefined || typeof candidate.rhythmDetail === 'string')
    && (candidate.suggestedDelay === undefined
      || candidate.suggestedDelay === 'realtime'
      || candidate.suggestedDelay === 'balanced'
      || candidate.suggestedDelay === 'quality')
    && (candidate.currentDelay === undefined
      || candidate.currentDelay === 'realtime'
      || candidate.currentDelay === 'balanced'
      || candidate.currentDelay === 'quality')
    && (candidate.suggestedDelayLabel === undefined || typeof candidate.suggestedDelayLabel === 'string')
    && (candidate.currentDelayLabel === undefined || typeof candidate.currentDelayLabel === 'string')
    && (candidate.shouldOfferApply === undefined || typeof candidate.shouldOfferApply === 'boolean')
    && (candidate.autoManaged === undefined || typeof candidate.autoManaged === 'boolean')
    && (candidate.fallbackCount === undefined || typeof candidate.fallbackCount === 'number')
    && (candidate.editCount === undefined || typeof candidate.editCount === 'number')
    && (candidate.observedWindow === undefined || typeof candidate.observedWindow === 'number')
    && (candidate.recentOutcomes === undefined
      || (Array.isArray(candidate.recentOutcomes) && candidate.recentOutcomes.every((item) => typeof item === 'string')));
}

function isGenerationBottleneckSnapshot(value: unknown): value is GenerationBottleneckSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<GenerationBottleneckSnapshot>;
  return typeof candidate.active === 'boolean'
    && (candidate.severity === 'healthy' || candidate.severity === 'watch' || candidate.severity === 'pressure')
    && (candidate.dominantStage === 'aggregation'
      || candidate.dominantStage === 'queue'
      || candidate.dominantStage === 'generation'
      || candidate.dominantStage === 'healthy')
    && typeof candidate.title === 'string'
    && typeof candidate.detail === 'string'
    && typeof candidate.recommendation === 'string';
}

function isRuntimeDiagnosticsExportArtifact(value: unknown): value is RuntimeDiagnosticsExportArtifact {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<RuntimeDiagnosticsExportArtifact>;
  const runtime = candidate.runtimeDiagnostics;
  const guided = runtime?.guidedPath;
  const readiness = runtime?.readiness;

  return candidate.exportType === 'runtime-diagnostics'
    && typeof candidate.exportedAt === 'string'
    && typeof candidate.appVersion === 'string'
    && typeof candidate.activePipeline === 'string'
    && typeof candidate.markdownReport === 'string'
    && !!runtime
    && typeof readiness?.label === 'string'
    && typeof readiness?.score === 'number'
    && typeof guided?.title === 'string'
    && typeof guided?.remainingSteps === 'number'
    && (candidate.recommendationAdoption === undefined
      || candidate.recommendationAdoption === null
      || isRecommendationAdoptionSnapshot(candidate.recommendationAdoption))
    && (candidate.recommendationHistory === undefined
      || candidate.recommendationHistory === null
      || isRecommendationAdoptionSnapshotList(candidate.recommendationHistory))
    && (candidate.capabilitySummary === undefined
      || candidate.capabilitySummary === null
      || isRuntimeCapabilitySummary(candidate.capabilitySummary))
    && (candidate.strategySourceSummary === undefined
      || candidate.strategySourceSummary === null
      || isStrategySourceSummary(candidate.strategySourceSummary))
    && (candidate.strategySourceHistory === undefined
      || candidate.strategySourceHistory === null
      || (Array.isArray(candidate.strategySourceHistory) && candidate.strategySourceHistory.every(isStrategySourceHistoryEntry)));
}

function isProductHealthReportArtifact(value: unknown): value is ProductHealthReportArtifact {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<ProductHealthReportArtifact>;
  return candidate.exportType === 'product-health-report'
    && typeof candidate.exportedAt === 'string'
    && typeof candidate.appVersion === 'string'
    && typeof candidate.activePipeline === 'string'
    && typeof candidate.markdownReport === 'string'
    && typeof candidate.readiness?.label === 'string'
    && typeof candidate.readiness?.score === 'number'
    && typeof candidate.guidedPath?.title === 'string'
    && typeof candidate.workflow?.title === 'string'
    && (candidate.recommendationAdoption === undefined
      || candidate.recommendationAdoption === null
      || isRecommendationAdoptionSnapshot(candidate.recommendationAdoption))
    && (candidate.recommendationHistory === undefined
      || candidate.recommendationHistory === null
      || isRecommendationAdoptionSnapshotList(candidate.recommendationHistory))
    && (candidate.capabilitySummary === undefined
      || candidate.capabilitySummary === null
      || isRuntimeCapabilitySummary(candidate.capabilitySummary))
    && (candidate.strategySourceSummary === undefined
      || candidate.strategySourceSummary === null
      || isStrategySourceSummary(candidate.strategySourceSummary))
    && (candidate.strategySourceHistory === undefined
      || candidate.strategySourceHistory === null
      || (Array.isArray(candidate.strategySourceHistory) && candidate.strategySourceHistory.every(isStrategySourceHistoryEntry)));
}

function isRecommendationAdoptionSnapshot(value: unknown): value is RecommendationAdoptionSnapshot {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<RecommendationAdoptionSnapshot>;
  return typeof candidate.active === 'boolean'
    && typeof candidate.sourceLabel === 'string'
    && (candidate.dominantStage === 'aggregation'
      || candidate.dominantStage === 'queue'
      || candidate.dominantStage === 'generation'
      || candidate.dominantStage === 'healthy')
    && typeof candidate.recommendationLabel === 'string'
    && typeof candidate.adoptedAt === 'string'
    && (candidate.settings?.generationDelay === 'realtime'
      || candidate.settings?.generationDelay === 'balanced'
      || candidate.settings?.generationDelay === 'quality')
    && (candidate.settings?.localGenerationMergeMs === 900
      || candidate.settings?.localGenerationMergeMs === 1400
      || candidate.settings?.localGenerationMergeMs === 2200)
    && (candidate.settings?.localAdaptiveMode === 'auto'
      || candidate.settings?.localAdaptiveMode === 'responsive'
      || candidate.settings?.localAdaptiveMode === 'balanced'
      || candidate.settings?.localAdaptiveMode === 'steady');
}

function isRecommendationAdoptionSnapshotList(value: unknown): value is RecommendationAdoptionSnapshot[] {
  return Array.isArray(value) && value.every((item) => isRecommendationAdoptionSnapshot(item));
}

function buildRecommendationJourneySummary(
  history: RecommendationAdoptionSnapshot[],
  bottleneck: GenerationBottleneckSnapshot | null
): RecommendationJourneySummary | null {
  if (history.length === 0) {
    return null;
  }

  const latest = history[0];
  const title = bottleneck?.active
    ? `最近已采纳 ${history.length} 次调优建议，当前仍在关注${bottleneck.title}`
    : `最近已采纳 ${history.length} 次调优建议`;
  const detail = bottleneck?.active
    ? `${latest.sourceLabel} 最近一次把链路切到“${latest.recommendationLabel}”，当前仍可继续观察 ${bottleneck.dominantStage === 'healthy' ? '整体链路' : bottleneck.dominantStage === 'queue' ? '队列' : bottleneck.dominantStage === 'aggregation' ? '成句聚合' : '图像生成'} 是否继续改善。`
    : `${latest.sourceLabel} 最近一次把链路切到“${latest.recommendationLabel}”，当前没有新的明显单点瓶颈。`;

  return {
    active: true,
    title,
    detail,
    latest,
    items: history.slice(0, 5),
  };
}

function sanitizeSettings(value: unknown): AppSettings {
  const defaults = getDefaultSettings();
  if (!value || typeof value !== 'object') return defaults;

  const candidate = value as Partial<AppSettings>;
  return {
    language: typeof candidate.language === 'string' ? candidate.language : defaults.language,
    showTranscription: typeof candidate.showTranscription === 'boolean' ? candidate.showTranscription : defaults.showTranscription,
    sensitivity: candidate.sensitivity === 'low' || candidate.sensitivity === 'medium' || candidate.sensitivity === 'high'
      ? candidate.sensitivity
      : defaults.sensitivity,
    generationDelay: candidate.generationDelay === 'realtime' || candidate.generationDelay === 'balanced' || candidate.generationDelay === 'quality'
      ? candidate.generationDelay
      : defaults.generationDelay,
    imageDuration: typeof candidate.imageDuration === 'number' ? candidate.imageDuration : defaults.imageDuration,
    speechMode: candidate.speechMode === 'browser' || candidate.speechMode === 'local' ? candidate.speechMode : defaults.speechMode,
    localSpeechSilenceMs: candidate.localSpeechSilenceMs === 600 || candidate.localSpeechSilenceMs === 900 || candidate.localSpeechSilenceMs === 1200
      ? candidate.localSpeechSilenceMs
      : defaults.localSpeechSilenceMs,
    localGenerationMergeMs: candidate.localGenerationMergeMs === 900 || candidate.localGenerationMergeMs === 1400 || candidate.localGenerationMergeMs === 2200
      ? candidate.localGenerationMergeMs
      : defaults.localGenerationMergeMs,
    localAdaptiveMode: candidate.localAdaptiveMode === 'auto' || candidate.localAdaptiveMode === 'responsive' || candidate.localAdaptiveMode === 'balanced' || candidate.localAdaptiveMode === 'steady'
      ? candidate.localAdaptiveMode
      : defaults.localAdaptiveMode,
    terminologyGlossary: typeof candidate.terminologyGlossary === 'string' && candidate.terminologyGlossary.trim().length > 0
      ? candidate.terminologyGlossary
      : defaults.terminologyGlossary,
  };
}

function sanitizeCurrentImage(value: unknown): MatchedImage | null {
  if (!value || typeof value !== 'object') return null;
  const image = value as Partial<MatchedImage>;
  if (
    typeof image.id !== 'string'
    || typeof image.url !== 'string'
    || typeof image.prompt !== 'string'
    || typeof image.timestamp !== 'number'
    || typeof image.matchedTopic !== 'string'
    || !isVisualStyle(image.style)
  ) {
    return null;
  }

  return {
    id: image.id,
    url: image.url,
    prompt: image.prompt,
    style: image.style,
    timestamp: image.timestamp,
    matchedTopic: image.matchedTopic,
  };
}

function App() {
  const [appState, setAppState] = useState<AppState>('idle');
  const [currentStyle, setCurrentStyle] = useState<VisualStyle>('illustration');
  const [transcripts, setTranscripts] = useState<Transcript[]>([]);
  const [currentImage, setCurrentImage] = useState<MatchedImage | null>(null);
  const [previousImage, setPreviousImage] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isImageLoading, setIsImageLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [manualPrompt, setManualPrompt] = useState('');
  const [settings, setSettings] = useState<AppSettings>(getDefaultSettings);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [debugInfo, setDebugInfo] = useState<DebugInfo | null>(null);
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState<RuntimeDiagnostics | null>(null);
  const [copiedRuntimeCommandId, setCopiedRuntimeCommandId] = useState<string | null>(null);
  const [downloadedRuntimeCommandId, setDownloadedRuntimeCommandId] = useState<string | null>(null);
  const [copiedFrameAssetId, setCopiedFrameAssetId] = useState<string | null>(null);
  const [copiedFrameChecklistId, setCopiedFrameChecklistId] = useState<string | null>(null);
  const [copiedFramePreflightId, setCopiedFramePreflightId] = useState<string | null>(null);
  const [downloadedFrameAssetId, setDownloadedFrameAssetId] = useState<string | null>(null);
  const [exportedFrameAssetId, setExportedFrameAssetId] = useState<string | null>(null);
  const [exportedFrameBundleId, setExportedFrameBundleId] = useState<string | null>(null);
  const [importedEnvValidation, setImportedEnvValidation] = useState<RuntimeEnvValidationReport | null>(null);
  const [envRecheckResult, setEnvRecheckResult] = useState<EnvRecheckResult | null>(null);
  const [isEnvRechecking, setIsEnvRechecking] = useState(false);
  const [mainlineRecoveryFollowup, setMainlineRecoveryFollowup] = useState<MainlineRecoveryFollowup | null>(null);
  const [autoRecoveryPlan, setAutoRecoveryPlan] = useState<AutoRecoveryPlan | null>(null);
  const [currentProviderLabel, setCurrentProviderLabel] = useState('等待第一次生成');
  const [hadSavedSettingsOnLoad] = useState(() => hasSavedSettings());
  const [hasAppliedInitialRuntimePreset, setHasAppliedInitialRuntimePreset] = useState(false);
  const [showExtendedRuntimePanel, setShowExtendedRuntimePanel] = useState(false);
  const [showStarterKitDetails, setShowStarterKitDetails] = useState(false);
  const [showModelStackDetails, setShowModelStackDetails] = useState(false);
  const [sessionHistory, setSessionHistory] = useState<SessionRecord[]>([]);
  const [localAsrClock, setLocalAsrClock] = useState(() => Date.now());
  const [importedLocalAsrDiagnostics, setImportedLocalAsrDiagnostics] = useState<LocalAsrDiagnosticsSnapshot | null>(null);
  const [importedRuntimeDiagnostics, setImportedRuntimeDiagnostics] = useState<RuntimeDiagnosticsExportArtifact | null>(null);
  const [importedHealthReport, setImportedHealthReport] = useState<ProductHealthReportArtifact | null>(null);
  const [importedContinuityRecovery, setImportedContinuityRecovery] = useState<ContinuityRecoverySnapshot | null>(null);
  const [importedGenerationBottleneck, setImportedGenerationBottleneck] = useState<GenerationBottleneckSnapshot | null>(null);
  const [recommendationAdoption, setRecommendationAdoption] = useState<RecommendationAdoptionSnapshot | null>(null);
  const [recommendationHistory, setRecommendationHistory] = useState<RecommendationAdoptionSnapshot[]>([]);
  const [importedRecommendationHistory, setImportedRecommendationHistory] = useState<RecommendationAdoptionSnapshot[]>([]);
  const [rehearsalProfileMemory, setRehearsalProfileMemory] = useState<RehearsalProfileMemory | null>(() => readRehearsalProfileMemory());
  const [strategySourceHistory, setStrategySourceHistory] = useState<StrategySourceHistoryEntry[]>(() => readStrategySourceHistory());
  const [lastLocalAsrDiagnostics, setLastLocalAsrDiagnostics] = useState<LocalAsrDiagnosticsSnapshot | null>(null);
  const [queuedGenerationCount, setQueuedGenerationCount] = useState(0);
  const [localAsrStatus, setLocalAsrStatus] = useState<LocalAsrStatus>({
    isListening: false,
    isUploading: false,
    pendingCount: 0,
    queuedCount: 0,
    inFlightCount: 0,
    captureMode: 'script-processor',
    sessionStartedAt: null,
    streamReadyAt: null,
    reconnectCount: 0,
    staleCount: 0,
    fallbackCount: 0,
    lowLatencyActive: false,
    lastFlushReason: null,
    carryOverActive: false,
    adaptiveProfile: 'balanced',
    adaptiveMode: 'auto',
    vadMode: 'adaptive-rms',
    noiseFloorRms: 0.004,
    speechThresholdRms: 0.02,
    transportMode: 'http-queue',
    transportState: 'queue-fallback',
    backendQueueCount: 0,
  });
  const [localAggregationStatus, setLocalAggregationStatus] = useState<LocalAggregationStatus>({
    isWaiting: false,
    pendingCount: 0,
    draftText: '',
  });
  const [manualPromptOrigin, setManualPromptOrigin] = useState<'aggregation-draft' | null>(null);
  const [manualPromptOriginTranscriptIds, setManualPromptOriginTranscriptIds] = useState<string[]>([]);
  const [provenanceFocus, setProvenanceFocus] = useState<ProvenanceFocusState | null>(null);
  const [replayState, setReplayState] = useState<ReplayState>({
    active: false,
    paused: false,
    index: 0,
    total: 0,
  });
  const transcriptRef = useRef<HTMLDivElement>(null);
  const transcriptItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const importInputRef = useRef<HTMLInputElement>(null);
  const envImportInputRef = useRef<HTMLInputElement>(null);
  const manualPromptRef = useRef<HTMLTextAreaElement>(null);
  const runtimePanelRef = useRef<HTMLDivElement>(null);
  const settingsSectionRef = useRef<HTMLDivElement>(null);
  const replayTimerRef = useRef<number | null>(null);
  const replayQueueRef = useRef<SessionRecord[]>([]);
  const generationQueueRef = useRef<GenerationRequest[]>([]);
  const generationBusyRef = useRef(false);
  const currentGenerationSignatureRef = useRef<string | null>(null);
  const lastGeneratedSignatureRef = useRef<string | null>(null);
  const lastGeneratedAtRef = useRef(0);
  const currentImageRef = useRef<MatchedImage | null>(null);
  const currentStyleRef = useRef<VisualStyle>('illustration');
  const settingsRef = useRef<AppSettings>(getDefaultSettings());
  const effectiveGenerationDelayRef = useRef<AppSettings['generationDelay']>(getDefaultSettings().generationDelay);
  const effectiveLocalMergeMsRef = useRef<AppSettings['localGenerationMergeMs']>(getDefaultSettings().localGenerationMergeMs);
  const stopReplayRef = useRef<(nextNotice?: string) => void>(() => {});
  const appStateRef = useRef<AppState>('idle');
  const localGenerationBufferRef = useRef<Transcript[]>([]);
  const localGenerationTimerRef = useRef<number | null>(null);
  const transcriptHighlightTimerRef = useRef<number | null>(null);
  const previousLocalAsrStatusRef = useRef<LocalAsrStatus | null>(null);
  const lastStrategySourceSignatureRef = useRef<string>('');
  const [highlightedTranscriptIds, setHighlightedTranscriptIds] = useState<string[]>([]);
  const liveLocalLatencySummary = buildLocalLatencySummary(transcripts);

  const refreshRuntimeDiagnostics = useCallback(async () => {
    const browserSpeechSupported = speechRecognitionService.isSupported();
    const diagnostics = await collectRuntimeDiagnostics(browserSpeechSupported);
    setRuntimeDiagnostics(diagnostics);
    return diagnostics;
  }, []);

  const recheckRuntimeAfterEnvUpdate = useCallback(async () => {
    if (!runtimeDiagnostics) {
      return;
    }

    setIsEnvRechecking(true);
    setMainlineRecoveryFollowup(null);
    try {
      const nextDiagnostics = await refreshRuntimeDiagnostics();
      const result = buildEnvRecheckResult(runtimeDiagnostics, nextDiagnostics);
      setEnvRecheckResult(result);
      setNoticeMessage(result.improved ? '复验完成，检测到运行状态改善' : '复验完成，当前状态仍需继续排查');
      window.setTimeout(() => setNoticeMessage(null), 2600);
    } catch {
      setErrorMessage('复验失败，请稍后重试');
      window.setTimeout(() => setErrorMessage(null), 2400);
    } finally {
      setIsEnvRechecking(false);
    }
  }, [refreshRuntimeDiagnostics, runtimeDiagnostics]);

  useEffect(() => {
    const apiKey = import.meta.env.VITE_OPENAI_API_KEY as string | undefined;
    if (apiKey && apiKey.trim().length > 0) {
      imageGenerationService.setApiKey(apiKey);
      speechCorrectionService.setApiKey(apiKey);
    }

    setSettings(readSettings());
    setSessionHistory(readSessionHistory());
    void refreshRuntimeDiagnostics();
  }, [refreshRuntimeDiagnostics]);

  useEffect(() => {
    if (!runtimeDiagnostics || runtimeDiagnostics.readiness.tone === 'ready') {
      return;
    }

    const timer = window.setInterval(() => {
      void refreshRuntimeDiagnostics();
    }, 12000);

    return () => {
      window.clearInterval(timer);
    };
  }, [refreshRuntimeDiagnostics, runtimeDiagnostics]);

  useEffect(() => {
    if (!runtimeDiagnostics || hadSavedSettingsOnLoad || hasAppliedInitialRuntimePreset) {
      return;
    }

    if (appStateRef.current !== 'idle' || transcripts.length > 0 || importedRuntimeDiagnostics || importedEnvValidation) {
      return;
    }

    const preset = deriveInitialRuntimePreset(runtimeDiagnostics, rehearsalProfileMemory);
    if (!preset) {
      setHasAppliedInitialRuntimePreset(true);
      return;
    }

    if (!isUsingInitialSmartPresetDefaults(settingsRef.current)) {
      setHasAppliedInitialRuntimePreset(true);
      return;
    }

    setSettings((prev) => ({
      ...prev,
      ...preset,
    }));
    setHasAppliedInitialRuntimePreset(true);
    const presetSource = canPreferRehearsalProfile(runtimeDiagnostics, rehearsalProfileMemory) ? '最近稳定组合' : '当前机器状态';
    setNoticeMessage(`已按${presetSource}预设${preset.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} + ${preset.generationDelay === 'realtime' ? '实时出图' : preset.generationDelay === 'balanced' ? '平衡出图' : '质量优先'}策略`);
    window.setTimeout(() => setNoticeMessage(null), 2400);
  }, [hadSavedSettingsOnLoad, hasAppliedInitialRuntimePreset, importedEnvValidation, importedRuntimeDiagnostics, rehearsalProfileMemory, runtimeDiagnostics, transcripts.length]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [transcripts]);

  useEffect(() => {
    currentImageRef.current = currentImage;
  }, [currentImage]);

  useEffect(() => {
    currentStyleRef.current = currentStyle;
  }, [currentStyle]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    effectiveGenerationDelayRef.current = autoRecoveryPlan?.generationDelay ?? settings.generationDelay;
    effectiveLocalMergeMsRef.current = autoRecoveryPlan?.localGenerationMergeMs ?? settings.localGenerationMergeMs;
  }, [autoRecoveryPlan, settings.generationDelay, settings.localGenerationMergeMs]);

  useEffect(() => {
    if (!localAsrStatus.isListening) {
      return;
    }

    const timer = window.setInterval(() => {
      setLocalAsrClock(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [localAsrStatus.isListening]);

  useEffect(() => {
    const previousStatus = previousLocalAsrStatusRef.current;
    if (previousStatus?.sessionStartedAt && !localAsrStatus.sessionStartedAt) {
      setLastLocalAsrDiagnostics(buildLocalAsrDiagnosticsSnapshot(previousStatus, Date.now()));
    }

    previousLocalAsrStatusRef.current = localAsrStatus;
  }, [localAsrStatus]);

  useEffect(() => {
    appStateRef.current = appState;
  }, [appState]);

  useEffect(() => {
    localSpeechRecognitionService.setStatusCallback(setLocalAsrStatus);
    return () => {
      localSpeechRecognitionService.setStatusCallback(null);
    };
  }, []);

  useEffect(() => {
    if (settings.speechMode !== 'local' || appState !== 'listening') {
      if (autoRecoveryPlan) {
        setAutoRecoveryPlan(null);
      }
      return;
    }

    const nextPlan = deriveAutoRecoveryPlan(localAsrStatus, queuedGenerationCount, liveLocalLatencySummary);
    const currentSignature = autoRecoveryPlan
      ? `${autoRecoveryPlan.generationDelay}|${autoRecoveryPlan.localGenerationMergeMs}|${autoRecoveryPlan.localAdaptiveMode}|${autoRecoveryPlan.severity}`
      : '';
    const nextSignature = nextPlan
      ? `${nextPlan.generationDelay}|${nextPlan.localGenerationMergeMs}|${nextPlan.localAdaptiveMode}|${nextPlan.severity}`
      : '';

    if (currentSignature === nextSignature) {
      return;
    }

    setAutoRecoveryPlan(nextPlan);
    if (nextPlan) {
      setNoticeMessage(nextPlan.severity === 'recover' ? '本地链路承压，已临时切到稳态恢复策略' : '检测到轻微积压，已临时切到平衡恢复策略');
      window.setTimeout(() => setNoticeMessage(null), 2400);
    }
  }, [appState, autoRecoveryPlan, liveLocalLatencySummary, localAsrStatus, queuedGenerationCount, settings.speechMode]);

  useEffect(() => {
    if (settings.speechMode !== 'local' || appState !== 'listening') {
      return;
    }

    localSpeechRecognitionService.setSegmentationOptions({
      sensitivity: settings.sensitivity,
      silenceMs: settings.localSpeechSilenceMs,
      adaptiveMode: autoRecoveryPlan?.localAdaptiveMode ?? settings.localAdaptiveMode,
    });
  }, [appState, autoRecoveryPlan, settings.localAdaptiveMode, settings.localSpeechSilenceMs, settings.sensitivity, settings.speechMode]);

  useEffect(() => () => {
    if (localGenerationTimerRef.current) {
      window.clearTimeout(localGenerationTimerRef.current);
    }
    if (transcriptHighlightTimerRef.current) {
      window.clearTimeout(transcriptHighlightTimerRef.current);
    }
    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
    }
  }, []);

  const persistSession = useCallback((record: SessionRecord) => {
    setSessionHistory(prev => {
      const next = [record, ...prev].slice(0, 12);
      saveSessionHistory(next);
      return next;
    });
  }, []);

  const rememberRehearsalProfile = useCallback((providerLabel: string) => {
    const nextProfile: RehearsalProfileMemory = {
      speechMode: settingsRef.current.speechMode,
      generationDelay: settingsRef.current.generationDelay,
      localGenerationMergeMs: settingsRef.current.localGenerationMergeMs,
      localAdaptiveMode: settingsRef.current.localAdaptiveMode,
      providerLabel,
      successCount: 1,
      failureCount: 0,
      updatedAt: new Date().toISOString(),
      lastFailureAt: null,
    };

    setRehearsalProfileMemory((prev) => {
      const merged = prev && isSameRehearsalProfile(prev, nextProfile)
        ? {
            ...prev,
            providerLabel,
            successCount: prev.successCount + 1,
            failureCount: Math.max(0, prev.failureCount - 1),
            updatedAt: nextProfile.updatedAt,
            lastFailureAt: null,
          }
        : nextProfile;
      saveRehearsalProfileMemory(merged);
      return merged;
    });
  }, []);

  const markRehearsalProfileFailure = useCallback((reason: string) => {
    const attemptedProfile = {
      speechMode: settingsRef.current.speechMode,
      generationDelay: settingsRef.current.generationDelay,
      localGenerationMergeMs: settingsRef.current.localGenerationMergeMs,
      localAdaptiveMode: settingsRef.current.localAdaptiveMode,
    };

    setRehearsalProfileMemory((prev) => {
      if (!prev || !isSameRehearsalProfile(prev, attemptedProfile)) {
        return prev;
      }

      const next = {
        ...prev,
        failureCount: prev.failureCount + 1,
        lastFailureAt: new Date().toISOString(),
      };
      saveRehearsalProfileMemory(next);
      return next;
    });

    if (rehearsalProfileMemory && isSameRehearsalProfile(rehearsalProfileMemory, attemptedProfile)) {
      setNoticeMessage(`最近稳定组合可信度下降：${reason}`);
      window.setTimeout(() => setNoticeMessage(null), 2600);
    }
  }, [rehearsalProfileMemory]);

  const applyRehearsalProfileMemory = useCallback(() => {
    if (!rehearsalProfileMemory) {
      return;
    }

    setSettings((prev) => ({
      ...prev,
      speechMode: rehearsalProfileMemory.speechMode,
      generationDelay: rehearsalProfileMemory.generationDelay,
      localGenerationMergeMs: rehearsalProfileMemory.localGenerationMergeMs,
      localAdaptiveMode: rehearsalProfileMemory.localAdaptiveMode,
    }));
    setHasAppliedInitialRuntimePreset(true);
    setNoticeMessage(`已沿用最近稳定组合：${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${rehearsalProfileMemory.generationDelay === 'realtime' ? '实时出图' : rehearsalProfileMemory.generationDelay === 'balanced' ? '平衡出图' : '质量优先'} · 成句 ${rehearsalProfileMemory.localGenerationMergeMs}ms`);
    window.setTimeout(() => setNoticeMessage(null), 2600);
  }, [rehearsalProfileMemory]);

  const attachGenerationResultToTranscript = useCallback((
    transcriptId: string | undefined,
    payload: {
      imageUrl: string;
      prompt: string;
      matchedTopic: string;
      generatedAt: number;
      decision: GenerationDecisionSnapshot;
      timeline: GenerationTimelineSnapshot;
    }
  ) => {
    if (!transcriptId) {
      return;
    }

    setTranscripts(prev => prev.map(item => (
      item.id === transcriptId
        ? {
            ...item,
            generatedImageUrl: payload.imageUrl,
            generatedPrompt: payload.prompt,
            generatedMatchedTopic: payload.matchedTopic,
            generatedAt: payload.generatedAt,
            generatedDecision: payload.decision,
            generatedTimeline: payload.timeline,
          }
        : item
    )));
  }, []);

  const executeGenerationPipeline = useCallback(async (request: GenerationRequest) => {
    const { rawText, resumeState } = request;
    const generationStartedAt = Date.now();
    setAppState('processing');
    setErrorMessage(null);

    try {
      currentGenerationSignatureRef.current = request.signature;
      const activeStyle = request.style;
      const previousImageUrl = currentImageRef.current?.url || null;
      const glossaryApplied = applyGlossary(rawText, request.terminologyGlossary);
      const asrHotwords = buildAsrHotwords(request.terminologyGlossary);
      const correction = await speechCorrectionService.correct(rawText, request.language, {
        normalizedText: glossaryApplied.text,
        glossaryReplacements: glossaryApplied.replacements,
      });
      const textForAnalysis = correction.corrected;
      const analysis = await semanticService.analyze({
        id: `analysis-${Date.now()}`,
        text: textForAnalysis,
        timestamp: Date.now(),
        isFinal: true,
      }, correction.semanticHints);

      const prompt = semanticService.buildImagePrompt(
        analysis,
        activeStyle,
        textForAnalysis,
        correction.sceneDescription || undefined
      );

      setDebugInfo({
        transcript: rawText,
        normalized: glossaryApplied.text,
        corrected: textForAnalysis,
        sceneDescription: correction.sceneDescription,
        wasModified: correction.wasModified,
        prompt,
        languageProvider: correction.provider || 'rules',
        asrHotwords,
        glossaryReplacements: correction.glossaryReplacements || [],
        keywords: analysis.keywords,
        topics: analysis.topics,
        emotions: analysis.emotions,
        matchedTopic: 'matching...',
      });

      setIsGenerating(true);
      setAppState('generating');

      const newImage = await imageGenerationService.generateImage(prompt, activeStyle, analysis.keywords, {
        topics: analysis.topics,
        previousImageUrl,
        preferEdit: true,
        mode: request.generationDelay,
        sceneDescription: correction.sceneDescription || undefined,
      }) as MatchedImage;
      const generatedAt = Date.now();
      const timelineSnapshot = buildGenerationTimelineSnapshot(
        request.timelineSeed,
        request.enqueuedAt,
        generationStartedAt,
        generatedAt
      );

      setDebugInfo(prev => prev ? { ...prev, matchedTopic: newImage.matchedTopic } : null);
      setCurrentProviderLabel(describeMatchedTopic(newImage.matchedTopic));
      setPreviousImage(previousImageUrl);
      setIsTransitioning(true);

      persistSession({
        id: `session-${Date.now()}`,
        input: rawText,
        corrected: textForAnalysis,
        prompt,
        imageUrl: newImage.url,
        style: activeStyle,
        matchedTopic: newImage.matchedTopic,
        timestamp: generatedAt,
        generationDecision: request.decisionSnapshot,
      });
      rememberRehearsalProfile(describeMatchedTopic(newImage.matchedTopic));
      attachGenerationResultToTranscript(request.sourceTranscriptId, {
        imageUrl: newImage.url,
        prompt,
        matchedTopic: newImage.matchedTopic,
        generatedAt,
        decision: request.decisionSnapshot,
        timeline: timelineSnapshot,
      });

      await new Promise<void>((resolve) => {
        window.setTimeout(() => {
          currentImageRef.current = newImage;
          setCurrentImage(newImage);
          setIsImageLoading(true);
          setIsTransitioning(false);
          setAppState(resumeState);
          resolve();
        }, 800);
      });
      lastGeneratedSignatureRef.current = request.signature;
      lastGeneratedAtRef.current = Date.now();
    } catch (error) {
      console.error('Generation error:', error);
      markRehearsalProfileFailure('当前组合未能完成这轮出图');
      setErrorMessage('图像生成失败，请检查本地后端或回退配置');
      setAppState('idle');
    } finally {
      currentGenerationSignatureRef.current = null;
      setIsGenerating(false);
      void refreshRuntimeDiagnostics();
    }
  }, [
    attachGenerationResultToTranscript,
    markRehearsalProfileFailure,
    persistSession,
    rememberRehearsalProfile,
    refreshRuntimeDiagnostics,
  ]);

  const syncGenerationQueueState = useCallback(() => {
    setQueuedGenerationCount(generationQueueRef.current.length);
  }, []);

  const drainGenerationQueue = useCallback(async () => {
    if (generationBusyRef.current) {
      return;
    }

    generationBusyRef.current = true;

    try {
      while (generationQueueRef.current.length > 0) {
        const nextRequest = generationQueueRef.current.shift();
        syncGenerationQueueState();

        if (!nextRequest) {
          continue;
        }

        await executeGenerationPipeline(nextRequest);
      }
    } finally {
      generationBusyRef.current = false;
      syncGenerationQueueState();
    }
  }, [executeGenerationPipeline, syncGenerationQueueState]);

  const enqueueGeneration = useCallback((
    rawText: string,
    resumeState: 'idle' | 'listening',
    allowDuplicate = false,
    sourceTranscriptId?: string
  ) => {
    const activeStyle = currentStyleRef.current;
    const activeSettings = settingsRef.current;
    const effectiveGenerationDelay = effectiveGenerationDelayRef.current;
    const requestedGenerationDelay = activeSettings.generationDelay;
    const queueDepthAtEnqueue = generationQueueRef.current.length;
    const enqueuedAt = Date.now();
    const timelineSeed = buildGenerationTimelineSeed(sourceTranscriptId, transcripts);
    const currentContinuityRecoveryHint = buildContinuityRecoveryHint(
      sessionHistory,
      previousImage,
      activeSettings,
      autoRecoveryPlan
    );
    const currentContinuityRecoverySnapshot = buildContinuityRecoverySnapshot(
      currentContinuityRecoveryHint,
      sessionHistory,
      previousImage,
      activeSettings,
      autoRecoveryPlan
    );
    const decisionSnapshot = buildGenerationDecisionSnapshot(
      requestedGenerationDelay,
      effectiveGenerationDelay,
      queueDepthAtEnqueue,
      Boolean(previousImage),
      autoRecoveryPlan,
      currentContinuityRecoverySnapshot
    );
    const signature = [
      normalizeGenerationText(rawText),
      activeStyle,
      activeSettings.language,
      effectiveGenerationDelay,
    ].join('|');

    if (!allowDuplicate) {
      const isQueuedDuplicate = generationQueueRef.current.some(item => item.signature === signature);
      const isRunningDuplicate = currentGenerationSignatureRef.current === signature;
      const isRecentDuplicate =
        lastGeneratedSignatureRef.current === signature &&
        Date.now() - lastGeneratedAtRef.current < 8000;

      if (isQueuedDuplicate || isRunningDuplicate || isRecentDuplicate) {
        setNoticeMessage('检测到重复分段，已跳过本次画面生成');
        window.setTimeout(() => setNoticeMessage(null), 1800);
        return;
      }
    }

    generationQueueRef.current.push({
      id: `generation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rawText,
      resumeState,
      style: activeStyle,
      language: activeSettings.language,
      generationDelay: effectiveGenerationDelay,
      terminologyGlossary: activeSettings.terminologyGlossary,
      signature,
      decisionSnapshot,
      enqueuedAt,
      timelineSeed,
      sourceTranscriptId,
    });
    syncGenerationQueueState();

    if (generationBusyRef.current || generationQueueRef.current.length > 1) {
      const waitingCount = Math.max(generationQueueRef.current.length - 1, 0);
      setNoticeMessage(`已加入画面生成队列，前方还有 ${waitingCount} 段`);
      window.setTimeout(() => setNoticeMessage(null), 2200);
    }

    void drainGenerationQueue();
  }, [autoRecoveryPlan, drainGenerationQueue, previousImage, sessionHistory, syncGenerationQueueState, transcripts]);

  const syncLocalAggregationStatus = useCallback((nextBuffer?: Transcript[]) => {
    const activeBuffer = nextBuffer ?? localGenerationBufferRef.current;
    const draftText = mergeTranscriptTexts(activeBuffer);
    setLocalAggregationStatus({
      isWaiting: draftText.length > 0,
      pendingCount: activeBuffer.length,
      draftText,
    });
  }, []);

  const resetLocalAggregationBuffer = useCallback(() => {
    if (localGenerationTimerRef.current) {
      window.clearTimeout(localGenerationTimerRef.current);
      localGenerationTimerRef.current = null;
    }

    localGenerationBufferRef.current = [];
    syncLocalAggregationStatus([]);
  }, [syncLocalAggregationStatus]);

  const flushLocalGenerationBuffer = useCallback((resumeStateOverride?: 'idle' | 'listening') => {
    const buffered = localGenerationBufferRef.current.filter(item => item.stage !== 'failed' && item.isFinal);
    resetLocalAggregationBuffer();

    const mergedText = mergeTranscriptTexts(buffered);
    if (mergedText.length <= 2) {
      return;
    }

    const lastTranscript = buffered[buffered.length - 1];
    enqueueGeneration(
      mergedText,
      resumeStateOverride ?? (appStateRef.current === 'listening' ? 'listening' : 'idle'),
      false,
      lastTranscript?.id
    );
  }, [enqueueGeneration, resetLocalAggregationBuffer]);

  const queueLocalTranscriptGeneration = useCallback((transcript: Transcript) => {
    localGenerationBufferRef.current = [...localGenerationBufferRef.current, transcript];
    syncLocalAggregationStatus(localGenerationBufferRef.current);

    if (localGenerationTimerRef.current) {
      window.clearTimeout(localGenerationTimerRef.current);
      localGenerationTimerRef.current = null;
    }

    if (shouldFlushLocalTranscriptGroup(transcript.text)) {
      flushLocalGenerationBuffer();
      return;
    }

    localGenerationTimerRef.current = window.setTimeout(() => {
      flushLocalGenerationBuffer();
    }, effectiveLocalMergeMsRef.current);
  }, [flushLocalGenerationBuffer, syncLocalAggregationStatus]);

  const generateFromAggregationDraft = useCallback(() => {
    const buffered = localGenerationBufferRef.current.filter(item => item.stage !== 'failed' && item.isFinal);
    const mergedText = mergeTranscriptTexts(buffered);
    if (mergedText.length <= 2) {
      return;
    }

    const lastTranscript = buffered[buffered.length - 1];
    resetLocalAggregationBuffer();
    enqueueGeneration(
      mergedText,
      appStateRef.current === 'listening' ? 'listening' : 'idle',
      true,
      lastTranscript?.id
    );
    setNoticeMessage('已立即使用当前聚合草稿生成画面');
    window.setTimeout(() => setNoticeMessage(null), 2000);
  }, [enqueueGeneration, resetLocalAggregationBuffer]);

  const copyRuntimeCommand = useCallback(async (commandId: string, command: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }

      await navigator.clipboard.writeText(command);
      setCopiedRuntimeCommandId(commandId);
      setNoticeMessage(`已复制命令：${command}`);
      window.setTimeout(() => setNoticeMessage(null), 2200);
      window.setTimeout(() => setCopiedRuntimeCommandId((current) => current === commandId ? null : current), 1600);
    } catch {
      setErrorMessage('当前环境不支持直接复制命令，请手动复制。');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const downloadRuntimeCommand = useCallback((command: RuntimeCommand) => {
    if (!command.downloadFileName) {
      return;
    }

    try {
      const blob = new Blob([command.command], { type: 'text/plain;charset=utf-8' });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = command.downloadFileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(downloadUrl);
      setDownloadedRuntimeCommandId(command.id);
      setNoticeMessage(`已导出 ${command.downloadFileName}`);
      window.setTimeout(() => setNoticeMessage(null), 2200);
      window.setTimeout(() => setDownloadedRuntimeCommandId((current) => current === command.id ? null : current), 1800);
    } catch {
      setErrorMessage('导出配置文件失败，请改用复制。');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const applyRuntimeWorkflowSuggestion = useCallback(() => {
    if (!runtimeDiagnostics) {
      return;
    }

    const suggestion = runtimeDiagnostics.workflow;

    if (suggestion.mode === 'text') {
      manualPromptRef.current?.focus();
      const textLength = manualPromptRef.current?.value.length ?? 0;
      manualPromptRef.current?.setSelectionRange(textLength, textLength);
      setNoticeMessage('已定位到文本输入区，可以先用文字试跑链路');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    if (appStateRef.current === 'listening' && settingsRef.current.speechMode !== suggestion.mode) {
      setNoticeMessage('当前正在收音，停止后再切换语音模式会更稳妥');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    if (settingsRef.current.speechMode === suggestion.mode) {
      setNoticeMessage(`当前已经是${suggestion.mode === 'local' ? '本地 Whisper' : '浏览器语音'}模式`);
      window.setTimeout(() => setNoticeMessage(null), 1800);
      return;
    }

    const nextSpeechMode: AppSettings['speechMode'] = suggestion.mode;
    setSettings((prev) => ({
      ...prev,
      speechMode: nextSpeechMode,
    }));
    setHasAppliedInitialRuntimePreset(true);
    setNoticeMessage(`已切换到${nextSpeechMode === 'local' ? '本地 Whisper' : '浏览器语音'}模式`);
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, [runtimeDiagnostics]);

  const focusManualComposer = useCallback(() => {
    manualPromptRef.current?.focus();
    const textLength = manualPromptRef.current?.value.length ?? 0;
    manualPromptRef.current?.setSelectionRange(textLength, textLength);
    setNoticeMessage('已定位到文本试跑区，可以先输入一句话快速验证链路');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, []);

  const focusRuntimePanel = useCallback(() => {
    runtimePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setNoticeMessage('已定位到运行态与接线面板');
    window.setTimeout(() => setNoticeMessage(null), 1800);
  }, []);

  const focusSettingsSection = useCallback(() => {
    settingsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setNoticeMessage('已定位到设置区，可以继续微调参数');
    window.setTimeout(() => setNoticeMessage(null), 1800);
  }, []);

  const copyPrimaryEnvPresetFromHealthReport = useCallback(async () => {
    if (!runtimeDiagnostics || runtimeDiagnostics.envPresets.length === 0) {
      setErrorMessage('当前没有可直接复制的 .env.local 推荐片段');
      window.setTimeout(() => setErrorMessage(null), 2200);
      return;
    }

    const preset = runtimeDiagnostics.envPresets[0];
    await copyRuntimeCommand(preset.id, preset.command);
  }, [copyRuntimeCommand, runtimeDiagnostics]);

  const recoverDefaultMainlinePath = useCallback(async () => {
    if (!runtimeDiagnostics) {
      return;
    }

    const mainlineProfile = runtimeDiagnostics.modelProfiles.find((profile) => profile.id === 'balanced')
      ?? runtimeDiagnostics.modelProfiles.find((profile) => profile.deploymentTrack === 'mainline')
      ?? null;
    if (!mainlineProfile) {
      setErrorMessage('当前没有可直接回退的默认单机主线模板');
      window.setTimeout(() => setErrorMessage(null), 2200);
      return;
    }

    runtimePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await copyRuntimeCommand(mainlineProfile.envCommand.id, mainlineProfile.envCommand.command);
    setMainlineRecoveryFollowup({
      phase: 'copied',
      profileLabel: mainlineProfile.deploymentLabel,
      title: '已切回默认单机主线建议',
      detail: `默认主线模板已经复制完成。下一步先把它并入 .env.local，然后导入文件做一次对照；如果你已经应用好了，也可以直接点“立即复验”。`,
    });
    setNoticeMessage(`已复制${mainlineProfile.deploymentLabel} .env.local 模板，并定位到运行态面板`);
    window.setTimeout(() => setNoticeMessage(null), 2600);
  }, [copyRuntimeCommand, runtimeDiagnostics]);

  const applyBottleneckRecommendation = useCallback((
    summary: Pick<GenerationBottleneckSummary, 'dominantStage' | 'title'>,
    sourceLabel = '当前链路'
  ) => {
    if (summary.dominantStage === 'healthy') {
      setNoticeMessage(`${sourceLabel}暂时没有明显单点瓶颈，先继续验证内容和连续性更划算`);
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    setHasAppliedInitialRuntimePreset(true);
    setSettings((prev) => {
      if (summary.dominantStage === 'aggregation') {
        return {
          ...prev,
          localGenerationMergeMs: 900,
          localAdaptiveMode: 'responsive',
        };
      }

      if (summary.dominantStage === 'queue') {
        return {
          ...prev,
          generationDelay: 'balanced',
          localGenerationMergeMs: 2200,
          localAdaptiveMode: 'steady',
        };
      }

      return {
        ...prev,
        generationDelay: 'balanced',
        localGenerationMergeMs: 1400,
        localAdaptiveMode: 'balanced',
      };
    });

    const recommendationLabel = summary.dominantStage === 'aggregation'
      ? '更快成句 + 更快切'
      : summary.dominantStage === 'queue'
        ? '平衡出图 + 更稳切'
        : '平衡出图 + 平衡切段';
    const nextSettings: Pick<AppSettings, 'generationDelay' | 'localGenerationMergeMs' | 'localAdaptiveMode'> = summary.dominantStage === 'aggregation'
      ? {
          generationDelay: settingsRef.current.generationDelay,
          localGenerationMergeMs: 900,
          localAdaptiveMode: 'responsive',
        }
      : summary.dominantStage === 'queue'
        ? {
            generationDelay: 'balanced',
            localGenerationMergeMs: 2200,
            localAdaptiveMode: 'steady',
          }
        : {
            generationDelay: 'balanced',
            localGenerationMergeMs: 1400,
            localAdaptiveMode: 'balanced',
          };
    const adoption = {
      active: true,
      sourceLabel,
      dominantStage: summary.dominantStage,
      recommendationLabel,
      adoptedAt: new Date().toISOString(),
      settings: nextSettings,
    } as const;
    setRecommendationAdoption(adoption);
    setRecommendationHistory((prev) => [adoption, ...prev].slice(0, 6));
    setNoticeMessage(`已按${sourceLabel}的瓶颈判断切到${recommendationLabel}策略`);
    window.setTimeout(() => setNoticeMessage(null), 2400);
  }, []);

  const renderRuntimeCommands = useCallback((commands: RuntimeCommand[]) => (
    commands.map((command) => (
      <div key={command.id} className="runtime-command-row">
        <div className="runtime-command-stack">
          <div className="runtime-command-label">{command.label}</div>
          <div className="runtime-action-command">{command.command}</div>
        </div>
        <div className="runtime-command-actions">
          {command.downloadFileName && (
            <button
              className="runtime-copy-btn"
              onClick={() => downloadRuntimeCommand(command)}
              title={`下载 ${command.downloadFileName}`}
            >
              {downloadedRuntimeCommandId === command.id ? '已导出' : '下载'}
            </button>
          )}
          <button
            className="runtime-copy-btn"
            onClick={() => void copyRuntimeCommand(command.id, command.command)}
            title={command.label}
          >
            {copiedRuntimeCommandId === command.id ? '已复制' : '复制'}
          </button>
        </div>
      </div>
    ))
  ), [copiedRuntimeCommandId, copyRuntimeCommand, downloadedRuntimeCommandId, downloadRuntimeCommand]);

  const discardAggregationDraft = useCallback(() => {
    if (!localGenerationBufferRef.current.length) {
      return;
    }

    resetLocalAggregationBuffer();
    setNoticeMessage('已丢弃当前聚合草稿，请继续说话');
    window.setTimeout(() => setNoticeMessage(null), 2000);
  }, [resetLocalAggregationBuffer]);

  const sendAggregationDraftToEditor = useCallback(() => {
    const draftText = localAggregationStatus.draftText.trim();
    if (draftText.length <= 2) {
      return;
    }

    const originTranscriptIds = localGenerationBufferRef.current
      .filter(item => item.stage !== 'failed' && item.isFinal)
      .map(item => item.id);
    resetLocalAggregationBuffer();
    setManualPrompt(draftText);
    setManualPromptOrigin('aggregation-draft');
    setManualPromptOriginTranscriptIds(originTranscriptIds);
    window.setTimeout(() => {
      manualPromptRef.current?.focus();
      manualPromptRef.current?.setSelectionRange(draftText.length, draftText.length);
    }, 0);
    setNoticeMessage(
      appStateRef.current === 'listening'
        ? '已放入文本兜底区，可继续修改；停止录音后可直接生成'
        : '已放入文本兜底区，可继续修改后再生成'
    );
    window.setTimeout(() => setNoticeMessage(null), 2400);
  }, [localAggregationStatus.draftText, resetLocalAggregationBuffer]);

  const handleTranscript = useCallback(async (transcript: Transcript) => {
    setTranscripts(prev => {
      const existing = prev.findIndex(t => t.id === transcript.id);
      if (existing >= 0) {
        const updated = [...prev];
        updated[existing] = transcript;
        return updated;
      }
      return [...prev, transcript];
    });

    if (transcript.source === 'local' && transcript.stage !== 'failed' && transcript.isFinal && transcript.text.trim().length > 2) {
      queueLocalTranscriptGeneration(transcript);
      return;
    }

    if (transcript.stage !== 'failed' && transcript.isFinal && transcript.text.trim().length > 2) {
      enqueueGeneration(transcript.text, 'listening', false, transcript.id);
    }
  }, [enqueueGeneration, queueLocalTranscriptGeneration]);

  const handleImageLoad = () => {
    setIsImageLoading(false);
  };

  const handleError = useCallback((error: Error) => {
    console.error('Speech recognition error:', error);
    setErrorMessage(`语音识别错误: ${error.message}`);
    setAppState('idle');
  }, []);

  const clearImportedContext = useCallback((options?: { keepLocalAsrDiagnostics?: boolean }) => {
    if (!options?.keepLocalAsrDiagnostics) {
      setImportedLocalAsrDiagnostics(null);
    }
    setImportedRuntimeDiagnostics(null);
    setImportedHealthReport(null);
    setImportedContinuityRecovery(null);
    setImportedGenerationBottleneck(null);
    setImportedRecommendationHistory([]);
    setImportedEnvValidation(null);
    setEnvRecheckResult(null);
    setMainlineRecoveryFollowup(null);
  }, []);

  const tryStartBrowserSpeech = useCallback((language: string) => {
    if (!speechRecognitionService.isSupported()) {
      return false;
    }

    speechRecognitionService.setCallbacks(handleTranscript, handleError);
    speechRecognitionService.setLanguage(language);

    const success = speechRecognitionService.start();
    if (success) {
      setAppState('listening');
    }

    return success;
  }, [handleError, handleTranscript]);

  const fallbackFromLocalSpeechStart = useCallback((language: string) => {
    markRehearsalProfileFailure('本地语音启动失败');
    setHasAppliedInitialRuntimePreset(true);

    if (tryStartBrowserSpeech(language)) {
      setSettings((prev) => ({
        ...prev,
        speechMode: 'browser',
      }));
      setErrorMessage(null);
      setNoticeMessage('本地 Whisper 未能启动，已自动切到浏览器语音继续试跑');
      window.setTimeout(() => setNoticeMessage(null), 2600);
      return;
    }

    focusManualComposer();
    setAppState('idle');
    setErrorMessage(
      speechRecognitionService.isSupported()
        ? '本地 Whisper 未能启动，浏览器语音也没有成功启动，请先用文本试跑链路'
        : '本地 Whisper 未能启动，当前浏览器也不支持语音识别，请先用文本试跑链路',
    );
    window.setTimeout(() => setErrorMessage(null), 3200);
  }, [focusManualComposer, markRehearsalProfileFailure, tryStartBrowserSpeech]);

  const beginListeningTrial = useCallback((speechMode: AppSettings['speechMode'], language: string) => {
    if (replayState.active) {
      stopReplayRef.current('已停止复盘，准备开始新的输入');
    }

    if (localGenerationTimerRef.current) {
      window.clearTimeout(localGenerationTimerRef.current);
      localGenerationTimerRef.current = null;
    }
    localGenerationBufferRef.current = [];
    setLocalAggregationStatus({
      isWaiting: false,
      pendingCount: 0,
      draftText: '',
    });
    clearImportedContext();
    setErrorMessage(null);
    setTranscripts([]);
    setDebugInfo(null);

    if (speechMode === 'local') {
      localSpeechRecognitionService.setCallbacks(handleTranscript, handleError);
      localSpeechRecognitionService.setLanguage(language);
      localSpeechRecognitionService.setHotwords(buildAsrHotwords(settings.terminologyGlossary));
      localSpeechRecognitionService.setSegmentationOptions({
        sensitivity: settings.sensitivity,
        silenceMs: settings.localSpeechSilenceMs,
        adaptiveMode: settings.localAdaptiveMode,
      });
      void localSpeechRecognitionService.start().then((success) => {
        if (success) {
          setAppState('listening');
        } else {
          fallbackFromLocalSpeechStart(language);
        }
      });
      return;
    }

    if (!speechRecognitionService.isSupported()) {
      focusManualComposer();
      setErrorMessage('当前浏览器不支持语音识别，请改用本地 Whisper 模式，或先直接用文本试跑');
      window.setTimeout(() => setErrorMessage(null), 3200);
      return;
    }

    const success = tryStartBrowserSpeech(language);
    if (!success) {
      markRehearsalProfileFailure('浏览器语音启动失败');
      focusManualComposer();
      setErrorMessage('无法启动浏览器语音识别，请检查麦克风权限，或先用文本试跑链路');
      window.setTimeout(() => setErrorMessage(null), 3200);
    }
  }, [
    clearImportedContext,
    fallbackFromLocalSpeechStart,
    focusManualComposer,
    handleError,
    handleTranscript,
    markRehearsalProfileFailure,
    replayState.active,
    settings.localAdaptiveMode,
    settings.localSpeechSilenceMs,
    settings.sensitivity,
    settings.terminologyGlossary,
    tryStartBrowserSpeech,
  ]);

  const startListening = useCallback(() => {
    beginListeningTrial(settings.speechMode, settings.language);
  }, [beginListeningTrial, settings.language, settings.speechMode]);

  const startRuntimeWorkflowTrial = useCallback(() => {
    if (!runtimeDiagnostics) {
      return;
    }

    const suggestion = runtimeDiagnostics.workflow;

    if (suggestion.mode === 'text') {
      focusManualComposer();
      setNoticeMessage('当前更适合先用文本试跑，已帮你定位到输入区');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    if (appStateRef.current === 'listening') {
      setNoticeMessage('当前已经在收音，继续说话即可；若想切模式，请先停止当前输入');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    const nextSpeechMode: AppSettings['speechMode'] = suggestion.mode;
    setSettings((prev) => ({
      ...prev,
      speechMode: nextSpeechMode,
    }));
    setHasAppliedInitialRuntimePreset(true);
    beginListeningTrial(nextSpeechMode, settings.language);
    setNoticeMessage(`已按推荐工作流切到${nextSpeechMode === 'local' ? '本地 Whisper' : '浏览器语音'}并开始试跑`);
    window.setTimeout(() => setNoticeMessage(null), 2600);
  }, [beginListeningTrial, focusManualComposer, runtimeDiagnostics, settings.language]);

  const renderEnvRecheckCard = useCallback((result: EnvRecheckResult, keyPrefix: string) => {
    const diagnostics = runtimeDiagnostics;
    const canTrialNow = result.canDirectTrial;
    const shouldOfferWorkflowTrial = canTrialNow && result.preferredTrialMode !== 'text';
    const shouldOfferTextTrial = result.preferredTrialMode === 'text' || canTrialNow;
    const shouldOfferEnvImport = result.outcomeTone === 'repair';

    return (
      <div className={`runtime-env-recheck-card ${result.improved ? 'improved' : 'stalled'} outcome-${result.outcomeTone}`}>
        <div className="runtime-env-recheck-title">{result.title}</div>
        <div className="runtime-env-recheck-detail">{result.detail}</div>
        <div className="runtime-env-recheck-outcome">
          <div className="runtime-env-recheck-outcome-title">{result.outcomeTitle}</div>
          <div className="runtime-env-recheck-detail">{result.outcomeDetail}</div>
          {result.remainingBlockers.length > 0 && (
            <div className="runtime-env-recheck-list">
              {result.remainingBlockers.map((item, index) => (
                <div key={`${keyPrefix}-blocker-${index}`} className="runtime-env-recheck-item">
                  {item}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="runtime-env-recheck-section">
          <div className="runtime-env-recheck-section-title">这次变化</div>
          <div className="runtime-env-recheck-list">
            {result.highlights.map((item, index) => (
              <div key={`${keyPrefix}-change-${index}`} className="runtime-env-recheck-item">
                {item}
              </div>
            ))}
          </div>
        </div>
        <div className="runtime-env-recheck-section">
          <div className="runtime-env-recheck-section-title">这次解锁</div>
          <div className="runtime-env-recheck-list">
            {result.unlocked.map((item, index) => (
              <div key={`${keyPrefix}-unlock-${index}`} className="runtime-env-recheck-item">
                {item}
              </div>
            ))}
          </div>
        </div>
        <div className="runtime-env-recheck-section">
          <div className="runtime-env-recheck-section-title">{result.nextTitle}</div>
          <div className="runtime-env-recheck-detail">{result.nextDetail}</div>
          {result.nextCommands.length > 0 && renderRuntimeCommands(result.nextCommands)}
        </div>
        {(shouldOfferWorkflowTrial || shouldOfferTextTrial || shouldOfferEnvImport) && (
          <div className="runtime-env-recheck-actions">
            {shouldOfferWorkflowTrial && diagnostics && (
              <button className="runtime-workflow-btn" onClick={startRuntimeWorkflowTrial}>
                按推荐模式开始试跑
              </button>
            )}
            {shouldOfferTextTrial && (
              <button className="runtime-launchpad-btn secondary" onClick={focusManualComposer}>
                {result.preferredTrialMode === 'text' ? '现在先文本试跑' : '直接文本试跑'}
              </button>
            )}
            {shouldOfferEnvImport && (
              <button
                className="runtime-launchpad-btn secondary"
                onClick={() => envImportInputRef.current?.click()}
              >
                继续导入 .env.local 对照
              </button>
            )}
          </div>
        )}
      </div>
    );
  }, [focusManualComposer, renderRuntimeCommands, runtimeDiagnostics, startRuntimeWorkflowTrial]);

  const stopListening = useCallback(() => {
    if (settings.speechMode === 'local') {
      void localSpeechRecognitionService.stop().finally(() => {
        flushLocalGenerationBuffer('idle');
        setAppState('idle');
      });
      return;
    }

    speechRecognitionService.stop();
    setAppState('idle');
  }, [flushLocalGenerationBuffer, settings.speechMode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && e.ctrlKey) {
        e.preventDefault();
        if (appState === 'idle') {
          startListening();
        } else if (appState === 'listening') {
          stopListening();
        }
      }

      if (e.code === 'Escape' && appState === 'listening') {
        stopListening();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appState, startListening, stopListening]);

  const toggleTranscription = () => {
    setSettings(prev => ({ ...prev, showTranscription: !prev.showTranscription }));
  };

  const handleStyleChange = (style: VisualStyle) => {
    setCurrentStyle(style);
  };

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSettings(prev => ({ ...prev, language: e.target.value }));
  };

  const clearTranscripts = () => {
    if (localGenerationTimerRef.current) {
      window.clearTimeout(localGenerationTimerRef.current);
      localGenerationTimerRef.current = null;
    }
    localGenerationBufferRef.current = [];
    setLocalAggregationStatus({
      isWaiting: false,
      pendingCount: 0,
      draftText: '',
    });
    setTranscripts([]);
    setDebugInfo(null);
  };

  const toggleTranscriptStar = (transcriptId: string) => {
    setTranscripts(prev => normalizeStarredTranscripts(prev.map(item => (
      item.id === transcriptId
        ? {
            ...item,
            starred: !item.starred,
            chapterTitle: item.starred ? undefined : item.chapterTitle,
            starOrder: item.starred ? undefined : item.starOrder,
          }
        : item
    ))));
  };

  const updateTranscriptChapterTitle = (transcriptId: string, nextTitle: string) => {
    setTranscripts(prev => prev.map(item => (
      item.id === transcriptId
        ? { ...item, chapterTitle: nextTitle }
        : item
    )));
  };

  const moveStarredTranscript = (transcriptId: string, direction: 'up' | 'down') => {
    setTranscripts(prev => {
      const starred = prev
        .filter(item => item.starred)
        .sort((a, b) => (a.starOrder ?? Number.MAX_SAFE_INTEGER) - (b.starOrder ?? Number.MAX_SAFE_INTEGER));
      const index = starred.findIndex(item => item.id === transcriptId);
      if (index < 0) {
        return prev;
      }

      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= starred.length) {
        return prev;
      }

      const reordered = [...starred];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(targetIndex, 0, moved);
      const orderMap = new Map(reordered.map((item, orderIndex) => [item.id, orderIndex + 1]));

      return normalizeStarredTranscripts(prev.map(item => (
        item.starred
          ? { ...item, starOrder: orderMap.get(item.id) }
          : item
      )));
    });
  };

  const resolveLocalAsrDiagnosticsSnapshot = useCallback((now = Date.now()) => (
    importedLocalAsrDiagnostics
    ?? (localAsrStatus.sessionStartedAt
      ? buildLocalAsrDiagnosticsSnapshot(localAsrStatus, now)
      : lastLocalAsrDiagnostics)
  ), [importedLocalAsrDiagnostics, lastLocalAsrDiagnostics, localAsrStatus]);

  const exportStarredTranscripts = () => {
    const starredTranscripts = transcripts
      .filter(item => item.starred)
      .sort((a, b) => (a.starOrder ?? Number.MAX_SAFE_INTEGER) - (b.starOrder ?? Number.MAX_SAFE_INTEGER));
    if (starredTranscripts.length === 0) {
      setErrorMessage('还没有收藏片段可导出');
      return;
    }

    const chapterItems = starredTranscripts.map(buildChapterExportItem);
    const artifact = buildTranscriptExportArtifact(
      chapterItems,
      currentStyle,
      settings,
      resolveLocalAsrDiagnosticsSnapshot()
    );

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadJsonFile(`sonas-starred-segments-${stamp}.json`, artifact);
    setNoticeMessage(`已导出 ${starredTranscripts.length} 条收藏片段`);
    window.setTimeout(() => setNoticeMessage(null), 2400);
  };

  const exportStarredStoryboardHtml = () => {
    const starredTranscripts = transcripts
      .filter(item => item.starred)
      .sort((a, b) => (a.starOrder ?? Number.MAX_SAFE_INTEGER) - (b.starOrder ?? Number.MAX_SAFE_INTEGER));
    if (starredTranscripts.length === 0) {
      setErrorMessage('还没有收藏片段可导出');
      return;
    }

    const chapterItems = starredTranscripts.map(buildChapterExportItem);
    const artifact = buildTranscriptExportArtifact(
      chapterItems,
      currentStyle,
      settings,
      resolveLocalAsrDiagnosticsSnapshot()
    );

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadTextFile(`sonas-storyboard-${stamp}.html`, buildStoryboardHtml(artifact), 'text/html');
    setNoticeMessage(`已导出 ${chapterItems.length} 章故事板 HTML`);
    window.setTimeout(() => setNoticeMessage(null), 2400);
  };

  const exportFocusedTranscriptChain = useCallback((format: 'json' | 'html') => {
    if (!provenanceFocus) {
      setErrorMessage('当前没有聚焦中的来源链可导出');
      return;
    }

    const focusedTranscripts = transcripts.filter(item => provenanceFocus.ids.includes(item.id));
    if (focusedTranscripts.length === 0) {
      setErrorMessage('当前聚焦链没有可导出的分段');
      return;
    }

    const chapterItems = focusedTranscripts
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((item, index) => {
        const transcript = item.chapterTitle || item.starOrder
          ? item
          : {
              ...item,
              starOrder: index + 1,
              chapterTitle: item.origin === 'aggregation-draft'
                ? `编辑稿 ${index + 1}`
                : `来源分段 ${index + 1}`,
            };
        return buildChapterExportItem(transcript);
      });

    const artifact = buildTranscriptExportArtifact(
      chapterItems,
      currentStyle,
      settings,
      resolveLocalAsrDiagnosticsSnapshot()
    );
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    if (format === 'json') {
      downloadJsonFile(`sonas-focus-chain-${stamp}.json`, artifact);
      setNoticeMessage(`已导出 ${chapterItems.length} 条聚焦链 JSON`);
    } else {
      downloadTextFile(`sonas-focus-chain-${stamp}.html`, buildStoryboardHtml(artifact), 'text/html');
      setNoticeMessage(`已导出 ${chapterItems.length} 条聚焦链 HTML`);
    }

    window.setTimeout(() => setNoticeMessage(null), 2400);
  }, [currentStyle, provenanceFocus, resolveLocalAsrDiagnosticsSnapshot, settings, transcripts]);

  const clearSessionHistory = () => {
    if (replayState.active) {
      stopReplay();
    }

    setSessionHistory([]);
    saveSessionHistory([]);
  };

  const stopReplay = useCallback((nextNotice?: string) => {
    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }

    replayQueueRef.current = [];

    setReplayState({
      active: false,
      paused: false,
      index: 0,
      total: 0,
    });

    if (nextNotice) {
      setNoticeMessage(nextNotice);
      window.setTimeout(() => setNoticeMessage(null), 2200);
    }
  }, []);

  useEffect(() => {
    stopReplayRef.current = stopReplay;
  }, [stopReplay]);

  const presentSessionRecord = useCallback((item: SessionRecord, index: number, total: number) => {
    setCurrentStyle(item.style);
    setCurrentImage({
      id: item.id,
      url: item.imageUrl,
      prompt: item.prompt,
      style: item.style,
      timestamp: item.timestamp,
      matchedTopic: item.matchedTopic,
    });
    setCurrentProviderLabel(`复盘 ${index + 1}/${total} · ${describeMatchedTopic(item.matchedTopic)}`);
    setTranscripts([
      {
        id: `replay-${item.id}`,
        text: item.input || item.corrected,
        timestamp: item.timestamp,
        isFinal: true,
        source: 'replay',
        stage: 'complete',
      },
    ]);
    setDebugInfo(null);
    setErrorMessage(null);
  }, []);

  const scheduleReplayStep = useCallback((nextIndex: number, delayMs: number) => {
    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
    }

    replayTimerRef.current = window.setTimeout(() => {
      const queue = replayQueueRef.current;
      const total = queue.length;
      const nextRecord = queue[nextIndex];

      if (!nextRecord) {
        stopReplay('会话复盘结束');
        return;
      }

      presentSessionRecord(nextRecord, nextIndex, total);
      setReplayState({
        active: true,
        paused: false,
        index: nextIndex,
        total,
      });

      if (nextIndex >= total - 1) {
        scheduleReplayStep(total, delayMs);
        return;
      }

      scheduleReplayStep(nextIndex + 1, delayMs);
    }, delayMs);
  }, [presentSessionRecord, stopReplay]);

  const startReplay = useCallback((records: SessionRecord[], startIndex = 0, paused = false) => {
    if (records.length === 0) {
      setErrorMessage('没有可复盘的会话记录');
      return;
    }

    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }

    const orderedRecords = [...records].sort((a, b) => a.timestamp - b.timestamp);
    const total = orderedRecords.length;
    const safeIndex = Math.min(Math.max(startIndex, 0), total - 1);
    const stepDurationMs = Math.max(settings.imageDuration * 1000, 1800);
    replayQueueRef.current = orderedRecords;

    setAppState('idle');
    setManualPrompt('');
    presentSessionRecord(orderedRecords[safeIndex], safeIndex, total);
    setReplayState({
      active: true,
      paused,
      index: safeIndex,
      total,
    });

    if (!paused) {
      scheduleReplayStep(safeIndex + 1, stepDurationMs);
    }
  }, [presentSessionRecord, scheduleReplayStep, settings.imageDuration]);

  const pauseReplay = useCallback(() => {
    if (!replayState.active || replayState.paused) {
      return;
    }

    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }

    setReplayState(prev => ({
      ...prev,
      paused: true,
    }));
    setNoticeMessage('复盘已暂停');
    window.setTimeout(() => setNoticeMessage(null), 1800);
  }, [replayState.active, replayState.paused]);

  const resumeReplay = useCallback(() => {
    if (!replayState.active || !replayState.paused) {
      return;
    }

    const queue = replayQueueRef.current;
    startReplay(queue, replayState.index, false);
    setNoticeMessage('继续复盘');
    window.setTimeout(() => setNoticeMessage(null), 1800);
  }, [replayState.active, replayState.index, replayState.paused, startReplay]);

  const jumpReplayTo = useCallback((nextIndex: number, paused = true) => {
    const queue = replayQueueRef.current;
    if (queue.length === 0) return;
    startReplay(queue, nextIndex, paused);
  }, [startReplay]);

  const exportCurrentSession = () => {
    const now = Date.now();
    const localAsrDiagnostics = resolveLocalAsrDiagnosticsSnapshot(now);
    const artifact: SessionExportArtifact = {
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      currentStyle,
      appState,
      settings,
      transcripts,
      currentImage,
      debugInfo,
      recentHistory: sessionHistory,
      localAsrDiagnostics,
      continuityRecovery: continuityRecoverySnapshot,
      generationBottleneck: generationBottleneckSnapshot,
      recommendationAdoption,
      recommendationHistory,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadJsonFile(`sonas-session-${stamp}.json`, artifact);
    setNoticeMessage('当前会话已导出为 JSON');
    window.setTimeout(() => setNoticeMessage(null), 2500);
  };

  const exportProductHealthReport = () => {
    if (!runtimeDiagnostics) {
      setErrorMessage('当前运行时诊断尚未完成，暂时无法导出健康报告');
      window.setTimeout(() => setErrorMessage(null), 2400);
      return;
    }

    const artifact = buildProductHealthReportArtifact(
      runtimeDiagnostics,
      settings,
      currentStyle,
      exportableLocalAsrDiagnostics ?? null,
      autoRecoveryPlan,
      continuityRecoverySnapshot,
      generationBottleneckSnapshot,
      recommendationAdoption,
      recommendationHistory,
      runtimeCapabilitySummary,
      strategySourceSummary,
      strategySourceHistory
    );
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadJsonFile(`sonas-product-health-${stamp}.json`, artifact);
    setNoticeMessage('已导出产品健康报告');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  };

  const exportProductHealthReportHtml = () => {
    if (!runtimeDiagnostics) {
      setErrorMessage('当前运行时诊断尚未完成，暂时无法导出健康报告 HTML');
      window.setTimeout(() => setErrorMessage(null), 2400);
      return;
    }

    const artifact = buildProductHealthReportArtifact(
      runtimeDiagnostics,
      settings,
      currentStyle,
      exportableLocalAsrDiagnostics ?? null,
      autoRecoveryPlan,
      continuityRecoverySnapshot,
      generationBottleneckSnapshot,
      recommendationAdoption,
      recommendationHistory,
      runtimeCapabilitySummary,
      strategySourceSummary,
      strategySourceHistory
    );
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadTextFile(`sonas-product-health-${stamp}.html`, buildProductHealthReportHtml(artifact), 'text/html');
    setNoticeMessage('已导出产品健康报告 HTML');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  };

  const exportImportedHealthReportHtml = useCallback((artifact: ProductHealthReportArtifact) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadTextFile(`sonas-imported-product-health-${stamp}.html`, buildProductHealthReportHtml(artifact), 'text/html');
    setNoticeMessage('已导出导入的产品健康报告 HTML');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, []);

  const applyImportedHealthWorkflowSuggestion = useCallback((artifact: ProductHealthReportArtifact) => {
    const suggestion = artifact.workflow;

    if (suggestion.mode === 'text') {
      focusManualComposer();
      setNoticeMessage('已按导入报告建议定位到文本试跑区');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    if (appStateRef.current === 'listening' && settingsRef.current.speechMode !== suggestion.mode) {
      setNoticeMessage('当前正在收音，停止后再按导入报告切换语音模式会更稳妥');
      window.setTimeout(() => setNoticeMessage(null), 2200);
      return;
    }

    const nextSpeechMode: AppSettings['speechMode'] = suggestion.mode;
    setSettings((prev) => ({
      ...prev,
      speechMode: nextSpeechMode,
    }));
    setHasAppliedInitialRuntimePreset(true);
    setNoticeMessage(`已按导入报告切换到${nextSpeechMode === 'local' ? '本地 Whisper' : '浏览器语音'}模式`);
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, [focusManualComposer]);

  const restoreImportedSession = useCallback((artifact: unknown): SessionImportResult => {
    if (!artifact || typeof artifact !== 'object') {
      throw new Error('文件内容不是有效的 Sonas 会话 JSON');
    }

    const candidate = artifact as Partial<SessionExportArtifact>;
    const restoredSettings = sanitizeSettings(candidate.settings);
    const restoredTranscripts = Array.isArray(candidate.transcripts)
      ? candidate.transcripts.filter(isTranscript).slice(-20)
      : [];
    const restoredHistory = Array.isArray(candidate.recentHistory)
      ? candidate.recentHistory.filter(isSessionRecord).slice(0, 12).map(sanitizeSessionRecord)
      : [];
    const restoredLocalAsrDiagnostics = isLocalAsrDiagnosticsSnapshot(candidate.localAsrDiagnostics)
      ? candidate.localAsrDiagnostics
      : null;
    const restoredContinuityRecovery = isContinuityRecoverySnapshot(candidate.continuityRecovery)
      ? candidate.continuityRecovery
      : null;
    const restoredGenerationBottleneck = isGenerationBottleneckSnapshot(candidate.generationBottleneck)
      ? candidate.generationBottleneck
      : null;
    const restoredRecommendationAdoption = isRecommendationAdoptionSnapshot(candidate.recommendationAdoption)
      ? candidate.recommendationAdoption
      : null;
    const restoredRecommendationHistory = isRecommendationAdoptionSnapshotList(candidate.recommendationHistory)
      ? candidate.recommendationHistory.slice(0, 6)
      : restoredRecommendationAdoption
        ? [restoredRecommendationAdoption]
        : [];
    const restoredImage = sanitizeCurrentImage(candidate.currentImage);
    const restoredStyle = isVisualStyle(candidate.currentStyle) ? candidate.currentStyle : restoredImage?.style || 'illustration';
    const restoredState = isAppState(candidate.appState) && candidate.appState !== 'listening'
      ? candidate.appState
      : 'idle';

    setSettings(restoredSettings);
    setTranscripts(restoredTranscripts);
    setCurrentStyle(restoredStyle);
    setCurrentImage(restoredImage);
    setPreviousImage(null);
    setIsGenerating(false);
    setIsImageLoading(false);
    setIsTransitioning(false);
    setDebugInfo(candidate.debugInfo ?? null);
    setAppState(restoredState);
    setErrorMessage(null);
    setManualPrompt('');
    setCurrentProviderLabel(restoredImage ? describeMatchedTopic(restoredImage.matchedTopic) : '已恢复会话，等待下一次生成');
    setSessionHistory(restoredHistory);
    clearImportedContext({ keepLocalAsrDiagnostics: true });
    setImportedLocalAsrDiagnostics(restoredLocalAsrDiagnostics);
    setImportedContinuityRecovery(restoredContinuityRecovery);
    setImportedGenerationBottleneck(restoredGenerationBottleneck);
    setRecommendationAdoption(restoredRecommendationAdoption);
    setRecommendationHistory(restoredRecommendationHistory);
    setImportedRecommendationHistory(restoredRecommendationHistory);
    setLastLocalAsrDiagnostics(null);
    saveSessionHistory(restoredHistory);
    saveSettings(restoredSettings);

    return {
      restoredHistoryCount: restoredHistory.length,
      restoredTranscriptCount: restoredTranscripts.length,
    };
  }, [clearImportedContext]);

  const restoreImportedRuntimeDiagnostics = useCallback((artifact: unknown): RuntimeDiagnosticsExportArtifact => {
    if (!isRuntimeDiagnosticsExportArtifact(artifact)) {
      throw new Error('文件内容不是有效的 Sonas 运行时诊断包');
    }

    const importedLocalAsr = isLocalAsrDiagnosticsSnapshot(artifact.localAsrDiagnostics)
      ? artifact.localAsrDiagnostics
      : null;

    clearImportedContext({ keepLocalAsrDiagnostics: true });
    setImportedLocalAsrDiagnostics(importedLocalAsr);
    setImportedRuntimeDiagnostics(artifact);
    setImportedContinuityRecovery(isContinuityRecoverySnapshot(artifact.continuityRecovery) ? artifact.continuityRecovery : null);
    setImportedGenerationBottleneck(isGenerationBottleneckSnapshot(artifact.generationBottleneck) ? artifact.generationBottleneck : null);
    setRecommendationAdoption(isRecommendationAdoptionSnapshot(artifact.recommendationAdoption) ? artifact.recommendationAdoption : null);
    setImportedRecommendationHistory(
      isRecommendationAdoptionSnapshotList(artifact.recommendationHistory)
        ? artifact.recommendationHistory.slice(0, 6)
        : isRecommendationAdoptionSnapshot(artifact.recommendationAdoption)
          ? [artifact.recommendationAdoption]
          : []
    );
    return artifact;
  }, [clearImportedContext]);

  const restoreImportedHealthReport = useCallback((artifact: unknown): ProductHealthReportArtifact => {
    if (!isProductHealthReportArtifact(artifact)) {
      throw new Error('文件内容不是有效的 Sonas 产品健康报告');
    }

    clearImportedContext({ keepLocalAsrDiagnostics: true });
    setImportedLocalAsrDiagnostics(isLocalAsrDiagnosticsSnapshot(artifact.localAsrDiagnostics) ? artifact.localAsrDiagnostics : null);
    setImportedHealthReport(artifact);
    setImportedContinuityRecovery(isContinuityRecoverySnapshot(artifact.continuityRecovery) ? artifact.continuityRecovery : null);
    setImportedGenerationBottleneck(isGenerationBottleneckSnapshot(artifact.generationBottleneck) ? artifact.generationBottleneck : null);
    setImportedRecommendationHistory(
      isRecommendationAdoptionSnapshotList(artifact.recommendationHistory)
        ? artifact.recommendationHistory.slice(0, 6)
        : isRecommendationAdoptionSnapshot(artifact.recommendationAdoption)
          ? [artifact.recommendationAdoption]
          : []
    );
    return artifact;
  }, [clearImportedContext]);

  const triggerImportSession = () => {
    importInputRef.current?.click();
  };

  const triggerImportEnvValidation = () => {
    envImportInputRef.current?.click();
  };

  const handleRuntimeCapabilityAction = useCallback((action: RuntimeCapabilityAction) => {
    if (action.kind === 'env-import') {
      triggerImportEnvValidation();
      return;
    }

    if (action.kind === 'env-recheck') {
      void recheckRuntimeAfterEnvUpdate();
      return;
    }

    if (action.kind === 'mainline-recover') {
      void recoverDefaultMainlinePath();
      return;
    }

    if (action.kind === 'workflow-apply') {
      applyRuntimeWorkflowSuggestion();
      return;
    }

    if (action.kind === 'workflow-trial') {
      startRuntimeWorkflowTrial();
      return;
    }

    focusManualComposer();
  }, [
    applyRuntimeWorkflowSuggestion,
    focusManualComposer,
    recheckRuntimeAfterEnvUpdate,
    recoverDefaultMainlinePath,
    startRuntimeWorkflowTrial,
  ]);

  const isRuntimeCapabilityActionDisabled = useCallback((action: RuntimeCapabilityAction) => (
    action.kind === 'env-recheck' ? isEnvRechecking : false
  ), [isEnvRechecking]);

  const handleImportEnvValidation = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (!runtimeDiagnostics) {
        throw new Error('当前运行时诊断尚未完成，请先刷新运行状态后再导入 .env.local');
      }

      const content = await file.text();
      const report = buildRuntimeEnvValidationReport(runtimeDiagnostics, file.name || '.env.local', content);
      clearImportedContext();
      setImportedEnvValidation(report);
      setMainlineRecoveryFollowup({
        phase: 'validated',
        profileLabel: '默认单机主线',
        title: '主线模板已完成一次对照',
        detail: `已校验 ${report.sourceName}。如果你已经把主线模板并入 .env.local，现在最划算的下一步就是立即复验，看这轮收敛是否真的让本机更接近可直接彩排。`,
      });
      setNoticeMessage(`已校验 ${report.sourceName} · ${report.score} 分`);
      window.setTimeout(() => setNoticeMessage(null), 2600);
    } catch (error) {
      const message = error instanceof Error ? error.message : '导入 .env.local 失败';
      setErrorMessage(message);
      window.setTimeout(() => setErrorMessage(null), 2400);
    } finally {
      e.target.value = '';
    }
  };

  const handleImportSession = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (replayState.active) {
        stopReplay();
      }

      const content = await file.text();
      const artifact = JSON.parse(content) as unknown;
      if (isRuntimeDiagnosticsExportArtifact(artifact)) {
        const restoredDiagnostics = restoreImportedRuntimeDiagnostics(artifact);
        setNoticeMessage(`已导入运行时诊断包 · ${restoredDiagnostics.runtimeDiagnostics.readiness.label} · 剩余 ${restoredDiagnostics.runtimeDiagnostics.guidedPath.remainingSteps} 步`);
      } else if (isProductHealthReportArtifact(artifact)) {
        const restoredHealthReport = restoreImportedHealthReport(artifact);
        setNoticeMessage(`已导入产品健康报告 · ${restoredHealthReport.readiness.label} · ${restoredHealthReport.workflow.title}`);
      } else {
        const restored = restoreImportedSession(artifact);
        setNoticeMessage(`已导入会话，恢复 ${restored.restoredTranscriptCount} 条转写和 ${restored.restoredHistoryCount} 条历史`);
      }
      window.setTimeout(() => setNoticeMessage(null), 3200);
    } catch (error) {
      const message = error instanceof Error ? error.message : '导入失败，请确认 JSON 文件格式';
      setErrorMessage(message);
    } finally {
      e.target.value = '';
    }
  };

  const handlePreviewHistoryItem = (item: SessionRecord) => {
    if (replayState.active) {
      stopReplay('已停止复盘');
    }

    presentSessionRecord(item, 0, 1);
    setCurrentProviderLabel(describeMatchedTopic(item.matchedTopic));
  };

  const handleManualGenerate = async () => {
    if (replayState.active) {
      stopReplay('已停止复盘，准备重新生成');
    }

    const input = manualPrompt.trim();
    if (input.length < 3) {
      setErrorMessage('请输入至少 3 个字符的描述');
      return;
    }

    clearImportedContext();

    const manualTranscript: Transcript = {
      id: `manual-${Date.now()}`,
      text: input,
      timestamp: Date.now(),
      isFinal: true,
      source: 'manual',
      origin: manualPromptOrigin ?? undefined,
      originTranscriptIds: manualPromptOriginTranscriptIds.length > 0 ? manualPromptOriginTranscriptIds : undefined,
      stage: 'complete',
    };

    setTranscripts(prev => {
      const next = [...prev, manualTranscript].map(item => (
        manualPromptOrigin === 'aggregation-draft' && manualPromptOriginTranscriptIds.includes(item.id)
          ? { ...item, aggregatedIntoId: manualTranscript.id }
          : item
      ));
      return next.slice(-10);
    });
    setManualPromptOrigin(null);
    setManualPromptOriginTranscriptIds([]);
    enqueueGeneration(input, 'idle', true, manualTranscript.id);
  };

  const retryLocalTranscript = async (transcriptId: string) => {
    const success = await localSpeechRecognitionService.retryTranscript(transcriptId);
    if (!success) {
      setErrorMessage('该分段无法重试，可能已经超出本地缓存窗口');
      return;
    }

    setNoticeMessage('已重新提交该分段到本地 Whisper');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  };

  const reconnectLocalStreaming = async () => {
    const success = await localSpeechRecognitionService.reconnectStreamingSession();
    if (!success) {
      setErrorMessage('当前无法重连流式链路，请确认本地转写仍在运行后再试');
      return;
    }

    setNoticeMessage('已尝试重连本地流式会话，新的音频块会继续进入后端');
    window.setTimeout(() => setNoticeMessage(null), 2400);
  };

  const regenerateFromTranscript = async (transcript: Transcript) => {
    if (!transcript.text.trim() || transcript.stage === 'failed' || !transcript.isFinal) {
      return;
    }

    if (replayState.active) {
      stopReplay('已停止复盘，准备重新生成画面');
    }

    setNoticeMessage('正在根据该分段重新生成画面');
    window.setTimeout(() => setNoticeMessage(null), 2200);
    enqueueGeneration(transcript.text, appState === 'listening' ? 'listening' : 'idle', true, transcript.id);
  };

  const highlightTranscriptTargets = useCallback((transcriptIds: string[]) => {
    const targetIds = transcriptIds.filter(Boolean);
    if (targetIds.length === 0) {
      return;
    }

    if (transcriptHighlightTimerRef.current) {
      window.clearTimeout(transcriptHighlightTimerRef.current);
      transcriptHighlightTimerRef.current = null;
    }

    setHighlightedTranscriptIds(targetIds);
    const firstTarget = transcriptItemRefs.current[targetIds[0]];
    firstTarget?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });

    transcriptHighlightTimerRef.current = window.setTimeout(() => {
      setHighlightedTranscriptIds([]);
      transcriptHighlightTimerRef.current = null;
    }, 2600);
  }, []);

  const highlightOriginTranscripts = useCallback((originTranscriptIds: string[]) => {
    highlightTranscriptTargets(originTranscriptIds);
  }, [highlightTranscriptTargets]);

  const highlightAggregatedTranscript = useCallback((aggregatedIntoId?: string) => {
    if (!aggregatedIntoId) {
      return;
    }

    highlightTranscriptTargets([aggregatedIntoId]);
  }, [highlightTranscriptTargets]);

  const clearProvenanceFocus = useCallback(() => {
    setProvenanceFocus(null);
  }, []);

  const focusEditedTranscriptChain = useCallback((transcript: Transcript) => {
    const originIds = transcript.originTranscriptIds?.filter(Boolean) ?? [];
    if (originIds.length === 0) {
      return;
    }

    setProvenanceFocus({
      ids: [transcript.id, ...originIds],
      label: `聚焦当前编辑稿及 ${originIds.length} 条来源分段`,
    });
    highlightOriginTranscripts(originIds);
  }, [highlightOriginTranscripts]);

  const focusSourceTranscriptChain = useCallback((transcript: Transcript) => {
    if (!transcript.aggregatedIntoId) {
      return;
    }

    const aggregatedTranscript = transcripts.find(item => item.id === transcript.aggregatedIntoId);
    const relatedIds = aggregatedTranscript
      ? [aggregatedTranscript.id, ...(aggregatedTranscript.originTranscriptIds ?? [])]
      : [transcript.aggregatedIntoId, transcript.id];

    setProvenanceFocus({
      ids: relatedIds,
      label: '聚焦当前原分段及对应编辑稿',
    });
    highlightAggregatedTranscript(transcript.aggregatedIntoId);
  }, [highlightAggregatedTranscript, transcripts]);

  const visibleTranscripts = provenanceFocus
    ? transcripts.filter(item => provenanceFocus.ids.includes(item.id))
    : transcripts.slice(-10);
  const shouldShowAggregationDraftCard = settings.showTranscription
    && settings.speechMode === 'local'
    && localAggregationStatus.isWaiting
    && !provenanceFocus;
  const isProvenanceFocusActive = provenanceFocus !== null;
  const recentLocalLatencySamples = transcripts
    .filter((item) => item.source === 'local' && typeof item.processingMs === 'number')
    .slice(-5);
  const localLatencySummary = liveLocalLatencySummary;
  const localLatencyByReason = ['rolling', 'hard-limit', 'silence'] as const;
  const localLatencyReasonSummary = localLatencyByReason
    .map((reason) => {
      const samples = recentLocalLatencySamples.filter((item) => item.flushReason === reason);
      if (samples.length === 0) {
        return null;
      }

      const average = samples.reduce((sum, item) => sum + (item.processingMs ?? 0), 0) / samples.length;
      return `${describeLocalFlushReason(reason)} ${formatLatencyMs(average)}`;
    })
    .filter(Boolean)
    .join(' · ');
  const localAdaptiveRecommendation = recommendLocalAdaptiveMode(localLatencySummary);
  const generationBottleneckSummary = buildGenerationBottleneckSummary(
    transcripts,
    queuedGenerationCount,
    localAggregationStatus.pendingCount
  );
  const generationBottleneckSnapshot = buildGenerationBottleneckSnapshot(generationBottleneckSummary);
  const runtimeActionPreview = runtimeDiagnostics?.actions.slice(0, 3) ?? [];
  const localAsrSessionDuration = localAsrStatus.sessionStartedAt ? Math.max(0, localAsrClock - localAsrStatus.sessionStartedAt) : null;
  const localAsrConnectedDuration = localAsrStatus.streamReadyAt ? Math.max(0, localAsrClock - localAsrStatus.streamReadyAt) : null;
  const exportableLocalAsrDiagnostics = resolveLocalAsrDiagnosticsSnapshot(localAsrClock);
  const comfyFrameAssets: ComfyFrameAsset[] = [];

  if (currentImage) {
    comfyFrameAssets.push({
      id: `current-${currentImage.id}`,
      title: '当前帧',
      detail: `${currentImage.style} · ${describeMatchedTopic(currentImage.matchedTopic)}`,
      imageUrl: currentImage.url,
      prompt: currentImage.prompt,
      matchedTopic: currentImage.matchedTopic,
      style: currentImage.style,
      timestamp: currentImage.timestamp,
      role: 'current',
    });
  }

  if (previousImage) {
    const previousRecord = sessionHistory.find((item) => item.imageUrl === previousImage);
    comfyFrameAssets.push({
      id: previousRecord ? `previous-${previousRecord.id}` : `previous-${previousImage}`,
      title: '上一帧',
      detail: previousRecord
        ? `${previousRecord.style} · ${describeMatchedTopic(previousRecord.matchedTopic)}`
        : '最近一次过渡前的画面',
      imageUrl: previousImage,
      prompt: previousRecord?.prompt,
      matchedTopic: previousRecord?.matchedTopic,
      style: previousRecord?.style,
      timestamp: previousRecord?.timestamp,
      role: 'previous',
    });
  }

  for (const item of sessionHistory) {
    if (comfyFrameAssets.some((asset) => asset.imageUrl === item.imageUrl)) {
      continue;
    }

    comfyFrameAssets.push({
      id: `history-${item.id}`,
      title: '最近输出',
      detail: `${item.style} · ${describeMatchedTopic(item.matchedTopic)}`,
      imageUrl: item.imageUrl,
      prompt: item.prompt,
      matchedTopic: item.matchedTopic,
      style: item.style,
      timestamp: item.timestamp,
      role: 'history',
    });

    if (comfyFrameAssets.length >= 4) {
      break;
    }
  }
  const continuityStatus = buildContinuityStatus(currentImage, previousImage, isGenerating);
  const continuityRecoveryHint = buildContinuityRecoveryHint(
    sessionHistory,
    previousImage,
    settings,
    autoRecoveryPlan
  );
  const continuityRecoverySnapshot = buildContinuityRecoverySnapshot(
    continuityRecoveryHint,
    sessionHistory,
    previousImage,
    settings,
    autoRecoveryPlan
  );
  const currentEnvValidation = runtimeDiagnostics?.currentEnvValidation ?? null;
  const runtimeLaunchpad = runtimeDiagnostics
    ? deriveRuntimeLaunchpad(runtimeDiagnostics, currentEnvValidation, importedEnvValidation)
    : null;
  const runtimeCapabilitySummary = runtimeDiagnostics
    ? deriveRuntimeCapabilitySummary(runtimeDiagnostics, runtimeLaunchpad, envRecheckResult)
    : null;
  const runtimeCapabilityActions = runtimeDiagnostics && runtimeCapabilitySummary
    ? deriveRuntimeCapabilityActionPlan(
        runtimeDiagnostics,
        runtimeLaunchpad,
        runtimeCapabilitySummary,
        envRecheckResult
      )
    : null;
  const runtimeLaunchpadQuickCommands = runtimeLaunchpad
    ? pickRuntimeLaunchpadQuickCommands(runtimeLaunchpad)
    : [];
  const currentRecommendationJourney = buildRecommendationJourneySummary(
    recommendationHistory,
    generationBottleneckSnapshot
  );
  const importedHealthRecommendationJourney = importedHealthReport
    ? buildRecommendationJourneySummary(
        importedRecommendationHistory,
        importedHealthReport.generationBottleneck ?? null
      )
    : null;
  const importedRuntimeRecommendationJourney = importedRuntimeDiagnostics
    ? buildRecommendationJourneySummary(
        importedRecommendationHistory,
        importedRuntimeDiagnostics.generationBottleneck ?? null
      )
    : null;
  const shouldShowFirstRunGuide = Boolean(
    runtimeDiagnostics
    && appState === 'idle'
    && !replayState.active
    && transcripts.length === 0
    && sessionHistory.length === 0
    && !importedRuntimeDiagnostics
    && !importedEnvValidation
  );
  const shouldShowPostRecheckQuickstart = Boolean(
    runtimeDiagnostics
    && envRecheckResult?.canDirectTrial
    && appState === 'idle'
    && !replayState.active
    && transcripts.length === 0
  );
  const shouldShowPostTrialGuide = Boolean(
    runtimeDiagnostics
    && sessionHistory.length > 0
    && appState === 'idle'
    && !replayState.active
    && !importedRuntimeDiagnostics
  );
  const shouldCompactFirstRunChrome = shouldShowFirstRunGuide && !replayState.active;
  const shouldCompactRuntimePanel = Boolean(
    runtimeDiagnostics
    && appState === 'idle'
    && !replayState.active
    && transcripts.length === 0
    && !importedRuntimeDiagnostics
  );
  const shouldCollapseExtendedRuntimeDetails = shouldCompactRuntimePanel;
  const shouldPreferRememberedRehearsalProfile = Boolean(
    runtimeDiagnostics && canPreferRehearsalProfile(runtimeDiagnostics, rehearsalProfileMemory)
  );
  const rehearsalProfileInvalidationReason = runtimeDiagnostics
    ? getRehearsalProfileInvalidationReason(runtimeDiagnostics, rehearsalProfileMemory)
    : null;
  const strategySourceSummary = deriveStrategySourceSummary(
    runtimeDiagnostics,
    settings,
    rehearsalProfileMemory,
    rehearsalProfileInvalidationReason,
    hadSavedSettingsOnLoad,
    hasAppliedInitialRuntimePreset
  );
  const currentProductHealthReport = runtimeDiagnostics
    ? buildProductHealthReportArtifact(
        runtimeDiagnostics,
        settings,
        currentStyle,
        exportableLocalAsrDiagnostics ?? null,
        autoRecoveryPlan,
        continuityRecoverySnapshot,
        generationBottleneckSnapshot,
        recommendationAdoption,
        recommendationHistory,
        runtimeCapabilitySummary,
        strategySourceSummary,
        strategySourceHistory
      )
    : null;

  useEffect(() => {
    if (!strategySourceSummary) {
      return;
    }

    const signature = `${strategySourceSummary.tone}|${strategySourceSummary.title}|${strategySourceSummary.policy}`;
    if (lastStrategySourceSignatureRef.current === signature) {
      return;
    }

    lastStrategySourceSignatureRef.current = signature;
    setStrategySourceHistory((prev) => {
      const nextEntry: StrategySourceHistoryEntry = {
        ...strategySourceSummary,
        observedAt: new Date().toISOString(),
      };
      const currentFirst = prev[0];
      if (
        currentFirst
        && currentFirst.tone === nextEntry.tone
        && currentFirst.title === nextEntry.title
        && currentFirst.policy === nextEntry.policy
      ) {
        return prev;
      }

      const next = [nextEntry, ...prev].slice(0, 12);
      saveStrategySourceHistory(next);
      return next;
    });
  }, [strategySourceSummary]);

  const exportLocalAsrDiagnostics = () => {
    if (!exportableLocalAsrDiagnostics) {
      setErrorMessage('当前还没有可导出的本地 ASR 诊断信息');
      return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadTextFile(
      `sonas-local-asr-diagnostics-${stamp}.md`,
      buildLocalAsrDiagnosticsMarkdown(exportableLocalAsrDiagnostics),
      'text/markdown'
    );
    setNoticeMessage('已导出本地 ASR 诊断报告');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  };

  const exportRuntimeDiagnosticsPackage = () => {
    if (!runtimeDiagnostics) {
      setErrorMessage('当前运行时诊断信息还没有准备好');
      return;
    }

    const artifact = buildRuntimeDiagnosticsExportArtifact(
      runtimeDiagnostics,
      settings,
      currentStyle,
      exportableLocalAsrDiagnostics ?? null,
      importedEnvValidation ?? runtimeDiagnostics.currentEnvValidation,
      envRecheckResult,
      autoRecoveryPlan,
      continuityRecoverySnapshot,
      generationBottleneckSnapshot,
      recommendationAdoption,
      recommendationHistory,
      runtimeCapabilitySummary,
      strategySourceSummary,
      strategySourceHistory
    );
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadJsonFile(`sonas-runtime-diagnostics-${stamp}.json`, artifact);
    setNoticeMessage('已导出运行时诊断包');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  };

  const resetContinuityContext = useCallback(() => {
    setPreviousImage(null);
    setNoticeMessage('已重置为首帧模式，下一次生成将不延续上一张图');
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, []);

  const applyContinuityRecoveryDelay = useCallback((generationDelay: AppSettings['generationDelay']) => {
    setSettings((prev) => ({
      ...prev,
      generationDelay,
    }));
    setNoticeMessage(`已切到${describeGenerationDelayMode(generationDelay)}节奏，下一轮会按更稳的出图节奏继续`);
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, []);

  const copyFrameAssetUrl = useCallback(async (asset: ComfyFrameAsset) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }

      await navigator.clipboard.writeText(asset.imageUrl);
      setCopiedFrameAssetId(asset.id);
      setNoticeMessage(`已复制${asset.title} URL`);
      window.setTimeout(() => setCopiedFrameAssetId((current) => current === asset.id ? null : current), 1600);
      window.setTimeout(() => setNoticeMessage(null), 2000);
    } catch {
      setErrorMessage('复制图片 URL 失败，请检查浏览器剪贴板权限');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const downloadFrameAssetImage = useCallback(async (asset: ComfyFrameAsset) => {
    try {
      const response = await fetch(asset.imageUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const extension = blob.type.includes('png')
        ? 'png'
        : blob.type.includes('jpeg')
          ? 'jpg'
          : blob.type.includes('webp')
            ? 'webp'
            : 'bin';
      const stamp = new Date(asset.timestamp ?? Date.now()).toISOString().replace(/[:.]/g, '-');
      downloadBlobFile(`sonas-${asset.role}-frame-${stamp}.${extension}`, blob);
      setDownloadedFrameAssetId(asset.id);
      setNoticeMessage(`已导出${asset.title}图片`);
      window.setTimeout(() => setDownloadedFrameAssetId((current) => current === asset.id ? null : current), 1800);
      window.setTimeout(() => setNoticeMessage(null), 2200);
    } catch {
      setErrorMessage('下载图片失败，请确认当前图片地址可访问');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const copyFrameAssetChecklist = useCallback(async (asset: ComfyFrameAsset) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }

      await navigator.clipboard.writeText(buildImg2ImgChecklistLines(asset).join('\n'));
      setCopiedFrameChecklistId(asset.id);
      setNoticeMessage(`已复制${asset.title} img2img 清单`);
      window.setTimeout(() => setCopiedFrameChecklistId((current) => current === asset.id ? null : current), 1600);
      window.setTimeout(() => setNoticeMessage(null), 2000);
    } catch {
      setErrorMessage('复制 img2img 清单失败，请检查浏览器剪贴板权限');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const copyFrameAssetPreflight = useCallback(async (asset: ComfyFrameAsset) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }

      await navigator.clipboard.writeText(buildImg2ImgPreflightLines(asset).join('\n'));
      setCopiedFramePreflightId(asset.id);
      setNoticeMessage(`已复制${asset.title}导入前检查项`);
      window.setTimeout(() => setCopiedFramePreflightId((current) => current === asset.id ? null : current), 1600);
      window.setTimeout(() => setNoticeMessage(null), 2000);
    } catch {
      setErrorMessage('复制导入前检查项失败，请检查浏览器剪贴板权限');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  const exportFrameAssetPack = useCallback((asset: ComfyFrameAsset) => {
    const stamp = new Date(asset.timestamp ?? Date.now()).toISOString().replace(/[:.]/g, '-');
    downloadTextFile(
      `sonas-${asset.role}-img2img-pack-${stamp}.md`,
      buildImg2ImgOperationPack(asset),
      'text/markdown'
    );
    setExportedFrameAssetId(asset.id);
    setNoticeMessage(`已导出${asset.title} img2img 操作包`);
    window.setTimeout(() => setExportedFrameAssetId((current) => current === asset.id ? null : current), 1800);
    window.setTimeout(() => setNoticeMessage(null), 2200);
  }, []);

  const exportFrameAssetBundle = useCallback(async (asset: ComfyFrameAsset) => {
    try {
      const response = await fetch(asset.imageUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const imageDataUrl = await blobToDataUrl(blob);
      const stamp = new Date(asset.timestamp ?? Date.now()).toISOString().replace(/[:.]/g, '-');
      const checklist = buildImg2ImgChecklistLines(asset);
      const preflight = buildImg2ImgPreflightLines(asset);
      const markdownPack = buildImg2ImgOperationPack(asset);

      downloadJsonFile(`sonas-${asset.role}-img2img-bundle-${stamp}.json`, {
        exportType: 'sonas-img2img-bundle',
        exportedAt: new Date().toISOString(),
        asset: {
          role: asset.role,
          title: asset.title,
          detail: asset.detail,
          imageUrl: asset.imageUrl,
          imageDataUrl,
          imageMimeType: blob.type || 'application/octet-stream',
          prompt: asset.prompt || '',
          matchedTopic: asset.matchedTopic || '',
          matchedTopicLabel: asset.matchedTopic ? describeMatchedTopic(asset.matchedTopic) : '',
          style: asset.style || '',
          timestamp: asset.timestamp || null,
        },
        handoff: {
          recommendedNode: 'LoadImage',
          checklist,
          preflight,
          markdownPack,
          note: 'Import the Sonas img2img workflow template, place this image into LoadImage, and keep the checkpoint aligned with COMFYUI_CHECKPOINT.',
        },
      });

      setExportedFrameBundleId(asset.id);
      setNoticeMessage(`已导出${asset.title} img2img 整包`);
      window.setTimeout(() => setExportedFrameBundleId((current) => current === asset.id ? null : current), 1800);
      window.setTimeout(() => setNoticeMessage(null), 2200);
    } catch {
      setErrorMessage('导出 img2img 整包失败，请确认当前图片地址可访问');
      window.setTimeout(() => setErrorMessage(null), 2400);
    }
  }, []);

  return (
    <div className="app">
      <header className="header">
        <div className="logo">
          <svg className="logo-icon" viewBox="0 0 100 100">
            <defs>
              <linearGradient id="logoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" style={{ stopColor: '#6366f1' }} />
                <stop offset="100%" style={{ stopColor: '#8b5cf6' }} />
              </linearGradient>
            </defs>
            <circle cx="50" cy="50" r="45" fill="url(#logoGrad)" />
            <path d="M30 40 Q50 25 70 40 L70 65 Q50 80 30 65 Z" fill="white" opacity="0.9" />
            <circle cx="50" cy="52" r="12" fill="url(#logoGrad)" />
            <circle cx="50" cy="52" r="6" fill="white" />
          </svg>
          <div>
            <div className="logo-text">声象 Sonas</div>
            <div className="logo-subtitle">Speech To Living Visuals</div>
          </div>
        </div>
        <div className="header-actions">
          <input
            ref={importInputRef}
            className="hidden-file-input"
            type="file"
            accept="application/json"
            onChange={(e) => void handleImportSession(e)}
          />
          <input
            ref={envImportInputRef}
            className="hidden-file-input"
            type="file"
            accept=".env,.local,text/plain"
            onChange={(e) => void handleImportEnvValidation(e)}
          />
          <button className="icon-btn" onClick={triggerImportSession} title="导入会话 / 诊断 JSON">
            ⇪
          </button>
          <button className="icon-btn" onClick={triggerImportEnvValidation} title="导入 .env.local 做校验">
            ≣
          </button>
          <button className="icon-btn" onClick={exportCurrentSession} title="导出会话 JSON">
            ⇩
          </button>
          <button className="icon-btn" onClick={() => void refreshRuntimeDiagnostics()} title="刷新运行状态">
            ↻
          </button>
          <button
            className={`icon-btn ${showDebug ? 'active' : ''}`}
            onClick={() => setShowDebug(!showDebug)}
            title="显示/隐藏调试信息"
          >
            🔧
          </button>
        </div>
      </header>

      <main className="main-content">
        <div className="canvas-section">
          <div className="canvas-meta">
            <div>
              <div className="canvas-title">实时画面</div>
              <div className="canvas-subtitle">
                {replayState.active
                  ? `${replayState.paused ? '已暂停在' : '正在复盘第'} ${replayState.index + 1} / ${replayState.total} 幕`
                  : shouldCompactFirstRunChrome && runtimeDiagnostics
                    ? `先按上方引导试跑 · 当前最该补：${runtimeDiagnostics.guidedPath.nextStepLabel}`
                    : `当前链路: ${runtimeDiagnostics?.activePipeline || '检测中...'}`
                }
              </div>
            </div>
            <div className="provider-pill">
              {shouldCompactFirstRunChrome && runtimeDiagnostics
                ? runtimeDiagnostics.workflow.mode === 'local'
                  ? '推荐先走本地 Whisper'
                  : runtimeDiagnostics.workflow.mode === 'browser'
                    ? '推荐先走浏览器语音'
                    : '推荐先走文本试跑'
                : currentProviderLabel}
            </div>
          </div>

          {replayState.active && (
            <div className="replay-toolbar">
              <div className="replay-controls">
                <button
                  className="replay-btn"
                  onClick={() => jumpReplayTo(Math.max(replayState.index - 1, 0))}
                  disabled={replayState.index === 0}
                  title="上一幕"
                >
                  ⏮
                </button>
                {replayState.paused ? (
                  <button className="replay-btn primary" onClick={resumeReplay} title="继续复盘">
                    ▶
                  </button>
                ) : (
                  <button className="replay-btn primary" onClick={pauseReplay} title="暂停复盘">
                    ⏸
                  </button>
                )}
                <button
                  className="replay-btn"
                  onClick={() => jumpReplayTo(Math.min(replayState.index + 1, replayState.total - 1))}
                  disabled={replayState.index >= replayState.total - 1}
                  title="下一幕"
                >
                  ⏭
                </button>
              </div>
              <div className="replay-progress">
                <span className="replay-progress-label">复盘进度</span>
                <input
                  className="replay-slider"
                  type="range"
                  min={0}
                  max={Math.max(replayState.total - 1, 0)}
                  step={1}
                  value={replayState.index}
                  onChange={(e) => jumpReplayTo(Number(e.target.value))}
                />
                <span className="replay-progress-meta">
                  {replayState.index + 1}/{replayState.total}
                </span>
              </div>
            </div>
          )}

          <div className={`continuity-strip mode-${continuityStatus.mode}`}>
            <div className="continuity-strip-copy">
              <span className="continuity-strip-title">{continuityStatus.title}</span>
              <span className="continuity-strip-detail">{continuityStatus.detail}</span>
              <span className="continuity-strip-detail continuity-strip-outcome">{continuityStatus.outcome}</span>
            </div>
            <div className="continuity-strip-actions">
              <span className="continuity-strip-badge">
                {continuityStatus.mode === 'continue' ? '延续上一帧' : '首帧模式'}
              </span>
              {continuityStatus.mode === 'continue' && (
                <button className="segment-btn" onClick={resetContinuityContext} title="下一次生成改为从首帧重新开始">
                  重置为首帧
                </button>
              )}
            </div>
          </div>

          {continuityRecoveryHint && (
            <div className={`continuity-recovery-card severity-${continuityRecoveryHint.severity}`}>
              <div className="continuity-recovery-copy">
                <span className="continuity-recovery-title">{continuityRecoveryHint.title}</span>
                <span className="continuity-recovery-detail">{continuityRecoveryHint.detail}</span>
                <div className="continuity-recovery-meta">
                  <span className="continuity-recovery-pill">{`建议节奏: ${continuityRecoveryHint.suggestedDelayLabel}`}</span>
                  <span className="continuity-recovery-pill subtle">{`当前节奏: ${continuityRecoveryHint.currentDelayLabel}`}</span>
                </div>
                <span className="continuity-recovery-detail continuity-recovery-rhythm">{continuityRecoveryHint.rhythmDetail}</span>
              </div>
              <div className="continuity-recovery-actions">
                {continuityRecoveryHint.shouldOfferApply && (
                  <button
                    className="segment-btn"
                    onClick={() => applyContinuityRecoveryDelay(continuityRecoveryHint.suggestedDelay)}
                    title="按当前连续编辑状态切到更稳的出图节奏"
                  >
                    {`切到${continuityRecoveryHint.suggestedDelayLabel}`}
                  </button>
                )}
                {continuityRecoveryHint.severity === 'recover' && (
                  <button className="segment-btn" onClick={resetContinuityContext} title="先从首帧重新建立连续编辑上下文">
                    先重置为首帧
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="canvas-container">
            {isTransitioning && previousImage && (
              <img
                src={previousImage}
                alt="Previous"
                className="canvas-image fading-out"
              />
            )}

            {currentImage ? (
              <>
                <img
                  src={currentImage.url}
                  alt="Generated"
                  className={`canvas-image ${isTransitioning ? 'fading-in' : ''}`}
                  onLoad={handleImageLoad}
                  style={{ opacity: isImageLoading ? 0.3 : 1 }}
                />
                {isImageLoading && (
                  <div className="canvas-loading">
                    <div className="loading-spinner"></div>
                    <span className="loading-text">匹配主题: {currentImage.matchedTopic}</span>
                  </div>
                )}
              </>
            ) : (
              <div className="canvas-placeholder">
                <svg className="canvas-placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
                <span>开始讲话，或直接输入一段文本生成画面</span>
                <span className="keyboard-hint">Ctrl + Space</span>
              </div>
            )}

            {isGenerating && !isImageLoading && !isTransitioning && (
              <div className="canvas-loading">
                <div className="loading-spinner"></div>
                <span className="loading-text">正在分析语义并生成画面...</span>
              </div>
            )}
          </div>

          {settings.showTranscription && (
            <div className="transcript-panel">
              <div className="transcript-header">
                <span>
                  📝 实时转写 / 文本输入
                  {provenanceFocus ? (
                    <span className="transcript-summary">{provenanceFocus.label}</span>
                  ) : settings.speechMode === 'local' && transcripts.length > 0 && (
                    <span className="transcript-summary">
                      {transcripts.filter(t => t.stage === 'pending' || !t.isFinal).length > 0
                        ? `处理中 ${transcripts.filter(t => t.stage === 'pending' || !t.isFinal).length} 段`
                        : localAggregationStatus.isWaiting
                          ? `正在聚合 ${localAggregationStatus.pendingCount} 段`
                        : '全部已完成'}
                    </span>
                  )}
                </span>
                <div className="transcript-actions-bar">
                  {provenanceFocus && (
                    <>
                      <button className="clear-btn" onClick={() => exportFocusedTranscriptChain('json')} title="导出当前聚焦链 JSON">
                        FJ
                      </button>
                      <button className="clear-btn" onClick={() => exportFocusedTranscriptChain('html')} title="导出当前聚焦链 HTML">
                        FH
                      </button>
                      <button className="clear-btn" onClick={clearProvenanceFocus} title="退出来源链聚焦">
                        返回全部
                      </button>
                    </>
                  )}
                  {transcripts.some(t => t.starred) && (
                    <>
                      <button className="clear-btn" onClick={exportStarredTranscripts} title="导出收藏片段 JSON">
                        ★
                      </button>
                      <button className="clear-btn" onClick={exportStarredStoryboardHtml} title="导出故事板 HTML">
                        HT
                      </button>
                    </>
                  )}
                  {transcripts.length > 0 && (
                    <button className="clear-btn" onClick={clearTranscripts} title="清空">
                      🗑️
                    </button>
                  )}
                </div>
              </div>
              <div className="transcript-list" ref={transcriptRef}>
                {visibleTranscripts.length === 0 && !shouldShowAggregationDraftCard ? (
                  <div className="transcript-item transcript-empty">
                    等待语音输入，或者在右侧文本框里先试一段描述。
                  </div>
                ) : (
                  <>
                    {visibleTranscripts.map(t => (
                      <div
                        key={t.id}
                        ref={(node) => {
                          transcriptItemRefs.current[t.id] = node;
                        }}
                        className={`transcript-item ${!t.isFinal ? 'interim' : ''} ${highlightedTranscriptIds.includes(t.id) ? 'highlighted' : ''}`}
                      >
                        <div className="transcript-line">
                          <span className="transcript-text">{t.text}</span>
                          <span className="transcript-actions">
                            <span className={`transcript-badge ${t.stage === 'failed' ? 'failed' : t.isFinal ? 'final' : 'pending'}`}>
                              {describeTranscriptStage(t)}
                            </span>
                            {t.isFinal && (
                              <button
                                className={`segment-btn ${t.starred ? 'active' : ''}`}
                                onClick={() => toggleTranscriptStar(t.id)}
                                title={t.starred ? '取消收藏该分段' : '收藏该分段'}
                              >
                                {t.starred ? '已收藏' : '收藏'}
                              </button>
                            )}
                            {t.isFinal && t.stage !== 'failed' && (
                              <button
                                className="segment-btn"
                                onClick={() => void regenerateFromTranscript(t)}
                                disabled={appState === 'processing' || appState === 'generating'}
                                title="基于这一段重新生成画面"
                              >
                                重生成
                              </button>
                            )}
                            {t.source === 'local' && t.stage === 'failed' && (
                              <button
                                className="retry-btn"
                                onClick={() => void retryLocalTranscript(t.id)}
                                title="重新提交这一段"
                              >
                                重试
                              </button>
                            )}
                          </span>
                        </div>
                        <div className="transcript-meta">
                          <span>{formatTranscriptTime(t.timestamp)}</span>
                          <span>{describeTranscriptSource(t)}</span>
                          {describeTranscriptFlushReason(t.flushReason) && (
                            <span>{describeTranscriptFlushReason(t.flushReason)}</span>
                          )}
                          {t.origin === 'aggregation-draft' && typeof t.originTranscriptIds?.length === 'number' && t.originTranscriptIds.length > 0 && (
                            <span>{`源自 ${t.originTranscriptIds.length} 条 Whisper 分段`}</span>
                          )}
                          {typeof t.processingMs === 'number' && (
                            <span>{`${(t.processingMs / 1000).toFixed(1)}s`}</span>
                          )}
                          {typeof t.attempts === 'number' && t.attempts > 1 && (
                            <span>{`重试 ${t.attempts} 次`}</span>
                          )}
                        </div>
                        {t.errorDetail && (
                          <div className="transcript-error-detail">
                            {t.errorDetail}
                          </div>
                        )}
                        {t.generatedMatchedTopic && (
                          <div className="transcript-linked-output">
                            <span className="linked-output-badge">关联画面</span>
                            <span>{describeMatchedTopic(t.generatedMatchedTopic)}</span>
                          </div>
                        )}
                        {t.generatedDecision && (
                          <div className="transcript-linked-output">
                            <span className="linked-output-badge">调度策略</span>
                            <span>{describeGenerationDecision(t.generatedDecision)}</span>
                          </div>
                        )}
                        {t.generatedTimeline && (
                          <div className="transcript-linked-output">
                            <span className="linked-output-badge">链路耗时</span>
                            <span>{describeGenerationTimeline(t.generatedTimeline)}</span>
                          </div>
                        )}
                        {isProvenanceFocusActive && (t.generatedImageUrl || t.generatedPrompt || t.generatedMatchedTopic || t.generatedDecision || t.generatedTimeline) && (
                          <div className="transcript-focus-preview">
                            {t.generatedImageUrl && (
                              <img
                                className="transcript-focus-thumb"
                                src={t.generatedImageUrl}
                                alt="Linked visual"
                              />
                            )}
                            <div className="transcript-focus-copy">
                              {t.generatedMatchedTopic && (
                                <span className="transcript-focus-topic">{describeMatchedTopic(t.generatedMatchedTopic)}</span>
                              )}
                              {t.generatedDecision && (
                                <span className="transcript-focus-prompt">{buildGenerationDecisionDetail(t.generatedDecision) || describeGenerationDecision(t.generatedDecision)}</span>
                              )}
                              {t.generatedTimeline && (
                                <span className="transcript-focus-prompt">{buildGenerationTimelineDetail(t.generatedTimeline) || describeGenerationTimeline(t.generatedTimeline)}</span>
                              )}
                              {t.generatedPrompt && (
                                <span className="transcript-focus-prompt">{summarizePrompt(t.generatedPrompt) || t.generatedPrompt}</span>
                              )}
                            </div>
                          </div>
                        )}
                        {t.origin === 'aggregation-draft' && t.originTranscriptIds && t.originTranscriptIds.length > 0 && (
                          <div className="transcript-linked-output">
                            <span className="linked-output-badge">来源链</span>
                            <button
                              className="transcript-link-btn"
                              onClick={() => focusEditedTranscriptChain(t)}
                              title="定位并高亮来源 Whisper 分段"
                            >
                              {`查看 ${t.originTranscriptIds.length} 条来源分段`}
                            </button>
                          </div>
                        )}
                        {t.aggregatedIntoId && (
                          <div className="transcript-linked-output">
                            <span className="linked-output-badge">来源链</span>
                            <button
                              className="transcript-link-btn"
                              onClick={() => focusSourceTranscriptChain(t)}
                              title="定位并高亮对应编辑稿"
                            >
                              查看对应编辑稿
                            </button>
                          </div>
                        )}
                        {t.starred && (
                          <div className="chapter-editor">
                            <input
                              className="chapter-input"
                              value={t.chapterTitle || ''}
                              onChange={(e) => updateTranscriptChapterTitle(t.id, e.target.value)}
                              placeholder="章节标题"
                            />
                            <div className="chapter-actions">
                              <span className="chapter-order">{`章节 ${t.starOrder ?? '-'}`}</span>
                              <button
                                className="chapter-btn"
                                onClick={() => moveStarredTranscript(t.id, 'up')}
                                disabled={(t.starOrder ?? 1) <= 1}
                                title="上移章节"
                              >
                                ↑
                              </button>
                              <button
                                className="chapter-btn"
                                onClick={() => moveStarredTranscript(t.id, 'down')}
                                disabled={(t.starOrder ?? 0) >= transcripts.filter(item => item.starred).length}
                                title="下移章节"
                              >
                                ↓
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    {shouldShowAggregationDraftCard && (
                      <div className="transcript-item interim aggregation-draft">
                        <div className="transcript-line">
                          <span className="transcript-text">{localAggregationStatus.draftText}</span>
                          <span className="transcript-actions">
                            <span className="transcript-badge pending">聚合中</span>
                            <button
                              className="segment-btn"
                              onClick={generateFromAggregationDraft}
                              title="立即用当前草稿生成画面"
                            >
                              立即出图
                            </button>
                            <button
                              className="segment-btn"
                              onClick={sendAggregationDraftToEditor}
                              title="放入文本兜底区后再修改生成"
                            >
                              编辑后生成
                            </button>
                            <button
                              className="retry-btn"
                              onClick={discardAggregationDraft}
                              title="丢弃当前聚合草稿"
                            >
                              丢弃
                            </button>
                          </span>
                        </div>
                        <div className="transcript-meta">
                          <span>{formatTime(Date.now())}</span>
                          <span>聚合草稿</span>
                          <span>{`暂存 ${localAggregationStatus.pendingCount} 段`}</span>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {showDebug && debugInfo && (
            <div className="debug-panel">
              <div className="debug-header">
                <span>🔍 调试信息</span>
                {speechCorrectionService.isAvailable() && (
                  <span className="debug-badge ai-badge">AI纠错</span>
                )}
              </div>
              <div className="debug-content">
                <div className="debug-item">
                  <span className="debug-label">原始识别</span>
                  <span className={`debug-value ${debugInfo.wasModified ? 'text-error' : ''}`}>
                    {debugInfo.transcript}
                  </span>
                </div>
                {debugInfo.normalized !== debugInfo.transcript && (
                  <div className="debug-item">
                    <span className="debug-label">术语标准化后</span>
                    <span className="debug-value">{debugInfo.normalized}</span>
                  </div>
                )}
                {debugInfo.wasModified && (
                  <div className="debug-item">
                    <span className="debug-label">AI纠错后</span>
                    <span className="debug-value text-corrected">{debugInfo.corrected}</span>
                  </div>
                )}
                {debugInfo.glossaryReplacements.length > 0 && (
                  <div className="debug-item">
                    <span className="debug-label">术语替换</span>
                    <span className="debug-value tags">
                      {debugInfo.glossaryReplacements.map((item, index) => (
                        <span key={`${item.from}-${item.to}-${index}`} className="tag">
                          {item.from} → {item.to}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                <div className="debug-item">
                  <span className="debug-label">语义提供方</span>
                  <span className="debug-value">{debugInfo.languageProvider}</span>
                </div>
                {debugInfo.asrHotwords && (
                  <div className="debug-item">
                    <span className="debug-label">ASR 热词</span>
                    <span className="debug-value">{debugInfo.asrHotwords}</span>
                  </div>
                )}
                {debugInfo.sceneDescription && (
                  <div className="debug-item">
                    <span className="debug-label">场景描述</span>
                    <span className="debug-value text-scene">{debugInfo.sceneDescription}</span>
                  </div>
                )}
                <div className="debug-item">
                  <span className="debug-label">关键词</span>
                  <span className="debug-value tags">
                    {debugInfo.keywords.map((k, i) => (
                      <span key={i} className="tag">{k}</span>
                    ))}
                  </span>
                </div>
                <div className="debug-item">
                  <span className="debug-label">匹配主题</span>
                  <span className="debug-value tags">
                    <span className="tag topic">{debugInfo.matchedTopic}</span>
                  </span>
                </div>
                <div className="debug-item">
                  <span className="debug-label">生成 Prompt</span>
                  <span className="debug-value prompt">{debugInfo.prompt}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="sidebar">
          <div className="runtime-panel" ref={runtimePanelRef}>
            <div className="panel-title">运行态与接线</div>
            {runtimeDiagnostics && (
              <div className={`runtime-readiness runtime-readiness-${runtimeDiagnostics.readiness.tone}`}>
                <div className="runtime-readiness-header">
                  <div className="runtime-readiness-label">{runtimeDiagnostics.readiness.label}</div>
                  <div className="runtime-readiness-score">{`${runtimeDiagnostics.readiness.score}/100`}</div>
                </div>
                <div className="runtime-readiness-detail">{runtimeDiagnostics.readiness.detail}</div>
              </div>
            )}
            {runtimeCapabilitySummary && (
              <div className={`runtime-capability-card runtime-capability-${runtimeCapabilitySummary.tone}`}>
                <div className="runtime-capability-head">
                  <div className="runtime-capability-title">{runtimeCapabilitySummary.title}</div>
                  <span className="runtime-capability-badge">{runtimeCapabilitySummary.pipelineLabel}</span>
                </div>
                <div className="runtime-capability-detail">{runtimeCapabilitySummary.detail}</div>
                <div className="runtime-capability-grid">
                  {runtimeCapabilitySummary.items.map((item) => (
                    <div key={item.label} className={`runtime-capability-item tone-${item.tone}`}>
                      <span>{item.label}</span>
                      <strong>{item.value}</strong>
                    </div>
                  ))}
                </div>
                {runtimeCapabilitySummary.blocker && (
                  <div className="runtime-capability-blocker">{`当前瓶颈：${runtimeCapabilitySummary.blocker}`}</div>
                )}
              </div>
            )}
            {strategySourceSummary && (
              <div className={`runtime-strategy-card runtime-strategy-${strategySourceSummary.tone}`}>
                <div className="runtime-strategy-title">{strategySourceSummary.title}</div>
                <div className="runtime-strategy-detail">{strategySourceSummary.detail}</div>
                <div className="runtime-strategy-policy">{strategySourceSummary.policy}</div>
                {strategySourceHistory.length > 1 && (
                  <div className="runtime-strategy-timeline">
                    <div className="runtime-strategy-timeline-title">最近策略变更</div>
                    {strategySourceHistory.slice(0, 4).map((item, index) => (
                      <div key={`runtime-strategy-history-${index}`} className="runtime-strategy-timeline-item">
                        {`${item.observedAt} · ${item.title}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {runtimeDiagnostics && runtimeLaunchpad && (
              <div className={`runtime-launchpad-card runtime-launchpad-${runtimeDiagnostics.readiness.tone}`}>
                <div className="runtime-launchpad-head">
                  <div className="runtime-launchpad-title">{runtimeLaunchpad.title}</div>
                  <span className="runtime-launchpad-badge">{runtimeLaunchpad.badge}</span>
                </div>
                <div className="runtime-launchpad-summary">{runtimeLaunchpad.summary}</div>
                <div className="runtime-launchpad-next">
                  <div className="runtime-launchpad-next-title">{runtimeLaunchpad.nextTitle}</div>
                  <div className="runtime-launchpad-next-detail">{runtimeLaunchpad.nextDetail}</div>
                </div>
                <div className="runtime-launchpad-metrics">
                  {runtimeLaunchpad.metrics.map((metric) => (
                    <div key={metric.label} className={`runtime-launchpad-metric tone-${metric.tone}`}>
                      <span>{metric.label}</span>
                      <strong>{metric.value}</strong>
                    </div>
                  ))}
                </div>
                <div className="runtime-launchpad-list">
                  {runtimeLaunchpad.blockers.map((item, index) => (
                    <div key={`launchpad-${index}`} className="runtime-launchpad-item">
                      {item}
                    </div>
                  ))}
                </div>
                {runtimeLaunchpad.primaryCommands.length > 0 && (
                  <div className="runtime-launchpad-section">
                    <div className="runtime-launchpad-section-title">现在先执行</div>
                    {renderRuntimeCommands(runtimeLaunchpad.primaryCommands)}
                  </div>
                )}
                <div className="runtime-launchpad-section">
                  <div className="runtime-launchpad-section-title">{runtimeLaunchpad.verifyTitle}</div>
                  <div className="runtime-launchpad-verify-detail">{runtimeLaunchpad.verifyDetail}</div>
                  {runtimeLaunchpad.verifyCommands.length > 0 && renderRuntimeCommands(runtimeLaunchpad.verifyCommands)}
                </div>
                {runtimeCapabilityActions && (
                  <div className="runtime-launchpad-actions">
                    <button
                      className="runtime-workflow-btn"
                      onClick={() => handleRuntimeCapabilityAction(runtimeCapabilityActions.primary)}
                      disabled={isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary)}
                    >
                      {isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary) ? '复验中...' : runtimeCapabilityActions.primary.label}
                    </button>
                    {runtimeCapabilityActions.secondary.slice(0, 2).map((action) => (
                      <button
                        key={`launchpad-${action.kind}-${action.label}`}
                        className="runtime-launchpad-btn secondary"
                        onClick={() => handleRuntimeCapabilityAction(action)}
                        disabled={isRuntimeCapabilityActionDisabled(action)}
                      >
                        {isRuntimeCapabilityActionDisabled(action) ? '复验中...' : action.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {mainlineRecoveryFollowup && (
              <div className={`runtime-mainline-followup-card phase-${mainlineRecoveryFollowup.phase}`}>
                <div className="runtime-mainline-followup-head">
                  <div className="runtime-mainline-followup-title">{mainlineRecoveryFollowup.title}</div>
                  <span className="runtime-mainline-followup-badge">{mainlineRecoveryFollowup.profileLabel}</span>
                </div>
                <div className="runtime-mainline-followup-detail">{mainlineRecoveryFollowup.detail}</div>
                <div className="runtime-mainline-followup-actions">
                  {mainlineRecoveryFollowup.phase === 'copied' && (
                    <button className="runtime-workflow-btn" onClick={triggerImportEnvValidation}>
                      导入 .env.local 做对照
                    </button>
                  )}
                  <button
                    className={mainlineRecoveryFollowup.phase === 'validated' ? 'runtime-workflow-btn' : 'runtime-launchpad-btn secondary'}
                    onClick={() => void recheckRuntimeAfterEnvUpdate()}
                    disabled={isEnvRechecking}
                  >
                    {isEnvRechecking ? '复验中...' : '立即复验'}
                  </button>
                </div>
              </div>
            )}
            {runtimeDiagnostics && (!shouldCompactRuntimePanel || showExtendedRuntimePanel) && (
              <div className="runtime-machine-card">
                <div className="runtime-machine-head">
                  <div className="runtime-machine-title">{runtimeDiagnostics.machinePreset.title}</div>
                  <span className="runtime-machine-badge">本机直连</span>
                </div>
                <div className="runtime-machine-detail">{runtimeDiagnostics.machinePreset.detail}</div>
                <div className="runtime-machine-list">
                  {runtimeDiagnostics.machinePreset.highlights.map((item, index) => (
                    <div key={`machine-${index}`} className="runtime-machine-item">
                      {item}
                    </div>
                  ))}
                </div>
                {renderRuntimeCommands([runtimeDiagnostics.machinePreset.envCommand])}
                {runtimeDiagnostics.machinePreset.commands.length > 0 && renderRuntimeCommands(runtimeDiagnostics.machinePreset.commands)}
              </div>
            )}
            {importedEnvValidation && (
              <div className="runtime-env-validation-card">
                <div className="runtime-env-validation-head">
                  <div className="runtime-env-validation-title">导入的 .env.local 校验</div>
                  <span className="runtime-env-validation-badge">{`${importedEnvValidation.score} 分`}</span>
                </div>
                <div className="runtime-env-validation-detail">{`${importedEnvValidation.sourceName} · ${importedEnvValidation.matchedCount}/${importedEnvValidation.actionableCount} 项已对齐`}</div>
                {importedEnvValidation.repairItemCount > 0 && (
                  <div className="runtime-env-validation-detail">{`建议最小修正 ${importedEnvValidation.repairItemCount} 项，再回到启动清单继续验证。`}</div>
                )}
                <div className="runtime-env-validation-summary">{importedEnvValidation.summary}</div>
                <button
                  className="runtime-env-validation-refresh-btn"
                  onClick={() => void recheckRuntimeAfterEnvUpdate()}
                  disabled={isEnvRechecking}
                >
                  {isEnvRechecking ? '复验中...' : '我已应用配置，立即复验'}
                </button>
                <div className="runtime-env-validation-next">
                  <div className="runtime-env-validation-next-title">{importedEnvValidation.nextCheckTitle}</div>
                  <div className="runtime-env-validation-next-detail">{importedEnvValidation.nextCheckDetail}</div>
                  {importedEnvValidation.nextCheckCommands.length > 0 && renderRuntimeCommands(importedEnvValidation.nextCheckCommands)}
                </div>
                {envRecheckResult && (
                  renderEnvRecheckCard(envRecheckResult, 'env-recheck')
                )}
                <div className="runtime-env-validation-list">
                  {importedEnvValidation.items.map((item) => (
                    <div key={`${importedEnvValidation.sourceName}-${item.key}`} className={`runtime-env-validation-item runtime-env-validation-item-${item.status}`}>
                      <div className="runtime-env-validation-item-head">
                        <div className="runtime-env-validation-item-key">{item.key}</div>
                        <span className={`runtime-env-validation-item-badge ${item.status}`}>
                          {item.status === 'match' ? '匹配' : item.status === 'missing' ? '缺失' : item.status === 'different' ? '不一致' : '可选'}
                        </span>
                      </div>
                      <div className="runtime-env-validation-item-detail">{item.detail}</div>
                      <div className="runtime-env-validation-item-values">{`期望: ${item.expected || '(空)'}`}</div>
                      <div className="runtime-env-validation-item-values">{`当前: ${item.actual || '(空)'}`}</div>
                    </div>
                  ))}
                </div>
                {importedEnvValidation.commands.length > 0 && renderRuntimeCommands(importedEnvValidation.commands)}
              </div>
            )}
            {runtimeDiagnostics && currentEnvValidation && (
              <div className="runtime-env-validation-card">
                <div className="runtime-env-validation-head">
                  <div className="runtime-env-validation-title">当前生效配置校验</div>
                  <span className="runtime-env-validation-badge">{`${currentEnvValidation.score} 分`}</span>
                </div>
                <div className="runtime-env-validation-detail">{`${currentEnvValidation.sourceName} · ${currentEnvValidation.matchedCount}/${currentEnvValidation.actionableCount} 项已对齐`}</div>
                {currentEnvValidation.repairItemCount > 0 && (
                  <div className="runtime-env-validation-detail">{`当前建议最小修正 ${currentEnvValidation.repairItemCount} 项，再立即复验。`}</div>
                )}
                <div className="runtime-env-validation-summary">{currentEnvValidation.summary}</div>
                <button
                  className="runtime-env-validation-refresh-btn"
                  onClick={() => void recheckRuntimeAfterEnvUpdate()}
                  disabled={isEnvRechecking}
                >
                  {isEnvRechecking ? '复验中...' : '我已应用配置，立即复验'}
                </button>
                <div className="runtime-env-validation-next">
                  <div className="runtime-env-validation-next-title">{currentEnvValidation.nextCheckTitle}</div>
                  <div className="runtime-env-validation-next-detail">{currentEnvValidation.nextCheckDetail}</div>
                  {currentEnvValidation.nextCheckCommands.length > 0 && renderRuntimeCommands(currentEnvValidation.nextCheckCommands)}
                </div>
                {envRecheckResult && (
                  renderEnvRecheckCard(envRecheckResult, 'current-env-recheck')
                )}
                <div className="runtime-env-validation-list">
                  {currentEnvValidation.items.map((item) => (
                    <div key={`${currentEnvValidation.sourceName}-${item.key}`} className={`runtime-env-validation-item runtime-env-validation-item-${item.status}`}>
                      <div className="runtime-env-validation-item-head">
                        <div className="runtime-env-validation-item-key">{item.key}</div>
                        <span className={`runtime-env-validation-item-badge ${item.status}`}>
                          {item.status === 'match' ? '匹配' : item.status === 'missing' ? '缺失' : item.status === 'different' ? '不一致' : '可选'}
                        </span>
                      </div>
                      <div className="runtime-env-validation-item-detail">{item.detail}</div>
                      <div className="runtime-env-validation-item-values">{`期望: ${item.expected || '(空)'}`}</div>
                      <div className="runtime-env-validation-item-values">{`当前: ${item.actual || '(空)'}`}</div>
                    </div>
                  ))}
                </div>
                {currentEnvValidation.commands.length > 0 && renderRuntimeCommands(currentEnvValidation.commands)}
              </div>
            )}
            {runtimeDiagnostics && shouldCompactRuntimePanel && (
              <div className="runtime-advanced-card">
                <button
                  className="runtime-advanced-toggle"
                  onClick={() => setShowExtendedRuntimePanel((prev) => !prev)}
                >
                  <span>完整诊断与模型建议</span>
                  <span>{showExtendedRuntimePanel ? '收起' : '展开'}</span>
                </button>
                <div className="runtime-advanced-detail">
                  首次进入建议先完成上面的首要动作；这里保留完整的本机模板、启动路径、模型档位和深入排障信息。
                </div>
              </div>
            )}
            {runtimeDiagnostics && (!shouldCompactRuntimePanel || showExtendedRuntimePanel) && (
              <>
            {runtimeDiagnostics && (
              <div className="runtime-machine-checklist-card">
                <div className="runtime-machine-checklist-head">
                  <div className="runtime-machine-checklist-title">{runtimeDiagnostics.machineChecklist.title}</div>
                  <span className="runtime-machine-checklist-badge">
                    {`${runtimeDiagnostics.machineChecklist.completedSteps}/${runtimeDiagnostics.machineChecklist.totalSteps}`}
                  </span>
                </div>
                <div className="runtime-machine-checklist-detail">{runtimeDiagnostics.machineChecklist.detail}</div>
                <div className="runtime-machine-checklist-next">{`下一步：${runtimeDiagnostics.machineChecklist.nextAction}`}</div>
                <div className="runtime-machine-checklist-list">
                  {runtimeDiagnostics.machineChecklist.steps.map((step, index) => (
                    <div key={step.id} className={`runtime-machine-checklist-step runtime-machine-checklist-step-${step.status}`}>
                      <div className="runtime-machine-checklist-step-head">
                        <div className="runtime-machine-checklist-step-title">{`${index + 1}. ${step.title}`}</div>
                        <span className={`runtime-machine-checklist-step-badge ${step.status}`}>
                          {step.status === 'done' ? '已完成' : step.status === 'current' ? '进行中' : '待处理'}
                        </span>
                      </div>
                      <div className="runtime-machine-checklist-step-detail">{step.detail}</div>
                      {step.commands.length > 0 && renderRuntimeCommands(step.commands)}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-guide-card">
                <div className="runtime-guide-head">
                  <div className="runtime-guide-title">{runtimeDiagnostics.guidedPath.title}</div>
                  <span className="runtime-guide-badge">{`${runtimeDiagnostics.guidedPath.remainingSteps} 步待完成`}</span>
                </div>
                <div className="runtime-guide-detail">{runtimeDiagnostics.guidedPath.detail}</div>
                <div className="runtime-guide-next">{`下一步：${runtimeDiagnostics.guidedPath.nextStepLabel}`}</div>
                <div className="runtime-guide-unlock">{runtimeDiagnostics.guidedPath.unlocks}</div>
                <div className="runtime-guide-list">
                  {runtimeDiagnostics.guidedPath.rationale.map((item, index) => (
                    <div key={`${runtimeDiagnostics.guidedPath.profileId}-${index}`} className="runtime-guide-item">
                      {item}
                    </div>
                  ))}
                </div>
                {renderRuntimeCommands(runtimeDiagnostics.guidedPath.commands)}
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-workflow-card">
                <div className="runtime-workflow-title">{runtimeDiagnostics.workflow.title}</div>
                <div className="runtime-workflow-detail">{runtimeDiagnostics.workflow.detail}</div>
                <button className="runtime-workflow-btn" onClick={applyRuntimeWorkflowSuggestion}>
                  {runtimeDiagnostics.workflow.actionLabel}
                </button>
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-starter-card">
                <div className="runtime-starter-head">
                  <div className="runtime-starter-title">{runtimeDiagnostics.starterKit.title}</div>
                  <div className="runtime-section-head-actions">
                    <span className="runtime-starter-badge">{runtimeDiagnostics.starterKit.id === 'balanced' ? '默认推荐' : runtimeDiagnostics.starterKit.id === 'starter' ? '轻量优先' : '高质量'}</span>
                    {shouldCollapseExtendedRuntimeDetails && (
                      <button
                        className="runtime-section-toggle"
                        onClick={() => setShowStarterKitDetails((prev) => !prev)}
                      >
                        {showStarterKitDetails ? '收起细节' : '展开细节'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="runtime-starter-detail">{runtimeDiagnostics.starterKit.detail}</div>
                <div className="runtime-starter-summary">{runtimeDiagnostics.starterKit.summary}</div>
                {(!shouldCollapseExtendedRuntimeDetails || showStarterKitDetails) && (
                  <div className="runtime-image-guide">
                    <div className="runtime-image-guide-title">{runtimeDiagnostics.starterKit.imageGuide.title}</div>
                    <div className="runtime-image-guide-detail">{runtimeDiagnostics.starterKit.imageGuide.detail}</div>
                    <div className="runtime-image-guide-list">
                      {runtimeDiagnostics.starterKit.imageGuide.steps.map((item, index) => (
                        <div key={`${runtimeDiagnostics.starterKit.id}-image-guide-${index}`} className="runtime-image-guide-item">
                          {item}
                        </div>
                      ))}
                    </div>
                    <div className="runtime-image-guide-section">
                      <div className="runtime-image-guide-section-title">当前默认支持</div>
                      <div className="runtime-image-guide-list">
                        {runtimeDiagnostics.starterKit.imageGuide.supported.map((item, index) => (
                          <div key={`${runtimeDiagnostics.starterKit.id}-image-supported-${index}`} className="runtime-image-guide-item">
                            {item}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="runtime-image-guide-section">
                      <div className="runtime-image-guide-section-title">暂不建议塞进默认链路</div>
                      <div className="runtime-image-guide-list">
                        {runtimeDiagnostics.starterKit.imageGuide.cautions.map((item, index) => (
                          <div key={`${runtimeDiagnostics.starterKit.id}-image-caution-${index}`} className="runtime-image-guide-item">
                            {item}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="runtime-image-guide-section">
                      <div className="runtime-image-guide-section-title">txt2img 模板怎么用</div>
                      <div className="runtime-image-guide-list">
                        {runtimeDiagnostics.starterKit.imageGuide.txt2imgUsage.map((item, index) => (
                          <div key={`${runtimeDiagnostics.starterKit.id}-txt2img-${index}`} className="runtime-image-guide-item">
                            {item}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="runtime-image-guide-section">
                      <div className="runtime-image-guide-section-title">img2img 模板怎么用</div>
                      <div className="runtime-image-guide-list">
                        {runtimeDiagnostics.starterKit.imageGuide.img2imgUsage.map((item, index) => (
                          <div key={`${runtimeDiagnostics.starterKit.id}-img2img-${index}`} className="runtime-image-guide-item">
                            {item}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                {renderRuntimeCommands([runtimeDiagnostics.starterKit.envCommand])}
                {renderRuntimeCommands(runtimeDiagnostics.starterKit.commands)}
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-actions">
                <div className="runtime-actions-title">建议 .env.local 片段</div>
                <div className="runtime-action-list">
                  {runtimeDiagnostics.envPresets.map((preset) => (
                    <div key={preset.id} className="runtime-action runtime-action-recommended">
                      <div className="runtime-action-head">
                        <span className="runtime-action-title">{preset.title}</span>
                      </div>
                      <div className="runtime-action-detail">{preset.detail}</div>
                      {renderRuntimeCommands([{ id: preset.id, label: '复制片段', command: preset.command }])}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {runtimeActionPreview.length > 0 && (
              <div className="runtime-actions">
                <div className="runtime-actions-title">当前最该处理</div>
                <div className="runtime-action-list">
                  {runtimeActionPreview.map((action) => (
                    <div key={action.id} className={`runtime-action runtime-action-${action.priority}`}>
                      <div className="runtime-action-head">
                        <span className="runtime-action-title">{action.title}</span>
                        <span className={`runtime-action-priority ${action.priority}`}>{action.priority === 'critical' ? '优先' : '建议'}</span>
                      </div>
                      <div className="runtime-action-detail">{action.detail}</div>
                      {action.commands && action.commands.length > 0 && renderRuntimeCommands(action.commands)}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-setup">
                <div className="runtime-actions-title">首次启动路径</div>
                <div className="runtime-setup-list">
                  {runtimeDiagnostics.onboarding.map((step, index) => (
                    <div key={step.id} className={`runtime-setup-item status-${step.status === 'done' ? 'done' : step.status === 'current' ? 'pending' : 'fallback'}`}>
                      <div className="runtime-setup-head">
                        <div className="runtime-setup-title">
                          <span className="runtime-setup-index">{index + 1}</span>
                          <span>{step.title}</span>
                        </div>
                        <span className={`runtime-setup-status ${step.status === 'done' ? 'done' : step.status === 'current' ? 'pending' : 'fallback'}`}>
                          {step.status === 'done' ? '已解锁' : step.status === 'current' ? '下一步' : '后续'}
                        </span>
                      </div>
                      <div className="runtime-setup-detail">{step.detail}</div>
                      <div className="runtime-unlock-detail">{step.unlocks}</div>
                      {step.commands.length > 0 && renderRuntimeCommands(step.commands)}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-setup">
                <div className="runtime-actions-title">启动清单</div>
                <div className="runtime-setup-list">
                  {runtimeDiagnostics.setup.map((item, index) => (
                    <div key={item.id} className={`runtime-setup-item status-${item.status}`}>
                      <div className="runtime-setup-head">
                        <div className="runtime-setup-title">
                          <span className="runtime-setup-index">{index + 1}</span>
                          <span>{item.title}</span>
                        </div>
                        <span className={`runtime-setup-status ${item.status}`}>
                          {item.status === 'done' ? '已就绪' : item.status === 'fallback' ? '可回退' : '待处理'}
                        </span>
                      </div>
                      <div className="runtime-setup-detail">{item.detail}</div>
                      {item.commands && item.commands.length > 0 && renderRuntimeCommands(item.commands)}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {runtimeDiagnostics && (
              <div className="runtime-models">
                <div className="runtime-models-head">
                  <div className="runtime-actions-title">推荐单机模型栈</div>
                  {shouldCollapseExtendedRuntimeDetails && (
                    <button
                      className="runtime-section-toggle"
                      onClick={() => setShowModelStackDetails((prev) => !prev)}
                    >
                      {showModelStackDetails ? '收起档位' : '展开档位'}
                    </button>
                  )}
                </div>
                {(!shouldCollapseExtendedRuntimeDetails || showModelStackDetails) && (
                  <div className="runtime-model-list">
                    {runtimeDiagnostics.modelProfiles.map((profile) => (
                      <div key={profile.id} className={`runtime-model-card status-${profile.status}`}>
                      <div className="runtime-model-head">
                        <div>
                          <div className="runtime-model-title">
                            <span>{profile.label}</span>
                            <span className={`runtime-model-status ${profile.status}`}>
                              {profile.status === 'active' ? '当前接近此档' : profile.status === 'recommended' ? '推荐' : '可选'}
                            </span>
                          </div>
                          <div className="runtime-model-audience">{profile.audience}</div>
                        </div>
                      </div>
                      <div className="runtime-model-rollout">{profile.rollout}</div>
                      <div className="runtime-model-summary">
                        {`${profile.deploymentLabel} · ${profile.deploymentDetail}`}
                      </div>
                      <div className="runtime-model-summary">{profile.summary}</div>
                      <div className="runtime-model-specs">
                        <div className="runtime-model-spec"><span>ASR</span><strong>{profile.asrModel}</strong></div>
                        <div className="runtime-model-spec"><span>LLM</span><strong>{profile.llmModel}</strong></div>
                        <div className="runtime-model-spec"><span>图像</span><strong>{profile.imageModel}</strong></div>
                      </div>
                      <div className="runtime-model-summary">
                        {profile.llmChoiceReason}
                      </div>
                      <div className="runtime-model-summary">
                        {`同档备选：${profile.llmAlternatives.join(' / ')}`}
                      </div>
                      <div className="runtime-image-guide runtime-image-guide-compact">
                        <div className="runtime-image-guide-title">{profile.imageGuide.title}</div>
                        <div className="runtime-image-guide-detail">{profile.imageGuide.detail}</div>
                        <div className="runtime-image-guide-list">
                          {profile.imageGuide.steps.map((item, index) => (
                            <div key={`${profile.id}-image-guide-${index}`} className="runtime-image-guide-item">
                              {item}
                            </div>
                          ))}
                        </div>
                        <div className="runtime-image-guide-section">
                          <div className="runtime-image-guide-section-title">当前默认支持</div>
                          <div className="runtime-image-guide-list">
                            {profile.imageGuide.supported.map((item, index) => (
                              <div key={`${profile.id}-image-supported-${index}`} className="runtime-image-guide-item">
                                {item}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="runtime-image-guide-section">
                          <div className="runtime-image-guide-section-title">暂不建议塞进默认链路</div>
                          <div className="runtime-image-guide-list">
                            {profile.imageGuide.cautions.map((item, index) => (
                              <div key={`${profile.id}-image-caution-${index}`} className="runtime-image-guide-item">
                                {item}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="runtime-image-guide-section">
                          <div className="runtime-image-guide-section-title">txt2img 模板怎么用</div>
                          <div className="runtime-image-guide-list">
                            {profile.imageGuide.txt2imgUsage.map((item, index) => (
                              <div key={`${profile.id}-txt2img-${index}`} className="runtime-image-guide-item">
                                {item}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="runtime-image-guide-section">
                          <div className="runtime-image-guide-section-title">img2img 模板怎么用</div>
                          <div className="runtime-image-guide-list">
                            {profile.imageGuide.img2imgUsage.map((item, index) => (
                              <div key={`${profile.id}-img2img-${index}`} className="runtime-image-guide-item">
                                {item}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div className="runtime-model-hint">{profile.hardwareHint}</div>
                      {renderRuntimeCommands([profile.envCommand])}
                      {renderRuntimeCommands(profile.setupCommands)}
                      {renderRuntimeCommands(profile.imageGuide.commands)}
                      {renderRuntimeCommands(profile.commands)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
              </>
            )}
            <div className="provider-list">
              {runtimeDiagnostics?.providers.map(provider => (
                <div
                  key={provider.id}
                  className={`provider-row ${provider.available ? 'online' : 'offline'} severity-${provider.severity}`}
                >
                  <div>
                    <div className="provider-name">
                      {provider.label}
                      {provider.recommended && <span className="provider-recommended">推荐</span>}
                    </div>
                    <div className="provider-detail">{provider.detail}</div>
                  </div>
                  <span className={`provider-dot ${provider.available ? 'online' : 'offline'}`}></span>
                </div>
              ))}
            </div>
          </div>

          <div className="control-panel">
            <div className="panel-title">画面风格</div>
            <div className="style-grid">
              {VISUAL_STYLES.map(style => (
                <button
                  key={style.value}
                  className={`style-btn ${currentStyle === style.value ? 'active' : ''}`}
                  onClick={() => handleStyleChange(style.value)}
                >
                  <span className="style-emoji">{style.emoji}</span>
                  <span>{style.label}</span>
                </button>
              ))}
            </div>

            <div className="action-buttons">
              {appState === 'listening' ? (
                <button className="btn btn-primary btn-recording" onClick={stopListening}>
                  <span className="btn-icon">⏹</span>
                  {settings.speechMode === 'local' ? '停止本地转写' : '停止演讲'}
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  onClick={startListening}
                  disabled={appState === 'processing' || appState === 'generating' || replayState.active}
                >
                  <span className="btn-icon">🎤</span>
                  {appState === 'processing'
                    ? '分析中...'
                    : appState === 'generating'
                      ? '生成中...'
                      : replayState.active
                        ? '复盘中...'
                      : settings.speechMode === 'local'
                        ? '开始本地转写'
                        : '开始演讲'}
                </button>
              )}
            </div>
          </div>

          {shouldShowFirstRunGuide && runtimeDiagnostics && (
            <div className="first-run-guide-card">
              <div className="first-run-guide-head">
                <div className="first-run-guide-title">第一次试跑，先走这条最短路径</div>
                <span className="first-run-guide-badge">{runtimeDiagnostics.readiness.label}</span>
              </div>
              <div className="first-run-guide-detail">{runtimeCapabilitySummary?.detail ?? runtimeDiagnostics.workflow.detail}</div>
              {runtimeLaunchpad && runtimeLaunchpad.prefersEnvRepair && runtimeLaunchpadQuickCommands.length > 0 && (
                <div className="first-run-guide-shortcut">
                  <div className="first-run-guide-shortcut-title">最快上手命令</div>
                  <div className="first-run-guide-shortcut-detail">
                    先让 Sonas 按当前机器建议修正 `.env.local`，再用修正后的配置直接启动 Studio。
                  </div>
                  {renderRuntimeCommands(runtimeLaunchpadQuickCommands)}
                </div>
              )}
              <div className="first-run-guide-list">
                {shouldPreferRememberedRehearsalProfile && rehearsalProfileMemory && (
                  <div className="first-run-guide-item">{`0. 已优先识别最近稳定组合：${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${rehearsalProfileMemory.generationDelay === 'realtime' ? '实时出图' : rehearsalProfileMemory.generationDelay === 'balanced' ? '平衡出图' : '质量优先'} · 成句 ${rehearsalProfileMemory.localGenerationMergeMs}ms`}</div>
                )}
                {!shouldPreferRememberedRehearsalProfile && rehearsalProfileInvalidationReason && (
                  <div className="first-run-guide-item">{`0. 最近稳定组合暂不沿用：${rehearsalProfileInvalidationReason}`}</div>
                )}
                <div className="first-run-guide-item">{`1. 推荐输入：${runtimeDiagnostics.workflow.title}`}</div>
                <div className="first-run-guide-item">{`2. 当前最该补：${runtimeLaunchpad?.nextTitle ?? runtimeDiagnostics.guidedPath.nextStepLabel}`}</div>
                <div className="first-run-guide-item">{`3. 最快兜底：打开“文本试跑 / 兜底”，先输一句话确认画面链路`}</div>
              </div>
              {runtimeCapabilityActions?.hint && (
                <div className="first-run-guide-action-hint">
                  {runtimeCapabilityActions.hint}
                </div>
              )}
              {runtimeCapabilityActions && (
                <>
                  <div className="first-run-guide-actions">
                    <button
                      className="btn btn-primary"
                      onClick={() => handleRuntimeCapabilityAction(runtimeCapabilityActions.primary)}
                      disabled={isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary)}
                    >
                      {isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary) ? '复验中...' : runtimeCapabilityActions.primary.label}
                    </button>
                    {runtimeCapabilityActions.secondary[0] && (
                      <button
                        className="btn btn-secondary"
                        onClick={() => handleRuntimeCapabilityAction(runtimeCapabilityActions.secondary[0])}
                        disabled={isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.secondary[0])}
                      >
                        {isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.secondary[0]) ? '复验中...' : runtimeCapabilityActions.secondary[0].label}
                      </button>
                    )}
                  </div>
                  {runtimeCapabilityActions.secondary.length > 1 && (
                    <div className="first-run-guide-actions first-run-guide-actions-secondary">
                      {runtimeCapabilityActions.secondary.slice(1).map((action) => (
                        <button
                          key={`first-run-${action.kind}-${action.label}`}
                          className="btn btn-secondary"
                          onClick={() => handleRuntimeCapabilityAction(action)}
                          disabled={isRuntimeCapabilityActionDisabled(action)}
                        >
                          {isRuntimeCapabilityActionDisabled(action) ? '复验中...' : action.label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {shouldShowPostRecheckQuickstart && runtimeDiagnostics && envRecheckResult && (
            <div className="first-run-guide-card first-run-guide-card-success">
              <div className="first-run-guide-head">
                <div className="first-run-guide-title">{envRecheckResult.outcomeTitle}</div>
                <span className="first-run-guide-badge">{runtimeDiagnostics.readiness.label}</span>
              </div>
              <div className="first-run-guide-detail">{envRecheckResult.outcomeDetail}</div>
              <div className="first-run-guide-list">
                {shouldPreferRememberedRehearsalProfile && rehearsalProfileMemory && (
                  <div className="first-run-guide-item">{`0. 这次会优先沿用最近稳定组合：${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${rehearsalProfileMemory.generationDelay === 'realtime' ? '实时出图' : rehearsalProfileMemory.generationDelay === 'balanced' ? '平衡出图' : '质量优先'} · 成句 ${rehearsalProfileMemory.localGenerationMergeMs}ms`}</div>
                )}
                {!shouldPreferRememberedRehearsalProfile && rehearsalProfileInvalidationReason && (
                  <div className="first-run-guide-item">{`0. 最近稳定组合这次先不沿用：${rehearsalProfileInvalidationReason}`}</div>
                )}
                <div className="first-run-guide-item">{`1. 当前推荐输入：${envRecheckResult.preferredTrialMode === 'text' ? '文本试跑 / 兜底' : runtimeDiagnostics.workflow.title}`}</div>
                <div className="first-run-guide-item">{`2. 这次解锁：${envRecheckResult.unlocked[0] ?? runtimeDiagnostics.guidedPath.unlocks}`}</div>
                <div className="first-run-guide-item">{`3. 下一步建议：${envRecheckResult.nextTitle}`}</div>
              </div>
              {runtimeCapabilityActions && (
                <>
                  <div className="first-run-guide-actions">
                    <button
                      className="btn btn-primary"
                      onClick={() => handleRuntimeCapabilityAction(runtimeCapabilityActions.primary)}
                      disabled={isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary)}
                    >
                      {isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.primary) ? '复验中...' : runtimeCapabilityActions.primary.label}
                    </button>
                    {runtimeCapabilityActions.secondary[0] && (
                      <button
                        className="btn btn-secondary"
                        onClick={() => handleRuntimeCapabilityAction(runtimeCapabilityActions.secondary[0])}
                        disabled={isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.secondary[0])}
                      >
                        {isRuntimeCapabilityActionDisabled(runtimeCapabilityActions.secondary[0]) ? '复验中...' : runtimeCapabilityActions.secondary[0].label}
                      </button>
                    )}
                  </div>
                  {runtimeCapabilityActions.secondary.length > 1 && (
                    <div className="first-run-guide-actions first-run-guide-actions-secondary">
                      {runtimeCapabilityActions.secondary.slice(1).map((action) => (
                        <button
                          key={`post-recheck-${action.kind}-${action.label}`}
                          className="btn btn-secondary"
                          onClick={() => handleRuntimeCapabilityAction(action)}
                          disabled={isRuntimeCapabilityActionDisabled(action)}
                        >
                          {isRuntimeCapabilityActionDisabled(action) ? '复验中...' : action.label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="manual-panel">
            <div className="panel-title">文本试跑 / 兜底</div>
            {manualPromptOrigin === 'aggregation-draft' && (
              <div className="manual-origin-hint">当前文本来自聚合草稿，可继续修改后再生成</div>
            )}
            <textarea
              ref={manualPromptRef}
              className="prompt-input"
              value={manualPrompt}
              onChange={(e) => setManualPrompt(e.target.value)}
              placeholder="例如：我正在讲一场关于 AI 产品设计的分享，希望画面像未来感舞台海报。"
              disabled={appState === 'listening' || appState === 'processing' || appState === 'generating'}
            />
            <button
              className="btn btn-secondary"
              onClick={() => void handleManualGenerate()}
              disabled={appState === 'listening' || appState === 'processing' || appState === 'generating' || replayState.active}
            >
              直接生成画面
            </button>
          </div>

          <div className="status-bar">
            <div className="status-indicator">
              <span
                className={`status-dot ${appState === 'listening' ? 'active' : ''} ${appState === 'generating' ? 'generating' : ''} ${replayState.active ? 'replaying' : ''}`}
              ></span>
              <span>
                {appState === 'idle' && (shouldCompactFirstRunChrome ? '准备首次试跑' : '就绪')}
                {appState === 'listening' && '正在聆听...'}
                {appState === 'processing' && '分析语音...'}
                {appState === 'generating' && '匹配画面...'}
                {replayState.active && `${replayState.paused ? '复盘暂停在' : '正在复盘'} ${replayState.index + 1}/${replayState.total}`}
              </span>
            </div>
            <div>
              {replayState.active
                ? (replayState.paused ? '可拖动时间线' : '自动切换中')
                : shouldCompactFirstRunChrome && runtimeDiagnostics
                  ? `先试 ${runtimeDiagnostics.workflow.actionLabel}，不想开麦就直接用文本试跑`
                : queuedGenerationCount > 0
                  ? `画面队列 ${queuedGenerationCount} 段`
                  : settings.speechMode === 'local' && localAggregationStatus.isWaiting
                    ? `正在聚合一句话 · ${buildCompactSummary(localAggregationStatus.draftText, 18)}`
                : settings.speechMode === 'local' && (localAsrStatus.isListening || localAsrStatus.isUploading || localAsrStatus.pendingCount > 0)
                  ? `本地转写 ${localAsrStatus.isUploading ? '进行中' : '待命'} · ${describeLocalTransportState(localAsrStatus)} · ${describeLocalAdaptiveProfile(localAsrStatus.adaptiveProfile)}`
                  : `${transcripts.length} 条记录`}
            </div>
          </div>

          {queuedGenerationCount > 0 && !replayState.active && (
            <div className="notice-strip notice-strip-generation">
              <span>画面生成队列正在顺序处理分段</span>
              <span>{`等待中的分段 ${queuedGenerationCount} 条`}</span>
            </div>
          )}

          {settings.speechMode === 'local' && (localAsrStatus.isListening || localAsrStatus.isUploading || localAsrStatus.pendingCount > 0) && (
            <div className="notice-strip">
              <div className="notice-strip-copy">
                <span>
                  {localAsrStatus.isUploading ? 'Whisper 正在处理最新片段' : 'Whisper 正在监听麦克风'}
                </span>
                <span className="notice-strip-detail">
                  {localAsrStatus.lowLatencyActive
                    ? `低延迟模式已启用 · ${describeLocalCaptureMode(localAsrStatus.captureMode)} · ${describeLocalTransportState(localAsrStatus)} · ${describeLocalAdaptiveMode(localAsrStatus.adaptiveMode)}${localAsrStatus.adaptiveMode === 'auto' ? `（当前 ${describeLocalAdaptiveProfile(localAsrStatus.adaptiveProfile)}）` : ''} · ${describeLocalFlushReason(localAsrStatus.lastFlushReason)}${localAsrStatus.carryOverActive ? ' · 尾部衔接开启' : ''}`
                    : '标准切段模式'}
                </span>
                {localAsrStatus.transportState === 'streaming-stale' && (
                  <span className="notice-strip-detail">
                    流式链路已超过一段时间没有新事件，系统会继续等待恢复；若持续异常，可停止后重开本地转写。
                  </span>
                )}
                <span className="notice-strip-detail">
                  {localAsrStatus.pendingCount > 0
                    ? `等待总数 ${localAsrStatus.pendingCount} 段 · 本地待发 ${localAsrStatus.queuedCount} 段 · 后端排队 ${localAsrStatus.backendQueueCount} 段 · 后端在途 ${localAsrStatus.inFlightCount} 段`
                    : `等待总数 0 段 · ${describeLocalTransportMode(localAsrStatus.transportMode)}`}
                </span>
                <span className="notice-strip-detail">
                  {`VAD: 自适应 RMS · 噪声地板 ${formatRmsLabel(localAsrStatus.noiseFloorRms)} · 触发阈值 ${formatRmsLabel(localAsrStatus.speechThresholdRms)}`}
                </span>
                <span className="notice-strip-detail">
                  {`会话诊断：已运行 ${formatDurationLabel(localAsrSessionDuration ?? 0)} · ${localAsrConnectedDuration !== null ? `流式已连 ${formatDurationLabel(localAsrConnectedDuration)}` : '流式尚未连稳'} · 重连 ${localAsrStatus.reconnectCount} 次 · 失活 ${localAsrStatus.staleCount} 次 · 回退 ${localAsrStatus.fallbackCount} 次`}
                </span>
                {localLatencySummary && (
                  <span className="notice-strip-detail">
                    {`最近 ${localLatencySummary.count} 段 · 平均 ${formatLatencyMs(localLatencySummary.average)} · 最新 ${formatLatencyMs(localLatencySummary.latest)} · 最慢 ${formatLatencyMs(localLatencySummary.slowest)}`}
                  </span>
                )}
                {localLatencyReasonSummary && (
                  <span className="notice-strip-detail">
                    {`按切段策略：${localLatencyReasonSummary}`}
                  </span>
                )}
                {autoRecoveryPlan && (
                  <span className="notice-strip-detail">
                    {`自动恢复：${autoRecoveryPlan.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${autoRecoveryPlan.generationDelay === 'realtime' ? '实时' : autoRecoveryPlan.generationDelay === 'balanced' ? '平衡' : '质量优先'} · 成句 ${autoRecoveryPlan.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(autoRecoveryPlan.localAdaptiveMode)} · ${autoRecoveryPlan.reason}`}
                  </span>
                )}
                {localAdaptiveRecommendation && (
                  <span className="notice-strip-detail">
                    {`策略建议：${describeLocalAdaptiveMode(localAdaptiveRecommendation.mode)} · ${localAdaptiveRecommendation.reason}`}
                  </span>
                )}
              </div>
              <div className="notice-strip-actions">
                <span>
                  {localAsrStatus.pendingCount > 0
                    ? `总等待 ${localAsrStatus.pendingCount} 段`
                    : localAsrStatus.transportMode === 'session-stream'
                      ? '流式链路空闲'
                      : '当前无积压片段'}
                </span>
                {(localAsrStatus.transportState === 'streaming-stale' || localAsrStatus.transportMode === 'http-queue') && (
                  <button
                    className="segment-btn"
                    onClick={() => void reconnectLocalStreaming()}
                    title="尝试在当前本地转写会话里重新建立流式连接"
                  >
                    重连流式
                  </button>
                )}
              </div>
            </div>
          )}

          {settings.speechMode === 'local' && localAggregationStatus.isWaiting && !replayState.active && (
            <div className="notice-strip notice-strip-aggregation">
              <div className="notice-strip-copy">
                <span>正在把相邻 Whisper 分段聚合成更完整的一句</span>
                <span className="notice-strip-detail">{localAggregationStatus.draftText}</span>
              </div>
              <div className="aggregation-actions">
                <span>{`暂存 ${localAggregationStatus.pendingCount} 段`}</span>
                <button className="segment-btn" onClick={generateFromAggregationDraft} title="立即用当前草稿生成画面">
                  立即出图
                </button>
                <button className="segment-btn" onClick={sendAggregationDraftToEditor} title="放入文本兜底区后再修改生成">
                  编辑后生成
                </button>
                <button className="retry-btn" onClick={discardAggregationDraft} title="丢弃当前聚合草稿">
                  丢弃
                </button>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="error-toast">
              {errorMessage}
            </div>
          )}

          {noticeMessage && (
            <div className="notice-toast">
              {noticeMessage}
            </div>
          )}

          <div className="settings-section" ref={settingsSectionRef}>
            <div className="panel-title">设置</div>

            <div className="setting-row">
              <span className="setting-label">显示转写</span>
              <div
                className={`setting-toggle ${settings.showTranscription ? 'active' : ''}`}
                onClick={toggleTranscription}
              ></div>
            </div>

            <div className="setting-row">
              <span className="setting-label">语音模式</span>
              <select
                className="select-input"
                value={settings.speechMode}
                onChange={(e) => {
                  setHasAppliedInitialRuntimePreset(true);
                  setSettings(prev => ({
                    ...prev,
                    speechMode: e.target.value as 'browser' | 'local',
                  }));
                }}
              >
                <option value="browser">浏览器实时</option>
                <option value="local">本地 Whisper</option>
              </select>
            </div>
            <div className="setting-note">
              {settings.speechMode === 'local'
                ? '优先追求更稳的中文转写与连续彩排，适合已经接好本地 Whisper 的机器。'
                : '优先追求零配置试跑，适合先确认交互节奏或暂时还没接好本地链路。'}
            </div>

            <div className="setting-row">
              <span className="setting-label">语言</span>
              <select
                className="select-input"
                value={settings.language}
                onChange={handleLanguageChange}
              >
                <option value="zh-CN">中文</option>
                <option value="en-US">English</option>
              </select>
            </div>

            <div className="setting-row">
              <span className="setting-label">语音灵敏度</span>
              <select
                className="select-input"
                value={settings.sensitivity}
                onChange={(e) => setSettings(prev => ({
                  ...prev,
                  sensitivity: e.target.value as 'low' | 'medium' | 'high',
                }))}
              >
                <option value="low">低</option>
                <option value="medium">中</option>
                <option value="high">高</option>
              </select>
            </div>

            <div className="setting-row">
              <span className="setting-label">静音切分</span>
              <select
                className="select-input"
                value={settings.localSpeechSilenceMs}
                onChange={(e) => setSettings(prev => ({
                  ...prev,
                  localSpeechSilenceMs: Number(e.target.value) as 600 | 900 | 1200,
                }))}
              >
                <option value={600}>快速</option>
                <option value={900}>平衡</option>
                <option value={1200}>稳定</option>
              </select>
            </div>

            <div className="setting-row">
              <span className="setting-label">成句等待</span>
              <select
                className="select-input"
                value={settings.localGenerationMergeMs}
                onChange={(e) => {
                  setHasAppliedInitialRuntimePreset(true);
                  setSettings(prev => ({
                    ...prev,
                    localGenerationMergeMs: Number(e.target.value) as 900 | 1400 | 2200,
                  }));
                }}
              >
                <option value={900}>更快出图</option>
                <option value={1400}>平衡成句</option>
                <option value={2200}>尽量完整</option>
              </select>
            </div>

            <div className="setting-row">
              <span className="setting-label">切段策略</span>
              <select
                className="select-input"
                value={settings.localAdaptiveMode}
                onChange={(e) => {
                  setHasAppliedInitialRuntimePreset(true);
                  setSettings(prev => ({
                    ...prev,
                    localAdaptiveMode: e.target.value as AppSettings['localAdaptiveMode'],
                  }));
                }}
              >
                <option value="auto">自动</option>
                <option value="responsive">更快切</option>
                <option value="balanced">平衡</option>
                <option value="steady">更稳切</option>
              </select>
            </div>
            {settings.speechMode === 'local' && localAdaptiveRecommendation && (
              <div className="setting-note">
                {`当前建议：${describeLocalAdaptiveMode(localAdaptiveRecommendation.mode)} · ${localAdaptiveRecommendation.reason}`}
              </div>
            )}
            {settings.speechMode === 'local' && autoRecoveryPlan && (
              <div className="setting-note">
                {`自动恢复已接管：${autoRecoveryPlan.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${autoRecoveryPlan.generationDelay === 'realtime' ? '实时' : autoRecoveryPlan.generationDelay === 'balanced' ? '平衡' : '质量优先'} · 成句 ${autoRecoveryPlan.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(autoRecoveryPlan.localAdaptiveMode)}`}
              </div>
            )}
            {generationBottleneckSummary && (
              <div className={`setting-note setting-note-${generationBottleneckSummary.severity}`}>
                {`${generationBottleneckSummary.title} · ${generationBottleneckSummary.detail} · ${generationBottleneckSummary.recommendation}`}
              </div>
            )}

            <div className="setting-row">
              <span className="setting-label">出图节奏</span>
              <select
                className="select-input"
                value={settings.generationDelay}
                onChange={(e) => {
                  setHasAppliedInitialRuntimePreset(true);
                  setSettings(prev => ({
                    ...prev,
                    generationDelay: e.target.value as 'realtime' | 'balanced' | 'quality',
                  }));
                }}
              >
                <option value="realtime">实时</option>
                <option value="balanced">平衡</option>
                <option value="quality">质量优先</option>
              </select>
            </div>

            <div className="setting-block">
              <span className="setting-label">术语表</span>
              <textarea
                className="glossary-input"
                value={settings.terminologyGlossary}
                onChange={(e) => setSettings(prev => ({
                  ...prev,
                  terminologyGlossary: e.target.value,
                }))}
                placeholder="每行一个规则，例如：Sonas => sonnus, sonus, 声象"
                disabled={appState === 'listening'}
              />
            </div>
          </div>

          <div className="history-panel">
            <div className="transcript-header">
              <span>最近会话</span>
              <div className="history-actions">
                {sessionHistory.length > 0 && !replayState.active && (
                  <button className="clear-btn" onClick={() => startReplay(sessionHistory)} title="复盘最近会话">
                    ▶
                  </button>
                )}
                {replayState.active && (
                  <button className="clear-btn" onClick={() => stopReplay('已停止复盘')} title="停止复盘">
                    ⏹
                  </button>
                )}
                <button className="clear-btn" onClick={triggerImportSession} title="导入会话 / 诊断 JSON">
                  ⇪
                </button>
                <button className="clear-btn" onClick={triggerImportEnvValidation} title="导入 .env.local 做校验">
                  ≣
                </button>
                {runtimeDiagnostics && (
                  <button className="clear-btn" onClick={exportRuntimeDiagnosticsPackage} title="导出运行时诊断包">
                    🧭
                  </button>
                )}
                {runtimeDiagnostics && (
                  <button className="clear-btn" onClick={exportProductHealthReport} title="导出产品健康报告">
                    🩻
                  </button>
                )}
                {runtimeDiagnostics && (
                  <button className="clear-btn" onClick={exportProductHealthReportHtml} title="导出产品健康报告 HTML">
                    📄
                  </button>
                )}
                {exportableLocalAsrDiagnostics && (
                  <button className="clear-btn" onClick={exportLocalAsrDiagnostics} title="导出本地 ASR 诊断报告">
                    🩺
                  </button>
                )}
                {sessionHistory.length > 0 && (
                  <button className="clear-btn" onClick={exportCurrentSession} title="导出当前会话">
                    ⇩
                  </button>
                )}
                {sessionHistory.length > 0 && (
                  <button className="clear-btn" onClick={clearSessionHistory} title="清空历史">
                    🗑️
                  </button>
                )}
              </div>
            </div>
            <div className="history-list">
              {comfyFrameAssets.length > 0 && (
                <div className="history-diagnostics comfy-frame-assets">
                  <div className="history-diagnostics-title">ComfyUI 连续编辑素材</div>
                  <div className="history-diagnostics-copy">
                    当前帧、上一帧和最近输出都可以直接拿去接 `img2img` 模板里的 LoadImage 节点。
                  </div>
                  <div className="frame-asset-list">
                    {comfyFrameAssets.map((asset) => (
                      <div key={asset.id} className="frame-asset-card">
                        <img src={asset.imageUrl} alt={asset.title} className="frame-asset-thumb" />
                        <div className="frame-asset-copy">
                          <div className="frame-asset-head">
                            <span className={`frame-asset-badge role-${asset.role}`}>
                              {asset.role === 'current' ? '当前帧' : asset.role === 'previous' ? '上一帧' : '最近输出'}
                            </span>
                            <span className="frame-asset-title">{asset.detail}</span>
                          </div>
                          {asset.prompt && (
                            <div className="frame-asset-prompt">{summarizePrompt(asset.prompt) || asset.prompt}</div>
                          )}
                          <div className="frame-asset-preflight">
                            <div className="frame-asset-preflight-title">导入前最后检查</div>
                            {buildImg2ImgPreflightLines(asset).slice(0, 3).map((item, index) => (
                              <div key={`${asset.id}-preflight-${index}`} className="frame-asset-preflight-item">
                                {item}
                              </div>
                            ))}
                          </div>
                          <div className="frame-asset-actions">
                            <button className="clear-btn" onClick={() => void copyFrameAssetUrl(asset)} title="复制图片 URL">
                              {copiedFrameAssetId === asset.id ? '已复制 URL' : '复制 URL'}
                            </button>
                            <button className="clear-btn" onClick={() => void copyFrameAssetChecklist(asset)} title="复制 img2img 操作清单">
                              {copiedFrameChecklistId === asset.id ? '已复制清单' : '复制清单'}
                            </button>
                            <button className="clear-btn" onClick={() => void copyFrameAssetPreflight(asset)} title="复制导入前最后检查项">
                              {copiedFramePreflightId === asset.id ? '已复制预检' : '复制预检'}
                            </button>
                            <button className="clear-btn" onClick={() => void downloadFrameAssetImage(asset)} title="下载图片">
                              {downloadedFrameAssetId === asset.id ? '已导出图片' : '下载图片'}
                            </button>
                            <button className="clear-btn" onClick={() => exportFrameAssetPack(asset)} title="导出 img2img 操作包 Markdown">
                              {exportedFrameAssetId === asset.id ? '已导出操作包' : '导出操作包'}
                            </button>
                            <button className="clear-btn" onClick={() => void exportFrameAssetBundle(asset)} title="导出单文件 img2img 整包 JSON">
                              {exportedFrameBundleId === asset.id ? '已导出整包' : '导出整包'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedRuntimeDiagnostics && generationBottleneckSummary && (
                <div className={`history-diagnostics history-diagnostics-${generationBottleneckSummary.severity}`}>
                  <div className="history-diagnostics-title">最近链路瓶颈判断</div>
                  <div className="history-diagnostics-copy">
                    {generationBottleneckSummary.title}
                  </div>
                  <div className="history-diagnostics-copy">
                    {generationBottleneckSummary.detail}
                  </div>
                  <div className="history-diagnostics-copy">
                    {generationBottleneckSummary.recommendation}
                  </div>
                </div>
              )}
              {shouldShowPostTrialGuide && runtimeDiagnostics && (
                <div className={`history-diagnostics history-diagnostics-${generationBottleneckSummary?.severity || 'healthy'}`}>
                  <div className="history-diagnostics-title">这一轮已经跑通，下一轮这样会更稳</div>
                  <div className="history-diagnostics-copy">
                    {`本轮实际链路：${currentProviderLabel} · 当前推荐输入：${runtimeDiagnostics.workflow.title}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {generationBottleneckSummary
                      ? `${generationBottleneckSummary.title} · ${generationBottleneckSummary.detail}`
                      : runtimeDiagnostics.workflow.detail}
                  </div>
                  <div className="history-diagnostics-copy">
                    {autoRecoveryPlan
                      ? `自动恢复当前已接管：${autoRecoveryPlan.reason}`
                      : generationBottleneckSummary?.recommendation || runtimeDiagnostics.guidedPath.unlocks}
                  </div>
                  <div className="history-actions">
                    <button className="clear-btn" onClick={startRuntimeWorkflowTrial} title="按当前推荐工作流立即开始下一轮试跑">
                      再跑一轮
                    </button>
                    {generationBottleneckSummary && generationBottleneckSummary.dominantStage !== 'healthy' && (
                      <button
                        className="clear-btn"
                        onClick={() => applyBottleneckRecommendation({
                          title: generationBottleneckSummary.title,
                          dominantStage: generationBottleneckSummary.dominantStage,
                        }, '最近试跑')}
                        title="按最近试跑的瓶颈判断快速调整设置"
                      >
                        一键调稳
                      </button>
                    )}
                    <button className="clear-btn" onClick={() => startReplay(sessionHistory)} title="回放最近一轮试跑结果">
                      复盘这一轮
                    </button>
                    <button className="clear-btn" onClick={focusSettingsSection} title="定位到设置区继续微调">
                      微调设置
                    </button>
                  </div>
                </div>
              )}
              {strategySourceSummary && !importedRuntimeDiagnostics && (
                <div className={`history-diagnostics history-diagnostics-${strategySourceSummary.tone === 'fallback' ? 'watch' : strategySourceSummary.tone === 'remembered' ? 'healthy' : 'healthy'}`}>
                  <div className="history-diagnostics-title">{strategySourceSummary.title}</div>
                  <div className="history-diagnostics-copy">{strategySourceSummary.detail}</div>
                  <div className="history-diagnostics-copy">{strategySourceSummary.policy}</div>
                  {strategySourceHistory.length > 1 && (
                    <div className="history-diagnostics-detail">
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近策略变更</div>
                        {strategySourceHistory.slice(0, 4).map((item, index) => (
                          <div key={`history-strategy-source-${index}`} className="history-diagnostics-copy">
                            {`${item.observedAt} · ${item.title} · ${item.policy}`}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {rehearsalProfileMemory && rehearsalProfileMemory.successCount >= 2 && !importedRuntimeDiagnostics && (
                <div className="history-diagnostics history-diagnostics-healthy">
                  <div className="history-diagnostics-title">连续彩排默认策略</div>
                  <div className="history-diagnostics-copy">
                    {`${rehearsalProfileMemory.speechMode === 'local' ? '本地 Whisper' : '浏览器语音'} · ${rehearsalProfileMemory.generationDelay === 'realtime' ? '实时出图' : rehearsalProfileMemory.generationDelay === 'balanced' ? '平衡出图' : '质量优先'} · 成句 ${rehearsalProfileMemory.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(rehearsalProfileMemory.localAdaptiveMode)}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`最近已连续成功 ${rehearsalProfileMemory.successCount} 轮 · 失败 ${rehearsalProfileMemory.failureCount} 次 · 当前可信度 ${getRehearsalProfileConfidence(rehearsalProfileMemory)} 分`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`最近链路 ${rehearsalProfileMemory.providerLabel} · 更新时间 ${rehearsalProfileMemory.updatedAt}${rehearsalProfileMemory.lastFailureAt ? ` · 最近失败 ${rehearsalProfileMemory.lastFailureAt}` : ''}`}
                  </div>
                  {rehearsalProfileInvalidationReason && (
                    <div className="history-diagnostics-copy">
                      {`当前未自动沿用：${rehearsalProfileInvalidationReason}`}
                    </div>
                  )}
                  <div className="history-actions">
                    <button className="clear-btn" onClick={applyRehearsalProfileMemory} title="沿用最近更稳定的启动组合">
                      沿用这套组合
                    </button>
                    <button className="clear-btn" onClick={startRuntimeWorkflowTrial} title="按当前推荐工作流开始下一轮试跑">
                      再跑一轮
                    </button>
                    <button className="clear-btn" onClick={focusSettingsSection} title="定位到设置区微调这套默认策略">
                      微调默认策略
                    </button>
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedRuntimeDiagnostics && importedGenerationBottleneck?.active && (
                <div className={`history-diagnostics history-diagnostics-${importedGenerationBottleneck.severity}`}>
                  <div className="history-diagnostics-title">导入会话里的链路瓶颈判断</div>
                  <div className="history-diagnostics-copy">
                    {importedGenerationBottleneck.title}
                  </div>
                  <div className="history-diagnostics-copy">
                    {importedGenerationBottleneck.detail}
                  </div>
                  <div className="history-diagnostics-copy">
                    {importedGenerationBottleneck.recommendation}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedRuntimeDiagnostics && currentProductHealthReport && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">当前产品健康报告预览</div>
                  <div className="history-diagnostics-copy">
                    {`就绪度 ${currentProductHealthReport.readiness.label} · ${currentProductHealthReport.readiness.score} 分 · 链路 ${currentProductHealthReport.activePipeline}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${currentProductHealthReport.workflow.title} · ${currentProductHealthReport.workflow.detail}`}
                  </div>
                  <div className="history-actions">
                    <button className="clear-btn" onClick={applyRuntimeWorkflowSuggestion} title="按当前健康报告推荐的工作流试跑">
                      按推荐试跑
                    </button>
                    {currentProductHealthReport.generationBottleneck?.active && (
                      <button
                        className="clear-btn"
                        onClick={() => applyBottleneckRecommendation({
                          title: currentProductHealthReport.generationBottleneck?.title || '当前链路瓶颈判断',
                          dominantStage: currentProductHealthReport.generationBottleneck?.dominantStage || 'healthy',
                        }, '当前健康报告')}
                        title="按当前瓶颈判断快速调整设置"
                      >
                        一键调参
                      </button>
                    )}
                    <button className="clear-btn" onClick={() => void copyPrimaryEnvPresetFromHealthReport()} title="复制当前最推荐的 .env.local 片段">
                      复制 .env
                    </button>
                    <button className="clear-btn" onClick={focusRuntimePanel} title="定位到运行态与接线面板">
                      看接线
                    </button>
                    <button className="clear-btn" onClick={focusSettingsSection} title="定位到设置区继续微调">
                      调设置
                    </button>
                    <button className="clear-btn" onClick={exportProductHealthReportHtml} title="导出当前健康报告 HTML">
                      导出 HTML
                    </button>
                  </div>
                  <div className="history-diagnostics-detail">
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">下一步</div>
                      <div className="history-diagnostics-copy">
                        {`${currentProductHealthReport.guidedPath.title} · ${currentProductHealthReport.guidedPath.nextStepLabel}`}
                      </div>
                      <div className="history-diagnostics-copy">
                        {currentProductHealthReport.guidedPath.unlocks}
                      </div>
                    </div>
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">当前优先事项</div>
                      {currentProductHealthReport.topActions.slice(0, 3).map((action) => (
                        <div key={`health-preview-action-${action.id}`} className="history-diagnostics-copy">
                          {`${action.title} · ${action.detail}`}
                        </div>
                      ))}
                    </div>
                    {currentProductHealthReport.capabilitySummary && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">本机当前可用能力</div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.capabilitySummary.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.capabilitySummary.detail}
                        </div>
                        {currentProductHealthReport.capabilitySummary.items.map((item, index) => (
                          <div key={`current-capability-summary-${item.label}-${index}`} className="history-diagnostics-copy">
                            {`${item.label} · ${item.value}`}
                          </div>
                        ))}
                        {currentProductHealthReport.capabilitySummary.blocker && (
                          <div className="history-diagnostics-copy">
                            {`当前瓶颈：${currentProductHealthReport.capabilitySummary.blocker}`}
                          </div>
                        )}
                      </div>
                    )}
                    {currentProductHealthReport.autoRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">自动恢复</div>
                        <div className="history-diagnostics-copy">
                          {`${currentProductHealthReport.autoRecovery.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${currentProductHealthReport.autoRecovery.generationDelay} · 成句 ${currentProductHealthReport.autoRecovery.localGenerationMergeMs}ms`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`${describeLocalAdaptiveMode(currentProductHealthReport.autoRecovery.localAdaptiveMode || 'auto')} · ${currentProductHealthReport.autoRecovery.reason || '无额外说明'}`}
                        </div>
                      </div>
                    )}
                    {currentProductHealthReport.continuityRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">连续编辑恢复</div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.continuityRecovery.title || '连续编辑恢复建议'}
                        </div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.continuityRecovery.rhythmDetail || currentProductHealthReport.continuityRecovery.detail || '无额外说明'}
                        </div>
                      </div>
                    )}
                    {currentProductHealthReport.generationBottleneck?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">链路瓶颈判断</div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.generationBottleneck.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.generationBottleneck.detail}
                        </div>
                        <div className="history-diagnostics-copy">
                          {currentProductHealthReport.generationBottleneck.recommendation}
                        </div>
                      </div>
                    )}
                    {currentProductHealthReport.recommendationAdoption?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">建议采纳记录</div>
                        <div className="history-diagnostics-copy">
                          {`${currentProductHealthReport.recommendationAdoption.sourceLabel} · ${currentProductHealthReport.recommendationAdoption.recommendationLabel}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`出图 ${currentProductHealthReport.recommendationAdoption.settings.generationDelay} · 成句 ${currentProductHealthReport.recommendationAdoption.settings.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(currentProductHealthReport.recommendationAdoption.settings.localAdaptiveMode)}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`采纳时间 ${currentProductHealthReport.recommendationAdoption.adoptedAt}`}
                        </div>
                      </div>
                    )}
                    {currentRecommendationJourney?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近优化历程</div>
                        <div className="history-diagnostics-copy">
                          {currentRecommendationJourney.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {currentRecommendationJourney.detail}
                        </div>
                        {currentRecommendationJourney.items.slice(0, 4).map((item, index) => (
                          <div key={`current-recommendation-history-${item.adoptedAt}-${index}`} className="history-diagnostics-copy">
                            {`${item.adoptedAt} · ${item.sourceLabel} · ${item.recommendationLabel}`}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && importedHealthReport && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">导入的产品健康报告</div>
                  <div className="history-diagnostics-copy">
                    {`就绪度 ${importedHealthReport.readiness.label} · ${importedHealthReport.readiness.score} 分 · 链路 ${importedHealthReport.activePipeline}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${importedHealthReport.workflow.title} · ${importedHealthReport.workflow.detail}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${importedHealthReport.guidedPath.title} · 下一步 ${importedHealthReport.guidedPath.nextStepLabel}`}
                  </div>
                  <div className="history-actions">
                    <button className="clear-btn" onClick={() => applyImportedHealthWorkflowSuggestion(importedHealthReport)} title="按导入报告推荐的工作流试跑">
                      按导入建议试跑
                    </button>
                    {importedHealthReport.generationBottleneck?.active && (
                      <button
                        className="clear-btn"
                        onClick={() => applyBottleneckRecommendation({
                          title: importedHealthReport.generationBottleneck?.title || '导入链路瓶颈判断',
                          dominantStage: importedHealthReport.generationBottleneck?.dominantStage || 'healthy',
                        }, '导入健康报告')}
                        title="按导入报告的瓶颈判断快速调整设置"
                      >
                        一键调参
                      </button>
                    )}
                    <button className="clear-btn" onClick={() => exportImportedHealthReportHtml(importedHealthReport)} title="导出这份导入报告 HTML">
                      导出 HTML
                    </button>
                    <button className="clear-btn" onClick={focusRuntimePanel} title="定位到运行态与接线面板">
                      看接线
                    </button>
                    <button className="clear-btn" onClick={focusSettingsSection} title="定位到设置区继续微调">
                      调设置
                    </button>
                  </div>
                  <div className="history-diagnostics-detail">
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">当前优先事项</div>
                      {importedHealthReport.topActions.slice(0, 3).map((action) => (
                        <div key={`imported-health-action-${action.id}`} className="history-diagnostics-copy">
                          {`${action.title} · ${action.detail}`}
                        </div>
                      ))}
                    </div>
                    {importedHealthReport.capabilitySummary && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">本机当前可用能力</div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.capabilitySummary.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.capabilitySummary.detail}
                        </div>
                        {importedHealthReport.capabilitySummary.items.map((item, index) => (
                          <div key={`imported-health-capability-summary-${item.label}-${index}`} className="history-diagnostics-copy">
                            {`${item.label} · ${item.value}`}
                          </div>
                        ))}
                        {importedHealthReport.capabilitySummary.blocker && (
                          <div className="history-diagnostics-copy">
                            {`当前瓶颈：${importedHealthReport.capabilitySummary.blocker}`}
                          </div>
                        )}
                      </div>
                    )}
                    {importedHealthReport.autoRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">自动恢复</div>
                        <div className="history-diagnostics-copy">
                          {`${importedHealthReport.autoRecovery.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${importedHealthReport.autoRecovery.generationDelay} · 成句 ${importedHealthReport.autoRecovery.localGenerationMergeMs}ms`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`${describeLocalAdaptiveMode(importedHealthReport.autoRecovery.localAdaptiveMode || 'auto')} · ${importedHealthReport.autoRecovery.reason || '无额外说明'}`}
                        </div>
                      </div>
                    )}
                    {importedHealthReport.continuityRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">连续编辑恢复</div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.continuityRecovery.title || '连续编辑恢复建议'}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.continuityRecovery.rhythmDetail || importedHealthReport.continuityRecovery.detail || '无额外说明'}
                        </div>
                      </div>
                    )}
                    {importedHealthReport.generationBottleneck?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">链路瓶颈判断</div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.generationBottleneck.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.generationBottleneck.detail}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.generationBottleneck.recommendation}
                        </div>
                      </div>
                    )}
                    {importedHealthReport.recommendationAdoption?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">建议采纳记录</div>
                        <div className="history-diagnostics-copy">
                          {`${importedHealthReport.recommendationAdoption.sourceLabel} · ${importedHealthReport.recommendationAdoption.recommendationLabel}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`出图 ${importedHealthReport.recommendationAdoption.settings.generationDelay} · 成句 ${importedHealthReport.recommendationAdoption.settings.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(importedHealthReport.recommendationAdoption.settings.localAdaptiveMode)}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`采纳时间 ${importedHealthReport.recommendationAdoption.adoptedAt}`}
                        </div>
                      </div>
                    )}
                    {importedHealthRecommendationJourney?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近优化历程</div>
                        <div className="history-diagnostics-copy">
                          {importedHealthRecommendationJourney.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthRecommendationJourney.detail}
                        </div>
                        {importedHealthRecommendationJourney.items.slice(0, 4).map((item, index) => (
                          <div key={`imported-health-recommendation-history-${item.adoptedAt}-${index}`} className="history-diagnostics-copy">
                            {`${item.adoptedAt} · ${item.sourceLabel} · ${item.recommendationLabel}`}
                          </div>
                        ))}
                      </div>
                    )}
                    {importedHealthReport.strategySourceSummary && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">当前策略来源</div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.strategySourceSummary.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.strategySourceSummary.detail}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedHealthReport.strategySourceSummary.policy}
                        </div>
                      </div>
                    )}
                    {importedHealthReport.strategySourceHistory && importedHealthReport.strategySourceHistory.length > 0 && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近策略变更</div>
                        {importedHealthReport.strategySourceHistory.slice(0, 4).map((item, index) => (
                          <div key={`imported-health-strategy-source-${item.observedAt}-${index}`} className="history-diagnostics-copy">
                            {`${item.observedAt} · ${item.title} · ${item.policy}`}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedRuntimeDiagnostics && continuityRecoverySnapshot?.active && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">当前连续编辑恢复快照</div>
                  <div className="history-diagnostics-copy">
                    {`${continuityRecoverySnapshot.title || '连续编辑恢复建议'} · 最近 ${continuityRecoverySnapshot.observedWindow || 0} 轮里回退 ${continuityRecoverySnapshot.fallbackCount || 0} 次 · 成功延续 ${continuityRecoverySnapshot.editCount || 0} 次`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${continuityRecoverySnapshot.currentDelayLabel || '当前节奏未知'} -> ${continuityRecoverySnapshot.suggestedDelayLabel || '建议节奏未知'}${continuityRecoverySnapshot.autoManaged ? ' · 已由自动恢复接管' : ''}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {continuityRecoverySnapshot.rhythmDetail || continuityRecoverySnapshot.detail || '无额外说明'}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedRuntimeDiagnostics && importedContinuityRecovery?.active && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">导入会话里的连续编辑恢复快照</div>
                  <div className="history-diagnostics-copy">
                    {`${importedContinuityRecovery.title || '连续编辑恢复建议'} · 最近 ${importedContinuityRecovery.observedWindow || 0} 轮里回退 ${importedContinuityRecovery.fallbackCount || 0} 次`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${importedContinuityRecovery.currentDelayLabel || '当前节奏未知'} -> ${importedContinuityRecovery.suggestedDelayLabel || '建议节奏未知'}${importedContinuityRecovery.autoManaged ? ' · 已由自动恢复接管' : ''}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {importedContinuityRecovery.rhythmDetail || importedContinuityRecovery.detail || '无额外说明'}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && importedLocalAsrDiagnostics && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">导入会话携带的本地 ASR 诊断</div>
                  <div className="history-diagnostics-copy">
                    {`采集 ${describeLocalCaptureMode(importedLocalAsrDiagnostics.captureMode)} · ${describeLocalTransportState(importedLocalAsrDiagnostics)} · 会话 ${formatDurationLabel(importedLocalAsrDiagnostics.sessionDurationMs)} · ${importedLocalAsrDiagnostics.streamConnectedDurationMs !== null ? `流式已连 ${formatDurationLabel(importedLocalAsrDiagnostics.streamConnectedDurationMs)}` : '流式未稳定连上'}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`重连 ${importedLocalAsrDiagnostics.reconnectCount} 次 · 失活 ${importedLocalAsrDiagnostics.staleCount} 次 · 回退 ${importedLocalAsrDiagnostics.fallbackCount} 次 · VAD 阈值 ${formatRmsLabel(importedLocalAsrDiagnostics.speechThresholdRms)}`}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && importedRuntimeDiagnostics && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">导入的运行时诊断包</div>
                  <div className="history-diagnostics-copy">
                    {`就绪度 ${importedRuntimeDiagnostics.runtimeDiagnostics.readiness.label} · 链路 ${importedRuntimeDiagnostics.activePipeline}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`${importedRuntimeDiagnostics.runtimeDiagnostics.guidedPath.title} · 剩余 ${importedRuntimeDiagnostics.runtimeDiagnostics.guidedPath.remainingSteps} 步`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`导出于 ${formatTranscriptTime(new Date(importedRuntimeDiagnostics.exportedAt).getTime())}`}
                  </div>
                  <div className="history-diagnostics-detail">
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">安装向导</div>
                      <div className="history-diagnostics-copy">
                        {`下一步：${importedRuntimeDiagnostics.runtimeDiagnostics.guidedPath.nextStepLabel}`}
                      </div>
                      <div className="history-diagnostics-copy">
                        {importedRuntimeDiagnostics.runtimeDiagnostics.guidedPath.unlocks}
                      </div>
                    </div>
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">当前最该处理</div>
                      {importedRuntimeDiagnostics.runtimeDiagnostics.actions.slice(0, 3).map((action) => (
                        <div key={action.id} className="history-diagnostics-copy">
                          {`${action.title} · ${action.detail}`}
                        </div>
                      ))}
                    </div>
                    <div className="history-diagnostics-section">
                      <div className="history-diagnostics-subtitle">推荐档位</div>
                      {importedRuntimeDiagnostics.runtimeDiagnostics.modelProfiles.map((profile) => (
                        <Fragment key={profile.id}>
                          <div className="history-diagnostics-copy">
                            {`${profile.label} · ${profile.asrModel} / ${profile.llmModel} / ${profile.imageModel}`}
                          </div>
                          <div className="history-diagnostics-copy">
                            {`${profile.deploymentLabel} · ${profile.deploymentDetail}`}
                          </div>
                          <div className="history-diagnostics-copy">
                            {profile.llmChoiceReason}
                          </div>
                        </Fragment>
                      ))}
                    </div>
                    {importedRuntimeDiagnostics.capabilitySummary && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">本机当前可用能力</div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.capabilitySummary.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.capabilitySummary.detail}
                        </div>
                        {importedRuntimeDiagnostics.capabilitySummary.items.map((item, index) => (
                          <div key={`imported-runtime-capability-summary-${item.label}-${index}`} className="history-diagnostics-copy">
                            {`${item.label} · ${item.value}`}
                          </div>
                        ))}
                        {importedRuntimeDiagnostics.capabilitySummary.blocker && (
                          <div className="history-diagnostics-copy">
                            {`当前瓶颈：${importedRuntimeDiagnostics.capabilitySummary.blocker}`}
                          </div>
                        )}
                      </div>
                    )}
                    {importedRuntimeDiagnostics.envValidation && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">配置校验</div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.envValidation.sourceName} · ${importedRuntimeDiagnostics.envValidation.score} 分 · 待修正 ${importedRuntimeDiagnostics.envValidation.repairItemCount} 项`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.envValidation.nextCheckTitle}
                        </div>
                      </div>
                    )}
                    {importedRuntimeDiagnostics.envRecheck && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">复验结果</div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.envRecheck.title} · ${importedRuntimeDiagnostics.envRecheck.improved ? '已改善' : '未明显改善'}`}
                        </div>
                        {'outcomeTitle' in importedRuntimeDiagnostics.envRecheck && typeof importedRuntimeDiagnostics.envRecheck.outcomeTitle === 'string' && (
                          <div className="history-diagnostics-copy">
                            {importedRuntimeDiagnostics.envRecheck.outcomeTitle}
                          </div>
                        )}
                        {'outcomeDetail' in importedRuntimeDiagnostics.envRecheck && typeof importedRuntimeDiagnostics.envRecheck.outcomeDetail === 'string' && (
                          <div className="history-diagnostics-copy">
                            {importedRuntimeDiagnostics.envRecheck.outcomeDetail}
                          </div>
                        )}
                        {importedRuntimeDiagnostics.envRecheck.highlights.slice(0, 3).map((item, index) => (
                          <div key={`imported-env-recheck-${index}`} className="history-diagnostics-copy">
                            {item}
                          </div>
                        ))}
                      </div>
                    )}
                    {importedRuntimeDiagnostics.autoRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">自动恢复</div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.autoRecovery.severity === 'recover' ? '稳态恢复' : '平衡恢复'} · 出图 ${importedRuntimeDiagnostics.autoRecovery.generationDelay} · 成句 ${importedRuntimeDiagnostics.autoRecovery.localGenerationMergeMs}ms`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`${describeLocalAdaptiveMode(importedRuntimeDiagnostics.autoRecovery.localAdaptiveMode || 'auto')} · ${importedRuntimeDiagnostics.autoRecovery.reason || '无额外说明'}`}
                        </div>
                      </div>
                    )}
                    {importedRuntimeDiagnostics.continuityRecovery?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">连续编辑恢复</div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.continuityRecovery.title || '连续编辑恢复建议'} · 最近 ${importedRuntimeDiagnostics.continuityRecovery.observedWindow || 0} 轮里回退 ${importedRuntimeDiagnostics.continuityRecovery.fallbackCount || 0} 次`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.continuityRecovery.currentDelayLabel || '当前节奏未知'} -> ${importedRuntimeDiagnostics.continuityRecovery.suggestedDelayLabel || '建议节奏未知'}${importedRuntimeDiagnostics.continuityRecovery.autoManaged ? ' · 已由自动恢复接管' : ''}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.continuityRecovery.rhythmDetail || importedRuntimeDiagnostics.continuityRecovery.detail || '无额外说明'}
                        </div>
                      </div>
                    )}
                    {importedRuntimeDiagnostics.generationBottleneck?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">链路瓶颈判断</div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.generationBottleneck.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.generationBottleneck.detail}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.generationBottleneck.recommendation}
                        </div>
                      </div>
                    )}
                    {importedRuntimeDiagnostics.recommendationAdoption?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">建议采纳记录</div>
                        <div className="history-diagnostics-copy">
                          {`${importedRuntimeDiagnostics.recommendationAdoption.sourceLabel} · ${importedRuntimeDiagnostics.recommendationAdoption.recommendationLabel}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`出图 ${importedRuntimeDiagnostics.recommendationAdoption.settings.generationDelay} · 成句 ${importedRuntimeDiagnostics.recommendationAdoption.settings.localGenerationMergeMs}ms · ${describeLocalAdaptiveMode(importedRuntimeDiagnostics.recommendationAdoption.settings.localAdaptiveMode)}`}
                        </div>
                        <div className="history-diagnostics-copy">
                          {`采纳时间 ${importedRuntimeDiagnostics.recommendationAdoption.adoptedAt}`}
                        </div>
                      </div>
                    )}
                    {importedRuntimeRecommendationJourney?.active && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近优化历程</div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeRecommendationJourney.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeRecommendationJourney.detail}
                        </div>
                        {importedRuntimeRecommendationJourney.items.slice(0, 4).map((item, index) => (
                          <div key={`imported-runtime-recommendation-history-${item.adoptedAt}-${index}`} className="history-diagnostics-copy">
                            {`${item.adoptedAt} · ${item.sourceLabel} · ${item.recommendationLabel}`}
                          </div>
                        ))}
                      </div>
                    )}
                    {importedRuntimeDiagnostics.strategySourceSummary && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">当前策略来源</div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.strategySourceSummary.title}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.strategySourceSummary.detail}
                        </div>
                        <div className="history-diagnostics-copy">
                          {importedRuntimeDiagnostics.strategySourceSummary.policy}
                        </div>
                      </div>
                    )}
                    {importedRuntimeDiagnostics.strategySourceHistory && importedRuntimeDiagnostics.strategySourceHistory.length > 0 && (
                      <div className="history-diagnostics-section">
                        <div className="history-diagnostics-subtitle">最近策略变更</div>
                        {importedRuntimeDiagnostics.strategySourceHistory.slice(0, 4).map((item, index) => (
                          <div key={`imported-runtime-strategy-source-${item.observedAt}-${index}`} className="history-diagnostics-copy">
                            {`${item.observedAt} · ${item.title} · ${item.policy}`}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {!localAsrStatus.isListening && !importedLocalAsrDiagnostics && lastLocalAsrDiagnostics && (
                <div className="history-diagnostics">
                  <div className="history-diagnostics-title">最近一次本地 ASR 诊断</div>
                  <div className="history-diagnostics-copy">
                    {`采集 ${describeLocalCaptureMode(lastLocalAsrDiagnostics.captureMode)} · ${describeLocalTransportState(lastLocalAsrDiagnostics)} · 会话 ${formatDurationLabel(lastLocalAsrDiagnostics.sessionDurationMs)} · ${lastLocalAsrDiagnostics.streamConnectedDurationMs !== null ? `流式已连 ${formatDurationLabel(lastLocalAsrDiagnostics.streamConnectedDurationMs)}` : '流式未稳定连上'}`}
                  </div>
                  <div className="history-diagnostics-copy">
                    {`重连 ${lastLocalAsrDiagnostics.reconnectCount} 次 · 失活 ${lastLocalAsrDiagnostics.staleCount} 次 · 回退 ${lastLocalAsrDiagnostics.fallbackCount} 次 · VAD 阈值 ${formatRmsLabel(lastLocalAsrDiagnostics.speechThresholdRms)}`}
                  </div>
                </div>
              )}
              {sessionHistory.length === 0 ? (
                shouldCompactFirstRunChrome ? (
                  <div className="history-empty history-empty-guide">
                    <div className="history-empty-title">这里会保存最近一次试跑结果</div>
                    <div className="history-empty-copy">如果你已经有旧配置或旧诊断，可以先导入；如果只是想确认链路，优先用上方引导按钮开始。</div>
                    <div className="history-empty-actions">
                      <button className="clear-btn" onClick={triggerImportEnvValidation} title="导入 .env.local 做校验">
                        校验 .env.local
                      </button>
                      <button className="clear-btn" onClick={triggerImportSession} title="导入会话 / 诊断 JSON">
                        导入诊断 JSON
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="history-empty">还没有生成记录，先试一段演讲或文本吧。</div>
                )
              ) : (
                sessionHistory.map(item => (
                  <button
                    key={item.id}
                    className="history-item"
                    onClick={() => handlePreviewHistoryItem(item)}
                  >
                    <img src={item.imageUrl} alt={item.corrected} className="history-thumb" />
                    <span className="history-copy">
                      <span className="history-title">{item.corrected}</span>
                      <span className="history-meta">
                        {formatTime(item.timestamp)} · {item.style} · {describeMatchedTopic(item.matchedTopic)}
                      </span>
                      {describeGenerationDecision(item.generationDecision) && (
                        <span className="history-meta">
                          {describeGenerationDecision(item.generationDecision)}
                        </span>
                      )}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>
      </main>

      <footer className="footer">
        {`声象 Sonas v${APP_VERSION} · 支持语音驱动、文本兜底与会话导入导出 · Ctrl+Space 开始或停止`}
      </footer>
    </div>
  );
}

export default App;
