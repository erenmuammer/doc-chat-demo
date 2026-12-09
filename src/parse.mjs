// Turns a PDF, Word or Markdown file into "units" the viewer can show and cite:
// pages for a PDF, sections for Word and Markdown. Each unit is a list of lines,
// and a line knows whether it is a heading.
import path from 'node:path'

export const SUPPORTED = ['.pdf', '.docx', '.md', '.markdown', '.txt']

export async function parseFile(filename, buffer) {
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.pdf') return parsePdf(buffer)
  if (ext === '.docx') return parseDocx(buffer)
  if (['.md', '.markdown', '.txt'].includes(ext)) return parseMarkdown(buffer.toString('utf8'))
  throw new Error(`Unsupported file type ${ext || '(none)'}. Use PDF, DOCX or Markdown.`)
}

// ------------------------------------------------------------------ PDF
async function parsePdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false })
  const doc = await task.promise
  const meta = await doc.getMetadata().catch(() => ({}))
  const pages = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const content = await page.getTextContent()
    pages.push(groupLines(content.items.filter((it) => it.str !== undefined)))
    page.cleanup()
  }
  await task.destroy()

  // Body font size: the size most characters are set in.
  const sizeChars = new Map()
  for (const lines of pages) for (const l of lines) sizeChars.set(l.size, (sizeChars.get(l.size) || 0) + l.text.length)
  const body = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 10
  const headingSizes = [...new Set(pages.flat().filter((l) => l.size >= body * 1.15 && l.text.length < 120).map((l) => l.size))].sort((a, b) => b - a)

  // Lines repeated on most pages (running headers and footers) are dropped.
  const norm = (t) => t.replace(/\d+/g, '#').trim()
  const counts = new Map()
  for (const lines of pages) for (const t of new Set(lines.map((l) => norm(l.text)))) counts.set(t, (counts.get(t) || 0) + 1)
  const repeated = (t) => (pages.length >= 2 && counts.get(norm(t)) > pages.length / 2) || /^page \d+ of \d+$/i.test(t.trim()) || /\|\s*Page \d+ of \d+$/.test(t)

  const units = pages.map((lines, i) => ({
    label: `page ${i + 1}`,
    page: i + 1,
    lines: lines
      .filter((l) => !repeated(l.text))
      .map((l) => {
        const level = l.size >= body * 1.15 && l.text.length < 120 ? headingSizes.indexOf(l.size) + 1 : 0
        return level ? { text: l.text, heading: true, level } : { text: l.text }
      })
      // a long heading that wrapped onto two lines is one heading
      .reduce((out, l) => {
        const prev = out[out.length - 1]
        if (l.heading && prev?.heading && prev.level === l.level) prev.text += ' ' + l.text
        else out.push(l)
        return out
      }, []),
  }))
  const firstHeading = units.flatMap((u) => u.lines).find((l) => l.heading)?.text
  const title = (meta.info?.Title || '').trim() || firstHeading || 'Untitled PDF'
  return { kind: 'pdf', title, pageCount: pages.length, units }
}

function groupLines(items) {
  const rows = []
  for (const it of items) {
    if (!it.str.trim() && !it.hasEOL) continue
    const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 10) / 10
    const x = it.transform[4]
    const y = it.transform[5]
    let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, size * 0.4))
    if (!row) rows.push((row = { y, items: [] }))
    row.items.push({ str: it.str, x, w: it.width, size })
  }
  rows.sort((a, b) => b.y - a.y)
  const lines = []
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x)
    let text = ''
    let end = null
    let size = 0
    for (const it of r.items) {
      if (!it.str.trim()) continue
      size = Math.max(size, it.size)
      if (end !== null) {
        const gap = it.x - end
        if (gap > it.size * 1.5) text += ' | '
        else if (gap > it.size * 0.15 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' '
      }
      text += it.str
      end = it.x + it.w
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (text) lines.push({ text, size })
  }
  return lines
}

// ------------------------------------------------------------------ DOCX
async function parseDocx(buffer) {
  const mammoth = (await import('mammoth')).default
  const { value: html } = await mammoth.convertToHtml({ buffer })
  const lines = []
  const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
  const re = /<(h[1-6]|p|li|table)\b[^>]*>([\s\S]*?)<\/\1>/g
  let m
  while ((m = re.exec(html))) {
    const tag = m[1]
    if (tag === 'table') {
      for (const row of m[2].match(/<tr\b[\s\S]*?<\/tr>/g) || []) {
        const cells = (row.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/g) || []).map(decode)
        if (cells.some(Boolean)) lines.push({ text: cells.join(' | ') })
      }
      continue
    }
    const text = decode(m[2])
    if (!text) continue
    if (tag[0] === 'h') lines.push({ text, heading: true, level: Number(tag[1]) })
    else lines.push({ text: tag === 'li' ? `- ${text}` : text })
  }
  // tables nested inside list items etc. are rare in policies; good enough for the demo
  const units = sectionize(lines)
  const title = lines.find((l) => l.heading)?.text || 'Untitled document'
  return { kind: 'docx', title, units }
}

// ------------------------------------------------------------------ Markdown
function parseMarkdown(src) {
  src = src.replace(/^---\n[\s\S]*?\n---\n/, '')
  const lines = []
  for (let raw of src.split('\n')) {
    raw = raw.trimEnd()
    if (!raw.trim()) continue
    const h = raw.match(/^(#{1,6})\s+(.*)$/)
    if (h) { lines.push({ text: clean(h[2]), heading: true, level: h[1].length }); continue }
    if (/^\s*\|?\s*:?-{3,}/.test(raw) && /^[\s|:-]+$/.test(raw)) continue // table separator
    if (/^\s*\|/.test(raw)) {
      lines.push({ text: raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => clean(c.trim())).join(' | ') })
      continue
    }
    lines.push({ text: clean(raw.replace(/^\s*[-*]\s+/, '- ').replace(/^\s*(\d+)\.\s+/, '$1. ')) })
  }
  const units = sectionize(lines)
  const title = lines.find((l) => l.heading)?.text || 'Untitled document'
  return { kind: 'md', title, units }
}

function clean(s) {
  return s.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()
}

// Word and Markdown have no pages, so each heading starts a new unit.
function sectionize(lines) {
  const units = []
  const path = []
  let cur = null
  for (const l of lines) {
    if (l.heading) {
      path.length = Math.max(0, l.level - 1)
      path[l.level - 1] = l.text
      cur = { label: path.filter(Boolean).join(' > '), heading: l.text, lines: [l] }
      units.push(cur)
    } else {
      if (!cur) { cur = { label: 'Introduction', heading: 'Introduction', lines: [] }; units.push(cur) }
      cur.lines.push(l)
    }
  }
  return units
}
