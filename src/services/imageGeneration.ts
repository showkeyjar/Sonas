import { GeneratedImage, VisualStyle } from '../types';

interface TopicConfig {
  keywords: string[];
  imageUrls: string[];
}

interface GenerationOptions {
  topics?: string[];
  previousImageUrl?: string | null;
  preferEdit?: boolean;
  mode?: 'realtime' | 'balanced' | 'quality';
  sceneDescription?: string; // AI-generated English scene, used for dynamic image search
}

const COMFY_ADAPTER_URL =
  (import.meta.env.VITE_IMAGE_BACKEND_URL as string | undefined)?.trim() || 'http://127.0.0.1:8787';
// Default to false — ComfyUI requires a local server and must be explicitly enabled
const ENABLE_COMFY_ADAPTER =
  ((import.meta.env.VITE_ENABLE_COMFY_ADAPTER as string | undefined) || 'false').toLowerCase() === 'true';

const UNSPLASH_ACCESS_KEY =
  (import.meta.env.VITE_UNSPLASH_ACCESS_KEY as string | undefined)?.trim() || '';

const TOPIC_IMAGE_MAP: Record<string, TopicConfig> = {
  nature: {
    keywords: ['自然', '环境', '动物', '植物', '山脉', '海洋', '天空', '森林', '河流', '风景', '日出', '日落', '天气', '晴朗', '阳光', '雨天', '雪天', '春天', '夏天', '秋天', '冬天', '周末', '好天气', 'nature', 'animal', 'plant', 'mountain', 'forest', 'river', 'sea', 'ocean', 'sky', 'sunrise', 'sunset', 'landscape', 'weather', 'sunny', 'rainy', 'snowy', 'spring', 'summer', 'autumn', 'winter', 'weekend', 'beautiful'],
    imageUrls: [
      'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80',
      'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&q=80',
      'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=800&q=80',
      'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=800&q=80',
      'https://images.unsplash.com/photo-1518173946687-a4c036bc6c9f?w=800&q=80',
      'https://images.unsplash.com/photo-1418065460487-3e41a6c84dc5?w=800&q=80',
    ]
  },
  technology: {
    keywords: ['技术', '科技', 'AI', '人工智能', '软件', '代码', '编程', '计算机', '数据', '算法', '互联网', '机器学习', '深度学习', '神经网络', 'computer', 'tech', 'software', 'code', 'ai', 'internet', 'machine learning', 'data'],
    imageUrls: [
      'https://images.unsplash.com/photo-1518770660439-4636190af475?w=800&q=80',
      'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?w=800&q=80',
      'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=800&q=80',
      'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&q=80',
      'https://images.unsplash.com/photo-1535378917042-10a22c95931a?w=800&q=80',
      'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?w=800&q=80',
    ]
  },
  business: {
    keywords: ['商业', '企业', '公司', '市场', '销售', '客户', '产品', '利润', '增长', '投资', '金融', '创业', 'business', 'company', 'market', 'money', 'finance', 'office', 'meeting'],
    imageUrls: [
      'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=800&q=80',
      'https://images.unsplash.com/photo-1507679799987-c73779587ccf?w=800&q=80',
      'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?w=800&q=80',
      'https://images.unsplash.com/photo-1556761175-5973dc0f32e7?w=800&q=80',
      'https://images.unsplash.com/photo-1497366216548-37526070297c?w=800&q=80',
      'https://images.unsplash.com/photo-1504384308090-c894fdcc538d?w=800&q=80',
    ]
  },
  education: {
    keywords: ['教育', '学习', '学生', '老师', '学校', '课程', '教学', '知识', '书籍', '大学', 'education', 'student', 'teacher', 'school', 'learn', 'book', 'class', 'study'],
    imageUrls: [
      'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?w=800&q=80',
      'https://images.unsplash.com/photo-1503676260728-1c00da094a0b?w=800&q=80',
      'https://images.unsplash.com/photo-1497633762265-9d179a990aa6?w=800&q=80',
      'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&q=80',
      'https://images.unsplash.com/photo-1427504494785-3a9ca7044f45?w=800&q=80',
      'https://images.unsplash.com/photo-1481627834876-b7833e8f5570?w=800&q=80',
    ]
  },
  science: {
    keywords: ['科学', '研究', '实验', '发现', '物理', '化学', '生物', '宇宙', '星球', 'science', 'research', 'experiment', 'physics', 'chemistry', 'biology', 'universe', 'space'],
    imageUrls: [
      'https://images.unsplash.com/photo-1507413245164-6160d8298b31?w=800&q=80',
      'https://images.unsplash.com/photo-1532094349884-543bc11b234d?w=800&q=80',
      'https://images.unsplash.com/photo-1564325724739-bae0bd08762c?w=800&q=80',
      'https://images.unsplash.com/photo-1576086213369-97a306d36557?w=800&q=80',
      'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=800&q=80',
      'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&q=80',
    ]
  },
  art: {
    keywords: ['艺术', '音乐', '绘画', '设计', '创意', '美', '画', '舞蹈', 'art', 'music', 'design', 'creative', 'painting', 'artist', 'gallery'],
    imageUrls: [
      'https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=800&q=80',
      'https://images.unsplash.com/photo-1513364776144-60967b0f800f?w=800&q=80',
      'https://images.unsplash.com/photo-1536924940846-227afb31e2a5?w=800&q=80',
      'https://images.unsplash.com/photo-1541961017774-22349e4a1262?w=800&q=80',
      'https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=800&q=80',
      'https://images.unsplash.com/photo-1547826039-bfc35e0f1ea8?w=800&q=80',
    ]
  },
  food: {
    keywords: ['食物', '美食', '烹饪', '餐厅', '厨房', '水果', '蔬菜', '肉', 'food', 'cooking', 'restaurant', 'kitchen', 'fruit', 'vegetable', 'delicious', 'eat', 'meal'],
    imageUrls: [
      'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800&q=80',
      'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=800&q=80',
      'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800&q=80',
      'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=800&q=80',
      'https://images.unsplash.com/photo-1562115068-7d859dd1e3a9?w=800&q=80',
      'https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?w=800&q=80',
    ]
  },
  travel: {
    keywords: ['旅行', '旅游', '度假', '景点', '酒店', '机票', '出国', 'travel', 'trip', 'vacation', 'hotel', 'flight', 'tourism', 'destination', 'beach', 'island'],
    imageUrls: [
      'https://images.unsplash.com/photo-1488646953014-85cb44e25828?w=800&q=80',
      'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?w=800&q=80',
      'https://images.unsplash.com/photo-1530789253388-582c481c54b0?w=800&q=80',
      'https://images.unsplash.com/photo-1469854523086-cc02fe5d8800?w=800&q=80',
      'https://images.unsplash.com/photo-1503220317375-aaad61436b1b?w=800&q=80',
      'https://images.unsplash.com/photo-1533105079780-92b9be482077?w=800&q=80',
    ]
  },
  health: {
    keywords: ['健康', '医疗', '医生', '医院', '运动', '健身', '锻炼', '身体', 'yoga', 'health', 'medical', 'doctor', 'hospital', 'exercise', 'fitness', 'sports', 'workout', 'healthy'],
    imageUrls: [
      'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?w=800&q=80',
      'https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?w=800&q=80',
      'https://images.unsplash.com/photo-1505576399279-565b52d4ac71?w=800&q=80',
      'https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?w=800&q=80',
      'https://images.unsplash.com/photo-1579684947550-22e945225d9a?w=800&q=80',
      'https://images.unsplash.com/photo-1545205597-3d9d02c29597?w=800&q=80',
    ]
  },
  emotion: {
    keywords: ['开心', '快乐', '高兴', '幸福', '悲伤', '难过', '愤怒', '生气', '爱', '喜欢', '感动', 'happy', 'sad', 'angry', 'love', 'like', 'joy', 'emotion', 'feeling', 'excited'],
    imageUrls: [
      'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=800&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&q=80',
      'https://images.unsplash.com/photo-1514326640560-7d063ef2aed5?w=800&q=80',
      'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&q=80',
      'https://images.unsplash.com/photo-1529626455594-4ff0802cfb7e?w=800&q=80',
      'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=800&q=80',
    ]
  },
  people: {
    keywords: ['人', '朋友', '家人', '团队', '同事', '人物', '男人', '女人', 'man', 'woman', 'person', 'people', 'friend', 'family', 'team', 'group', 'portrait'],
    imageUrls: [
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&q=80',
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&q=80',
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800&q=80',
      'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=800&q=80',
      'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=800&q=80',
      'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&q=80',
    ]
  },
  city: {
    keywords: ['城市', '建筑', '街道', '高楼', '都市', '东京', '纽约', '上海', '北京', 'city', 'building', 'street', 'urban', 'downtown', 'skyscraper', 'architecture'],
    imageUrls: [
      'https://images.unsplash.com/photo-1449824913935-59a10b8d2000?w=800&q=80',
      'https://images.unsplash.com/photo-1480714378408-67cf0d13bc1b?w=800&q=80',
      'https://images.unsplash.com/photo-1514565131-fce0801e5785?w=800&q=80',
      'https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?w=800&q=80',
      'https://images.unsplash.com/photo-1444723121867-7a241cacace9?w=800&q=80',
      'https://images.unsplash.com/photo-1519501025264-65ba15a82390?w=800&q=80',
    ]
  },
  general: {
    keywords: [],
    imageUrls: [
      'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80',
      'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&q=80',
      'https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?w=800&q=80',
      'https://images.unsplash.com/photo-1501854140801-50d01698950b?w=800&q=80',
      'https://images.unsplash.com/photo-1472214103451-9374bd1c798e?w=800&q=80',
      'https://images.unsplash.com/photo-1418065460487-3e41a6c84dc5?w=800&q=80',
    ]
  }
};

