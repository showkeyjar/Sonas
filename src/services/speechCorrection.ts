import type { SemanticAnalysis } from '../types';

export interface CorrectionResult {
  corrected: string;
  sceneDescription: string; // English visual scene for image model
  wasModified: boolean;
  semanticHints?: Partial<SemanticAnalysis>;
  provider?: string;
  glossaryReplacements?: Array<{ from: string; to: string }>;
}

class SpeechCorrectionService {
  private apiKey: string | null = null;
  private readonly apiUrl = 'https://api.openai.com/v1/chat/completions';
  private readonly backendUrl =
    (import.meta.env.VITE_IMAGE_BACKEND_URL as string | undefined)?.trim() || 'http://127.0.0.1:8787';

  setApiKey(key: string): void {
    this.apiKey = key.trim();
  }

  isAvailable(): boolean {
    return !!this.apiKey;
  }

  async isLocalAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.backendUrl}/health`);
      if (!response.ok) return false;

      const data = await response.json() as { ollama?: { ok?: boolean } };
      return Boolean(data.ollama?.ok);
    } catch {
      return false;
    }
  }

  async correct(
    rawText: string,
    language = 'zh-CN',
    options: { normalizedText?: string; glossaryReplacements?: Array<{ from: string; to: string }> } = {}
  ): Promise<CorrectionResult> {
    const fallback: CorrectionResult = { corrected: rawText, sceneDescription: '', wasModified: false, provider: 'rules' };
    const baseText = options.normalizedText?.trim() || rawText;
    const baseFallback: CorrectionResult = {
      corrected: baseText,
      sceneDescription: '',
      wasModified: baseText !== rawText,
      provider: options.glossaryReplacements?.length ? 'glossary' : 'rules',
      glossaryReplacements: options.glossaryReplacements,
    };

    if (rawText.trim().length === 0) return fallback;

    const localResult = await this.correctWithLocalModel(baseText, language);
    if (localResult) {
      return localResult;
    }

    if (!this.apiKey) return baseFallback;

    const isZh = language.startsWith('zh');

    const systemPrompt = isZh
      ? `你是专业的中文语音识别纠错系统，同时也是图像生成助手。
用户输入是语音识别产生的文本，可能包含同音字、谐音、切分错误。
任务：
1. 将识别文本纠正为最可能的原始语句，保持原意不变
2. 根据纠正后的语句，生成一段简洁的英文视觉场景描述（适合用于图像生成模型）

返回纯JSON，格式如下（不要添加任何解释）：
{"corrected":"纠正后的中文文本","scene":"concise English visual scene description for image generation"}`
      : `You are a speech recognition corrector and image generation assistant.
The input is ASR-transcribed text with possible homophones, mishearing, or segmentation errors.
Tasks:
1. Correct the text to the most likely intended utterance, preserving meaning
2. Write a concise English visual scene description suitable for an image generation model

Return only JSON (no explanation):
{"corrected":"fixed text","scene":"concise English visual scene description for image generation"}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(this.apiUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: baseText },
          ],
          max_tokens: 256,
          temperature: 0.1,
          response_format: { type: 'json_object' },
        }),
      });

      clearTimeout(timeout);

      if (!response.ok) {
        console.warn(`Speech correction API error: ${response.status}`);
        return fallback;
      }

      const data = await response.json() as {
        choices?: Array<{ message?: { content?: string } }>;
      };

      const content = data.choices?.[0]?.message?.content;
      if (!content) return fallback;

      const parsed = JSON.parse(content) as { corrected?: string; scene?: string };
      const corrected = (parsed.corrected || baseText).trim();

      return {
        corrected,
        sceneDescription: (parsed.scene || '').trim(),
        wasModified: corrected !== rawText,
        provider: 'openai:gpt-4o-mini',
        glossaryReplacements: options.glossaryReplacements,
      };
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        console.warn('Speech correction failed, using raw text:', error);
      }
      return baseFallback;
    }
  }

  private async correctWithLocalModel(rawText: string, language: string): Promise<CorrectionResult | null> {
    try {
      const response = await fetch(`${this.backendUrl}/api/analysis/enrich`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: rawText,
          language,
        }),
      });

      if (!response.ok) {
        return null;
      }

      const parsed = await response.json() as {
        corrected?: string;
        scene?: string;
        keywords?: string[];
        topics?: string[];
        emotions?: string[];
        sentiment?: 'positive' | 'negative' | 'neutral';
        summary?: string;
        provider?: string;
      };

      const corrected = (parsed.corrected || rawText).trim();

      return {
        corrected,
        sceneDescription: (parsed.scene || '').trim(),
        wasModified: corrected !== rawText,
        semanticHints: {
          keywords: Array.isArray(parsed.keywords) ? parsed.keywords : undefined,
          topics: Array.isArray(parsed.topics) ? parsed.topics : undefined,
          emotions: Array.isArray(parsed.emotions) ? parsed.emotions : undefined,
          sentiment: parsed.sentiment,
          summary: parsed.summary,
        },
        provider: parsed.provider || 'ollama',
      };
    } catch {
      return null;
    }
  }
}

export const speechCorrectionService = new SpeechCorrectionService();
