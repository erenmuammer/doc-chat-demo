// Records the demo video from the running demo (npm start first).
//
//   node marketing/video/record.mjs          record every shot, then build the video
//   node marketing/video/record.mjs --edit   rebuild the video from clips already recorded
//
// Every shot is a screen recording of the real app, with the local model
// answering live. The only editing: cutting out the seconds while the model
// works, speeding up some typing, the captions under the picture, and a closing
// card with the numbers measured by the evaluation (eval/results/).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { loadEnv, root } from '../../src/env.mjs'

loadEnv()
const here = path.join(root, 'marketing', 'video')
const out = path.join(here, 'out')
const clipsDir = path.join(out, 'clips')
const base = process.env.DEMO_URL || 'http://127.0.0.1:3000'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const rand = (a, b) => a + Math.random() * (b - a)
const W = 1600
const H = 900

// [file, seconds in the final video, caption]
const PLAN = [
  ['01', 5.0, 'Fennick Coffee Co. is a made-up business. Its handbook, policies, price list and manuals are the only source.'],
  ['02', 5.5, 'Ask a question in plain English.'],
  ['03', 7.0, 'The answer cites the document and page, and the cited passage opens beside it.'],
  ['04', 8.5, 'The 2024 returns policy was replaced but is still on file. Ask about the old rule and it says it\u2019s the old one.'],
  ['05', 6.5, 'When the documents don’t say, it says so instead of guessing.'],
  ['06', 7.0, 'A new PDF on the admin page is read and indexed in seconds.'],
  ['07', 7.0, 'The same question that was refused a moment ago now has an answer, with the page.'],
  ['08', 8.5, 'One script tag puts the same assistant on any website.'],
  ['end', 5.0, ''],
]

const editOnly = process.argv.includes('--edit')
if (!editOnly) await record()
await build()