class ImageGenerationService {
  private topicIndex: Record<string, number> = {};
  private apiKey: string | null = null;
  private readonly apiUrl = 'https://api.openai.com/v1/images';

  async generateImage(
    prompt: string,
    style: VisualStyle,
    keywords: string[] = [],
    options: GenerationOptions = {}
  ): Promise<MatchedImage> {
    const mode = options.mode || 'balanced';

    // Use topics from semantic analysis if available; fall back to keyword matching
    const matchedTopic = (() => {
      if (options.topics && options.topics.length > 0 && options.topics[0] !== 'general') {
        return options.topics[0];
      }
      const textToAnalyze = keywords.length > 0 ? keywords.join(' ') : prompt;
      return this.findBestMatch(textToAnalyze);
    })();

    if (ENABLE_COMFY_ADAPTER) {
      try {
        const comfyResult = await this.generateWithComfyAdapter(prompt, style, {
          mode,
          previousImageUrl: options.previousImageUrl,
          preferEdit: options.preferEdit ?? true,
        });
        return {
          id: `img-${Date.now()}`,
          url: comfyResult.url,
          prompt,
          style,
          timestamp: Date.now(),
          matchedTopic: comfyResult.mode === 'edit' ? 'comfyui-edit' : 'comfyui-generate',
        };
      } catch (error) {
        console.error('Comfy adapter failed, fallback to next provider:', error);
      }
    }

    if (this.apiKey) {
      try {
        const realtimeResult = await this.generateRealtimeImage(prompt, style, {
          mode,
          previousImageUrl: options.previousImageUrl,
          preferEdit: options.preferEdit ?? true,
        });
        return {
          id: `img-${Date.now()}`,
          url: realtimeResult.url,
          prompt,
          style,
          timestamp: Date.now(),
          matchedTopic: realtimeResult.mode === 'edit' ? 'realtime-edit' : 'realtime-generate',
        };
      } catch (error) {
        console.error('Realtime model failed, fallback to topic gallery:', error);
      }
    }

    // Dynamic Unsplash search — uses AI scene description or keywords for relevant results
    if (UNSPLASH_ACCESS_KEY) {
      const searchQuery = options.sceneDescription ||
        (keywords.length > 0 ? keywords.slice(0, 4).join(' ') : matchedTopic);
      const unsplashUrl = await this.searchUnsplash(searchQuery, matchedTopic);
      if (unsplashUrl) {
        return {
          id: `img-${Date.now()}`,
          url: unsplashUrl,
          prompt,
          style,
          timestamp: Date.now(),
          matchedTopic: `unsplash:${matchedTopic}`,
        };
      }
    }

    // Last resort: static curated pool (only 6 images per topic — consider adding API keys)
    console.warn('[ImageGen] Using static image pool. Add VITE_UNSPLASH_ACCESS_KEY or VITE_OPENAI_API_KEY for relevant images.');
    await this.simulateGenerationDelay();
    const topicConfig = TOPIC_IMAGE_MAP[matchedTopic] || TOPIC_IMAGE_MAP.general;
    const index = (this.topicIndex[matchedTopic] || 0) % topicConfig.imageUrls.length;
    this.topicIndex[matchedTopic] = index + 1;
    const imageUrl = topicConfig.imageUrls[index];

    return {
      id: `img-${Date.now()}`,
      url: imageUrl,
      prompt,
      style,
      timestamp: Date.now(),
      matchedTopic,
    };
  }

