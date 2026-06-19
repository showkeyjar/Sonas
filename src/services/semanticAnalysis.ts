import { SemanticAnalysis, Transcript } from '../types';

const TOPIC_PATTERNS: Record<string, { keywords: string[]; descriptors: string[] }> = {
  technology: {
    keywords: ['技术', '科技', 'AI', '人工智能', '软件', '代码', '编程', '计算机', '数据', '算法', '互联网', '机器学习', '深度学习', '神经网络', 'machine', 'software', 'code', 'computer', 'AI', 'data', 'algorithm', 'internet', 'tech', 'computer'],
    descriptors: ['高科技感', '数字化', '未来科技', '精密电路', '数据流', '智能化']
  },
  business: {
    keywords: ['商业', '企业', '公司', '市场', '销售', '客户', '产品', '利润', '增长', '投资', '金融', '创业', 'business', 'company', 'market', 'product', 'money', 'finance', 'office', 'meeting'],
    descriptors: ['商务场景', '会议室', '金融图表', '城市天际线', '成功人士']
  },
  education: {
    keywords: ['教育', '学习', '学生', '老师', '学校', '课程', '教学', '知识', '书籍', '大学', 'education', 'student', 'teacher', 'school', 'learning', 'knowledge', 'book', 'class', 'study'],
    descriptors: ['教室', '图书馆', '书本', '讲台', '学术氛围']
  },
  science: {
    keywords: ['科学', '研究', '实验', '发现', '物理', '化学', '生物', '宇宙', '星球', 'science', 'research', 'experiment', 'physics', 'chemistry', 'biology', 'universe', 'space'],
    descriptors: ['实验室', '显微镜', '星空', '分子结构', '科学仪器']
  },
  art: {
    keywords: ['艺术', '音乐', '绘画', '设计', '创意', '美', '画', '舞蹈', 'art', 'music', 'design', 'creative', 'painting', 'artist', 'gallery'],
    descriptors: ['艺术画廊', '画布', '调色板', '音乐音符', '创意设计']
  },
  nature: {
    keywords: ['自然', '环境', '动物', '植物', '山脉', '海洋', '天空', '森林', '河流', '风景', '日出', '日落', '天气', '晴朗', '阳光', '雨天', '雪天', '春天', '夏天', '秋天', '冬天', 'nature', 'animal', 'plant', 'mountain', 'forest', 'river', 'sea', 'ocean', 'sky', 'sunrise', 'sunset', 'landscape', 'weather', 'sunny', 'rainy', 'snowy', 'spring', 'summer', 'autumn', 'winter'],
    descriptors: ['自然风光', '山水', '森林', '日出日落', '动植物', '户外风景']
  },
  food: {
    keywords: ['食物', '美食', '烹饪', '餐厅', '厨房', '水果', '蔬菜', '肉', 'food', 'cooking', 'restaurant', 'kitchen', 'fruit', 'vegetable', 'delicious', 'eat', 'meal'],
    descriptors: ['美食', '烹饪场景', '新鲜食材', '餐厅环境']
  },
  travel: {
    keywords: ['旅行', '旅游', '度假', '景点', '酒店', '机票', '出国', 'travel', 'trip', 'vacation', 'hotel', 'flight', 'tourism', 'destination', 'beach', 'island'],
    descriptors: ['风景名胜', '旅游目的地', '海滩', '城市景观']
  },
  health: {
    keywords: ['健康', '医疗', '医生', '医院', '运动', '健身', '锻炼', '身体', 'yoga', 'health', 'medical', 'doctor', 'hospital', 'exercise', 'fitness', 'sports', 'workout', 'healthy'],
    descriptors: ['医疗场景', '健身运动', '健康生活', '人体']
  },
  emotion: {
    keywords: ['开心', '快乐', '高兴', '幸福', '悲伤', '难过', '愤怒', '生气', '爱', '喜欢', '感动', 'happy', 'sad', 'angry', 'love', 'like', 'joy', 'emotion', 'feeling', 'excited'],
    descriptors: ['情感表达', '人物表情', '温暖场景']
  },
  people: {
    keywords: ['人', '朋友', '家人', '团队', '同事', '人物', '男人', '女人', 'man', 'woman', 'person', 'people', 'friend', 'family', 'team', 'group', 'portrait'],
    descriptors: ['人物', '人物肖像', '人物特写']
  },
  city: {
    keywords: ['城市', '建筑', '街道', '高楼', '都市', '东京', '纽约', '上海', '北京', 'city', 'building', 'street', 'urban', 'downtown', 'skyscraper', 'architecture'],
    descriptors: ['城市建筑', '城市景观', '现代都市']
  }
};

