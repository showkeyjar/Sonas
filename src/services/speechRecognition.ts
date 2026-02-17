import { Transcript } from '../types';

export type TranscriptCallback = (transcript: Transcript) => void;
export type ErrorCallback = (error: Error) => void;

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  length: number;
  isFinal: boolean;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

class SpeechRecognitionService {
  private recognition: SpeechRecognitionInstance | null = null;
  private isListening: boolean = false;
  private onTranscript: TranscriptCallback | null = null;
  private onError: ErrorCallback | null = null;
  private language: string = 'zh-CN';
  private continuous: boolean = true;

  constructor() {
    this.initRecognition();
  }

  private initRecognition() {
    const SpeechRecognitionAPI = (window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }).SpeechRecognition || (window as Window & { webkitSpeechRecognition?: SpeechRecognitionConstructor }).webkitSpeechRecognition;
    
    if (!SpeechRecognitionAPI) {
      console.warn('Speech recognition not supported');
      return;
    }

    this.recognition = new SpeechRecognitionAPI();
    this.recognition.continuous = this.continuous;
    this.recognition.interimResults = true;
    this.recognition.lang = this.language;

    this.recognition.onresult = (event: SpeechRecognitionEvent) => {
      const results = event.results;
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const transcript: Transcript = {
          id: `${Date.now()}-${i}`,
          text: result[0].transcript,
          timestamp: Date.now(),
          isFinal: result.isFinal,
        };
        this.onTranscript?.(transcript);
      }
    };

    this.recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      console.error('Speech recognition error:', event.error);
      this.onError?.(new Error(event.error));
    };

    this.recognition.onend = () => {
      if (this.isListening) {
        this.recognition?.start();
      }
    };
  }

  setLanguage(lang: string) {
    this.language = lang;
    if (this.recognition) {
      this.recognition.lang = lang;
    }
  }

  setCallbacks(onTranscript: TranscriptCallback, onError: ErrorCallback) {
    this.onTranscript = onTranscript;
    this.onError = onError;
  }

  start(): boolean {
    if (!this.recognition) {
      this.onError?.(new Error('Speech recognition not supported'));
      return false;
    }

    try {
      this.isListening = true;
      this.recognition.start();
      return true;
    } catch (error) {
      console.error('Failed to start speech recognition:', error);
      return false;
    }
  }

  stop() {
    this.isListening = false;
    this.recognition?.stop();
  }

  isSupported(): boolean {
    return !!((window as Window & { SpeechRecognition?: unknown }).SpeechRecognition || (window as Window & { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);
  }
}

export const speechRecognitionService = new SpeechRecognitionService();
