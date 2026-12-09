// Splits a parsed document into chunks for search. A chunk never crosses a
// unit (page or section), starts at a heading where there is one, and carries
// the heading it belongs to so the answer can cite "page 2, 3. Opened or used
// machines" rather than just "page 2".
import { words } from './text.mjs'

const MAX_WORDS = 170

export function chunkDocument(docId, parsed) {
  const chunks = []
  let heading = '' // carries over page breaks in PDFs
  parsed.units.forEach((unit, ui) => {
    if (unit.heading) heading = unit.heading
    let cur = null
    const flush = () => {
      if (cur && cur.lineEnd >= cur.lineStart && cur.body) chunks.push(cur)
      cur = null
    }
    unit.lines.forEach((line, li) => {
      if (line.heading) {
        flush()
        heading = line.text
        return
      }
      const n = words(line.text).length
      if (cur && cur.words + n > MAX_WORDS) flush()
      if (!cur) cur = { unit: ui, lineStart: li, lineEnd: li, heading, words: 0, body: '' }
      cur.lineEnd = li
      cur.words += n
      cur.body += (cur.body ? '\n' : '') + line.text
    })
    flush()
  })
  return chunks.map((c, i) => ({
    id: `${docId}:${i}`,
    docId,
    unit: c.unit,
    lineStart: c.lineStart,
    lineEnd: c.lineEnd,
    heading: c.heading,
    text: c.body,
  }))
}
