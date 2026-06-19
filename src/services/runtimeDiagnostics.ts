export type ProviderSeverity = 'ready' | 'degraded' | 'missing';
export type ActionPriority = 'critical' | 'recommended';
export type SetupStatus = 'done' | 'fallback' | 'pending';

export interface ProviderStatus {
  id: 'speech' | 'localAsr' | 'comfy' | 'ollama' | 'openai' | 'unsplash' | 'gallery';
  label: string;
  available: boolean;
  detail: string;
  recommended: boolean;
  severity: ProviderSeverity;
}

export interface RuntimeActionItem {
  id: string;
  title: string;
  detail: string;
  priority: ActionPriority;
  command?: string;
  commands?: RuntimeCommand[];
}

export interface RuntimeReadiness {
  score: number;
  label: string;
  detail: string;
  tone: 'ready' | 'partial' | 'setup';
}

export interface RuntimeSetupItem {
  id: string;
  title: string;
  detail: string;
  status: SetupStatus;
  command?: string;
  commands?: RuntimeCommand[];
}

export interface RuntimeCommand {
  id: string;
  label: string;
  command: string;
  downloadFileName?: string;
}

export interface RuntimeWorkflowSuggestion {
  mode: 'local' | 'browser' | 'text';
  title: string;
  detail: string;
  actionLabel: string;
}

export interface RuntimeEnvPreset {
  id: string;
  title: string;
  detail: string;
  command: string;
}

export interface RuntimeOnboardingStep {
  id: string;
  title: string;
  detail: string;
  unlocks: string;
  status: 'done' | 'current' | 'upcoming';
  commands: RuntimeCommand[];
}

export interface RuntimeModelProfileCommand {
  id: string;
  label: string;
  command: string;
}

export interface RuntimeImageWorkflowGuide {
  title: string;
  detail: string;
  steps: string[];
  supported: string[];
  cautions: string[];
  txt2imgUsage: string[];
  img2imgUsage: string[];
  commands: RuntimeCommand[];
}

export interface RuntimeModelProfile {
  id: 'starter' | 'balanced' | 'quality';
  label: string;
  audience: string;
  summary: string;
  rollout: string;
  deploymentTrack: 'mainline' | 'exploration';
  deploymentLabel: string;
  deploymentDetail: string;
  asrModel: string;
  llmModel: string;
  llmAlternatives: readonly string[];
  llmChoiceReason: string;
  imageModel: string;
  hardwareHint: string;
  status: 'active' | 'recommended' | 'optional';
  envCommand: RuntimeCommand;
  setupCommands: RuntimeCommand[];
  commands: RuntimeModelProfileCommand[];
  imageGuide: RuntimeImageWorkflowGuide;
}

export interface RuntimeStarterKit {
  id: RuntimeModelProfile['id'];
  title: string;
  detail: string;
  summary: string;
  envCommand: RuntimeCommand;
  commands: RuntimeCommand[];
  imageGuide: RuntimeImageWorkflowGuide;
}

export interface RuntimeMachinePreset {
  title: string;
  detail: string;
  highlights: string[];
  envCommand: RuntimeCommand;
  commands: RuntimeCommand[];
}

export interface RuntimeMachineChecklistStep {
  id: string;
  title: string;
  detail: string;
  status: 'done' | 'current' | 'upcoming';
  commands: RuntimeCommand[];
}

export interface RuntimeMachineChecklist {
  title: string;
  detail: string;
  completedSteps: number;
  totalSteps: number;
  nextAction: string;
  steps: RuntimeMachineChecklistStep[];
}

export interface RuntimeEnvValidationItem {
  key: string;
  expected: string;
  actual: string;
  status: 'match' | 'missing' | 'different' | 'informational';
  detail: string;
}

export interface RuntimeEnvValidationReport {
  sourceName: string;
  score: number;
  summary: string;
  matchedCount: number;
  actionableCount: number;
  repairItemCount: number;
  nextCheckTitle: string;
  nextCheckDetail: string;
  nextCheckCommands: RuntimeCommand[];
  items: RuntimeEnvValidationItem[];
  commands: RuntimeCommand[];
}

export interface RuntimeGuidedPath {
  profileId: RuntimeModelProfile['id'];
  title: string;
  detail: string;
  rationale: string[];
  remainingSteps: number;
  nextStepLabel: string;
  unlocks: string;
  commands: RuntimeCommand[];
}

export interface RuntimeDiagnostics {
  providers: ProviderStatus[];
  activePipeline: string;
  readiness: RuntimeReadiness;
  actions: RuntimeActionItem[];
  setup: RuntimeSetupItem[];
  workflow: RuntimeWorkflowSuggestion;
  modelProfiles: RuntimeModelProfile[];
  envPresets: RuntimeEnvPreset[];
  onboarding: RuntimeOnboardingStep[];
  starterKit: RuntimeStarterKit;
  machinePreset: RuntimeMachinePreset;
  machineChecklist: RuntimeMachineChecklist;
  guidedPath: RuntimeGuidedPath;
  currentEnvValidation: RuntimeEnvValidationReport | null;
}

interface AdapterHealthPayload {
  checkpoint?: string;
  comfyuiBaseUrl?: string;
  comfyui?: {
    ok?: boolean;
    baseUrl?: string;
    checkpoint?: string;
    checkpointAvailable?: boolean;
    availableCheckpoints?: string[];
    error?: string;
  };
  localAsr?: {
    ok?: boolean;
    default_model?: string;
    model_source?: 'path' | 'name';
    model_path_exists?: boolean | null;
    resolved_model_path?: string | null;
    device?: string;
    compute_type?: string;
    language?: string;
    error?: string;
    cachedModels?: Array<{
      name?: string;
      path?: string;
    }>;
    suggestedModelPath?: string;
    suggestedModelPathExists?: boolean;
  };
  ollama?: {
    ok?: boolean;
    model?: string;
    configuredModel?: string;
    configuredModelAvailable?: boolean;
    suggestedModel?: string | null;
    suggestedModelReason?: 'exact' | 'family' | 'equivalent-tier' | 'closest-size' | null;
    availableModels?: string[];
    baseUrl?: string;
  };
}

type LocalAsrIssue = 'path-missing' | 'model-missing' | 'dependency-missing' | 'runtime-error' | null;
type LocalAsrPreparationState = 'ready' | 'cached-path-available' | 'missing-cache';

function hasConfiguredEnvValue(name: keyof ImportMetaEnv): boolean {
  const value = import.meta.env[name];
  return typeof value === 'string' && value.trim().length > 0;
}

async function probeAdapterHealth(baseUrl: string): Promise<AdapterHealthPayload | null> {
  try {
    const response = await fetch(`${baseUrl}/health`);
    if (!response.ok) {
      throw new Error(`health status ${response.status}`);
    }
    return await response.json() as AdapterHealthPayload;
  } catch {
    return null;
  }
}

function buildReadiness(
  speechSupported: boolean,
  localAsrAvailable: boolean,
  ollamaAvailable: boolean,
  comfyAvailable: boolean,
  openaiReady: boolean,
  unsplashReady: boolean
): RuntimeReadiness {
  let score = 0;

  score += localAsrAvailable ? 35 : speechSupported ? 18 : 0;
  score += ollamaAvailable ? 30 : openaiReady ? 18 : 0;
  score += comfyAvailable ? 25 : openaiReady ? 15 : unsplashReady ? 10 : 0;
  score += unsplashReady ? 5 : 0;
  score += 5;

  if (localAsrAvailable && ollamaAvailable && comfyAvailable) {
    return {
      score,
      label: '可直接彩排',
      detail: '本地语音、本地语义和本地图像链路都已就绪，适合连续演讲测试。',
      tone: 'ready',
    };
  }

  if ((localAsrAvailable || speechSupported) && (ollamaAvailable || openaiReady) && (comfyAvailable || openaiReady || unsplashReady)) {
    return {
      score,
      label: '可试跑，建议补配置',
      detail: '核心链路已经能跑通，但还有推荐的本地能力未补齐。',
      tone: 'partial',
    };
  }

  return {
    score,
    label: '仅基础可用',
    detail: '当前更依赖降级链路或手动输入，建议先补齐关键依赖再正式使用。',
    tone: 'setup',
  };
}

function buildWorkflowSuggestion(
  speechSupported: boolean,
  localAsrAvailable: boolean,
  ollamaAvailable: boolean,
  comfyAvailable: boolean,
  openaiReady: boolean
): RuntimeWorkflowSuggestion {
  if (localAsrAvailable) {
    return {
      mode: 'local',
      title: '推荐先用本地 Whisper 彩排',
      detail: ollamaAvailable && comfyAvailable
        ? '当前已经具备完整的本地语音、本地语义和本地图像链路，最适合直接做连续演讲测试。'
        : '本地转写已经就绪，即使其他模块还在补配置，也适合先验证语音到画面的整体节奏。',
      actionLabel: '切到本地语音',
    };
  }

  if (speechSupported) {
    return {
      mode: 'browser',
      title: '推荐先用浏览器语音试跑',
      detail: openaiReady
        ? '本地 Whisper 还没就绪时，先用浏览器实时语音也能完整跑通主要体验。'
        : '浏览器实时语音目前是最省配置的输入方式，适合先确认交互节奏和生成链路。',
      actionLabel: '切到浏览器语音',
    };
  }

  return {
    mode: 'text',
    title: '推荐先用文本兜底验证链路',
    detail: '当前语音输入还没准备好时，先用文本生成确认语义分析和画面输出是最稳的起点。',
    actionLabel: '定位到文本输入',
  };
}

function includesModel(model: string, fragment: string): boolean {
  return model.toLowerCase().includes(fragment.toLowerCase());
}

function resolveMatchedModel(model: string, candidates: string[]): string | null {
  const normalizedModel = String(model || '').trim();
  if (!normalizedModel) {
    return null;
  }

  return candidates.find((candidate) => includesModel(normalizedModel, candidate)) ?? null;
}

function describeOllamaSuggestionReason(reason: 'exact' | 'family' | 'equivalent-tier' | 'closest-size' | null): string {
  if (reason === 'equivalent-tier') {
    return '同档位替代模型';
  }
  if (reason === 'family') {
    return '同家族近似模型';
  }
  if (reason === 'closest-size') {
    return '按参数规模最接近的已装模型';
  }
  return '已装模型';
}

function normalizeRuntimeCommands(
  item: { command?: string; commands?: RuntimeCommand[] },
  fallbackId: string,
  fallbackLabel = '复制命令'
): RuntimeCommand[] {
  if (Array.isArray(item.commands) && item.commands.length > 0) {
    return item.commands;
  }
  return item.command
    ? [{ id: fallbackId, label: fallbackLabel, command: item.command }]
    : [];
}

function classifyLocalAsrIssue(error: string | undefined): LocalAsrIssue {
  const normalized = String(error || '').toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized.includes('model path not found')) {
    return 'path-missing';
  }
  if (normalized.includes('faster-whisper unavailable') || normalized.includes("no module named 'faster_whisper'")) {
    return 'dependency-missing';
  }
  if (
    normalized.includes('cannot find the requested files in the local cache')
    || normalized.includes('trying to locate the file on the hub')
  ) {
    return 'model-missing';
  }
  return 'runtime-error';
}

function normalizeWhisperModelFolderName(modelRef: string): string {
  const raw = String(modelRef || '').trim().replace(/\\/g, '/');
  const segments = raw.split('/').filter(Boolean);
  const leaf = segments[segments.length - 1] || raw;
  return leaf.startsWith('faster-whisper-') ? leaf : `faster-whisper-${leaf}`;
}

