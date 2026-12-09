// Takes the gallery screenshots from the running demo (npm start first).
//
//   node marketing/capture.mjs
//
// Every image is a capture of the real app answering real questions with the
// local model. Nothing is edited except the crop and the size (1600 x 1200,
// the 4:3 shape the Upwork gallery shows without cropping).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { loadEnv, root } from '../src/env.mjs'

loadEnv()
const base = process.env.DEMO_URL || 'http://127.0.0.1:3000'
const out = path.join(root, 'marketing', 'gallery')
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 1080, deviceScaleFactor: 2 })

await fetch(base + '/api/admin/reset', { method: 'POST' })

async function shot(name) {
  const raw = path.join(out, `${name}.raw.png`)
  await page.screenshot({ path: raw })
  // 2880 x 2160 -> 1600 x 1200, metadata dropped
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-vf', 'scale=1600:1200:flags=lanczos', '-map_metadata', '-1', path.join(out, `${name}.png`)])
  execFileSync('rm', [raw])
  console.log('saved', `marketing/gallery/${name}.png`)
}

async function ask(q, { open = null } = {}) {
  await page.goto(base + '/', { waitUntil: 'networkidle0' })
  await page.type('#q', q, { delay: 8 })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !document.querySelector('.thinking'), { timeout: 180000 })
  if (open) {
    await page.click(`.sources button[data-n="${open}"]`)
  }
  await page.waitForFunction(() => !document.querySelector('.viewer .empty') || document.querySelector('.msg.refused'), { timeout: 30000 })
  await sleep(1500)
}

// 1. An answer with its source page open and the passage highlighted
await ask('What is the restocking fee if I return a used espresso machine?')
await shot('01-answer-with-source')

// 2. The superseded policy: asked about the old rule, it answers from the old document and says so
await ask('What was the restocking fee under the 2024 returns policy?')
await shot('02-old-policy-marked')

// 3. Not in the documents: it says so instead of guessing
await ask('Do you offer interest-free monthly payments on machines?')
await shot('03-not-in-the-documents')

// 4. Admin: a new PDF added and indexed
await page.goto(base + '/admin', { waitUntil: 'networkidle0' })
const input = await page.$('#file')
await input.uploadFile(path.join(root, 'demo-uploads', 'holiday-hours-2026.pdf'))
await page.evaluate(() => document.getElementById('file').dispatchEvent(new Event('change')))
await page.click('#go')
await page.waitForSelector('.result.ok', { timeout: 60000 })
await sleep(500)
await shot('04-admin-new-document')

// 5. The widget on a plain web page
await page.goto(base + '/demo-site', { waitUntil: 'networkidle0' })
await page.click('#dcw-btn')
const frameEl = await page.waitForSelector('#dcw-frame')
const frame = await frameEl.contentFrame()
await frame.waitForSelector('#q')
await frame.type('#q', 'Do you deliver espresso machines to Ireland?', { delay: 8 })
await frame.$eval('#ask', (f) => f.requestSubmit())
await frame.waitForFunction(() => !document.querySelector('.thinking'), { timeout: 180000 })
await sleep(800)
await shot('05-website-widget')

await fetch(base + '/api/admin/reset', { method: 'POST' })
await browser.close()
