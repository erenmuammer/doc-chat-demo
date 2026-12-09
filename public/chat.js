// Chat and source viewer, shared by the full page (/) and the widget (/embed).
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

export function startChat({ thread, form, input, viewer, status, onOpenViewer, base = '' }) {
  let busy = false

  fetch(base + '/api/info').then((r) => r.json()).then((i) => {
    if (status) status.textContent = `${i.documents} current documents. Answers by ${i.model}${i.embeddings ? `, search by keyword and ${i.embeddings}` : ', keyword search'}.`
  }).catch(() => {})

  async function ask(question) {
    question = question.trim()
    if (!question || busy) return
    busy = true
    form.querySelector('button').disabled = true
    thread.querySelector('.intro')?.remove()
    thread.insertAdjacentHTML('beforeend', `<div class="msg q">${esc(question)}</div>`)
    const pending = document.createElement('div')
    pending.className = 'msg a'
    pending.innerHTML = '<span class="thinking">Searching the documents</span>'
    thread.append(pending)
    thread.scrollTop = thread.scrollHeight
    try {
      const res = await fetch(base + '/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }) })
      const r = await res.json()
      if (!res.ok) throw new Error(r.error || res.statusText)
      render(pending, r)
    } catch (err) {
      pending.className = 'msg a refused'
      pending.innerHTML = `<div class="text"><span class="label">Something went wrong</span>${esc(err.message)}</div>`
    }
    busy = false
    form.querySelector('button').disabled = false
    input.focus()
    thread.scrollTop = thread.scrollHeight
  }

  function render(el, r) {
    if (r.refused) {
      el.className = 'msg a refused'
      el.innerHTML = `<div class="text"><span class="label">Not in the documents</span>${esc(r.answer)}</div><div class="meta">${(r.ms / 1000).toFixed(1)} s</div>`
      // Show what it looked at, so it's clear the refusal isn't a search failure.
      if (!onOpenViewer && r.retrieved?.length) {
        viewer.innerHTML = `<div class="checked"><h2>Passages it checked</h2><p>The closest passages in the documents. None of them answers the question, so it says so instead of guessing.</p><ol>${r.retrieved.slice(0, 6).map((x) => `<li>${esc(x.docTitle)} <span class="where">&middot; ${esc(x.location)}</span></li>`).join('')}</ol></div>`
      }
      return
    }
    const text = esc(r.answer).replace(/\[(\d+(?:, \d+)*)\]/g, (m, list) => list.split(', ').map((n) => `<button class="cite" data-n="${n}" title="Open source ${n}">[${n}]</button>`).join(''))
    const items = r.citations.map((c) => `<li><button data-n="${c.n}"><span class="n">${c.n}</span>${esc(c.docTitle)} <span class="where">&middot; ${esc(c.location)}</span>${c.status === 'superseded' ? '<span class="old">old version</span>' : ''}</button></li>`).join('')
    el.innerHTML = `<div class="text">${text}</div><ul class="sources">${items}</ul><div class="meta">${(r.ms / 1000).toFixed(1)} s</div>`
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-n]')
      if (!b) return
      const c = r.citations[Number(b.dataset.n) - 1]
      document.querySelectorAll('.cite.on, .sources button.on').forEach((x) => x.classList.remove('on'))
      el.querySelectorAll(`[data-n="${b.dataset.n}"]`).forEach((x) => x.classList.add('on'))
      openPassage(c.chunkId, c.quotes)
    })
    // The first source opens straight away, so the evidence is on screen.
    if (r.citations[0] && !onOpenViewer) {
      el.querySelector('[data-n="1"]')?.classList.add('on')
      openPassage(r.citations[0].chunkId, r.citations[0].quotes)
    }
  }

  async function openPassage(chunkId, quotes = []) {
    onOpenViewer?.()
    viewer.innerHTML = '<div class="empty">Opening the source...</div>'
    const res = await fetch(base + '/api/passage?chunk=' + encodeURIComponent(chunkId))
    const p = await res.json()
    if (!res.ok) { viewer.innerHTML = `<div class="empty">${esc(p.error)}</div>`; return }
    const warn = p.doc.status === 'superseded' ? `<div class="warn">This is an old version${p.doc.supersededBy ? `. It was replaced by ${esc(p.doc.supersededBy.title)}` : ''}.</div>` : ''
    viewer.innerHTML = `<div class="vhead"><div class="doc">${esc(p.doc.title)}</div>
      <div class="loc">${esc(p.doc.filename)} &middot; ${esc(p.location.label)}<a class="open" href="${base}${p.fileUrl}${p.doc.kind === 'pdf' ? '#page=' + p.location.page : ''}" target="_blank" rel="noopener">Open original</a></div>${warn}${quotes.length ? `<div class="quote">Quote found in this document: “${esc(quotes[0])}”</div>` : ''}</div>
      <div class="vbody"></div>`
    const body = viewer.querySelector('.vbody')
    viewer.scrollTop = 0
    if (p.doc.kind === 'pdf') await renderPdfPage(body, base + p.fileUrl, p)
    else renderSection(body, p)
  }

  function renderSection(body, p) {
    const [a, b] = p.highlight
    body.innerHTML = `<p class="vcap">Section "${esc(p.unitLabel)}". The cited passage is highlighted.</p><div class="section">${p.lines.map((l, i) => `<p class="ln${l.heading ? ' h' : ''}${l.text.includes(' | ') ? ' row' : ''}${i >= a && i <= b ? ' mark' : ''}">${esc(l.text)}</p>`).join('')}</div>`
    body.querySelector('.mark')?.scrollIntoView({ block: 'center' })
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); const q = input.value; input.value = ''; ask(q) })
  thread.addEventListener('click', (e) => { const s = e.target.closest('.suggest button'); if (s) ask(s.textContent) })
  return { ask, openPassage }
}