function buildEnvTemplateCommand(
  id: string,
  label: string,
  lines: string[],
  downloadFileName = '.env.local'
): RuntimeCommand {
  return {
    id,
    label,
    command: lines.join('\n'),
    downloadFileName,
  };
}

function parseEnvAssignments(content: string): Array<{ key: string; value: string }> {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const separatorIndex = line.indexOf('=');
      if (separatorIndex < 0) {
        return null;
      }

      const key = line.slice(0, separatorIndex).trim();
      const value = line.slice(separatorIndex + 1).trim();
      if (!key) {
        return null;
      }

      return { key, value };
    })
    .filter((item): item is { key: string; value: string } => Boolean(item));
}

function buildEnvCorrectionCommand(items: RuntimeEnvValidationItem[]): RuntimeCommand | null {
  const repairableItems = items.filter((item) => item.status === 'missing' || item.status === 'different');
  if (repairableItems.length === 0) {
    return null;
  }

  const lines = [
    '# Sonas recommended patch',
    ...repairableItems.map((item) => `${item.key}=${item.expected}`),
  ];

  return buildEnvTemplateCommand(
    'env-validation-repair-snippet',
    `下载最小修正片段 (${repairableItems.length} 项)`,
    lines,
    '.env.local.sonas.patch'
  );
}

function buildDoctorPatchCommands(repairItemCount: number): RuntimeCommand[] {
  if (repairItemCount <= 0) {
    return [];
  }

  return [
    {
      id: 'env-validation-studio-fix',
      label: '自动修正并启动 Studio',
      command: 'npm run studio:fix',
    },
    {
      id: 'env-validation-doctor-patch',
      label: '生成终端补丁',
      command: 'npm run doctor:patch',
    },
    {
      id: 'env-validation-doctor-apply-patch',
      label: '终端自动应用补丁',
      command: 'npm run doctor:apply-patch',
    },
  ];
}

function pickVerificationCommand(commands: RuntimeCommand[]): RuntimeCommand | null {
  return commands.find((command) => (
    command.id.toLowerCase().includes('health')
    || command.label.includes('验证')
    || command.command.toLowerCase().includes('asr:health')
  )) ?? commands[0] ?? null;
}

function buildWhisperCommands(
  issue: LocalAsrIssue,
  modelRef: string,
  suggestedModelPath?: string
): RuntimeCommand[] {
  const recommendedPath = suggestedModelPath || getRecommendedWhisperModelPath(modelRef);

  if (issue === 'dependency-missing') {
    return [
      {
        id: 'whisper-install-deps',
        label: '安装 ASR 依赖',
        command: 'pip install -r server/requirements-asr.txt',
      },
      {
        id: 'whisper-health',
        label: '重新验证',
        command: 'npm run asr:health',
      },
    ];
  }

  if (issue === 'path-missing') {
    return [
      {
        id: 'whisper-env-path',
        label: '复制 .env.local 片段',
        command: `WHISPER_MODEL_PATH=${recommendedPath}`,
      },
      {
        id: 'whisper-health',
        label: '重新验证',
        command: 'npm run asr:health',
      },
    ];
  }

  if (issue === 'model-missing') {
    return [
      {
        id: 'whisper-clone-model',
        label: '拉取本地模型目录',
        command: `git clone --depth 1 https://www.modelscope.cn/mobiuslabsgmbh/faster-whisper-${modelRef}.git ${recommendedPath}`,
      },
      {
        id: 'whisper-env-path',
        label: '复制 .env.local 片段',
        command: `WHISPER_MODEL_PATH=${recommendedPath}`,
      },
      {
        id: 'whisper-health',
        label: '重新验证',
        command: 'npm run asr:health',
      },
    ];
  }

  return [
    {
      id: 'whisper-health',
      label: '重新验证',
      command: 'npm run asr:health',
    },
  ];
}

function buildWhisperRepairDetail(issue: LocalAsrIssue, error: string | undefined, modelRef: string): string {
  switch (issue) {
    case 'dependency-missing':
      return `当前缺少 faster-whisper 依赖。先安装 server/requirements-asr.txt，再重新做一次 ${modelRef} 的真实加载验证。`;
    case 'path-missing':
      return `当前 WHISPER_MODEL_PATH 指向的目录不存在。修正模型目录后，再重新验证 ${modelRef} 是否能真实加载。`;
    case 'model-missing':
      return `当前机器本地没有 ${modelRef} 模型缓存，而且自动下载链路不可用。建议直接准备本地模型目录并写入 WHISPER_MODEL_PATH。`;
    case 'runtime-error':
      return `当前失败原因: ${error || '未知错误'}。建议先重新验证，再根据错误信息检查模型目录、设备参数或 Python 环境。`;
    default:
      return '先安装 server/requirements-asr.txt，再用 npm run asr:health 确认 faster-whisper 模型可正常加载。';
  }
}

function getLocalAsrPreparationState(localAsr: AdapterHealthPayload['localAsr'] | undefined): LocalAsrPreparationState {
  if (localAsr?.ok) {
    return 'ready';
  }
  if (localAsr?.suggestedModelPathExists) {
    return 'cached-path-available';
  }
  return 'missing-cache';
}

function getRecommendedWhisperModelPath(modelRef: string): string {
  return `output/models/${normalizeWhisperModelFolderName(modelRef)}`;
}

function resolveWhisperModelPathForProfile(
  modelRef: string,
  localAsr: AdapterHealthPayload['localAsr'] | undefined
): { path: string; isCached: boolean } {
  const normalizedRef = normalizeWhisperModelFolderName(modelRef);
  const suggestedPath = localAsr?.suggestedModelPath;
  const suggestedLeaf = suggestedPath?.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';

  if (localAsr?.suggestedModelPathExists && suggestedPath && suggestedLeaf === normalizedRef) {
    return {
      path: suggestedPath.replace(/\\/g, '/'),
      isCached: true,
    };
  }

  return {
    path: getRecommendedWhisperModelPath(modelRef),
    isCached: false,
  };
}

function buildWhisperCloneCommand(modelRef: string): RuntimeCommand {
  return {
    id: `starter-whisper-clone-${modelRef.replace(/[:/\\]+/g, '-')}`,
    label: '拉取 Whisper 本地模型目录',
    command: `git clone --depth 1 https://www.modelscope.cn/mobiuslabsgmbh/faster-whisper-${modelRef}.git ${getRecommendedWhisperModelPath(modelRef)}`,
  };
}

function getAdapterPort(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return url.port || '8787';
  } catch {
    return '8787';
  }
}

function getCheckpointHint(profileId: RuntimeModelProfile['id']): string {
  switch (profileId) {
    case 'starter':
      return '<你的 FLUX.1-schnell 或轻量 SDXL checkpoint 文件名>';
    case 'balanced':
      return '<你的 FLUX.1-schnell 或稳定 SDXL checkpoint 文件名>';
    case 'quality':
      return '<你的 FLUX.1-dev 或高质量 SDXL checkpoint 文件名>';
    default:
      return '<你的默认 checkpoint 文件名>';
  }
}

function getCheckpointTemplateValue(profileId: RuntimeModelProfile['id']): string {
  switch (profileId) {
    case 'starter':
      return 'YOUR_FLUX_SCHNELL_OR_LIGHT_SDXL.safetensors';
    case 'balanced':
      return 'YOUR_FLUX_SCHNELL_OR_STABLE_SDXL.safetensors';
    case 'quality':
      return 'YOUR_FLUX_DEV_OR_HQ_SDXL.safetensors';
    default:
      return 'YOUR_DEFAULT_CHECKPOINT.safetensors';
  }
}

function getProfileWorkflowPreset(profileId: RuntimeModelProfile['id']): {
  steps: number;
  cfg: number;
  denoise: number;
  width: number;
  height: number;
} {
  if (profileId === 'starter') {
    return { steps: 10, cfg: 5, denoise: 0.42, width: 768, height: 768 };
  }
  if (profileId === 'quality') {
    return { steps: 30, cfg: 7, denoise: 0.6, width: 1024, height: 1024 };
  }
  return { steps: 18, cfg: 6, denoise: 0.5, width: 896, height: 896 };
}

function buildWorkflowTemplateCommand(
  id: string,
  label: string,
  workflow: Record<string, unknown>,
  downloadFileName: string
): RuntimeCommand {
  return {
    id,
    label,
    command: JSON.stringify(workflow, null, 2),
    downloadFileName,
  };
}

function buildTxt2ImgWorkflowTemplate(profileId: RuntimeModelProfile['id']): Record<string, unknown> {
  const preset = getProfileWorkflowPreset(profileId);
  return {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: getCheckpointTemplateValue(profileId) },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'Replace with the final Sonas prompt. Keep strict semantic alignment with speech text.',
        clip: ['1', 1],
      },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'low quality, blurry, artifacts, duplicated body parts, distorted face, text watermark, logo',
        clip: ['1', 1],
      },
    },
    '4': {
      class_type: 'EmptyLatentImage',
      inputs: { width: preset.width, height: preset.height, batch_size: 1 },
    },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed: 123456789,
        steps: preset.steps,
        cfg: preset.cfg,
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
      inputs: { images: ['6', 0], filename_prefix: `sonas-${profileId}` },
    },
  };
}

function buildImg2ImgWorkflowTemplate(profileId: RuntimeModelProfile['id']): Record<string, unknown> {
  const preset = getProfileWorkflowPreset(profileId);
  return {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: getCheckpointTemplateValue(profileId) },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'Replace with the final Sonas prompt. Preserve main subject continuity.',
        clip: ['1', 1],
      },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'low quality, blurry, artifacts, duplicated body parts, distorted face, text watermark, logo',
        clip: ['1', 1],
      },
    },
    '4': {
      class_type: 'LoadImage',
      inputs: { image: 'replace-with-previous-frame.png', upload: 'image' },
    },
    '5': {
      class_type: 'VAEEncode',
      inputs: { pixels: ['4', 0], vae: ['1', 2] },
    },
    '6': {
      class_type: 'KSampler',
      inputs: {
        seed: 123456789,
        steps: preset.steps,
        cfg: preset.cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: preset.denoise,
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
      inputs: { images: ['7', 0], filename_prefix: `sonas-edit-${profileId}` },
    },
  };
}