const EMOTION_KEYWORDS: Record<string, string[]> = {
  joy: ['开心', '快乐', '高兴', '兴奋', '喜悦', '欢乐', '幸福', '美好', 'happy', 'joy', 'excited', 'exciting', 'wonderful', 'great', 'nice'],
  sadness: ['悲伤', '难过', '伤心', '痛苦', '沮丧', '失望', 'sad', 'unhappy', 'depressed', 'disappointed', 'cry'],
  anger: ['愤怒', '生气', '恼火', '气愤', 'angry', 'mad', 'furious', 'rage'],
  fear: ['害怕', '恐惧', '担心', '畏惧', '紧张', 'anxious', 'fear', 'afraid', 'scared', 'worried', 'nervous'],
  love: ['爱', '喜欢', '喜爱', '爱慕', '浪漫', '温馨', 'love', 'like', 'affection', 'romantic', 'warm'],
  surprise: ['惊讶', '意外', '震惊', '吃惊', '突然', 'surprise', 'shocked', 'amazed', 'astonished'],
  calm: ['平静', '安宁', '宁静', '放松', '舒适', 'peaceful', 'calm', 'relaxed', 'comfortable', 'serene'],
  energy: ['力量', '强大', '有力', '激情', '热血', 'powerful', 'strong', 'energetic', 'passionate', 'dynamic']
};

const STYLE_GUIDES: Record<string, string> = {
  realistic: '真实摄影风格，真实光影，镜头感清晰',
  illustration: '高质量插画风格，构图明确，色彩统一',
  '3d': '高质量3D渲染，体积光与材质细节清晰',
  ink: '中国水墨风格，留白与笔触自然，意境明确',
  cyberpunk: '赛博朋克风格，霓虹光效，未来都市氛围',
  flat: '扁平化设计风格，几何构图，干净背景',
  anime: '动漫风格，角色与场景叙事清晰，线条干净'
};

// English visual descriptors for AI model compatibility
const TOPIC_EN_VISUALS: Record<string, string> = {
  technology: 'futuristic technology, digital circuits, computer screens, glowing data',
  business: 'modern office, business professionals, city skyline, corporate meeting',
  education: 'classroom, open books, students studying, academic library',
  science: 'research laboratory, scientific instruments, molecular structures, space',
  art: 'art gallery, colorful painting, creative studio, artistic expression',
  nature: 'scenic landscape, mountains and forests, natural scenery, outdoor beauty',
  food: 'delicious food, gourmet restaurant, fresh ingredients, culinary art',
  travel: 'travel destination, beautiful scenery, tourism, exotic adventure',
  health: 'fitness workout, healthy lifestyle, medical care, sport exercise',
  emotion: 'expressive emotions, warm human faces, heartfelt atmosphere',
  people: 'portrait of people, human interaction, social gathering, close-up',
  city: 'city skyline, urban architecture, modern buildings, busy street',
  general: 'beautiful scenic view, peaceful atmosphere, detailed scene',
};

const EMOTION_EN_MOOD: Record<string, string> = {
  joy: 'joyful, bright, vibrant colors',
  sadness: 'melancholic, soft muted tones, quiet',
  anger: 'intense, dramatic lighting, tense',
  fear: 'mysterious, dark atmosphere, suspenseful',
  love: 'warm, romantic, golden hour light',
  surprise: 'dynamic, striking composition, vivid',
  calm: 'serene, peaceful, soft natural light',
  energy: 'energetic, bold colors, dynamic motion',
};

class SemanticService {
  async analyze(transcript: Transcript, hints?: Partial<SemanticAnalysis>): Promise<SemanticAnalysis> {
    const text = transcript.text;

    const keywords = hints?.keywords?.length ? hints.keywords.slice(0, 8) : this.extractKeywords(text);
    const topics = hints?.topics?.length ? hints.topics.slice(0, 3) : this.detectTopics(text);
    const emotions = hints?.emotions?.length ? hints.emotions.slice(0, 3) : this.detectEmotions(text);
    const sentiment = hints?.sentiment || this.analyzeSentiment(text);
    const summary = hints?.summary?.trim() ? hints.summary : this.generateSummary(text);

    return {
      keywords,
      topics,
      sentiment,
      emotions,
      summary,
    };
  }

