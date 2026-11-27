type Position = { node: Text; offset: number }
const normalized = (character: string) => character.normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u200b]/g, '')

export function highlightPdfText(layer: HTMLElement, overlay: HTMLElement, excerpt: string) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  const positions: Position[] = []
  let text = ''
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let offset = 0; offset < node.length; offset++) {
      const value = normalized(node.data[offset])
      text += value
      for (let index = 0; index < value.length; index++) positions.push({ node, offset })
    }
  }

  const full = normalized(excerpt)
  const phrases = full && text.includes(full) ? [full] : excerpt
    .split(/(?:[。！？；]|(?<=[.!?;])\s+|\n+)/)
    .map(normalized).filter(phrase => phrase.length >= 14)
  const bounds = overlay.getBoundingClientRect()
  const rectangles = document.createDocumentFragment()
  for (const phrase of new Set(phrases)) {
    const start = text.indexOf(phrase)
    if (start < 0) continue
    const first = positions[start]
    const last = positions[start + phrase.length - 1]
    const range = document.createRange()
    range.setStart(first.node, first.offset)
    range.setEnd(last.node, last.offset + 1)
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue
      const mark = document.createElement('span')
      mark.style.left = `${rect.left - bounds.left}px`
      mark.style.top = `${rect.top - bounds.top}px`
      mark.style.width = `${rect.width}px`
      mark.style.height = `${rect.height}px`
      rectangles.append(mark)
    }
  }
  const found = rectangles.childElementCount > 0
  overlay.replaceChildren(rectangles)
  return found
}