function buildImageWorkflowGuide(profileId: RuntimeModelProfile['id']): RuntimeImageWorkflowGuide {
  const checkpointHint = getCheckpointHint(profileId);
  const txt2imgTemplate = buildWorkflowTemplateCommand(
    `image-guide-txt2img-${profileId}`,
    '下载 txt2img workflow 模板',
    buildTxt2ImgWorkflowTemplate(profileId),
    `sonas-${profileId}-txt2img-workflow.json`
  );
  const img2imgTemplate = buildWorkflowTemplateCommand(
    `image-guide-img2img-${profileId}`,
    '下载 img2img workflow 模板',
    buildImg2ImgWorkflowTemplate(profileId),
    `sonas-${profileId}-img2img-workflow.json`
  );

  if (profileId === 'starter') {
    return {
      title: 'ComfyUI 图像工作流：先用最轻的默认文生图链路',
      detail: '先准备一条单 checkpoint 的基础文生图工作流，优先保证首帧能稳定出来，再考虑升级画质或加入更多节点。',
      steps: [
        '优先让 CheckpointLoaderSimple 能看到一份轻量 checkpoint，再跑通最基础的文生图工作流。',
        '如果 FLUX.1-schnell 仍偏重，可先回到轻量 SDXL，先把 Sonas 的整条本地闭环跑通。',
        '先避免把 ControlNet、修复、放大等复杂节点堆进默认工作流，减少首启失败和调试成本。',
      ],
      supported: [
        '默认支持文本到图像生成，适合做第一条稳定的本地出图链路。',
        '若前一张图已存在，Sonas 也能继续走基于上一帧的连续编辑链路。',
      ],
      cautions: [
        '当前默认 adapter 没有显式接管 ControlNet、局部重绘、放大或多分支复杂工作流。',
        '更适合先把基础 txt2img / img2img 跑稳，再把复杂节点作为人工调试工作流单独维护。',
      ],
      txt2imgUsage: [
        '导入 txt2img 模板后，先把节点 1 的 checkpoint 文件名替换成你机器上的真实模型名。',
        '节点 2 的正向提示词会由 Sonas 运行时覆盖；手工试跑时可先填一段简单英文场景描述。',
        '若只是确认 ComfyUI 能否出图，先保持模板的基础采样结构，不要急着插入复杂节点。',
      ],
      img2imgUsage: [
        '导入 img2img 模板后，把节点 4 的 LoadImage 替换成上一帧或上一张参考图。',
        '如果当前还没有“上一张图”，不要直接测 img2img，先用 txt2img 产出第一帧再回到连续编辑。',
        '节点 6 的 denoise 已按轻量档预设，若主体漂移过大再小幅下调，而不是先改工作流结构。',
      ],
      commands: [
        txt2imgTemplate,
        img2imgTemplate,
        {
          id: `image-guide-checkpoint-${profileId}`,
          label: '复制推荐 checkpoint 键位',
          command: `COMFYUI_CHECKPOINT=${checkpointHint}`,
        },
        {
          id: `image-guide-verify-${profileId}`,
          label: '运行整机体检',
          command: 'npm run doctor',
        },
      ],
    };
  }

  if (profileId === 'quality') {
    return {
      title: 'ComfyUI 图像工作流：为高质量默认出图预留更重配置',
      detail: '这档更适合准备一条高质量默认工作流，接受更慢的首帧和更高的显存占用，先保证 checkpoint 与基础流程稳定再逐步加精修。',
      steps: [
        '优先准备 FLUX.1-dev 或高质量 SDXL 的默认文生图工作流，让 Sonas 先接到一条稳定的主干流程。',
        '先确认 CheckpointLoaderSimple、采样器与保存节点能完整跑通，再考虑高分辨率修复或多阶段增强。',
        '若首帧过慢或显存压力过大，优先回落到推荐平衡档，而不是直接让默认链路长期不稳定。',
      ],
      supported: [
        '默认仍以单 checkpoint 的 txt2img 生成为主，并支持基于上一帧的连续编辑。',
        '更适合作为高质量主干流程，而不是一次性承载所有复杂后处理。',
      ],
      cautions: [
        '当前 Sonas adapter 不会自动编排高分辨率修复、局部重绘、ControlNet 或多阶段放大链路。',
        '若把复杂工作流直接塞进默认链路，首帧时间和失败率都会明显上升。',
      ],
      txt2imgUsage: [
        '先确认节点 1 的 checkpoint 与 `.env.local` 中的 `COMFYUI_CHECKPOINT` 保持一致。',
        '高质量档默认步数和分辨率更高，首次导入模板后先验证单张能稳定跑完，再考虑后续增强。',
        '若只是排障，优先保持模板原始采样参数，先确认基础链路而不是同时调很多变量。',
      ],
      img2imgUsage: [
        '节点 4 仍然是上一帧输入位，建议选一张已经由 Sonas 生成过的图做连续编辑测试。',
        '如果连续编辑后主体不稳定，优先微调 denoise，而不是立刻接入更复杂的重绘或 ControlNet。',
        '当高质量档首帧过慢时，可先用推荐平衡档模板验证流程，再回到高质量档做最终定版。',
      ],
      commands: [
        txt2imgTemplate,
        img2imgTemplate,
        {
          id: `image-guide-checkpoint-${profileId}`,
          label: '复制推荐 checkpoint 键位',
          command: `COMFYUI_CHECKPOINT=${checkpointHint}`,
        },
        {
          id: `image-guide-verify-${profileId}`,
          label: '运行整机体检',
          command: 'npm run doctor',
        },
      ],
    };
  }

  return {
    title: 'ComfyUI 图像工作流：把默认本地图像链路先固定下来',
    detail: '推荐平衡档最适合准备一条长期默认工作流。先让 FLUX.1-schnell 或稳定 SDXL 的基础文生图链路稳定可复现，再逐步叠加风格化能力。',
    steps: [
      '优先准备一条基础文生图工作流，保证 Sonas 每次进来都能找到同一份默认 checkpoint。',
      '普通单机优先选择 FLUX.1-schnell 或稳定 SDXL，先把出图速度、显存占用和稳定性压到可长期使用的区间。',
      '确认 ComfyUI 在线后，用 npm run doctor 检查 checkpoint 是否真的被当前工作流看到，而不是只看服务是否启动。',
    ],
    supported: [
      '当前最稳的是默认 txt2img 生成，以及在已有上一帧时的 img2img 连续编辑。',
      '这已经足够覆盖 Sonas 的演讲驱动画面主线和“上一幕延续到下一幕”的默认体验。',
    ],
    cautions: [
      'ControlNet、局部重绘、放大、多 checkpoint 混合等复杂能力并不是当前默认 adapter 的主干能力。',
      '建议先把基础工作流作为默认链路，复杂节点保留到 ComfyUI 手工实验或后续增强版本。',
    ],
    txt2imgUsage: [
      '导入 txt2img 模板后，先确认节点 1 的 checkpoint 文件名与当前 `COMFYUI_CHECKPOINT` 完全一致。',
      '节点 4 的分辨率和节点 5 的采样参数已经按推荐平衡档预置，先直接跑通再决定是否细调。',
      '若 Sonas 主要用于演讲驱动画面，建议把这份 txt2img 模板视为“第一帧默认入口”。',
    ],
    img2imgUsage: [
      '导入 img2img 模板后，节点 4 的 LoadImage 就是“上一帧输入位”，请替换成上一张生成图。',
      '当演讲已经产生前一幕画面时，再用这份模板测试连续编辑；没有上一帧时先不要跳过 txt2img。',
      '如果连续编辑只想保留主体延续，先微调 denoise；只有在默认链路稳定后再考虑复杂重绘。',
    ],
    commands: [
      txt2imgTemplate,
      img2imgTemplate,
      {
        id: `image-guide-checkpoint-${profileId}`,
        label: '复制推荐 checkpoint 键位',
        command: `COMFYUI_CHECKPOINT=${checkpointHint}`,
      },
      {
        id: `image-guide-verify-${profileId}`,
        label: '运行整机体检',
        command: 'npm run doctor',
      },
    ],
  };
}

function buildEnvPresets(
  options: {
    comfyEnabled: boolean;
    baseUrl: string;
    localAsrModel: string;
    ollamaModel: string;
    whisperCommands: RuntimeCommand[];
    localAsr?: AdapterHealthPayload['localAsr'];
  }
): RuntimeEnvPreset[] {
  const { comfyEnabled, baseUrl, localAsrModel, ollamaModel, whisperCommands, localAsr } = options;
  const whisperPathCommand = whisperCommands.find((item) => item.id.includes('whisper-env-path'));
  const resolvedWhisperPath = resolveWhisperModelPathForProfile(localAsrModel, localAsr);
  const whisperPathLine = whisperPathCommand?.command || `WHISPER_MODEL_PATH=${resolvedWhisperPath.path}`;
  const adapterPort = getAdapterPort(baseUrl);

  const frontendLines = [
    `VITE_ENABLE_COMFY_ADAPTER=${comfyEnabled ? 'true' : 'false'}`,
    `VITE_IMAGE_BACKEND_URL=${baseUrl}`,
    '',
    '# Optional cloud fallback',
    'VITE_OPENAI_API_KEY=',
    '# Optional search fallback',
    'VITE_UNSPLASH_ACCESS_KEY=',
  ];

  const backendLines = [
    '# Backend runtime',
    `PORT=${adapterPort}`,
    'COMFYUI_BASE_URL=http://127.0.0.1:8188',
    `OLLAMA_MODEL=${ollamaModel}`,
    `WHISPER_MODEL=${localAsrModel}`,
    'WHISPER_LANGUAGE=zh',
    'WHISPER_DEVICE=auto',
    'WHISPER_COMPUTE_TYPE=auto',
  ];

  if (whisperPathLine) {
    backendLines.push(whisperPathLine);
  }

  return [
    {
      id: 'env-front',
      title: '前端与回退链路',
      detail: '适合先把 adapter 地址和可选云端回退写进 .env.local，再启动前端验证整体链路。',
      command: frontendLines.join('\n'),
    },
    {
      id: 'env-backend',
      title: '本地模型与后端参数',
      detail: '适合把默认 Ollama / Whisper 模型和本地语音参数一次性固定下来。',
      command: backendLines.join('\n'),
    },
  ];
}

function buildOnboardingSteps(
  options: {
    comfyEnabled: boolean;
    baseUrl: string;
    adapterReachable: boolean;
    localAsrAvailable: boolean;
    ollamaAvailable: boolean;
    speechSupported: boolean;
    setup: RuntimeSetupItem[];
    localAsrCommands: RuntimeCommand[];
    ollamaModel: string;
  }
): RuntimeOnboardingStep[] {
  const {
    comfyEnabled,
    baseUrl,
    adapterReachable,
    localAsrAvailable,
    ollamaAvailable,
    speechSupported,
    setup,
    localAsrCommands,
    ollamaModel,
  } = options;

  const adapterCommands = normalizeRuntimeCommands(
    {
      commands: comfyEnabled && !adapterReachable
        ? [{ id: 'onboarding-start-adapter', label: '启动本地 adapter', command: 'npm run server' }]
        : [],
    },
    'onboarding-start-adapter',
  );

  const semanticCommands = normalizeRuntimeCommands(
    {
      commands: !ollamaAvailable
        ? [
            { id: 'onboarding-ollama-serve', label: '启动 Ollama 服务', command: 'ollama serve' },
            { id: 'onboarding-ollama-pull', label: '拉取语义模型', command: `ollama pull ${ollamaModel}` },
          ]
        : [],
    },
    'onboarding-ollama-pull',
  );

  const visualSetup = setup.find((item) => item.id === 'visual');
  const visualCommands = visualSetup?.commands ?? [];

  return [
    {
      id: 'boot-adapter',
      title: '先让本地后端被 Sonas 看到',
      detail: adapterReachable
        ? '本地 adapter 已经在线，Sonas 能自动探测 Whisper、Ollama 和图像后端状态。'
        : comfyEnabled
          ? '先启动本地 adapter，让运行状态面板拿到真实的 Whisper / Ollama / 图像后端健康信息。'
          : '先在 .env.local 启用本地 adapter，再启动服务，后面的自动检测和本地图像链路才会生效。',
      unlocks: '解锁运行状态自动检测、本地语音健康检查和本地图像链路接管。',
      status: adapterReachable ? 'done' : 'current',
      commands: adapterReachable
        ? []
        : comfyEnabled
          ? adapterCommands
          : [
              {
                id: 'onboarding-enable-adapter',
                label: '复制 .env.local 片段',
                command: `VITE_ENABLE_COMFY_ADAPTER=true\nVITE_IMAGE_BACKEND_URL=${baseUrl}\nPORT=${getAdapterPort(baseUrl)}`,
              },
              ...adapterCommands,
            ],
    },
    {
      id: 'boot-whisper',
      title: '把本地语音真正跑通',
      detail: localAsrAvailable
        ? 'Whisper 已就绪，可以直接切到本地语音做连续彩排。'
        : speechSupported
          ? '浏览器语音还能先试跑，但建议尽快准备 Whisper 模型和依赖，获得更稳定的演讲体验。'
          : '当前语音输入仍未就绪，优先补齐 Whisper 是最关键的一步。',
      unlocks: '解锁本地 Whisper 模式、会话式流式回传、分段重试和低延迟语音彩排。',
      status: localAsrAvailable ? 'done' : adapterReachable ? 'current' : 'upcoming',
      commands: !localAsrAvailable ? localAsrCommands : [],
    },
    {
      id: 'boot-semantic',
      title: '再补本地语义和图像链路',
      detail: ollamaAvailable
        ? '本地语义模型已就绪，后续主要看你是否要继续把图像生成也切到本地。'
        : '准备好本地语义模型后，Sonas 的纠错、摘要和画面 Prompt 会更稳定，也更少依赖云端。',
      unlocks: '解锁本地语义纠错、更稳的 Prompt 构建，以及更完整的离线单机闭环。',
      status: ollamaAvailable ? 'done' : localAsrAvailable || adapterReachable ? 'current' : 'upcoming',
      commands: !ollamaAvailable
        ? semanticCommands
        : visualCommands,
    },
  ];
}

