// HTTP routes for the chat page, the admin page, the widget and the API.
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { root } from './env.mjs'
import { Library } from './library.mjs'
import { SearchIndex } from './search.mjs'
import { answer, locationOf } from './answer.mjs'
import { makeChat, makeEmbedder } from './providers.mjs'

const PUBLIC = path.join(root, 'public')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.json': 'application/json', '.ico': 'image/x-icon' }
const PAGES = { '/': 'index.html', '/admin': 'admin.html', '/embed': 'embed.html', '/demo-site': 'demo-site.html', '/widget.js': 'widget.js' }
const MAX_UPLOAD = 15 * 1024 * 1024

export async function createApp({ dataDir = path.join(root, 'data', 'library'), seedDir = path.join(root, 'data', 'seed'), chat = null, embedder, adminToken = process.env.ADMIN_TOKEN || '', readOnly = process.env.READ_ONLY === '1' } = {}) {
  const library = await new Library(dataDir, { seedDir }).open()
  if (embedder === undefined) embedder = makeEmbedder(process.env.CACHE_DIR || path.join(root, 'data', 'cache'))
  const index = new SearchIndex(library, { embedder })
  chat = chat || makeChat()
  const questionLog = path.join(dataDir, 'questions.jsonl')
  // Limits for a public demo, so one visitor can't use up a free API quota.
  // 0 means no limit (the default when you run it yourself).
  const perHour = Number(process.env.ASK_LIMIT_PER_IP_PER_HOUR || 0)
  const perDay = Number(process.env.ASK_LIMIT_PER_DAY || 0)
  const hits = new Map()
  let day = { date: '', count: 0 }
  const overLimit = (req) => {
    const today = new Date().toISOString().slice(0, 10)
    if (day.date !== today) day = { date: today, count: 0 }
    if (perDay && day.count >= perDay) return 'The public demo has answered its share of questions for today. Please try again tomorrow, or run it yourself (see README).'
    if (perHour) {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()
      const now = Date.now()
      const list = (hits.get(ip) || []).filter((t) => now - t < 3600000)
      if (list.length >= perHour) return `You've asked ${perHour} questions in the last hour, the limit for this public demo. Please try again a little later.`
      list.push(now)
      hits.set(ip, list)
    }
    day.count++
    return null
  }
  const businessName = process.env.BUSINESS_NAME || 'Fennick Coffee Co.'

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  const readBody = (req, limit) => new Promise((resolve, reject) => {
    const parts = []
    let size = 0
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error(`File is larger than ${Math.round(limit / 1048576)} MB`), { status: 413 })); req.destroy() } else parts.push(c) })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })
  const isAdmin = (req) => !adminToken || req.headers['x-admin-token'] === adminToken
  const serveFile = (res, file, extraHeaders = {}) => {
    if (!existsSync(file) || !statSync(file).isFile()) return json(res, 404, { error: 'Not found' })
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', ...extraHeaders })
    createReadStream(file).pipe(res)
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const p = url.pathname
    try {
      if (req.method === 'GET' && PAGES[p]) {
        const headers = p === '/widget.js' ? { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' } : { 'cache-control': 'no-cache' }
        return serveFile(res, path.join(PUBLIC, PAGES[p]), headers)
      }
      if (req.method === 'GET' && p.startsWith('/static/')) {
        const file = path.normalize(path.join(PUBLIC, p.slice(8)))
        if (!file.startsWith(PUBLIC)) return json(res, 404, { error: 'Not found' })
        return serveFile(res, file, { 'cache-control': 'no-cache' })
      }
      if (req.method === 'GET' && p === '/vendor/pdf.min.mjs') return serveFile(res, path.join(root, 'node_modules/pdfjs-dist/build/pdf.min.mjs'), { 'cache-control': 'public, max-age=86400' })
      if (req.method === 'GET' && p === '/vendor/pdf.worker.min.mjs') return serveFile(res, path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'), { 'cache-control': 'public, max-age=86400' })

      if (req.method === 'GET' && p === '/api/info') {
        return json(res, 200, { business: businessName, model: chat.name, embeddings: index.embedder?.name || null, documents: library.docs.filter((d) => d.status === 'current').length, adminProtected: Boolean(adminToken), readOnly })
      }
      if (req.method === 'GET' && p === '/api/documents') return json(res, 200, { documents: library.list() })

      if (req.method === 'POST' && p === '/api/ask') {
        const body = JSON.parse((await readBody(req, 20000)).toString() || '{}')
        const limited = overLimit(req)
        if (limited) return json(res, 429, { error: limited })
        const result = await answer(body.question, { index, chat })
        const entry = { t: new Date().toISOString(), q: result.question, refused: result.refused, cites: result.citations.map((c) => `${c.filename}, ${c.location}`), ms: result.ms }
        log(entry)
        try { mkdirSync(dataDir, { recursive: true }); appendFileSync(questionLog, JSON.stringify(entry) + '\n') } catch {}
        return json(res, 200, result)
      }

      // The passage behind a citation: the whole page or section, with the
      // cited lines marked, so the viewer can show it in context.
      if (req.method === 'GET' && p === '/api/passage') {
        const chunk = library.chunk(url.searchParams.get('chunk') || '')
        if (!chunk) return json(res, 404, { error: 'Passage not found. The document may have been replaced.' })
        const doc = library.get(chunk.docId)
        const unit = doc.units[chunk.unit]
        const newer = doc.supersededBy ? library.get(doc.supersededBy) : null
        return json(res, 200, {
          doc: { id: doc.id, title: doc.title, filename: doc.filename, kind: doc.kind, status: doc.status, pageCount: doc.pageCount, supersededBy: newer ? { id: newer.id, title: newer.title } : null },
          location: locationOf(doc, chunk), unitLabel: unit.label,
          lines: unit.lines, highlight: [chunk.lineStart, chunk.lineEnd],
          fileUrl: `/files/${encodeURIComponent(doc.id)}`,
        })
      }
      if (req.method === 'GET' && p.startsWith('/files/')) {
        const doc = library.get(decodeURIComponent(p.slice(7)))
        if (!doc) return json(res, 404, { error: 'Not found' })
        return serveFile(res, library.filePath(doc), { 'content-disposition': `inline; filename="${doc.filename}"` })
      }

      // ---------------------------------------------------------------- admin
      if (p.startsWith('/api/admin/')) {
        if (readOnly) return json(res, 403, { error: 'This public demo is read-only, so its document list stays the same for every visitor. Adding and replacing documents works when you run the demo yourself (see README).' })
        if (!isAdmin(req)) return json(res, 401, { error: 'Admin token missing or wrong' })
        if (req.method === 'POST' && p === '/api/admin/documents') {
          const filename = decodeURIComponent(req.headers['x-filename'] || '')
          if (!filename) return json(res, 400, { error: 'x-filename header is required' })
          const buf = await readBody(req, MAX_UPLOAD)
          const t0 = performance.now()
          const doc = await library.add(filename, buf, { replaces: req.headers['x-replaces'] || null, mode: req.headers['x-replace-mode'] === 'remove' ? 'remove' : 'supersede' })
          await index.build() // embeds the new chunks now, so the first question is not slow
          log({ admin: 'added', file: filename, chunks: doc.chunks.length })
          return json(res, 201, { document: library.list().find((d) => d.id === doc.id), totalMs: Math.round(performance.now() - t0) })
        }
        const m = p.match(/^\/api\/admin\/documents\/([^/]+)(\/status)?$/)
        if (m && req.method === 'DELETE' && !m[2]) {
          library.remove(decodeURIComponent(m[1]))
          return json(res, 200, { ok: true })
        }
        if (m && req.method === 'POST' && m[2]) {
          const body = JSON.parse((await readBody(req, 5000)).toString() || '{}')
          library.setStatus(decodeURIComponent(m[1]), body.status === 'superseded' ? 'superseded' : 'current', body.supersededBy || null)
          return json(res, 200, { ok: true })
        }
        // Questions people asked, newest first, so it's easy to see what the documents are missing.
        if (req.method === 'GET' && p === '/api/admin/questions') {
          const lines = existsSync(questionLog) ? readFileSync(questionLog, 'utf8').trim().split('\n').filter(Boolean) : []
          return json(res, 200, { questions: lines.slice(-200).reverse().map((l) => JSON.parse(l)) })
        }
        if (req.method === 'POST' && p === '/api/admin/reset') {
          await library.resetToSeed()
          await index.build()
          return json(res, 200, { ok: true })
        }
      }
      return json(res, 404, { error: 'Not found' })
    } catch (err) {
      const status = err.status || (/Unsupported|No text|already in|No such|required|Empty question/.test(err.message) ? 400 : 500)
      if (status === 500) console.error(err)
      return json(res, status, { error: status === 500 && /fetch failed|ECONNREFUSED/.test(String(err.cause || err.message)) ? 'The language model is not reachable. Is it running?' : err.message })
    }
  }

  return { handle, library, index, chat }
}

function log(obj) {
  if (process.env.QUIET) return
  console.log(JSON.stringify({ t: new Date().toISOString(), ...obj }))
}