  private async generateWithComfyAdapter(
    prompt: string,
    style: VisualStyle,
    options: { mode: 'realtime' | 'balanced' | 'quality'; previousImageUrl?: string | null; preferEdit: boolean }
  ): Promise<{ url: string; mode: 'edit' | 'generate' }> {
    const canEdit = options.preferEdit && !!options.previousImageUrl;
    const endpoint = canEdit ? '/api/image/edit' : '/api/image/generate';
    const response = await fetch(`${COMFY_ADAPTER_URL}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: this.decoratePrompt(prompt, style),
        style,
        mode: options.mode,
        previousImageUrl: options.previousImageUrl || null,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`comfy adapter failed: ${response.status} ${errorText}`);
    }

    const data = await response.json() as {
      imageUrl?: string;
      mode?: 'edit' | 'generate';
    };

    if (!data.imageUrl) {
      throw new Error('comfy adapter returned empty image');
    }

    return {
      url: data.imageUrl,
      mode: data.mode || (canEdit ? 'edit' : 'generate'),
    };
  }

  private async generateRealtimeImage(
    prompt: string,
    style: VisualStyle,
    options: { mode: 'realtime' | 'balanced' | 'quality'; previousImageUrl?: string | null; preferEdit: boolean }
  ): Promise<{ url: string; mode: 'edit' | 'generate' }> {
    const quality = this.mapQuality(options.mode);
    const modelPrompt = this.decoratePrompt(prompt, style);

    if (options.preferEdit && options.previousImageUrl) {
      const edited = await this.tryEditImage(modelPrompt, quality, options.previousImageUrl);
      if (edited) {
        return {
          url: edited,
          mode: 'edit',
        };
      }
    }

    const response = await fetch(`${this.apiUrl}/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-image-1',
        prompt: modelPrompt,
        size: '1024x1024',
        quality,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`image generation failed: ${response.status} ${errorText}`);
    }