  private extractKeywords(text: string): string[] {
    const chineseStopWords = new Set([
      '的', '是', '在', '有', '和', '了', '就', '都', '也', '很', '要', '会', '可以',
      '这个', '那个', '什么', '怎么', '如何', '为什么', '一个', '我们', '你们', '他们',
      '今天', '明天', '昨天', '现在', '刚才', '以后', '以前', '已经', '正在', '将',
      '但是', '因为', '所以', '如果', '虽然', '还是', '或者', '而且', '不过', '然后',
      '这', '那', '这儿', '那里', '哪里', '这里', '这些', '那些', '自己',
      '我', '你', '他', '她', '它', '她们', '它们',
      '不是', '没', '没有', '不', '别', '请', '让', '给', '到', '把', '被',
      '从', '向', '对', '与', '跟', '为', '为了', '关于', '对于', '根据',
      '通过', '按照', '随着', '沿着', '顺着', '基于', '除了'
    ]);

    const englishStopWords = new Set([
      'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
      'a', 'an', 'and', 'or', 'but', 'if', 'while', 'because',
      'as', 'of', 'at', 'by', 'for', 'with', 'about', 'against', 'between',
      'into', 'through', 'during', 'before', 'after', 'above', 'below',
      'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under',
      'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her',
      'this', 'that', 'these', 'those', 'what', 'which', 'who', 'whom',
      'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
      'should', 'may', 'might', 'must', 'can', 'need', 'dare', 'ought',
      'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'hers'
    ]);

    const found: string[] = [];
    const seen = new Set<string>();
    const lowerText = text.toLowerCase();

    // First pass: scan known topic vocabulary — reliable for Chinese (no space-splitting needed)
    for (const data of Object.values(TOPIC_PATTERNS)) {
      for (const kw of data.keywords) {
        if (kw.length < 2) continue;
        const lowerKw = kw.toLowerCase();
        if (lowerText.includes(lowerKw) && !seen.has(lowerKw)) {
          seen.add(lowerKw);
          found.push(kw);
        }
      }
    }

    // Second pass: extract short tokens from punctuation-split (works for English and short Chinese segments)
    const tokens = text
      .split(/[\s,，。.!！?？、；;'"「」『』《》【】()（）\-—]+/)
      .map(w => w.trim())
      .filter(w => w.length >= 2 && w.length <= 8);

    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (!seen.has(lower) && !chineseStopWords.has(lower) && !englishStopWords.has(lower)) {
        seen.add(lower);
        found.push(token);
      }
    }

    return found.slice(0, 8);
  }

  private detectTopics(text: string): string[] {
    const detectedTopics: { topic: string; score: number }[] = [];
    const lowerText = text.toLowerCase();

    for (const [topic, data] of Object.entries(TOPIC_PATTERNS)) {
      let score = 0;
      for (const keyword of data.keywords) {
        if (lowerText.includes(keyword.toLowerCase())) {
          score += keyword.length;
        }
      }
      if (score > 0) {
        detectedTopics.push({ topic, score });
      }
    }

    detectedTopics.sort((a, b) => b.score - a.score);
    
    return detectedTopics.length > 0 
      ? detectedTopics.slice(0, 3).map(t => t.topic) 
      : ['general'];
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
    const positiveWords = ['好', '棒', '优秀', '喜欢', '开心', '成功', '高兴', '快乐', '美好', '感谢', '晴朗', '好天气', 'good', 'great', 'excellent', 'happy', 'success', 'love', 'wonderful', 'nice', 'thank', 'beautiful', 'wonderful'];
    const negativeWords = ['坏', '差', '糟糕', '难过', '失败', '失望', '生气', '不好', 'bad', 'terrible', 'awful', 'sad', 'fail', 'hate', 'disappointed', 'angry'];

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

  private generateSummary(text: string): string {
    const cleanText = text.replace(/[^\w\u4e00-\u9fa5\s]/g, '').trim();
    if (cleanText.length <= 60) return cleanText;
    return cleanText.slice(0, 60) + '...';
  }

  buildImagePrompt(analysis: SemanticAnalysis, style: string, sourceText?: string, sceneDescription?: string): string {
    const styleGuide = STYLE_GUIDES[style as keyof typeof STYLE_GUIDES] || STYLE_GUIDES.realistic;
    const parts: string[] = [];

    if (sceneDescription) {
      // AI-generated English scene description — most precise signal for image model
      parts.push(sceneDescription);
    } else {
      // Derive English visual terms from detected topics (fallback)
      const enVisuals: string[] = [];
      for (const topic of analysis.topics.slice(0, 2)) {
        const visual = TOPIC_EN_VISUALS[topic];
        if (visual) enVisuals.push(visual);
      }
      if (enVisuals.length > 0) {
        parts.push(enVisuals.join(', '));
      }
    }

    // English mood from emotion
    const enMoods = analysis.emotions
      .filter(e => e !== 'neutral')
      .map(e => EMOTION_EN_MOOD[e])
      .filter(Boolean)
      .slice(0, 2);
    if (enMoods.length > 0) {
      parts.push(enMoods.join(', '));
    }

    // Chinese source text as scene context (keeps fidelity to spoken content)
    const cleanedSourceText = (sourceText || analysis.summary || '').trim();
    if (cleanedSourceText.length > 0) {
      parts.push(`场景描述: ${cleanedSourceText}`);
    }

    // Topic-specific Chinese visual descriptors (only when no AI scene description)
    if (!sceneDescription && analysis.topics.length > 0 && !analysis.topics.includes('general')) {
      const topicDesc: string[] = [];
      for (const topic of analysis.topics.slice(0, 2)) {
        const topicData = TOPIC_PATTERNS[topic];
        if (topicData?.descriptors.length > 0) {
          topicDesc.push(topicData.descriptors[0]);
        }
      }
      if (topicDesc.length > 0) {
        parts.push(topicDesc.join('、'));
      }
    }

    parts.push(styleGuide);
    parts.push('no text watermark, cohesive composition, high quality, detailed');

    return parts.join('. ');
  }

  getDebugInfo(analysis: SemanticAnalysis): string {
    return JSON.stringify({
      识别文本: analysis.summary,
      关键词: analysis.keywords,
      主题: analysis.topics,
      情绪: analysis.emotions,
      情感: analysis.sentiment
    }, null, 2);
  }
}

export const semanticService = new SemanticService();
