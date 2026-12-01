const legacyFonts: Record<string, string> = { hand: 'Kaiti SC', sans: 'PingFang SC', serif: 'Songti SC', mono: 'Menlo' }
const macFontAliases: Record<string, string> = { '黑体-繁': 'Heiti TC', '苹方-澳': 'PingFang MO', '苹方-繁': 'PingFang TC', '苹方-港': 'PingFang HK', '宋体-繁': 'Songti TC', '系统字体': 'Helvetica Neue' }
export function fontName(value?: string): string { return legacyFonts[value ?? 'hand'] ?? value ?? 'Kaiti SC' }
export function fontRenderName(value?: string): string { const name = fontName(value); return macFontAliases[name] ?? name }