// ------------------------------------------------------------------ recording
async function record() {
  rmSync(clipsDir, { recursive: true, force: true })
  mkdirSync(clipsDir, { recursive: true })
  await fetch(base + '/api/admin/reset', { method: 'POST' })
  const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 })
  // A visible pointer, drawn where the real mouse events go.
  await page.evaluateOnNewDocument(() => {
    if (window.top !== window) return // one pointer, drawn by the top page only
    addEventListener('DOMContentLoaded', () => {
      const c = document.createElement('div')
      c.id = '__cursor'
      c.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2 L2 24 L8 18 L12 28 L16 26 L12 16 L20 16 Z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>'
      c.style.cssText = 'position:fixed;left:-50px;top:-50px;z-index:2147483647;pointer-events:none'
      document.body.appendChild(c)
      addEventListener('mousemove', (e) => { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 2 + 'px' }, true)
    })
  })
  let recorder = null
  let mouse = { x: W / 2, y: H / 2 }
  const rec = async (name) => { recorder = await page.screencast({ path: path.join(clipsDir, `${name}.webm`), fps: 30 }); await sleep(200) }
  const cut = async () => { await sleep(150); await recorder.stop(); recorder = null }
  // The pointer is moved by script as well as by the mouse events, because
  // events over the widget's iframe don't reach the top page.
  const moveTo = async (x, y) => {
    const from = mouse
    for (let i = 1; i <= 22; i++) {
      const t = i / 22
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
      const px = from.x + (x - from.x) * e
      const py = from.y + (y - from.y) * e
      await page.mouse.move(px, py)
      await page.evaluate((a, b) => { const c = document.getElementById('__cursor'); if (c) { c.style.left = a - 2 + 'px'; c.style.top = b - 2 + 'px' } }, px, py)
    }
    mouse = { x, y }
    await sleep(120)
  }
  const moveToEl = async (sel, frame = page) => {
    const box = await (await frame.$(sel)).boundingBox()
    await moveTo(box.x + box.width / 2 + rand(-6, 6), box.y + box.height / 2 + rand(-2, 2))
  }
  const typeLikeAPerson = async (target, text) => {
    for (const ch of text) { await target.type(ch); await sleep(ch === ' ' ? rand(70, 150) : rand(35, 95)) }
  }
  const waitAnswer = (frame = page) => frame.waitForFunction(() => !document.querySelector('.thinking'), { timeout: 240000 })

  // 01: the chat page as it opens
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.mouse.move(mouse.x, mouse.y)
  await rec('01')
  await sleep(1200)
  await moveToEl('.suggest li:nth-child(3) button')
  await sleep(2500)
  await cut()

  // 02 + 03: a question, then the answer with its page
  await rec('02')
  await moveToEl('#q')
  await page.click('#q')
  await typeLikeAPerson(page.keyboard, 'What is the restocking fee if I return a used espresso machine?')
  await sleep(400)
  await page.keyboard.press('Enter')
  await sleep(1300)
  await cut()
  await waitAnswer()
  await sleep(2200) // let the PDF page render
  await rec('03')
  await moveToEl('.msg.a .cite')
  await sleep(3500)
  await cut()

  // 04: a question about the old, superseded policy
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.click('#q')
  await page.keyboard.type('What was the restocking fee under the 2024 returns policy?')
  await page.keyboard.press('Enter')
  await waitAnswer()
  await sleep(2200)
  await rec('04')
  await sleep(1200)
  await moveToEl('.vhead .warn')
  await sleep(4500)
  await cut()

  // 05: not in the documents
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.click('#q')
  await page.keyboard.type('Until when can I return a gift bought in December?')
  await page.keyboard.press('Enter')
  await waitAnswer()
  await sleep(300)
  await rec('05')
  await moveToEl('.msg.refused .text')
  await sleep(3500)
  await cut()

  // 06: add the new PDF on the admin page
  await page.goto(base + '/admin', { waitUntil: 'networkidle0' })
  await rec('06')
  await sleep(800)
  await moveToEl('#drop')
  const input = await page.$('#file')
  await input.uploadFile(path.join(root, 'demo-uploads', 'holiday-hours-2026.pdf'))
  await page.evaluate(() => document.getElementById('file').dispatchEvent(new Event('change')))
  await sleep(1000)
  await moveToEl('#go')
  await page.click('#go')
  await page.waitForSelector('.result.ok', { timeout: 60000 })
  await sleep(1200)
  await page.evaluate(() => document.querySelector('tr.new')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  await sleep(2500)
  await cut()

  // 07: the same question again
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.click('#q')
  await page.keyboard.type('Until when can I return a gift bought in December?')
  await page.keyboard.press('Enter')
  await waitAnswer()
  await sleep(2200)
  await rec('07')
  await moveToEl('.msg.a .cite')
  await sleep(3500)
  await cut()

  // 08: the widget on a plain web page
  await page.goto(base + '/demo-site', { waitUntil: 'networkidle0' })
  await page.mouse.move(mouse.x, mouse.y)
  await rec('08')
  await sleep(700)
  await moveToEl('#dcw-btn')
  await page.click('#dcw-btn')
  const frame = await (await page.waitForSelector('#dcw-frame')).contentFrame()
  await frame.waitForSelector('#q')
  await sleep(900)
  await moveToEl('#dcw-frame')
  await frame.click('#q')
  await typeLikeAPerson(page.keyboard, 'Do you deliver espresso machines to Ireland?')
  await page.keyboard.press('Enter')
  await sleep(800)
  await cut()
  await waitAnswer(frame)
  await rec('08b')
  await sleep(3000)
  await cut()

  await browser.close()
  await fetch(base + '/api/admin/reset', { method: 'POST' })
}