function buildModelProfiles(
  localAsrModel: string,
  ollamaModel: string,
  comfyEnabled: boolean,
  baseUrl: string,
  openaiReady: boolean,
  unsplashReady: boolean,
  localAsr: AdapterHealthPayload['localAsr'] | undefined
): RuntimeModelProfile[] {
  const profileCatalog = {
    starter: {
      asrModel: 'distil-large-v3',
      llmModel: 'qwen3:4b',
      llmAlternatives: ['gemma3n:e4b', 'gemma3:4b'],
    },
    balanced: {
      asrModel: 'large-v3-turbo',
      llmModel: 'qwen3:8b',
      llmAlternatives: ['gemma3:12b'],
    },
    quality: {
      asrModel: 'large-v3',
      llmModel: 'qwen3:14b',
      llmAlternatives: ['gemma3:27b'],
    },
  } as const;

  const starterMatchedLlm = resolveMatchedModel(
    ollamaModel,
    [profileCatalog.starter.llmModel, ...profileCatalog.starter.llmAlternatives]
  );
  const balancedMatchedLlm = resolveMatchedModel(
    ollamaModel,
    [profileCatalog.balanced.llmModel, ...profileCatalog.balanced.llmAlternatives]
  );
  const qualityMatchedLlm = resolveMatchedModel(
    ollamaModel,
    [profileCatalog.quality.llmModel, ...profileCatalog.quality.llmAlternatives]
  );
  const profileState = {
    starter: includesModel(localAsrModel, profileCatalog.starter.asrModel) && Boolean(starterMatchedLlm),
    balanced: includesModel(localAsrModel, profileCatalog.balanced.asrModel) && Boolean(balancedMatchedLlm),
    quality: !includesModel(localAsrModel, 'turbo') && includesModel(localAsrModel, profileCatalog.quality.asrModel) && Boolean(qualityMatchedLlm),
  } as const;

  const recommendedId: RuntimeModelProfile['id'] = 'balanced';
  const getProfileStatus = (profileId: RuntimeModelProfile['id'], active: boolean): RuntimeModelProfile['status'] => {
    if (active) {
      return 'active';
    }
    return recommendedId === profileId ? 'recommended' : 'optional';
  };

  return [
    {
      id: 'starter',
      imageGuide: buildImageWorkflowGuide('starter'),
      label: '极速试跑',
      audience: '更适合先跑通链路的轻量单机',
      summary: '优先保证启动门槛和连续彩排速度，适合先验证语音到画面的完整闭环；内存吃紧时优先沿用 Gemma 3n / Gemma 3 这类轻量同档模型。',
      rollout: '先跑通语音到画面闭环，再逐步升级模型质量；这一档更看重“普通机器今天就能跑起来”。',
      deploymentTrack: 'mainline',
      deploymentLabel: '轻量落地主线',
      deploymentDetail: '更适合新机器首跑、笔记本环境和先验证全链路的阶段，目标是今天就把 Sonas 稳定跑起来。',
      asrModel: profileCatalog.starter.asrModel,
      llmModel: starterMatchedLlm || profileCatalog.starter.llmModel,
      llmAlternatives: profileCatalog.starter.llmAlternatives,
      llmChoiceReason: starterMatchedLlm && starterMatchedLlm !== profileCatalog.starter.llmModel
        ? `当前机器已装 ${starterMatchedLlm}，它和 ${profileCatalog.starter.llmModel} 同属轻量单机档，可直接沿用。`
        : `默认优先 ${profileCatalog.starter.llmModel}；若更在意低内存占用，也可改用 ${profileCatalog.starter.llmAlternatives.join(' / ')}。Gemma 4 已进入前沿观察名单，但当前 Sonas 还不把它作为这一档的默认落地项。`,
      imageModel: 'FLUX.1-schnell / 轻量 SDXL 工作流',
      hardwareHint: '建议 16GB 内存，或 8GB 左右显存级别机器先试跑。',
      status: getProfileStatus('starter', profileState.starter),
      envCommand: buildProfileEnvCommand({
        profileId: 'starter',
        asrModel: profileCatalog.starter.asrModel,
        llmModel: starterMatchedLlm || profileCatalog.starter.llmModel,
        comfyEnabled,
        baseUrl,
        openaiReady,
        unsplashReady,
        localAsr,
      }),
      setupCommands: buildProfileSetupCommands('starter', profileCatalog.starter.asrModel, starterMatchedLlm || profileCatalog.starter.llmModel, localAsr),
      commands: [
        {
          id: 'starter-ollama',
          label: '拉取语义模型',
          command: `ollama pull ${profileCatalog.starter.llmModel}`,
        },
        {
          id: 'starter-ollama-alt-gemma3n',
          label: '低内存备选：Gemma 3n',
          command: `ollama pull ${profileCatalog.starter.llmAlternatives[0]}`,
        },
        {
          id: 'starter-ollama-alt-gemma3',
          label: '轻量备选：Gemma 3',
          command: `ollama pull ${profileCatalog.starter.llmAlternatives[1]}`,
        },
      ],
    },
    {
      id: 'balanced',
      imageGuide: buildImageWorkflowGuide('balanced'),
      label: '推荐平衡',
      audience: '当前 Sonas 最推荐的普通单机档',
      summary: '在响应速度、识别稳定性和本地语义质量之间更均衡，适合作为默认生产力配置；截至 2026 年 6 月，这仍是 Sonas 对普通单机最稳妥的默认主线。',
      rollout: '优先作为默认交付方案，适合大多数普通单机长期使用；标准不是“参数最新”，而是“这台机器能稳定彩排、持续复现、容易排障”。',
      deploymentTrack: 'mainline',
      deploymentLabel: '默认单机主线',
      deploymentDetail: '普通单机优先走这条主线最稳妥，先把持续彩排、可复现和好排障放在模型新旧之前。',
      asrModel: profileCatalog.balanced.asrModel,
      llmModel: balancedMatchedLlm || profileCatalog.balanced.llmModel,
      llmAlternatives: profileCatalog.balanced.llmAlternatives,
      llmChoiceReason: balancedMatchedLlm && balancedMatchedLlm !== profileCatalog.balanced.llmModel
        ? `当前机器已装 ${balancedMatchedLlm}，它和 ${profileCatalog.balanced.llmModel} 同属普通单机主力档，可直接作为默认语义模型。`
        : `默认优先 ${profileCatalog.balanced.llmModel}，若当前机器更适合 Google Gemma 系，也可改用 ${profileCatalog.balanced.llmAlternatives.join(' / ')}。Gemma 4 虽然已经发布，但当前 Sonas 仍优先把“普通单机可持续使用”放在默认推荐前面。`,
      imageModel: 'FLUX.1-schnell / 稳定 SDXL 工作流',
      hardwareHint: '建议 24GB 内存，或 12GB+ 显存 / 高配 Apple Silicon。',
      status: getProfileStatus('balanced', profileState.balanced),
      envCommand: buildProfileEnvCommand({
        profileId: 'balanced',
        asrModel: profileCatalog.balanced.asrModel,
        llmModel: balancedMatchedLlm || profileCatalog.balanced.llmModel,
        comfyEnabled,
        baseUrl,
        openaiReady,
        unsplashReady,
        localAsr,
      }),
      setupCommands: buildProfileSetupCommands('balanced', profileCatalog.balanced.asrModel, balancedMatchedLlm || profileCatalog.balanced.llmModel, localAsr),
      commands: [
        {
          id: 'balanced-ollama',
          label: '拉取语义模型',
          command: `ollama pull ${profileCatalog.balanced.llmModel}`,
        },
        {
          id: 'balanced-ollama-alt-gemma3',
          label: '兼容备选：Gemma 3',
          command: `ollama pull ${profileCatalog.balanced.llmAlternatives[0]}`,
        },
      ],
    },
    {
      id: 'quality',
      imageGuide: buildImageWorkflowGuide('quality'),
      label: '质量优先',
      audience: '适合更强单机和更高画质目标',
      summary: '更看重语义理解深度和素材质感，接受更慢的首帧与更高的显存占用；这一档也保留给后续接入更前沿本地模型时继续上探的空间。',
      rollout: '适合在性能更强的机器上追求更高上限，再接受更慢的首帧；先把 Sonas 现有本地链路稳定跑顺，再逐步尝试更重的前沿模型更划算。',
      deploymentTrack: 'exploration',
      deploymentLabel: '高配探索路径',
      deploymentDetail: '更适合强桌面机和高配实验环境，用来继续验证更高质量、更前沿的本地模型，而不是普通单机的第一默认值。',
      asrModel: profileCatalog.quality.asrModel,
      llmModel: qualityMatchedLlm || profileCatalog.quality.llmModel,
      llmAlternatives: profileCatalog.quality.llmAlternatives,
      llmChoiceReason: qualityMatchedLlm && qualityMatchedLlm !== profileCatalog.quality.llmModel
        ? `当前机器已装 ${qualityMatchedLlm}，它和 ${profileCatalog.quality.llmModel} 同属高质量档，可继续沿用。`
        : `默认优先 ${profileCatalog.quality.llmModel}，若更想走 Gemma 系列高质量本地方案，也可改用 ${profileCatalog.quality.llmAlternatives.join(' / ')}。若你已经在更强机器上稳定跑通更前沿的大模型，也更适合把它们放到这一档继续验证。`,
      imageModel: 'FLUX.1-dev / 高质量 SDXL 工作流',
      hardwareHint: '更适合 24GB+ 显存，或能接受明显更慢推理的桌面机。',
      status: getProfileStatus('quality', profileState.quality),
      envCommand: buildProfileEnvCommand({
        profileId: 'quality',
        asrModel: profileCatalog.quality.asrModel,
        llmModel: qualityMatchedLlm || profileCatalog.quality.llmModel,
        comfyEnabled,
        baseUrl,
        openaiReady,
        unsplashReady,
        localAsr,
      }),
      setupCommands: buildProfileSetupCommands('quality', profileCatalog.quality.asrModel, qualityMatchedLlm || profileCatalog.quality.llmModel, localAsr),
      commands: [
        {
          id: 'quality-ollama',
          label: '拉取语义模型',
          command: `ollama pull ${profileCatalog.quality.llmModel}`,
        },
        {
          id: 'quality-ollama-alt-gemma3',
          label: '兼容备选：Gemma 3',
          command: `ollama pull ${profileCatalog.quality.llmAlternatives[0]}`,
        },
      ],
    },
  ];
}

