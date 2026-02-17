import { SemanticAnalysis, Transcript } from '../types';

const TOPIC_KEYWORDS: Record<string, string[]> = {
  technology: ['技术', '科技', 'AI', '人工智能', '软件', '代码', '编程', '计算机', '数据', '算法', 'machine', 'software', 'code', 'computer', 'AI'],
  business: ['商业', '企业', '公司', '市场', '销售', '客户', '产品', '利润', '增长', 'business', 'company', 'market', 'product'],
  education: ['教育', '学习', '学生', '老师', '学校', '课程', '教学', '知识', 'education', 'student', 'teacher', 'learning'],
  science: ['科学', '研究', '实验', '发现', '物理', '化学', '生物', 'science', 'research', 'experiment'],
  art: ['艺术', '音乐', '绘画', '设计', '创意', '美', 'art', 'music', 'design', 'creative'],
  nature: ['自然', '环境', '动物', '植物', '山脉', '海洋', '天空', 'nature', 'environment', 'animal'],
  emotion: ['开心', '快乐', '悲伤', '难过', '愤怒', '害怕', '爱', 'happy', 'sad', 'angry', 'love', 'fear'],
};

const EMOTION_KEYWORDS: Record<string, string[]> = {
  joy: ['开心', '快乐', '高兴', '兴奋', '喜悦', '欢乐', 'happy', 'joy', 'excited', 'exciting'],
  sadness: ['悲伤', '难过', '伤心', '痛苦', '沮丧', 'sad', 'unhappy', 'depressed'],
  anger: ['愤怒', '生气', '恼火', '气愤', 'angry', 'mad', 'furious'],
  fear: ['害怕', '恐惧', '担心', '畏惧', 'fear', 'afraid', 'scared', 'worried'],
  love: ['爱', '喜欢', '喜爱', '爱慕', 'love', 'like', 'affection'],
  surprise: ['惊讶', '意外', '震惊', '吃惊', 'surprise', 'shocked', 'amazed'],
};

class SemanticService {
  async analyze(transcript: Transcript): Promise<SemanticAnalysis> {
    const text = transcript.text;
    
    const keywords = this.extractKeywords(text);
    const topics = this.detectTopics(text);
    const emotions = this.detectEmotions(text);
    const sentiment = this.analyzeSentiment(text);
    const summary = await this.generateSummary(text);

    return {
      keywords,
      topics,
      sentiment,
      emotions,
      summary,
    };
  }

  private extractKeywords(text: string): string[] {
    const words = text.split(/[\s,，。.]+/).filter(word => word.length > 1);
    const meaningfulWords = words.filter(word => {
      const commonWords = ['的', '是', '在', '有', '和', '了', 'the', 'is', 'are', 'was', 'were'];
      return !commonWords.includes(word);
    });
    return meaningfulWords.slice(0, 5);
  }

  private detectTopics(text: string): string[] {
    const detectedTopics: string[] = [];
    const lowerText = text.toLowerCase();

    for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
      for (const keyword of keywords) {
        if (lowerText.includes(keyword.toLowerCase())) {
          if (!detectedTopics.includes(topic)) {
            detectedTopics.push(topic);
          }
          break;
        }
      }
    }

    return detectedTopics.length > 0 ? detectedTopics : ['general'];
  }

  private detectEmotions(text: string): string[] {
    const detectedEmotions: string[] = [];
    const lowerText = text.toLowerCase();

    for (const [emotion, keywords] of Object.entries(EMOTION_KEYWORDS)) {
      for (const keyword of keywords) {
        if (lowerText.includes(keyword.toLowerCase())) {
          if (!detectedEmotions.includes(emotion)) {
            detectedEmotions.push(emotion);
          }
          break;
        }
      }
    }

    return detectedEmotions.length > 0 ? detectedEmotions : ['neutral'];
  }

  private analyzeSentiment(text: string): 'positive' | 'negative' | 'neutral' {
    const positiveWords = ['好', '棒', '优秀', '喜欢', '开心', '成功', 'good', 'great', 'excellent', 'happy', 'success', 'love'];
    const negativeWords = ['坏', '差', '糟糕', '难过', '失败', 'bad', 'terrible', 'awful', 'sad', 'fail', 'hate'];

    const lowerText = text.toLowerCase();
    let positiveCount = 0;
    let negativeCount = 0;

    for (const word of positiveWords) {
      if (lowerText.includes(word)) positiveCount++;
    }
    for (const word of negativeWords) {
      if (lowerText.includes(word)) negativeCount++;
    }

    if (positiveCount > negativeCount) return 'positive';
    if (negativeCount > positiveCount) return 'negative';
    return 'neutral';
  }

  private async generateSummary(text: string): Promise<string> {
    if (text.length <= 50) return text;
    return text.slice(0, 50) + (text.length > 50 ? '...' : '');
  }

  buildImagePrompt(analysis: SemanticAnalysis, style: string): string {
    const parts: string[] = [];
    
    if (analysis.keywords.length > 0) {
      parts.push(analysis.keywords.join(', '));
    }
    
    if (analysis.topics.length > 0 && !analysis.topics.includes('general')) {
      parts.push(analysis.topics.join(', '));
    }
    
    const styleDescriptions: Record<string, string> = {
      realistic: 'photorealistic, high detail',
      illustration: 'illustrated, artistic, colorful',
      '3d': '3D render, CGI, detailed',
      ink: 'Chinese ink painting, traditional brush style',
      cyberpunk: 'cyberpunk, neon lights, futuristic',
      flat: 'flat design, minimal, vector art',
      anime: 'anime style, Japanese animation',
    };
    
    const styleDesc = styleDescriptions[style] || 'digital art';
    parts.push(styleDesc);

    return parts.join(', ');
  }
}

export const semanticService = new SemanticService();
