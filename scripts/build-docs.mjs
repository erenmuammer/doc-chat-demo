// Builds the demo document set from the Markdown sources in docs-src/.
//
//   node scripts/build-docs.mjs
//
// Four documents become PDFs (printed by Chrome, with page numbers), the
// employee handbook becomes a Word file, and the delivery FAQ stays Markdown.
// The holiday hours PDF goes to demo-uploads/ because it is the file that gets
// added through the admin page in the demo.
//
// Needs pandoc and Chrome (BROWSER_PATH in .env, or the default macOS path).
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { PDFDocument } from 'pdf-lib'
import { loadEnv, root } from '../src/env.mjs'

loadEnv()
const src = path.join(root, 'docs-src')
const outDocs = path.join(root, 'data', 'seed')
const outUploads = path.join(root, 'demo-uploads')
mkdirSync(outDocs, { recursive: true })
mkdirSync(outUploads, { recursive: true })

const browserPath = process.env.BROWSER_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function readSource(name) {
  const raw = readFileSync(path.join(src, name), 'utf8')
  const m = raw.match(/^---\n([\s\S]*?)\n---\n/)
  const meta = {}
  if (m) for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*)$/)
    if (kv) meta[kv[1]] = kv[2]
  }
  return { meta, body: m ? raw.slice(m[0].length) : raw }
}

const css = `
  @page { size: A4; margin: 22mm 20mm 24mm 20mm; }
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1a1a1a; }
  h1 { font-size: 22pt; margin: 0 0 6pt; color: #1d3faa; }
  h1 + p { color: #444; margin-bottom: 18pt; }
  h2 { font-size: 13pt; margin: 18pt 0 6pt; color: #1d3faa; break-after: avoid; }
  table { border-collapse: collapse; width: 100%; margin: 8pt 0 12pt; font-size: 9.5pt; break-inside: auto; }
  tr { break-inside: avoid; }
  th { text-align: left; background: #e9edf8; }
  th, td { border: 0.6pt solid #b8c1dc; padding: 4pt 6pt; vertical-align: top; }
  li { margin: 2pt 0; }
  em { color: #666; }
`

async function toPdf(browser, name, outFile) {
  const { meta, body } = readSource(name)
  const html = execFileSync('pandoc', ['-f', 'gfm', '-t', 'html5'], { input: body }).toString()
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><title>${meta.title || ''}</title><style>${css}</style></head><body>${html}</body></html>`)
  const footer = `<div style="font-family:Helvetica,Arial;font-size:8pt;color:#666;width:100%;padding:0 20mm;display:flex;justify-content:space-between">
    <span>Fennick Coffee Co. (demo business) &middot; ${meta.ref || meta.title}</span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`
  const pdf = await page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer, margin: { top: '22mm', bottom: '24mm', left: '20mm', right: '20mm' } })
  await page.close()
  // Keep only a title and a plain author in the file's properties.
  const doc = await PDFDocument.load(pdf, { updateMetadata: false })
  doc.setTitle(`${meta.title}${meta.subtitle ? ', ' + meta.subtitle : ''}`)
  doc.setAuthor('Fennick Coffee Co. (demo business)')
  doc.setProducer('')
  doc.setCreator('')
  doc.setCreationDate(new Date('2026-12-01T09:00:00Z'))
  doc.setModificationDate(new Date('2026-12-01T09:00:00Z'))
  writeFileSync(outFile, await doc.save())
  console.log('pdf ', path.relative(root, outFile), `${doc.getPageCount()} pages`)
}

function toDocx(name, outFile) {
  const { body } = readSource(name)
  execFileSync('pandoc', ['-f', 'gfm', '-t', 'docx', '-o', outFile], { input: body })
  console.log('docx', path.relative(root, outFile))
}

const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })
await toPdf(browser, 'returns-policy-2026.md', path.join(outDocs, 'returns-policy-2026.pdf'))
await toPdf(browser, 'returns-policy-2024.md', path.join(outDocs, 'returns-policy-2024.pdf'))
await toPdf(browser, 'price-list-2026.md', path.join(outDocs, 'price-list-2026.pdf'))
await toPdf(browser, 'e1-user-manual.md', path.join(outDocs, 'e1-user-manual.pdf'))
await toPdf(browser, 'g2-grinder-guide.md', path.join(outDocs, 'g2-grinder-guide.pdf'))
await toPdf(browser, 'holiday-hours-2026.md', path.join(outUploads, 'holiday-hours-2026.pdf'))
await browser.close()
toDocx('employee-handbook.md', path.join(outDocs, 'employee-handbook.docx'))
copyFileSync(path.join(src, 'delivery-faq.md'), path.join(outDocs, 'delivery-faq.md'))
console.log('md  ', 'data/seed/delivery-faq.md')
