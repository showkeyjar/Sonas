import { GeneratedImage, VisualStyle } from '../types';

const DEMO_IMAGE_TEMPLATES: Record<VisualStyle, string[]> = {
  realistic: [
    'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80',
    'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&q=80',
    'https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?w=800&q=80',
  ],
  illustration: [
    'https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=800&q=80',
    'https://images.unsplash.com/photo-1513364776144-60967b0f800f?w=800&q=80',
    'https://images.unsplash.com/photo-1536924940846-227afb31e2a5?w=800&q=80',
  ],
  '3d': [
    'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=800&q=80',
    'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=800&q=80',
    'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&q=80',
  ],
  ink: [
    'https://images.unsplash.com/photo-1513475382585-d06e58bcb0e0?w=800&q=80',
    'https://images.unsplash.com/photo-1528164344705-47542687000d?w=800&q=80',
    'https://images.unsplash.com/photo-1532968961962-8a0ff256bdb9?w=800&q=80',
  ],
  cyberpunk: [
    'https://images.unsplash.com/photo-1515630278258-407f66498911?w=800&q=80',
    'https://images.unsplash.com/photo-1535498730771-e735b998cd64?w=800&q=80',
    'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&q=80',
  ],
  flat: [
    'https://images.unsplash.com/photo-1557683316-973673baf926?w=800&q=80',
    'https://images.unsplash.com/photo-1557682250-33bd709cbe85?w=800&q=80',
    'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?w=800&q=80',
  ],
  anime: [
    'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&q=80',
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&q=80',
    'https://images.unsplash.com/photo-1547891654-e66ed7ebb968?w=800&q=80',
  ],
};

class ImageGenerationService {
  private styleIndex: Record<VisualStyle, number> = {
    realistic: 0,
    illustration: 0,
    '3d': 0,
    ink: 0,
    cyberpunk: 0,
    flat: 0,
    anime: 0,
  };

  async generateImage(prompt: string, style: VisualStyle): Promise<GeneratedImage> {
    await this.simulateGenerationDelay();
    
    const templates = DEMO_IMAGE_TEMPLATES[style];
    const index = this.styleIndex[style] % templates.length;
    this.styleIndex[style]++;
    
    return {
      id: `img-${Date.now()}`,
      url: templates[index],
      prompt: prompt,
      style: style,
      timestamp: Date.now(),
    };
  }

  private simulateGenerationDelay(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 800 + Math.random() * 400));
  }

  setApiKey(_key: string): void {
    console.log('API key configured (demo mode)');
  }

  async generateWithApi(prompt: string, style: VisualStyle): Promise<GeneratedImage> {
    console.log('Generating image with prompt:', prompt, 'style:', style);
    
    return this.generateImage(prompt, style);
  }
}

export const imageGenerationService = new ImageGenerationService();
