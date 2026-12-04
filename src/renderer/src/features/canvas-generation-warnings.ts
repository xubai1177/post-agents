/** Preserve unexpected warnings while grouping failed images by their original canvas number. */
export function groupCanvasGenerationWarnings(warnings: string[], hasReview: boolean) {
  const images = new Map<number, string[]>(), other: string[] = []
  for (const warning of warnings) {
    const match = /^画布 (\d+) 的图片生成失败，可在画布中重试：([\s\S]*)$/.exec(warning)
    if (match) { const number = Number(match[1]); images.set(number, [...(images.get(number) ?? []), match[2]]) }
    else if (warning === '请在生成记录中查看内容与画面检查结果。') { if (!hasReview) other.push('内容与画面检查结果暂不可用。') }
    else other.push(warning)
  }
  return { images: [...images.entries()].sort(([a], [b]) => a - b), other }
}