function buildStarterKit(
  options: {
    modelProfiles: RuntimeModelProfile[];
    comfyEnabled: boolean;
    baseUrl: string;
    openaiReady: boolean;
    unsplashReady: boolean;
    localAsrIssue: LocalAsrIssue;
    localAsr?: AdapterHealthPayload['localAsr'];
  }
): RuntimeStarterKit {
  const { modelProfiles, comfyEnabled, baseUrl, openaiReady, unsplashReady, localAsrIssue, localAsr } = options;
  const activeProfile = modelProfiles.find((profile) => profile.status === 'active');
  const recommendedProfile = modelProfiles.find((profile) => profile.status === 'recommended') ?? modelProfiles[1] ?? modelProfiles[0];
  const profile = activeProfile ?? recommendedProfile;
  const resolvedWhisperPath = resolveWhisperModelPathForProfile(profile.asrModel, localAsr);
  const whisperPath = resolvedWhisperPath.path;
  const adapterPort = getAdapterPort(baseUrl);
  const imageGuide = profile.imageGuide;

  const envLines = [
    `VITE_ENABLE_COMFY_ADAPTER=${comfyEnabled ? 'true' : 'false'}`,
    `VITE_IMAGE_BACKEND_URL=${baseUrl}`,
    '',
    '# Optional cloud fallback',
    `VITE_OPENAI_API_KEY=${openaiReady ? '(已配置，保留现值)' : ''}`,
    '# Optional search fallback',
    `VITE_UNSPLASH_ACCESS_KEY=${unsplashReady ? '(已配置，保留现值)' : ''}`,
    '',
    '# Backend runtime',
    `PORT=${adapterPort}`,
    'COMFYUI_BASE_URL=http://127.0.0.1:8188',
    `OLLAMA_MODEL=${profile.llmModel}`,
    `WHISPER_MODEL=${profile.asrModel}`,
    `WHISPER_MODEL_PATH=${whisperPath}`,
    'WHISPER_LANGUAGE=zh',
    'WHISPER_DEVICE=auto',
    'WHISPER_COMPUTE_TYPE=auto',
  ];

  const commands: RuntimeCommand[] = [
    {
      id: `starter-install-deps-${profile.id}`,
      label: '安装本地 ASR 依赖',
      command: 'pip install -r server/requirements-asr.txt',
    },
    resolvedWhisperPath.isCached
      ? {
          id: `starter-whisper-path-${profile.id}`,
          label: '接入已缓存模型路径',
          command: `WHISPER_MODEL_PATH=${resolvedWhisperPath.path}`,
        }
      : buildWhisperCloneCommand(profile.asrModel),
    {
      id: `starter-ollama-pull-${profile.id}`,
      label: '拉取推荐语义模型',
      command: `ollama pull ${profile.llmModel}`,
    },
    {
      id: `starter-whisper-health-${profile.id}`,
      label: '验证 Whisper 可加载',
      command: 'npm run asr:health',
    },
    {
      id: `starter-server-${profile.id}`,
      label: '启动本地 adapter',
      command: 'npm run server',
    },
    ...imageGuide.commands.map((command) => ({
      ...command,
      id: `starter-${command.id}-${profile.id}`,
    })),
  ];

  if (localAsrIssue === 'dependency-missing') {
    commands.splice(1, 0, {
      id: `starter-python-check-${profile.id}`,
      label: '确认 Python 环境可见',
      command: 'python server/local_asr.py --health',
    });
  }

  return {
    id: profile.id,
    title: `当前推荐落地方案：${profile.label}`,
    detail: activeProfile
      ? '你当前的模型选择已经接近这档，可以直接按这套模板继续补齐剩余链路。'
      : '这是当前 Sonas 更推荐的单机默认落地方案，适合先跑通完整闭环再做个性化调整。',
    summary: `${profile.summary} 建议组合：Whisper ${profile.asrModel} + Ollama ${profile.llmModel} + ${profile.imageModel}。`,
    imageGuide,
    envCommand: buildEnvTemplateCommand(
      `starter-env-${profile.id}`,
      '复制完整 .env.local 模板',
      envLines,
      '.env.local'
    ),
    commands,
  };
}

function buildMachinePreset(
  options: {
    comfyEnabled: boolean;
    baseUrl: string;
    openaiReady: boolean;
    unsplashReady: boolean;
    localAsrModel: string;
    ollamaModel: string;
    localAsr: AdapterHealthPayload['localAsr'] | undefined;
    localAsrPreparationState: LocalAsrPreparationState;
  }
): RuntimeMachinePreset {
  const {
    comfyEnabled,
    baseUrl,
    openaiReady,
    unsplashReady,
    localAsrModel,
    ollamaModel,
    localAsr,
    localAsrPreparationState,
  } = options;
  const resolvedWhisperPath = resolveWhisperModelPathForProfile(localAsrModel, localAsr);
  const adapterPort = getAdapterPort(baseUrl);

  const highlights = [
    comfyEnabled
      ? `本地 adapter 地址已固定为 ${baseUrl}`
      : `建议先启用本地 adapter 并使用 ${baseUrl}`,
    `推荐让后端 PORT 对齐到 ${adapterPort}`,
    `本机推荐沿用 Ollama 模型 ${ollamaModel}`,
    resolvedWhisperPath.isCached
      ? `已发现本地 Whisper 缓存，可直接复用 ${resolvedWhisperPath.path}`
      : `推荐将 Whisper 模型放在 ${resolvedWhisperPath.path}`,
    openaiReady
      ? 'OpenAI 云端回退已配置，可作为兜底继续保留'
      : 'OpenAI 云端回退未配置，当前更依赖本地链路与静态兜底',
    unsplashReady
      ? 'Unsplash 检索回退已配置，可作为动态图像兜底继续保留'
      : 'Unsplash 检索回退未配置，图像兜底将更多依赖 OpenAI 或内置图库',
  ];

  return {
    title: '当前机器推荐 .env.local',
    detail: localAsrPreparationState === 'cached-path-available'
      ? '这台机器已经有可用的 Whisper 本地缓存。优先把它接进 .env.local，能最快把本地语音链路跑起来。'
      : '这份配置会按当前机器状态生成一套更贴近可用路径的 .env.local，适合作为本机起步模板。',
    highlights,
    envCommand: buildEnvTemplateCommand(
      'machine-env-preset',
      '复制当前机器推荐 .env.local',
      [
        `VITE_ENABLE_COMFY_ADAPTER=${comfyEnabled ? 'true' : 'false'}`,
        `VITE_IMAGE_BACKEND_URL=${baseUrl}`,
        '',
        '# Optional cloud fallback',
        `VITE_OPENAI_API_KEY=${openaiReady ? '(已配置，保留现值)' : ''}`,
        '# Optional search fallback',
        `VITE_UNSPLASH_ACCESS_KEY=${unsplashReady ? '(已配置，保留现值)' : ''}`,
        '',
        '# Backend runtime',
        `PORT=${adapterPort}`,
        'COMFYUI_BASE_URL=http://127.0.0.1:8188',
        `OLLAMA_MODEL=${ollamaModel}`,
        `WHISPER_MODEL=${localAsrModel}`,
        `WHISPER_MODEL_PATH=${resolvedWhisperPath.path}`,
        'WHISPER_LANGUAGE=zh',
        'WHISPER_DEVICE=auto',
        'WHISPER_COMPUTE_TYPE=auto',
      ],
      '.env.local'
    ),
    commands: [
      {
        id: 'machine-env-studio-fix',
        label: '自动修正并启动',
        command: 'npm run studio:fix',
      },
      {
        id: 'machine-env-generate-template',
        label: '生成机器模板',
        command: 'npm run doctor:env',
      },
      {
        id: 'machine-env-generate-patch',
        label: '生成最小补丁',
        command: 'npm run doctor:patch',
      },
      {
        id: 'machine-env-apply-patch',
        label: '自动应用补丁',
        command: 'npm run doctor:apply-patch',
      },
    ],
  };
}

