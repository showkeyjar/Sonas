export interface GenerationDecisionSnapshot {
  requestedDelay: AppSettings['generationDelay'];
  effectiveDelay: AppSettings['generationDelay'];
  queueDepthAtEnqueue: number;
  previousImageAvailable: boolean;
  autoRecoveryActive: boolean;
  autoRecoverySeverity?: 'watch' | 'recover';
  continuityRecoveryActive: boolean;
  continuityRecoverySeverity?: 'watch' | 'recover';
  continuityFallbackCount?: number;
  continuitySuggestedDelay?: AppSettings['generationDelay'];
}

export interface GenerationTimelineSnapshot {
  sourceKind: 'single' | 'aggregated' | 'manual';
  sourceSegmentCount: number;
  sourceCapturedAt?: number;
  enqueuedAt: number;
  generationStartedAt: number;
  generatedAt: number;
  preQueueMs?: number;
  queueWaitMs: number;
  generationMs: number;
  totalLeadTimeMs?: number;
}

export interface Transcript {
  id: string;
  text: string;
  timestamp: number;
  isFinal: boolean;
  source?: 'browser' | 'local' | 'manual' | 'replay';
  origin?: 'aggregation-draft';
  originTranscriptIds?: string[];
  aggregatedIntoId?: string;
  stage?: 'pending' | 'complete' | 'failed';
  flushReason?: 'silence' | 'rolling' | 'hard-limit' | 'manual-stop';
  processingMs?: number;
  attempts?: number;
  errorDetail?: string;
  starred?: boolean;
  starOrder?: number;
  chapterTitle?: string;
  generatedImageUrl?: string;
  generatedPrompt?: string;
  generatedMatchedTopic?: string;
  generatedAt?: number;
  generatedDecision?: GenerationDecisionSnapshot;
  generatedTimeline?: GenerationTimelineSnapshot;
}

export interface SemanticAnalysis {
  keywords: string[];
  topics: string[];
  sentiment: 'positive' | 'negative' | 'neutral';
  emotions: string[];
  summary: string;
}

export interface GeneratedImage {
  id: string;
  url: string;
  prompt: string;
  style: VisualStyle;
  timestamp: number;
}

export type VisualStyle = 
  | 'realistic' 
  | 'illustration' 
  | '3d' 
  | 'ink' 
  | 'cyberpunk' 
  | 'flat' 
  | 'anime';

export interface GenerationParams {
  style: VisualStyle;
  duration: number;
  delay: 'realtime' | 'balanced' | 'quality';
}

export interface SpeechSession {
  id: string;
  startTime: number;
  endTime?: number;
  transcripts: Transcript[];
  images: GeneratedImage[];
}

export type AppState = 'idle' | 'listening' | 'processing' | 'generating';

export interface AppSettings {
  language: string;
  showTranscription: boolean;
  sensitivity: 'low' | 'medium' | 'high';
  generationDelay: 'realtime' | 'balanced' | 'quality';
  imageDuration: number;
  speechMode: 'browser' | 'local';
  localSpeechSilenceMs: 600 | 900 | 1200;
  localGenerationMergeMs: 900 | 1400 | 2200;
  localAdaptiveMode: 'auto' | 'responsive' | 'balanced' | 'steady';
  terminologyGlossary: string;
}

export const VISUAL_STYLES: { value: VisualStyle; label: string; emoji: string }[] = [
  { value: 'realistic', label: '写实', emoji: '📷' },
  { value: 'illustration', label: '插画', emoji: '🎨' },
  { value: '3d', label: '3D', emoji: '🎮' },
  { value: 'ink', label: '水墨', emoji: '🖌️' },
  { value: 'cyberpunk', label: '赛博朋克', emoji: '🌃' },
  { value: 'flat', label: '扁平', emoji: '⬜' },
  { value: 'anime', label: '动漫', emoji: '🎌' },
];
