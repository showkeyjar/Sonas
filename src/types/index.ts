export interface Transcript {
  id: string;
  text: string;
  timestamp: number;
  isFinal: boolean;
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
