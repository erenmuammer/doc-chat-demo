// Makes the cover and the evaluation image for the gallery.
//
//   node marketing/frames.mjs
//
// The cover is a designed image; its numbers are read from the latest
// evaluation result in eval/results/, never typed in by hand. The evaluation
// image is the real terminal output of `npm run eval`, saved in
// eval/results/last-run.txt, set in a dark terminal frame.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { loadEnv, root } from '../src/env.mjs'

loadEnv()
const out = path.join(root, 'marketing', 'gallery')
mkdirSync(out, { recursive: true })
const dir = path.join(root, 'eval', 'results')
const latest = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().pop()
const s = JSON.parse(readFileSync(path.join(dir, latest), 'utf8')).summary
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
const page = await browser.newPage()

async function render(name, html, w, h) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 })
  await page.setContent(html, { waitUntil: 'load' })
  const raw = path.join(out, `${name}.raw.png`)
  await page.screenshot({ path: raw })
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-vf', `scale=${w}:${h}:flags=lanczos`, '-map_metadata', '-1', path.join(out, `${name}.png`)])
  rmSync(raw)
  console.log('saved', `marketing/gallery/${name}.png`)
}

const font = '"Helvetica Neue", Helvetica, Arial, sans-serif'

// ---------------------------------------------------------------- cover
await render('00-cover', `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1600px;height:1200px;background:#2b4fce;color:#fff;font-family:${font}}
  .wrap{padding:120px 130px}
  .k{font-size:34px;opacity:.92}
  h1{font-size:92px;line-height:1.04;margin:22px 0 34px;font-weight:700;letter-spacing:-1px}
  .sub{font-size:34px;line-height:1.35;max-width:1250px}
  .nums{display:flex;gap:90px;margin-top:110px}
  .nums b{display:block;color:#f7dc5c;font-size:136px;line-height:1;font-weight:700;letter-spacing:-2px}
  .nums span{display:block;font-size:29px;line-height:1.3;margin-top:18px;max-width:360px}
  .foot{position:absolute;left:130px;right:130px;bottom:90px;border-top:1px solid rgba(255,255,255,.45);padding-top:22px;font-size:24px;line-height:1.4;opacity:.92}
</style></head><body><div class="wrap">
  <div class="k">Document assistant</div>
  <h1>Answers from your own documents, with the page they came from</h1>
  <div class="sub">PDF, Word and Markdown. Says when the documents don't have the answer.</div>
  <div class="nums">
    <div><b>${s.answerCorrect}/${s.answerable}</b><span>test questions answered correctly</span></div>
    <div><b>${s.citationCorrect}/${s.answered}</b><span>answers cited the right document and section</span></div>
    <div><b>${s.refusedCorrectly}/${s.unanswerable}</b><span>questions outside the documents refused</span></div>
  </div>
</div>
<div class="foot">Measured on ${s.questions} written questions against a demo library for a made-up business. Muammer Eren.</div>
</body></html>`, 1600, 1200)

// ---------------------------------------------------------------- evaluation run
// The full run is 51 lines plus the summary; the picture keeps the first 36
// question lines and the summary, and says how many it leaves out.
const runLines = readFileSync(path.join(dir, 'last-run.txt'), 'utf8').replace(/\n+$/, '').split('\n')
const qIdx = runLines.map((l, i) => (/^\s+\S*(PASS|FAIL)/.test(l) ? i : -1)).filter((i) => i >= 0)
const keep = 36
const ansi = [...runLines.slice(0, qIdx[keep]), `\x1b[2m  (${qIdx.length - keep} more questions left out here; all ${qIdx.length} are in eval/REPORT.md)\x1b[0m`, ...runLines.slice(qIdx[qIdx.length - 1] + 1).filter((l) => !/^Saved /.test(l.replace(/\x1b\[[0-9;]*m/g, '').trim()))].join('\n')
const colors = { 31: '#ff7b72', 32: '#56d364', 36: '#76e3ea', 2: '#8b949e' }
let html = ''
let open = 0
for (const part of ansi.split(/(\x1b\[[0-9;]*m)/)) {
  const m = part.match(/^\x1b\[([0-9;]*)m$/)
  if (!m) { html += esc(part); continue }
  const code = Number(m[1] || 0)
  if (code === 0) { html += '</span>'.repeat(open); open = 0 } else if (code === 1) { html += '<span style="font-weight:700;color:#fff">'; open++ } else if (colors[code]) { html += `<span style="color:${colors[code]}">`; open++ }
}
html += '</span>'.repeat(open)
await render('06-evaluation', `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1600px;height:1200px;background:#2b4fce;font-family:${font}}
  .term{position:absolute;left:50px;top:50px;right:50px;bottom:50px;background:#0d1117;border-radius:6px;overflow:hidden}
  .bar{background:#1f2633;color:#c9d1d9;font-size:17px;padding:11px 18px}
  pre{margin:0;padding:18px 22px;color:#e6edf3;font:13.2px/1.5 ui-monospace,Menlo,monospace;white-space:pre}
  .cmd{color:#79c0ff}
</style></head><body><div class="term"><div class="bar">Evaluation run, demo library with made-up documents</div><pre><span class="cmd">$ npm run eval</span>\n\n${html}</pre></div></body></html>`, 1600, 1200)

await browser.close()