// Renders the cited PDF page and draws a highlight over the cited lines. The
// lines are grouped the same way the server groups them, so they match.
let pdfjsPromise
async function renderPdfPage(body, url, p) {
  pdfjsPromise ||= import('/vendor/pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs'; return m })
  const pdfjs = await pdfjsPromise
  body.innerHTML = `<p class="vcap">Page ${p.location.page} of ${p.doc.pageCount}. The cited passage is highlighted.</p><div class="pagewrap"><canvas></canvas></div>`
  const doc = await pdfjs.getDocument({ url }).promise
  const page = await doc.getPage(p.location.page)
  const scale = 2
  const vp = page.getViewport({ scale })
  const canvas = body.querySelector('canvas')
  canvas.width = vp.width
  canvas.height = vp.height
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise

  const [a, b] = p.highlight
  const wanted = new Set(p.lines.slice(a, b + 1).map((l) => norm(l.text)))
  const content = await page.getTextContent()
  const rows = groupRows(content.items.filter((it) => it.str !== undefined))
  const wrap = body.querySelector('.pagewrap')
  let first = null
  for (const r of rows) {
    if (!wanted.has(norm(r.text))) continue
    const [x1, y1] = vp.convertToViewportPoint(r.x0, r.y)
    const [x2, y2] = vp.convertToViewportPoint(r.x1, r.y + r.size)
    const div = document.createElement('div')
    div.className = 'hl'
    const pct = (v, total) => `${(v / total) * 100}%`
    div.style.left = pct(Math.min(x1, x2) - 3, vp.width)
    div.style.top = pct(Math.min(y1, y2) - 3, vp.height)
    div.style.width = pct(Math.abs(x2 - x1) + 6, vp.width)
    div.style.height = pct(Math.abs(y2 - y1) + 6, vp.height)
    wrap.append(div)
    first ||= div
  }
  first?.scrollIntoView({ block: 'center' })
}

const norm = (t) => t.replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim()

function groupRows(items) {
  const rows = []
  for (const it of items) {
    if (!it.str.trim()) continue
    const size = Math.hypot(it.transform[2], it.transform[3])
    const x = it.transform[4]
    const y = it.transform[5]
    let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, size * 0.4))
    if (!row) rows.push((row = { y, items: [], size: 0 }))
    row.items.push({ str: it.str, x, w: it.width, size })
    row.size = Math.max(row.size, size)
  }
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x)
    let text = ''
    let end = null
    for (const it of r.items) {
      if (end !== null) {
        const gap = it.x - end
        if (gap > it.size * 1.5) text += ' | '
        else if (gap > it.size * 0.15 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' '
      }
      text += it.str
      end = it.x + it.w
    }
    r.text = text.replace(/\s+/g, ' ').trim()
    r.x0 = r.items[0].x
    r.x1 = end
    r.y -= r.size * 0.22 // baseline to bottom of descenders
  }
  return rows
}