function buildMachineChecklist(
  options: {
    baseUrl: string;
    comfyEnabled: boolean;
    adapterReachable: boolean;
    localAsrAvailable: boolean;
    ollamaAvailable: boolean;
    openaiReady: boolean;
    unsplashReady: boolean;
    comfyAvailable: boolean;
    comfyRuntimeAvailable: boolean;
    comfyCheckpointAvailable: boolean;
    comfyuiBaseUrl: string;
    comfyuiCheckpoint: string;
    localAsrModel: string;
    ollamaModel: string;
    machinePreset: RuntimeMachinePreset;
    localAsrCommands: RuntimeCommand[];
  }
): RuntimeMachineChecklist {
  const {
    baseUrl,
    comfyEnabled,
    adapterReachable,
    localAsrAvailable,
    ollamaAvailable,
    openaiReady,
    unsplashReady,
    comfyAvailable,
    comfyRuntimeAvailable,
    comfyCheckpointAvailable,
    comfyuiBaseUrl,
    comfyuiCheckpoint,
    localAsrModel,
    ollamaModel,
    machinePreset,
    localAsrCommands,
  } = options;

  const envStepDone = localAsrAvailable && comfyEnabled;
  const whisperStepDone = localAsrAvailable;
  const ollamaStepDone = ollamaAvailable || openaiReady;
  const adapterStepDone = adapterReachable;
  const visualStepDone = comfyAvailable;
  const readyStepDone = localAsrAvailable
    && (ollamaAvailable || openaiReady)
    && adapterReachable
    && (comfyAvailable || openaiReady || unsplashReady);

  const rawSteps: Array<Omit<RuntimeMachineChecklistStep, 'status'>> = [
    {
      id: 'machine-checklist-env',
      title: '写入当前机器推荐 .env.local',
      detail: '先把这台机器的推荐配置落盘，Whisper 路径、Ollama 模型和 adapter 地址都会一次性对齐。',
      commands: [machinePreset.envCommand],
    },
    {
      id: 'machine-checklist-whisper',
      title: '验证 Whisper 本地模型可加载',
      detail: localAsrAvailable
        ? `Whisper ${localAsrModel} 已在线，可直接继续后续链路。`
        : '优先确认 WHISPER_MODEL_PATH 和 Python 依赖，让本地语音先稳定可用。',
      commands: localAsrAvailable
        ? [
            {
              id: 'machine-checklist-whisper-health',
              label: '重新验证 Whisper',
              command: 'npm run asr:health',
            },
          ]
        : localAsrCommands,
    },
    {
      id: 'machine-checklist-ollama',
      title: '准备本地语义模型',
      detail: ollamaAvailable
        ? `Ollama 已可用，当前模型为 ${ollamaModel}。`
        : openaiReady
          ? `本地 Ollama 还没在线，当前可先用 OpenAI 兜底，但建议补齐 ${ollamaModel} 获得更稳的单机体验。`
          : `先拉起 Ollama 并准备 ${ollamaModel}，这样语义纠错和 Prompt 组织就不必依赖云端。`,
      commands: ollamaAvailable
        ? []
        : [
            {
              id: 'machine-checklist-ollama-serve',
              label: '启动 Ollama 服务',
              command: 'ollama serve',
            },
            {
              id: 'machine-checklist-ollama-pull',
              label: '拉取推荐语义模型',
              command: `ollama pull ${ollamaModel}`,
            },
          ],
    },
    {
      id: 'machine-checklist-adapter',
      title: '启动本地 adapter 并接管状态探测',
      detail: adapterReachable
        ? 'Sonas 已能读取本地 adapter 的健康状态，后续 Whisper / Ollama / 图像链路会持续自动刷新。'
        : '启动 adapter 后，Sonas 才能自动感知本地 AI 运行状态并切换到完整本地链路。',
      commands: adapterReachable
        ? []
        : [
            {
              id: 'machine-checklist-server',
              label: '启动本地 adapter',
              command: 'npm run server',
            },
          ],
    },
    {
      id: 'machine-checklist-visual',
      title: '补齐本地图像链路',
      detail: comfyAvailable
        ? 'ComfyUI 已在线且 checkpoint 可用，本地图像生成链路已经真正打通。'
        : !comfyEnabled
          ? '当前还没启用本地 adapter，图像生成会继续依赖云端或静态回退。建议先开启本地 adapter。'
          : !adapterReachable
            ? '先让本地 adapter 在线，Sonas 才能继续确认 ComfyUI 地址与 checkpoint 是否可用。'
            : !comfyRuntimeAvailable
              ? `adapter 已在线，但 ComfyUI 地址 ${comfyuiBaseUrl} 还不可达。先让 ComfyUI 服务在这个地址上可访问。`
              : !comfyCheckpointAvailable
                ? `ComfyUI 已在线，但当前 checkpoint ${comfyuiCheckpoint} 不可用。请改成当前机器真实存在的 checkpoint。`
                : openaiReady
                  ? '当前仍可先用 OpenAI 图像回退试跑，但建议继续把 ComfyUI 补齐成默认本地图像链路。'
                  : unsplashReady
                    ? '当前仅能先用 Unsplash 检索图像，建议尽快补齐 ComfyUI 获得真正可控的本地出图能力。'
                    : '当前还没有可靠的图像生成回退，优先补齐 ComfyUI 最稳妥。',
      commands: !comfyEnabled
        ? [
            {
              id: 'machine-checklist-enable-adapter',
              label: '复制 .env.local 片段',
              command: `VITE_ENABLE_COMFY_ADAPTER=true\nVITE_IMAGE_BACKEND_URL=${baseUrl}\nPORT=${getAdapterPort(baseUrl)}`,
            },
          ]
        : !adapterReachable
          ? [
              {
                id: 'machine-checklist-visual-server',
                label: '启动本地 adapter',
                command: 'npm run server',
              },
            ]
          : !comfyRuntimeAvailable
            ? [
                {
                  id: 'machine-checklist-comfy-base',
                  label: '确认 ComfyUI 地址',
                  command: `COMFYUI_BASE_URL=${comfyuiBaseUrl}`,
                },
                {
                  id: 'machine-checklist-comfy-verify',
                  label: '运行整机体检',
                  command: 'npm run doctor',
                },
              ]
            : !comfyCheckpointAvailable
              ? [
                  {
                    id: 'machine-checklist-comfy-checkpoint',
                    label: '对齐 checkpoint',
                    command: `COMFYUI_CHECKPOINT=${comfyuiCheckpoint}`,
                  },
                  {
                    id: 'machine-checklist-comfy-verify-checkpoint',
                    label: '运行整机体检',
                    command: 'npm run doctor',
                  },
                ]
              : openaiReady || unsplashReady
                ? [
                    {
                      id: 'machine-checklist-comfy-promote',
                      label: '运行整机体检',
                      command: 'npm run doctor',
                    },
                  ]
                : [],
    },
    {
      id: 'machine-checklist-verify',
      title: '回到 Sonas 验证是否达到可试跑状态',
      detail: readyStepDone
        ? '当前机器已经满足“可试跑”条件，可以直接开始本地语音彩排。'
        : '完成前面几步后，回到 Sonas 查看“运行状态”是否进入“可试跑，建议补配置”或“可直接彩排”。',
      commands: [
        {
          id: 'machine-checklist-verify-doctor',
          label: '运行整机体检',
          command: 'npm run doctor',
        },
        {
          id: 'machine-checklist-verify-asr',
          label: '再次确认 Whisper 健康状态',
          command: 'npm run asr:health',
        },
      ],
    },
  ];

  const doneFlags = [envStepDone, whisperStepDone, ollamaStepDone, adapterStepDone, visualStepDone, readyStepDone];
  const firstPendingIndex = doneFlags.findIndex((flag) => !flag);
  const steps: RuntimeMachineChecklistStep[] = rawSteps.map((step, index) => {
    const status: RuntimeMachineChecklistStep['status'] = doneFlags[index]
      ? 'done'
      : firstPendingIndex === index
        ? 'current'
        : 'upcoming';
    return {
      ...step,
      status,
    };
  });
  const completedSteps = doneFlags.filter(Boolean).length;
  const nextAction = steps.find((step) => step.status === 'current')?.title || '已完成当前机器启动闭环';

  return {
    title: '当前机器启动清单',
    detail: '按这个顺序执行，能最快把这台机器推进到 Sonas 可持续试跑的状态。',
    completedSteps,
    totalSteps: steps.length,
    nextAction,
    steps,
  };
}

function buildGuidedPath(
  options: {
    modelProfiles: RuntimeModelProfile[];
    onboarding: RuntimeOnboardingStep[];
    speechSupported: boolean;
    localAsrAvailable: boolean;
    ollamaAvailable: boolean;
    comfyAvailable: boolean;
    localAsrPreparationState: LocalAsrPreparationState;
  }
): RuntimeGuidedPath {
  const { modelProfiles, onboarding, speechSupported, localAsrAvailable, ollamaAvailable, comfyAvailable, localAsrPreparationState } = options;
  const activeProfile = modelProfiles.find((profile) => profile.status === 'active');
  const recommendedProfile = modelProfiles.find((profile) => profile.status === 'recommended') ?? modelProfiles[1] ?? modelProfiles[0];
  const profile = activeProfile ?? recommendedProfile;
  const pendingSteps = onboarding.filter((step) => step.status !== 'done');
  const currentStep = onboarding.find((step) => step.status === 'current') ?? pendingSteps[0] ?? onboarding[onboarding.length - 1];
  const shouldRecoverToMainline = profile.deploymentTrack === 'exploration'
    && (!localAsrAvailable || !ollamaAvailable || !comfyAvailable);

  const rationale = [
    ...(shouldRecoverToMainline
      ? ['当前还在高配探索路径，但本地语音 / 语义 / 图像链路至少有一项没稳住；如果你的目标是先把 Sonas 跑顺，优先回到默认单机主线通常更省时间。']
      : []),
    `${profile.label} 更贴合当前 Sonas 的默认产品化方向：${profile.rollout}`,
    speechSupported
      ? '当前浏览器至少还能先用实时语音试跑，适合边补配置边验证交互闭环。'
      : '当前浏览器语音不可用，本地 Whisper 更值得优先打通。',
    localAsrAvailable
      ? 'Whisper 已经在线，后续主要是补齐本地语义和图像链路。'
      : localAsrPreparationState === 'cached-path-available'
        ? `当前机器已经缓存 ${profile.asrModel}，优先把 WHISPER_MODEL_PATH 接到本地目录最省事。`
        : `Whisper 还没就绪，先按 ${profile.asrModel} 这档准备本地模型目录会更顺。`,
    ollamaAvailable && comfyAvailable
      ? '本地语义和本地图像已经在线，这档方案已经接近完整落地。'
      : '本地语义或本地图像仍有缺口，按这条路径补齐后更接近完整单机闭环。',
  ];

  return {
    profileId: profile.id,
    title: `当前机器安装向导：先落 ${profile.label}`,
    detail: activeProfile
      ? shouldRecoverToMainline
        ? '当前环境已经摸到更高档位，但还没完全稳住。若目的是先稳定彩排，建议先回到默认单机主线再继续探索。'
        : '当前环境已经接近这一档，优先把剩余缺口补齐最划算。'
      : '这是基于当前环境和 Sonas 默认方向压缩出来的一条最短落地路径。',
    rationale,
    remainingSteps: pendingSteps.length,
    nextStepLabel: currentStep?.title || '已全部就绪',
    unlocks: currentStep?.unlocks || '已具备完整的本地语音、本地语义和本地图像闭环。',
    commands: currentStep?.commands.length
      ? currentStep.commands
      : [
          profile.envCommand,
          ...profile.setupCommands.slice(0, 2),
        ],
  };
}

function buildProfileEnvCommand(
  options: {
    profileId: RuntimeModelProfile['id'];
    asrModel: string;
    llmModel: string;
    comfyEnabled: boolean;
    baseUrl: string;
    openaiReady: boolean;
    unsplashReady: boolean;
    localAsr?: AdapterHealthPayload['localAsr'];
  }
): RuntimeCommand {
  const { profileId, asrModel, llmModel, comfyEnabled, baseUrl, openaiReady, unsplashReady, localAsr } = options;
  const resolvedWhisperPath = resolveWhisperModelPathForProfile(asrModel, localAsr);
  const adapterPort = getAdapterPort(baseUrl);
  return buildEnvTemplateCommand(
    `profile-env-${profileId}`,
    '复制本档 .env.local 模板',
    [
      `VITE_ENABLE_COMFY_ADAPTER=${comfyEnabled ? 'true' : 'false'}`,
      `VITE_IMAGE_BACKEND_URL=${baseUrl}`,
      '',
      '# Optional cloud fallback',
      `VITE_OPENAI_API_KEY=${openaiReady ? '(已配置，保留现值)' : ''}`,
      '# Optional search fallback',
      `VITE_UNSPLASH_ACCESS_KEY=${unsplashReady ? '(已配置，保留现值)' : ''}`,
      '',
      '# Backend runtime',
      `PORT=${adapterPort}`,
      'COMFYUI_BASE_URL=http://127.0.0.1:8188',
      `OLLAMA_MODEL=${llmModel}`,
      `WHISPER_MODEL=${asrModel}`,
      `WHISPER_MODEL_PATH=${resolvedWhisperPath.path}`,
      'WHISPER_LANGUAGE=zh',
      'WHISPER_DEVICE=auto',
      'WHISPER_COMPUTE_TYPE=auto',
    ],
    '.env.local'
  );
}

function buildProfileSetupCommands(
  profileId: RuntimeModelProfile['id'],
  asrModel: string,
  llmModel: string,
  localAsr: AdapterHealthPayload['localAsr'] | undefined
): RuntimeCommand[] {
  const resolvedWhisperPath = resolveWhisperModelPathForProfile(asrModel, localAsr);
  return [
    {
      id: `profile-install-deps-${profileId}`,
      label: '安装本地 ASR 依赖',
      command: 'pip install -r server/requirements-asr.txt',
    },
    resolvedWhisperPath.isCached
      ? {
          id: `profile-whisper-path-${profileId}`,
          label: '接入已缓存模型路径',
          command: `WHISPER_MODEL_PATH=${resolvedWhisperPath.path}`,
        }
      : buildWhisperCloneCommand(asrModel),
    {
      id: `profile-ollama-pull-${profileId}`,
      label: '拉取本档语义模型',
      command: `ollama pull ${llmModel}`,
    },
    {
      id: `profile-whisper-health-${profileId}`,
      label: '验证 Whisper 可加载',
      command: 'npm run asr:health',
    },
    {
      id: `profile-server-${profileId}`,
      label: '启动本地 adapter',
      command: 'npm run server',
    },
  ];
}