    const result = await response.json() as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = result.data?.[0];
    if (!first) {
      throw new Error('empty image response');
    }
    if (first.b64_json) {
      return {
        url: `data:image/png;base64,${first.b64_json}`,
        mode: 'generate',
      };
    }
    if (first.url) {
      return {
        url: first.url,
        mode: 'generate',
      };
    }
    throw new Error('image response missing url and b64_json');
  }

  private async tryEditImage(
    prompt: string,
    quality: 'low' | 'medium' | 'high',
    previousImageUrl: string
  ): Promise<string | null> {
    try {
      const imageBlob = await this.urlToPngBlob(previousImageUrl);
      const formData = new FormData();
      formData.append('model', 'gpt-image-1');
      formData.append('prompt', `${prompt}。在保留主体连续性的前提下进行更新。`);
      formData.append('size', '1024x1024');
      formData.append('quality', quality);
      formData.append('image', imageBlob, 'previous.png');

      const response = await fetch(`${this.apiUrl}/edits`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: formData,
      });

      if (!response.ok) {
        return null;
      }

      const result = await response.json() as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = result.data?.[0];
      if (!first) return null;
      if (first.b64_json) {
        return `data:image/png;base64,${first.b64_json}`;
      }
      return first.url || null;
    } catch {
      return null;
    }
  }

  private async urlToPngBlob(url: string): Promise<Blob> {
    if (url.startsWith('data:')) {
      const res = await fetch(url);
      const blob = await res.blob();
      return blob.type === 'image/png' ? blob : new Blob([await blob.arrayBuffer()], { type: 'image/png' });
    }

    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) {
      throw new Error('failed to fetch previous image');
    }
    const blob = await res.blob();
    return blob.type === 'image/png' ? blob : new Blob([await blob.arrayBuffer()], { type: 'image/png' });
  }

  private mapQuality(mode: 'realtime' | 'balanced' | 'quality'): 'low' | 'medium' | 'high' {
    if (mode === 'realtime') return 'low';
    if (mode === 'quality') return 'high';
    return 'medium';
  }

  private decoratePrompt(prompt: string, style: VisualStyle): string {
    const styleHints: Record<VisualStyle, string> = {
      realistic: 'photo-realistic',
      illustration: 'digital illustration',
      '3d': 'cinematic 3D render',
      ink: 'traditional Chinese ink wash painting',
      cyberpunk: 'cyberpunk aesthetic',
      flat: 'flat design illustration',
      anime: 'anime style',
    };
    return `${prompt} Style: ${styleHints[style]}. Keep the scene faithful to the spoken description.`;
  }

  private findBestMatch(text: string): string {
    const lowerText = text.toLowerCase();
    let bestMatch = 'general';
    let highestScore = 0;
    
    console.log('=== findBestMatch 输入文本 ===', text);

    for (const [topic, config] of Object.entries(TOPIC_IMAGE_MAP)) {
      if (topic === 'general') continue;
      
      let score = 0;
      for (const keyword of config.keywords) {
        if (lowerText.includes(keyword.toLowerCase())) {
          score += keyword.length;
        }
      }
      
      if (score > highestScore) {
        highestScore = score;
        bestMatch = topic;
      }
    }
    
    console.log('=== findBestMatch 结果 ===', { bestMatch, highestScore });
    return bestMatch;
  }

  private async searchUnsplash(query: string, topicFallback: string): Promise<string | null> {
    try {
      // Try the primary query first
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=20&orientation=landscape&content_filter=high`;
      const response = await fetch(url, {
        headers: { Authorization: `Client-ID ${UNSPLASH_ACCESS_KEY}` },
      });

      if (!response.ok) {
        console.warn(`Unsplash search failed: ${response.status}`);
        return null;
      }

      const data = await response.json() as { results?: Array<{ urls?: { regular?: string } }> };
      let results = data.results || [];

      // If no results, retry with just the topic name
      if (results.length === 0 && topicFallback !== 'general') {
        const fallbackRes = await fetch(
          `https://api.unsplash.com/search/photos?query=${encodeURIComponent(topicFallback)}&per_page=10&orientation=landscape`,
          { headers: { Authorization: `Client-ID ${UNSPLASH_ACCESS_KEY}` } }
        );
        if (fallbackRes.ok) {
          const fallbackData = await fallbackRes.json() as { results?: Array<{ urls?: { regular?: string } }> };
          results = fallbackData.results || [];
        }
      }

      if (results.length === 0) return null;

      // Pick randomly from the top results for variety
      const pick = results[Math.floor(Math.random() * Math.min(results.length, 15))];
      return pick?.urls?.regular || null;
    } catch (error) {
      console.warn('Unsplash search error:', error);
      return null;
    }
  }

  private simulateGenerationDelay(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 300));
  }

  setApiKey(key: string): void {
    this.apiKey = key.trim();
    console.log('Image API key configured');
  }

  async generateWithApi(prompt: string, style: VisualStyle): Promise<MatchedImage> {
    console.log('Generating image with prompt:', prompt, 'style:', style);
    return this.generateImage(prompt, style);
  }
}

export const imageGenerationService = new ImageGenerationService();

interface MatchedImage extends GeneratedImage {
  matchedTopic: string;
}
