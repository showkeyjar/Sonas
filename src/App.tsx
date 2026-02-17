import { useState, useEffect, useCallback, useRef } from 'react';
import { 
  AppState, 
  VisualStyle, 
  Transcript, 
  GeneratedImage, 
  AppSettings,
  VISUAL_STYLES 
} from './types';
import { 
  speechRecognitionService, 
  semanticService, 
  imageGenerationService 
} from './services';
import './styles/App.css';

function App() {
  const [appState, setAppState] = useState<AppState>('idle');
  const [currentStyle, setCurrentStyle] = useState<VisualStyle>('illustration');
  const [transcripts, setTranscripts] = useState<Transcript[]>([]);
  const [currentImage, setCurrentImage] = useState<GeneratedImage | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isImageLoading, setIsImageLoading] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({
    language: 'zh-CN',
    showTranscription: true,
    sensitivity: 'medium',
    generationDelay: 'balanced',
    imageDuration: 5,
  });
  const [isSupported, setIsSupported] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsSupported(speechRecognitionService.isSupported());
  }, []);

  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [transcripts]);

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
  }, [appState]);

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

    if (transcript.isFinal && transcript.text.trim().length > 2) {
      setAppState('processing');
      
      try {
        const analysis = await semanticService.analyze(transcript);
        const prompt = semanticService.buildImagePrompt(analysis, currentStyle);
        
        setIsGenerating(true);
        setAppState('generating');
        
        const image = await imageGenerationService.generateImage(prompt, currentStyle);
        setIsImageLoading(true);
        setCurrentImage(image);
        
        setAppState('listening');
      } catch (error) {
        console.error('Generation error:', error);
        setErrorMessage('图像生成失败，请重试');
        setTimeout(() => setErrorMessage(null), 3000);
        setAppState('listening');
      } finally {
        setIsGenerating(false);
      }
    }
  }, [currentStyle]);

  const handleImageLoad = () => {
    setIsImageLoading(false);
  };

  const handleError = useCallback((error: Error) => {
    console.error('Speech recognition error:', error);
    setErrorMessage(`语音识别错误: ${error.message}`);
    setTimeout(() => setErrorMessage(null), 3000);
    setAppState('idle');
  }, []);

  const startListening = () => {
    if (!isSupported) {
      setErrorMessage('您的浏览器不支持语音识别功能，请使用 Chrome/Edge/Safari');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }

    setErrorMessage(null);
    speechRecognitionService.setCallbacks(handleTranscript, handleError);
    speechRecognitionService.setLanguage(settings.language);
    
    const success = speechRecognitionService.start();
    if (success) {
      setAppState('listening');
      setTranscripts([]);
    } else {
      setErrorMessage('无法启动语音识别，请检查麦克风权限');
      setTimeout(() => setErrorMessage(null), 3000);
    }
  };

  const stopListening = () => {
    speechRecognitionService.stop();
    setAppState('idle');
  };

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
    setTranscripts([]);
  };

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
            <circle cx="50" cy="50" r="45" fill="url(#logoGrad)"/>
            <path d="M30 40 Q50 25 70 40 L70 65 Q50 80 30 65 Z" fill="white" opacity="0.9"/>
            <circle cx="50" cy="52" r="12" fill="url(#logoGrad)"/>
            <circle cx="50" cy="52" r="6" fill="white"/>
          </svg>
          <div>
            <div className="logo-text">声象 Sonas</div>
            <div className="logo-subtitle">所言即所见</div>
          </div>
        </div>
        <div className="header-actions">
          <button className="icon-btn" title="快捷键: Ctrl+Space">⌨️</button>
          <button className="icon-btn" title="历史记录">📁</button>
        </div>
      </header>

      <main className="main-content">
        <div className="canvas-section">
          <div className="canvas-container">
            {currentImage ? (
              <>
                <img 
                  src={currentImage.url} 
                  alt="Generated" 
                  className="canvas-image"
                  onLoad={handleImageLoad}
                  style={{ opacity: isImageLoading ? 0.5 : 1 }}
                />
                {isImageLoading && (
                  <div className="canvas-loading">
                    <div className="loading-spinner"></div>
                  </div>
                )}
              </>
            ) : (
              <div className="canvas-placeholder">
                <svg className="canvas-placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                  <circle cx="8.5" cy="8.5" r="1.5"/>
                  <polyline points="21 15 16 10 5 21"/>
                </svg>
                <span>点击"开始演讲"生成画面</span>
                <span className="keyboard-hint">Ctrl + Space</span>
              </div>
            )}
            
            {isGenerating && !isImageLoading && (
              <div className="canvas-loading">
                <div className="loading-spinner"></div>
              </div>
            )}
          </div>

          {settings.showTranscription && (
            <div className="transcript-panel">
              <div className="transcript-header">
                <span>📝</span>
                <span>实时转写</span>
                {transcripts.length > 0 && (
                  <button className="clear-btn" onClick={clearTranscripts} title="清空">
                    🗑️
                  </button>
                )}
              </div>
              <div className="transcript-list" ref={transcriptRef}>
                {transcripts.length === 0 ? (
                  <div className="transcript-item" style={{ color: 'var(--text-muted)' }}>
                    等待语音输入...
                  </div>
                ) : (
                  transcripts.slice(-10).map(t => (
                    <div 
                      key={t.id} 
                      className={`transcript-item ${!t.isFinal ? 'interim' : ''}`}
                    >
                      {t.text}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <aside className="sidebar">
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
              {appState === 'idle' || appState === 'processing' || appState === 'generating' ? (
                <button 
                  className="btn btn-primary" 
                  onClick={startListening}
                  disabled={appState === 'processing' || appState === 'generating'}
                >
                  <span className="btn-icon">🎤</span>
                  {appState === 'processing' ? '处理中...' : appState === 'generating' ? '生成中...' : '开始演讲'}
                </button>
              ) : (
                <button 
                  className="btn btn-primary btn-recording" 
                  onClick={stopListening}
                >
                  <span className="btn-icon">⏹</span>
                  停止演讲
                </button>
              )}
            </div>
          </div>

          <div className="status-bar">
            <div className="status-indicator">
              <span 
                className={`status-dot ${appState === 'listening' ? 'active' : ''} ${appState === 'generating' ? 'generating' : ''}`}
              ></span>
              <span>
                {appState === 'idle' && '就绪'}
                {appState === 'listening' && '正在聆听...'}
                {appState === 'processing' && '处理中...'}
                {appState === 'generating' && '生成画面...'}
              </span>
            </div>
            <div>{transcripts.length} 条转写</div>
          </div>

          {errorMessage && (
            <div className="error-toast">
              {errorMessage}
            </div>
          )}

          <div className="settings-section">
            <div className="panel-title">设置</div>
            
            <div className="setting-row">
              <span className="setting-label">显示转写</span>
              <div 
                className={`setting-toggle ${settings.showTranscription ? 'active' : ''}`}
                onClick={toggleTranscription}
              ></div>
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
              <span className="setting-label">生成延迟</span>
              <select 
                className="select-input"
                value={settings.generationDelay}
                onChange={(e) => setSettings(prev => ({ ...prev, generationDelay: e.target.value as 'realtime' | 'balanced' | 'quality' }))}
              >
                <option value="realtime">实时</option>
                <option value="balanced">平衡</option>
                <option value="quality">质量优先</option>
              </select>
            </div>
          </div>
        </aside>
      </main>

      <footer className="footer">
        声象 Sonas v0.1.0 - 按 Ctrl+Space 开始/停止 | 所言即所见
      </footer>
    </div>
  );
}

export default App;