export async function collectRuntimeDiagnostics(
  speechSupported: boolean
): Promise<RuntimeDiagnostics> {
  const comfyEnabled = (import.meta.env.VITE_ENABLE_COMFY_ADAPTER || 'false').toLowerCase() === 'true';
  const baseUrl = (import.meta.env.VITE_IMAGE_BACKEND_URL || 'http://127.0.0.1:8787').trim();
  const adapterHealth = await probeAdapterHealth(baseUrl);
  const adapterReachable = Boolean(adapterHealth);
  const openaiReady = hasConfiguredEnvValue('VITE_OPENAI_API_KEY');
  const unsplashReady = hasConfiguredEnvValue('VITE_UNSPLASH_ACCESS_KEY');

  const localAsrModel = adapterHealth?.localAsr?.default_model || 'large-v3-turbo';
  const ollamaModel = adapterHealth?.ollama?.model || 'qwen3:8b';
  const ollamaBaseUrl = adapterHealth?.ollama?.baseUrl || 'http://127.0.0.1:11434';
  const comfyuiBaseUrl = adapterHealth?.comfyui?.baseUrl || adapterHealth?.comfyuiBaseUrl || 'http://127.0.0.1:8188';
  const comfyuiCheckpoint = adapterHealth?.comfyui?.checkpoint || adapterHealth?.checkpoint || 'sd_xl_base_1.0.safetensors';
  const localAsrIssue = classifyLocalAsrIssue(adapterHealth?.localAsr?.error);
  const localAsrPreparationState = getLocalAsrPreparationState(adapterHealth?.localAsr);
  const localAsrCommands = buildWhisperCommands(localAsrIssue, localAsrModel, adapterHealth?.localAsr?.suggestedModelPath);

  const localAsrAvailable = Boolean(adapterHealth?.localAsr?.ok);
  const ollamaAvailable = Boolean(adapterHealth?.ollama?.ok);
  const comfyRuntimeAvailable = Boolean(adapterHealth?.comfyui?.ok);
  const comfyCheckpointAvailable = adapterHealth?.comfyui?.checkpointAvailable !== false;
  const comfyAvailable = comfyEnabled && adapterReachable && comfyRuntimeAvailable && comfyCheckpointAvailable;
  const modelProfiles = buildModelProfiles(localAsrModel, ollamaModel, comfyEnabled, baseUrl, openaiReady, unsplashReady, adapterHealth?.localAsr);

  const providers: ProviderStatus[] = [
    {
      id: 'speech',
      label: 'Web Speech API',
      available: speechSupported,
      detail: speechSupported ? '浏览器支持实时语音识别' : '当前浏览器不支持语音识别',
      recommended: false,
      severity: speechSupported ? 'ready' : 'missing',
    },
    {
      id: 'localAsr',
      label: 'Whisper ASR',
      available: localAsrAvailable,
      detail: localAsrAvailable
        ? `本地转写模型在线: ${localAsrModel}${adapterHealth?.localAsr?.device ? ` · ${adapterHealth.localAsr.device}/${adapterHealth.localAsr.compute_type || 'auto'}` : ''}`
        : localAsrPreparationState === 'cached-path-available'
          ? `已发现本地缓存目录，只差接入: ${adapterHealth?.localAsr?.suggestedModelPath}`
        : adapterReachable
          ? `未就绪: ${adapterHealth?.localAsr?.error || localAsrModel}`
          : '等待本地 adapter 返回 Whisper 状态',
      recommended: true,
      severity: localAsrAvailable ? 'ready' : adapterReachable ? 'degraded' : 'missing',
    },
    {
      id: 'comfy',
      label: 'ComfyUI Adapter',
      available: comfyAvailable,
      detail: !comfyEnabled
        ? '未启用本地生成链路'
        : adapterReachable
          ? comfyRuntimeAvailable
            ? comfyCheckpointAvailable
              ? `本地后端与 ComfyUI 在线: ${baseUrl} -> ${comfyuiBaseUrl}`
              : `ComfyUI 在线，但 checkpoint 不可用: ${comfyuiCheckpoint}`
            : `adapter 在线，但 ComfyUI 不可达: ${comfyuiBaseUrl}`
          : `已启用但不可达: ${baseUrl}`,
      recommended: true,
      severity: comfyAvailable ? 'ready' : comfyEnabled ? 'degraded' : 'missing',
    },
    {
      id: 'ollama',
      label: 'Ollama',
      available: ollamaAvailable,
      detail: ollamaAvailable
        ? adapterHealth?.ollama?.configuredModelAvailable === false && adapterHealth.ollama.configuredModel && adapterHealth.ollama.suggestedModel
          ? `本地语义模型在线: ${ollamaModel}（配置 ${adapterHealth.ollama.configuredModel} 未安装，已自动改用当前机器上的 ${adapterHealth.ollama.suggestedModel} · ${describeOllamaSuggestionReason(adapterHealth.ollama.suggestedModelReason || null)}）`
          : `本地语义模型在线: ${ollamaModel}`
        : adapterReachable
          ? adapterHealth?.ollama?.availableModels && adapterHealth.ollama.availableModels.length === 0
            ? `服务在线但没有可用本地模型: ${ollamaBaseUrl}`
            : `不可达: ${ollamaBaseUrl}`
          : '等待本地 adapter 返回 Ollama 状态',
      recommended: true,
      severity: ollamaAvailable ? 'ready' : adapterReachable ? 'degraded' : 'missing',
    },
    {
      id: 'openai',
      label: 'OpenAI',
      available: openaiReady,
      detail: openaiReady ? '已配置纠错与图像回退能力' : '未配置 API Key',
      recommended: !ollamaAvailable,
      severity: openaiReady ? 'ready' : 'missing',
    },
    {
      id: 'unsplash',
      label: 'Unsplash',
      available: unsplashReady,
      detail: unsplashReady ? '已配置动态图像检索回退' : '未配置检索回退',
      recommended: !ollamaAvailable && !openaiReady,
      severity: unsplashReady ? 'ready' : 'missing',
    },
    {
      id: 'gallery',
      label: '内置图库',
      available: true,
      detail: '始终可用的静态兜底',
      recommended: !ollamaAvailable && !openaiReady && !unsplashReady,
      severity: 'ready',
    },
  ];

  const readiness = buildReadiness(
    speechSupported,
    localAsrAvailable,
    ollamaAvailable,
    comfyAvailable,
    openaiReady,
    unsplashReady
  );

  const actions: RuntimeActionItem[] = [];
  const setup: RuntimeSetupItem[] = [];

  if (comfyEnabled && !adapterReachable) {
    actions.push({
      id: 'start-adapter',
      title: '启动本地 AI adapter',
      detail: '运行 adapter 后，Whisper、Ollama 和本地图像链路的状态才能被完整检测并接管。',
      priority: 'critical',
      command: 'npm run server',
    });
  }

  if (comfyEnabled && adapterReachable && !comfyRuntimeAvailable) {
    actions.push({
      id: 'start-comfyui',
      title: '启动 ComfyUI 图像后端',
      detail: `本地 adapter 已经在线，但它转发的 ComfyUI 地址 ${comfyuiBaseUrl} 还不可达。先让 ComfyUI 服务在这个地址上可访问，本地图像生成链路才会真正生效。`,
      priority: openaiReady ? 'recommended' : 'critical',
    });
  }

  if (comfyEnabled && adapterReachable && comfyRuntimeAvailable && !comfyCheckpointAvailable) {
    actions.push({
      id: 'align-comfy-checkpoint',
      title: '对齐 ComfyUI checkpoint',
      detail: `当前 ComfyUI 已在线，但 Sonas 配置的 ${comfyuiCheckpoint} 不在可用 checkpoint 列表里。请改成当前机器真实存在的 checkpoint 名称，再重新验证。`,
      priority: openaiReady ? 'recommended' : 'critical',
      commands: adapterHealth?.comfyui?.availableCheckpoints?.slice(0, 3).map((item, index) => ({
        id: `comfy-checkpoint-option-${index}`,
        label: `复制候选 checkpoint ${index + 1}`,
        command: `COMFYUI_CHECKPOINT=${item}`,
      })),
    });
  }

  if (!comfyEnabled) {
    actions.push({
      id: 'enable-adapter',
      title: '启用本地生成链路',
      detail: '在 .env.local 中开启 VITE_ENABLE_COMFY_ADAPTER=true，并确认 VITE_IMAGE_BACKEND_URL 指向本地 adapter。',
      priority: 'recommended',
      commands: [
        {
          id: 'enable-adapter-env',
          label: '复制 .env.local 片段',
          command: `VITE_ENABLE_COMFY_ADAPTER=true\nVITE_IMAGE_BACKEND_URL=${baseUrl}\nPORT=${getAdapterPort(baseUrl)}`,
        },
      ],
    });
  }

  if (adapterReachable && !localAsrAvailable) {
    actions.push({
      id: 'prepare-whisper',
      title: '补齐 Whisper 模型与依赖',
      detail: localAsrPreparationState === 'cached-path-available'
        ? `当前机器已经发现 ${localAsrModel} 的本地缓存目录。现在主要是把 WHISPER_MODEL_PATH 指向该目录，再重新验证即可。`
        : buildWhisperRepairDetail(localAsrIssue, adapterHealth?.localAsr?.error, localAsrModel),
      priority: speechSupported ? 'recommended' : 'critical',
      commands: localAsrCommands,
    });
  }

  if (adapterReachable && !ollamaAvailable) {
    actions.push({
      id: 'start-ollama',
      title: '启动本地语义模型',
      detail: `建议拉起 Ollama 并准备 ${ollamaModel}，这样语义理解与纠错就不必依赖云端回退。`,
      priority: openaiReady ? 'recommended' : 'critical',
      commands: [
        {
          id: 'ollama-serve',
          label: '启动 Ollama 服务',
          command: 'ollama serve',
        },
        {
          id: 'ollama-pull',
          label: '拉取语义模型',
          command: `ollama pull ${ollamaModel}`,
        },
      ],
    });
  }

  if (
    adapterReachable
    && adapterHealth?.ollama?.ok
    && adapterHealth.ollama.configuredModelAvailable === false
    && adapterHealth.ollama.configuredModel
    && adapterHealth.ollama.suggestedModel
  ) {
    actions.push({
      id: 'align-ollama-model',
      title: '对齐 Ollama 默认模型',
      detail: `当前配置期望 ${adapterHealth.ollama.configuredModel}，但本机实际可用的是 ${adapterHealth.ollama.suggestedModel}（${describeOllamaSuggestionReason(adapterHealth.ollama.suggestedModelReason || null)}）。Sonas 已自动改用这份已装模型，建议把 .env.local 里的 OLLAMA_MODEL 固定成当前机器真实存在的模型。`,
      priority: 'recommended',
      commands: [
        {
          id: 'ollama-env-align',
          label: '复制 .env.local 片段',
          command: `OLLAMA_MODEL=${adapterHealth.ollama.suggestedModel}`,
        },
      ],
    });
  }

  if (!openaiReady && !ollamaAvailable) {
    actions.push({
      id: 'add-openai-fallback',
      title: '补一个云端兜底',
      detail: '如果暂时不启用本地语义模型，至少配置 OpenAI API Key，避免语义分析完全降级。',
      priority: 'recommended',
    });
  }

  if (!speechSupported && !localAsrAvailable) {
    actions.push({
      id: 'speech-fallback',
      title: '当前先用文本兜底试跑',
      detail: '浏览器实时语音和本地 Whisper 都未就绪时，先用文本输入验证生成链路最稳妥。',
      priority: 'critical',
    });
  }

  setup.push({
    id: 'adapter',
    title: '本地 AI adapter',
    detail: comfyEnabled
      ? adapterReachable
        ? comfyRuntimeAvailable
          ? comfyCheckpointAvailable
            ? `已连接 ${baseUrl}，并确认 ComfyUI 在线`
            : `ComfyUI 已在线，但 checkpoint ${comfyuiCheckpoint} 不可用`
          : `adapter 已连接 ${baseUrl}，但 ComfyUI ${comfyuiBaseUrl} 还未在线`
        : `等待启动 ${baseUrl}`
      : '未启用本地 adapter，当前会更多依赖云端或静态兜底',
    status: comfyEnabled ? (adapterReachable ? (comfyRuntimeAvailable && comfyCheckpointAvailable ? 'done' : openaiReady ? 'fallback' : 'pending') : 'pending') : 'fallback',
    command: comfyEnabled && !adapterReachable ? 'npm run server' : undefined,
  });

  setup.push({
    id: 'speech-input',
    title: '语音输入',
    detail: localAsrAvailable
      ? `本地 Whisper 已就绪: ${localAsrModel}`
      : localAsrPreparationState === 'cached-path-available'
        ? '已发现本地缓存模型，只差把路径接入'
      : speechSupported
        ? '可先使用浏览器语音识别'
        : '语音输入暂未就绪，建议先用文本兜底',
    status: localAsrAvailable ? 'done' : speechSupported ? 'fallback' : 'pending',
    commands: !localAsrAvailable && adapterReachable ? localAsrCommands : undefined,
  });

  setup.push({
    id: 'semantic',
    title: '语义理解',
    detail: ollamaAvailable
      ? `本地语义模型已就绪: ${ollamaModel}`
      : openaiReady
        ? '将回退到 OpenAI 语义理解'
        : '本地 Ollama 和云端回退都未就绪',
    status: ollamaAvailable ? 'done' : openaiReady ? 'fallback' : 'pending',
    commands: !ollamaAvailable && adapterReachable
      ? [
          {
            id: 'setup-ollama-serve',
            label: '启动 Ollama 服务',
            command: 'ollama serve',
          },
          {
            id: 'setup-ollama-pull',
            label: '拉取语义模型',
            command: `ollama pull ${ollamaModel}`,
          },
        ]
      : undefined,
  });

  setup.push({
    id: 'visual',
    title: '画面输出',
    detail: comfyAvailable
      ? '本地图像生成链路可用'
      : openaiReady
        ? '将回退到 OpenAI 图像能力'
        : unsplashReady
          ? '将回退到 Unsplash 检索图片'
          : '仅剩内置图库静态兜底',
    status: comfyAvailable ? 'done' : (openaiReady || unsplashReady) ? 'fallback' : 'pending',
    commands: comfyEnabled && !comfyAvailable
      ? [
          {
            id: 'setup-start-adapter',
            label: !adapterReachable
              ? '启动本地 adapter'
              : !comfyRuntimeAvailable
                ? '确认 ComfyUI 地址'
                : '对齐 checkpoint',
            command: !adapterReachable
              ? 'npm run server'
              : !comfyRuntimeAvailable
                ? `COMFYUI_BASE_URL=${comfyuiBaseUrl}`
                : `COMFYUI_CHECKPOINT=${comfyuiCheckpoint}`,
          },
        ]
      : undefined,
  });

  const activePipeline = comfyAvailable && ollamaAvailable
    ? 'ComfyUI Adapter -> Ollama -> OpenAI -> Unsplash -> 内置图库'
    : ollamaAvailable
      ? 'Ollama -> OpenAI -> Unsplash -> 内置图库'
      : openaiReady
        ? 'OpenAI -> Unsplash -> 内置图库'
        : unsplashReady
          ? 'Unsplash -> 内置图库'
          : '内置图库';

  actions.sort((a, b) => {
    if (a.priority === b.priority) {
      return a.title.localeCompare(b.title, 'zh-CN');
    }
    return a.priority === 'critical' ? -1 : 1;
  });

  const normalizedActions = actions.map((item) => ({
    ...item,
    commands: normalizeRuntimeCommands(item, item.id),
  }));

  const normalizedSetup = setup.map((item) => ({
    ...item,
    commands: normalizeRuntimeCommands(item, `setup-${item.id}`),
  }));

  const envPresets = buildEnvPresets({
    comfyEnabled,
    baseUrl,
    localAsrModel,
    ollamaModel,
    whisperCommands: localAsrCommands,
    localAsr: adapterHealth?.localAsr,
  });

  const onboarding = buildOnboardingSteps({
    comfyEnabled,
    baseUrl,
    adapterReachable,
    localAsrAvailable,
    ollamaAvailable,
    speechSupported,
    setup: normalizedSetup,
    localAsrCommands,
    ollamaModel,
  });
  const starterKit = buildStarterKit({
    modelProfiles,
    comfyEnabled,
    baseUrl,
    openaiReady,
    unsplashReady,
    localAsrIssue,
    localAsr: adapterHealth?.localAsr,
  });
  const machinePreset = buildMachinePreset({
    comfyEnabled,
    baseUrl,
    openaiReady,
    unsplashReady,
    localAsrModel,
    ollamaModel,
    localAsr: adapterHealth?.localAsr,
    localAsrPreparationState,
  });
  const machineChecklist = buildMachineChecklist({
    baseUrl,
    comfyEnabled,
    adapterReachable,
    localAsrAvailable,
    ollamaAvailable,
    openaiReady,
    unsplashReady,
    comfyAvailable,
    comfyRuntimeAvailable,
    comfyCheckpointAvailable,
    comfyuiBaseUrl,
    comfyuiCheckpoint,
    localAsrModel,
    ollamaModel,
    machinePreset,
    localAsrCommands,
  });
  const guidedPath = buildGuidedPath({
    modelProfiles,
    onboarding,
    speechSupported,
    localAsrAvailable,
    ollamaAvailable,
    comfyAvailable,
    localAsrPreparationState,
  });

  const currentEnvValidationEntries = [
    { key: 'VITE_ENABLE_COMFY_ADAPTER', value: comfyEnabled ? 'true' : 'false' },
    { key: 'VITE_IMAGE_BACKEND_URL', value: baseUrl },
    { key: 'VITE_OPENAI_API_KEY', value: openaiReady ? '(已配置，保留现值)' : '' },
    { key: 'VITE_UNSPLASH_ACCESS_KEY', value: unsplashReady ? '(已配置，保留现值)' : '' },
    { key: 'PORT', value: String(getAdapterPort(baseUrl)) },
    { key: 'COMFYUI_BASE_URL', value: comfyuiBaseUrl },
    { key: 'COMFYUI_CHECKPOINT', value: comfyuiCheckpoint },
    { key: 'OLLAMA_BASE_URL', value: ollamaBaseUrl },
    { key: 'OLLAMA_MODEL', value: ollamaModel },
    { key: 'WHISPER_MODEL', value: localAsrModel },
    {
      key: 'WHISPER_MODEL_PATH',
      value: adapterHealth?.localAsr?.resolved_model_path
        || adapterHealth?.localAsr?.suggestedModelPath
        || resolveWhisperModelPathForProfile(localAsrModel, adapterHealth?.localAsr).path,
    },
    { key: 'WHISPER_LANGUAGE', value: adapterHealth?.localAsr?.language || 'zh' },
    { key: 'WHISPER_DEVICE', value: adapterHealth?.localAsr?.device || 'auto' },
    { key: 'WHISPER_COMPUTE_TYPE', value: adapterHealth?.localAsr?.compute_type || 'auto' },
  ];

  const diagnosticsBase = {
    providers,
    activePipeline,
    readiness,
    actions: normalizedActions,
    setup: normalizedSetup,
    workflow: buildWorkflowSuggestion(
      speechSupported,
      localAsrAvailable,
      ollamaAvailable,
      comfyAvailable,
      openaiReady
    ),
    modelProfiles,
    envPresets,
    onboarding,
    starterKit,
    machinePreset,
    machineChecklist,
    guidedPath,
  } satisfies Omit<RuntimeDiagnostics, 'currentEnvValidation'>;

  const currentEnvValidation = buildRuntimeEnvValidationReportFromEntries(
    {
      ...diagnosticsBase,
      currentEnvValidation: null,
    },
    '当前生效配置',
    currentEnvValidationEntries
  );

  return {
    ...diagnosticsBase,
    currentEnvValidation,
  };
}

