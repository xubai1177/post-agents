export function canvasImagePrompt(description: string, purpose: 'sticker' | 'background', ratio: 'landscape' | 'vertical'): string {
  return purpose === 'background' ? `白板动画背景：${description}。${ratio === 'vertical' ? '竖屏 9:16' : '横屏 16:9'}构图，浅色低对比度，为前景文字和插画留出充足空间，不要文字、边框或水印。` : `白板动画贴纸：${description}。统一的白板手绘插画，清晰均匀的黑色线条，少量柔和的绿色、蓝色和暖色点缀；主体突出，动作和关键物件清楚可辨，构图紧凑并留出适量白边，纯白背景，无阴影和渐变，不要文字、边框或水印。`
}
