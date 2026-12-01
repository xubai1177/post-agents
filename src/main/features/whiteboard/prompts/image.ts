export function canvasImagePrompt(description: string, purpose: 'sticker' | 'background', ratio: 'landscape' | 'vertical'): string {
  return purpose === 'background' ? `白板动画背景：${description}。${ratio === 'vertical' ? '竖屏 9:16' : '横屏 16:9'}构图，浅色低对比度，为前景文字和插画留出充足空间，不要文字、边框或水印。` : `白板动画贴纸：${description}。手绘黑色线条，少量柔和色彩，单个主体，纯白背景，不要文字、边框或水印。`
}