export function buildRuntimeEnvValidationReport(
  diagnostics: RuntimeDiagnostics,
  sourceName: string,
  envContent: string
): RuntimeEnvValidationReport {
  return buildRuntimeEnvValidationReportFromEntries(
    diagnostics,
    sourceName,
    parseEnvAssignments(envContent)
  );
}

function buildRuntimeEnvValidationReportFromEntries(
  diagnostics: RuntimeDiagnostics,
  sourceName: string,
  actualEntries: Array<{ key: string; value: string }>
): RuntimeEnvValidationReport {
  const expectedEntries = parseEnvAssignments(diagnostics.machinePreset.envCommand.command);
  const actualMap = new Map(actualEntries.map((item) => [item.key, item.value]));
  const optionalKeys = new Set(['VITE_OPENAI_API_KEY', 'VITE_UNSPLASH_ACCESS_KEY']);

  const items = expectedEntries.map<RuntimeEnvValidationItem>(({ key, value }) => {
    const actual = actualMap.get(key) ?? '';
    const isOptional = optionalKeys.has(key);

    if (!actual) {
      return {
        key,
        expected: value,
        actual,
        status: isOptional ? 'informational' : 'missing',
        detail: isOptional
          ? '当前模板未填写这一项，可按需保留为空作为可选云端回退。'
          : '当前文件里缺少这一项，建议按当前机器推荐模板补齐。',
      };
    }

    if (actual === value || (value === '(已配置，保留现值)' && actual.length > 0)) {
      return {
        key,
        expected: value,
        actual,
        status: 'match',
        detail: '与当前机器推荐配置一致。',
      };
    }

    return {
      key,
      expected: value,
      actual,
      status: isOptional ? 'informational' : 'different',
      detail: isOptional
        ? '这一项和当前模板不同，但它属于可选云端回退配置。'
        : '当前值与这台机器推荐配置不一致，可能影响本地链路直接跑通。',
    };
  });

  const actionableItems = items.filter((item) => item.status !== 'informational');
  const correctionCommand = buildEnvCorrectionCommand(items);
  const matchedCount = actionableItems.filter((item) => item.status === 'match').length;
  const actionableCount = actionableItems.length;
  const score = actionableCount > 0 ? Math.round((matchedCount / actionableCount) * 100) : 100;
  const mismatchCount = actionableItems.filter((item) => item.status === 'different').length;
  const missingCount = actionableItems.filter((item) => item.status === 'missing').length;
  const repairItemCount = missingCount + mismatchCount;

  const summary = score === 100
    ? '这份 .env.local 已与当前机器推荐配置对齐，可以直接按启动清单继续验证。'
    : `发现 ${missingCount} 项缺失、${mismatchCount} 项不一致。可以先应用最小修正片段，只改动受影响键位，再重新验证 Whisper / Ollama / adapter 状态。`;

  const currentStep = diagnostics.machineChecklist.steps.find((step) => step.status === 'current');
  const verificationCommand = pickVerificationCommand(currentStep?.commands ?? []);
  const nextCheckTitle = repairItemCount > 0
    ? `建议先修正这 ${repairItemCount} 项`
    : `建议立即复验：${verificationCommand?.label ?? '按启动清单继续验证'}`;
  const nextCheckDetail = repairItemCount > 0
    ? verificationCommand
      ? `先应用最小修正片段，再执行 ${verificationCommand.command}，确认当前机器配置已经真正生效。`
      : '先应用最小修正片段，再回到当前机器启动清单继续验证。'
    : verificationCommand
      ? `当前配置已经基本对齐，下一步最值得直接执行的是 ${verificationCommand.command}。`
      : '当前配置已经基本对齐，可以直接回到启动清单继续验证。';
  const nextCheckCommands = repairItemCount > 0
    ? [
        ...(correctionCommand ? [correctionCommand] : []),
        ...buildDoctorPatchCommands(repairItemCount),
        ...(verificationCommand ? [verificationCommand] : []),
      ]
    : verificationCommand
      ? [verificationCommand]
      : [];
  const commands = score === 100
    ? currentStep?.commands ?? [diagnostics.machinePreset.envCommand]
    : [
        ...(correctionCommand ? [correctionCommand] : []),
        ...buildDoctorPatchCommands(repairItemCount),
        diagnostics.machinePreset.envCommand,
        ...(currentStep?.commands ?? []),
      ];

  return {
    sourceName,
    score,
    summary,
    matchedCount,
    actionableCount,
    repairItemCount,
    nextCheckTitle,
    nextCheckDetail,
    nextCheckCommands,
    items,
    commands,
  };
}