// ------------------------------------------------------------------ editing
async function build() {
  const seg = path.join(out, 'segments')
  rmSync(seg, { recursive: true, force: true })
  mkdirSync(seg, { recursive: true })
  const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  const page = await browser.newPage()
  await page.setViewport({ width: 1920, height: 1080 })
  const cardHtml = (inner) => `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:1920px;height:1080px;background:transparent;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif}
    .cap{position:absolute;left:160px;right:160px;top:948px;color:#fff;font-weight:700;font-size:34px;line-height:1.25;text-align:center}
    .end{position:absolute;inset:0;background:#2b4fce;color:#fff;padding:150px 160px}
    .end .k{font-size:30px;opacity:.9}.end h1{font-size:76px;margin:14px 0 70px;line-height:1.08}
    .nums{display:flex;gap:110px}.nums b{display:block;color:#f7dc5c;font-size:120px;line-height:1}.nums span{display:block;font-size:28px;margin-top:14px;max-width:420px}
    .end .foot{position:absolute;left:160px;bottom:90px;font-size:24px;opacity:.85}
  </style></head><body>${inner}</body></html>`
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

  const summary = latestEval()
  const files = []
  for (const [name, dur, caption] of PLAN) {
    const outFile = path.join(seg, `${name}.mp4`)
    if (name === 'end') {
      await page.setContent(cardHtml(`<div class="end"><div class="k">Document assistant, demo</div><h1>Answers from your own documents,<br>with the page they came from.</h1>
        <div class="nums"><div><b>${summary.answerCorrect}/${summary.answerable}</b><span>test questions answered correctly</span></div>
        <div><b>${summary.citationCorrect}/${summary.answered}</b><span>answers cited the right document and section</span></div>
        <div><b>${summary.refusedCorrectly}/${summary.unanswerable}</b><span>questions outside the documents refused</span></div></div>
        <div class="foot">Measured on ${summary.questions} written questions, ${summary.date}. Local model, no data sent anywhere.</div></div>`))
      const png = path.join(seg, 'end.png')
      await page.screenshot({ path: png })
      ff(['-loop', '1', '-t', String(dur), '-i', png, '-vf', 'format=yuv420p', '-r', '30', '-c:v', 'libx264', '-crf', '18', outFile])
      files.push(outFile)
      continue
    }
    // shot 08 is two clips (before and after the model answered)
    const parts = [path.join(clipsDir, `${name}.webm`), ...(existsSync(path.join(clipsDir, `${name}b.webm`)) ? [path.join(clipsDir, `${name}b.webm`)] : [])]
    // Chrome's webm files carry no duration, so each clip is re-encoded first.
    let src = path.join(seg, `${name}-src.mp4`)
    ff(['-i', parts[0], '-vf', 'fps=30', '-c:v', 'libx264', '-crf', '14', src])
    if (parts.length > 1) {
      src = path.join(seg, `${name}-joined.mp4`)
      ff([...parts.flatMap((p) => ['-i', p]), '-filter_complex', parts.map((_, i) => `[${i}:v]fps=30,scale=${W * 2}:${H * 2},setsar=1[v${i}]`).join(';') + ';' + parts.map((_, i) => `[v${i}]`).join('') + `concat=n=${parts.length}:v=1:a=0[v]`, '-map', '[v]', '-c:v', 'libx264', '-crf', '14', src])
    }
    const len = duration(src)
    const speed = len > dur ? len / dur : 1
    await page.setContent(cardHtml(`<div class="cap">${esc(caption)}</div>`))
    const capPng = path.join(seg, `${name}-cap.png`)
    await page.screenshot({ path: capPng, omitBackground: true })
    ff(['-i', src, '-i', capPng, '-filter_complex',
      `color=c=0x2b4fce:s=1920x1080:r=30:d=${dur}[bg];` +
      `[0:v]fps=30,setpts=(PTS-STARTPTS)/${speed.toFixed(4)},scale=${W}:${H}:flags=lanczos,tpad=stop_mode=clone:stop_duration=${dur}[v];` +
      `[bg][v]overlay=160:30:shortest=0[b];[b][1:v]overlay=0:0,trim=duration=${dur},format=yuv420p[o]`,
      '-map', '[o]', '-r', '30', '-c:v', 'libx264', '-crf', '18', '-t', String(dur), outFile])
    files.push(outFile)
    console.log(`${name}: clip ${len.toFixed(1)} s -> ${dur} s${speed > 1 ? ` (x${speed.toFixed(2)})` : ''}`)
  }
  await browser.close()

  const list = path.join(seg, 'list.txt')
  writeFileSync(list, files.map((f) => `file '${f}'`).join('\n'))
  const final = path.join(root, 'marketing', 'doc-chat-demo.mp4')
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-metadata', 'encoder=', '-metadata:s:v', 'encoder=', '-metadata:s:v', 'handler_name=', '-bsf:v', 'filter_units=remove_types=6', '-an', final])
  // ffmpeg's mp4 muxer still writes its own name into the video track's
  // encoder tag; blank it out (same length, so nothing else in the file moves).
  const buf = readFileSync(final)
  for (const tag of ['Lavc libx264', 'Lavf']) {
    let i
    while ((i = buf.indexOf(tag)) !== -1) buf.fill(0x20, i, i + tag.length)
  }
  writeFileSync(final, buf)
  console.log(`saved marketing/doc-chat-demo.mp4 (${duration(final).toFixed(1)} s)`)
}

function latestEval() {
  const dir = path.join(root, 'eval', 'results')
  const f = readdirSync(dir).filter((x) => x.endsWith('.json')).sort().pop()
  return JSON.parse(readFileSync(path.join(dir, f), 'utf8')).summary
}
function ff(args) { execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' }) }
function duration(f) { return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) }
