// Tests for parsing, retrieval and the refusal rules. No language model is
// needed: the model is replaced by small fakes, and search runs keyword-only,
// so these tests are fast and give the same result every time.
//
//   npm test
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { root } from '../src/env.mjs'
import { parseFile } from '../src/parse.mjs'
import { Library } from '../src/library.mjs'
import { SearchIndex } from '../src/search.mjs'
import { answer, looksAnswerable, quoteInSource, unsupportedNumbers, REFUSAL_TEXT } from '../src/answer.mjs'
import { tokens } from '../src/text.mjs'
import { createApp } from '../src/app.mjs'

const seed = path.join(root, 'data', 'seed')
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'docchat-'))
let lib, index

before(async () => {
  lib = await new Library(tmp(), { seedDir: seed }).open()
  index = new SearchIndex(lib)
  await index.build()
})

const fakeChat = (fn) => ({ name: 'fake', calls: 0, async complete(system, user) { this.calls++; return fn(user, this.calls) } })

// ---------------------------------------------------------------- parsing
test('PDF: one unit per page, running footer removed, table cells kept apart', async () => {
  const p = await parseFile('price-list-2026.pdf', readFileSync(path.join(seed, 'price-list-2026.pdf')))
  assert.equal(p.kind, 'pdf')
  assert.equal(p.units.length, p.pageCount)
  const lines = p.units.flatMap((u) => u.lines.map((l) => l.text))
  assert.ok(lines.includes('FEN-G2M | Fennick G2 Mini conical grinder, 38 mm burrs | £149.00 | 1 year'))
  assert.ok(!lines.some((t) => /Page \d+ of \d+/.test(t)), 'footer line should be dropped')
  assert.ok(p.units[0].lines.find((l) => l.heading && l.text === 'Espresso machines'))
})

test('Word: one unit per heading, with the heading path as its label', async () => {
  const p = await parseFile('employee-handbook.docx', readFileSync(path.join(seed, 'employee-handbook.docx')))
  const u = p.units.find((x) => x.heading === '5.3 Carrying leave over')
  assert.ok(u)
  assert.equal(u.label, '5. Annual leave > 5.3 Carrying leave over')
  assert.match(u.lines.map((l) => l.text).join(' '), /up to 5 days/)
})

test('Markdown: tables become rows with cells', async () => {
  const p = await parseFile('delivery-faq.md', readFileSync(path.join(seed, 'delivery-faq.md')))
  const rows = p.units.flatMap((u) => u.lines).filter((l) => l.text.includes(' | '))
  assert.ok(rows.some((l) => l.text.startsWith('Channel Islands | Jersey, Guernsey')))
})

test('unsupported and empty files are refused with a clear message', async () => {
  const l = await new Library(tmp()).open()
  await assert.rejects(l.add('photo.jpg', Buffer.from('xx')), /Unsupported file type/)
  await assert.rejects(l.add('blank.md', Buffer.from('# Hi')), /No text found/)
})

// ---------------------------------------------------------------- chunks
test('chunks stay inside one page or section and carry their heading', () => {
  for (const d of lib.docs) {
    for (const c of d.chunks) {
      const unit = d.units[c.unit]
      assert.ok(c.lineEnd < unit.lines.length, `${c.id} runs past its unit`)
      assert.ok(c.text.length > 0)
    }
  }
  const c = lib.docs.find((d) => d.filename === 'returns-policy-2026.pdf').chunks.find((x) => /restocking fee of 15%/.test(x.text))
  assert.equal(c.heading, '3. Opened or used machines and grinders')
})

// ---------------------------------------------------------------- search
const cases = [
  ['What does error E03 mean?', 'e1-user-manual.pdf', '10. Error codes'],
  ['How many days of annual leave do full-time staff get?', 'employee-handbook.docx', '5.1 How much leave you get'],
  ['How much does delivery to Jersey cost?', 'delivery-faq.md', 'How much does delivery cost?'],
  ['What mileage rate can I claim for my own car?', 'employee-handbook.docx', '9.3 Travel'],
  ['What grind setting should I use for French press on the G2?', 'g2-grinder-guide.pdf', '3. Grind settings'],
  ['What is the price of the G2 Mini?', 'price-list-2026.pdf', 'Grinders'],
]
for (const [q, file, heading] of cases) {
  // The model reads the top 6 passages; we ask for the right one in the top 3.
  test(`search finds the right passage: ${q}`, async () => {
    const { hits } = await index.search(q, { k: 3 })
    assert.ok(hits.some((h) => h.doc.filename === file && h.chunk.heading === heading), hits.map((h) => `${h.doc.filename} / ${h.chunk.heading}`).join('; '))
  })
}

test('current policy ranks above the superseded one for the same question', async () => {
  const { hits } = await index.search('restocking fee for a used espresso machine', { k: 6 })
  const rank = (f) => hits.findIndex((h) => h.doc.filename === f)
  assert.ok(rank('returns-policy-2026.pdf') >= 0)
  assert.ok(rank('returns-policy-2026.pdf') < rank('returns-policy-2024.pdf') || rank('returns-policy-2024.pdf') === -1)
})

test('stemming makes "refunded" match "refund"', () => {
  assert.deepEqual(tokens('refunded'), tokens('refund'))
  assert.deepEqual(tokens('grinders'), tokens('grinder'))
})

// ---------------------------------------------------------------- refusal rules
const NOT_FOUND = JSON.stringify({ found: false, quotes: [], answer: '' })
const reply = (answer, quotes) => JSON.stringify({ found: true, quotes, answer })
// Finds the number the prompt gave to the first source whose title starts with `title`.
const sourceNo = (user, title) => Number([...user.matchAll(/^\[(\d+)\] ([^|]+)\|/gm)].find((m) => m[2].trim().startsWith(title))[1])
const RETURN_45 = 'You can return any unused item within 45 days of the day it was delivered to you'

test('quotes are found despite case, punctuation and line breaks', () => {
  assert.ok(quoteInSource('you can return ANY unused item within 45 days', 'You can return any unused item within\n45 days of the day.'))
  assert.ok(!quoteInSource('You can return any item within 90 days', 'You can return any unused item within 45 days of the day.'))
})

test('numbers in an answer must be in the cited passage or the question', () => {
  assert.deepEqual(unsupportedNumbers('It costs £1,099.00 [1].', ['E1 Pro + G2 | £1,099.00'], 'price?'), [])
  assert.deepEqual(unsupportedNumbers('Order by 22 December [1].', ['Orders placed before 13:00 leave the same day.'], 'when?'), ['22'])
  assert.deepEqual(unsupportedNumbers('It is 15%, not 25% [1].', ['a restocking fee of 15%'], 'Why is it 25%?'), [])
})

test('looksAnswerable: nothing related means no', () => {
  assert.equal(looksAnswerable({ bestCoverage: 0, bestSimilarity: null }), false)
  assert.equal(looksAnswerable({ bestCoverage: 0.2, bestSimilarity: 0.3 }), false)
  assert.equal(looksAnswerable({ bestCoverage: 0.2, bestSimilarity: 0.7 }), true)
  assert.equal(looksAnswerable({ bestCoverage: 0.5, bestSimilarity: null }), true)
})

test('a question with nothing related is refused without calling the model', async () => {
  const chat = fakeChat(() => reply('should not be called [1]', []))
  const r = await answer('Who won the football world cup in 1966?', { index, chat })
  assert.equal(r.refused, true)
  assert.equal(r.answer, REFUSAL_TEXT)
  assert.equal(chat.calls, 0)
})

test('the model saying not found becomes a refusal', async () => {
  const chat = fakeChat(() => NOT_FOUND)
  const r = await answer('Does the E1 have a plumb-in water connection?', { index, chat })
  assert.equal(r.refused, true)
  assert.equal(r.citations.length, 0)
  assert.equal(chat.calls, 1)
})

test('a quote that is not in the source is rejected, retried once, then refused', async () => {
  const chat = fakeChat((user) => reply('You have 90 days [1].', [{ source: 1, text: 'Unused items can be returned within 90 days of purchase.' }]))
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(chat.calls, 2)
  assert.equal(r.refused, true)
  assert.match(r.reason, /word for word/)
})

test('an answer with a number that is not in the cited passage is refused', async () => {
  const chat = fakeChat((user) => {
    const n = sourceNo(user, 'Returns and Refunds Policy')
    return reply(`You have 60 days [${n}].`, [{ source: n, text: RETURN_45 }])
  })
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(r.refused, true)
  assert.match(r.reason, /contains 60/)
})

test('a retry that fixes the problem is accepted', async () => {
  const chat = fakeChat((user, call) => {
    const n = sourceNo(user, 'Returns and Refunds Policy')
    return call === 1 ? reply(`You have 45 days [${n}].`, [{ source: n, text: 'Returns are accepted for 45 days.' }]) : reply(`You have 45 days [${n}].`, [{ source: n, text: RETURN_45 }])
  })
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(r.refused, false)
  assert.equal(r.attempts, 2)
  assert.equal(r.citations.length, 1)
})

test('a wrong source number is replaced by the source the quote is really in', async () => {
  const chat = fakeChat(() => reply('You have 45 days [12].', [{ source: 12, text: RETURN_45 }]))
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(r.refused, false)
  assert.equal(r.answer, 'You have 45 days [1].')
  assert.equal(r.citations[0].filename, 'returns-policy-2026.pdf')
})

test('an answer without source numbers is cited from its verified quotes', async () => {
  const chat = fakeChat(() => reply('You have 45 days.', [{ source: 1, text: RETURN_45 }]))
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(r.refused, false)
  assert.equal(r.answer, 'You have 45 days [1].')
})

test('a refusal gets a second look only when search found something very close', async () => {
  const real = await index.search('Why is the restocking fee for used machines 25%?')
  const stub = (sim) => ({ library: lib, search: async () => ({ hits: real.hits, signals: { bestCoverage: 1, bestSimilarity: sim } }) })
  const fix = (user, call) => {
    if (call === 1) return NOT_FOUND
    const n = sourceNo(user, 'Returns and Refunds Policy')
    return reply(`No, the restocking fee is 15%, not 25% [${n}].`, [{ source: n, text: 'We charge a restocking fee of 15% of the price you paid' }])
  }
  const close = fakeChat(fix)
  const r1 = await answer('Why is the restocking fee for used machines 25%?', { index: stub(0.75), chat: close })
  assert.equal(close.calls, 2)
  assert.equal(r1.refused, false)
  const far = fakeChat(fix)
  const r2 = await answer('Why is the restocking fee for used machines 25%?', { index: stub(0.6), chat: far })
  assert.equal(far.calls, 1)
  assert.equal(r2.refused, true)
})

test('citations are renumbered in order and carry the verified quote', async () => {
  const chat = fakeChat((user) => {
    const n = sourceNo(user, 'Returns and Refunds Policy')
    return '```json\n' + reply(`Unused items can be returned within 45 days [${n}].`, [{ source: n, text: RETURN_45 }]) + '\n```'
  })
  const r = await answer('How long do I have to return an unused grinder?', { index, chat })
  assert.equal(r.refused, false)
  assert.equal(r.answer, 'Unused items can be returned within 45 days [1].')
  assert.equal(r.citations[0].n, 1)
  assert.equal(r.citations[0].filename, 'returns-policy-2026.pdf')
  assert.equal(typeof r.citations[0].page, 'number')
  assert.deepEqual(r.citations[0].quotes, [RETURN_45])
})

test('superseded sources are labelled as such in the prompt, with what replaced them', async () => {
  let seen = ''
  const chat = fakeChat((user) => { seen = user; return NOT_FOUND })
  await answer('What was the restocking fee in the 2024 returns policy?', { index, chat })
  assert.match(seen, /Returns Policy, Effective 1 January 2024 \| page \d[^\n]*SUPERSEDED, old version, replaced by "Returns and Refunds Policy/)
})

// ---------------------------------------------------------------- library changes
test('replacing a document keeps the old one, marked superseded', async () => {
  const l = await new Library(tmp(), { seedDir: seed }).open()
  const old = l.docs.find((d) => d.filename === 'delivery-faq.md')
  const text = readFileSync(path.join(seed, 'delivery-faq.md'), 'utf8').replace('£14.95', '£16.95')
  const doc = await l.add('delivery-faq-2027.md', Buffer.from(text), { replaces: old.id })
  assert.equal(l.get(old.id).status, 'superseded')
  assert.equal(l.get(old.id).supersededBy, doc.id)
  assert.equal(doc.supersedes, old.id)
})

test('uploading a file with the same name replaces the old version', async () => {
  const l = await new Library(tmp(), { seedDir: seed }).open()
  const before = l.docs.length
  const text = readFileSync(path.join(seed, 'delivery-faq.md'), 'utf8') + '\n\n## New question\n\nA new answer about gift wrapping.\n'
  await l.add('delivery-faq.md', Buffer.from(text))
  assert.equal(l.docs.length, before)
  assert.ok(l.chunks().some((c) => /gift wrapping/.test(c.text)))
})

test('a new document is searchable straight after it is added', async () => {
  const l = await new Library(tmp(), { seedDir: seed }).open()
  const idx = new SearchIndex(l)
  await idx.build()
  const q = 'What are the showroom hours on 24 December?'
  const before = await idx.search(q)
  assert.ok(!before.hits.some((h) => /Christmas/.test(h.doc.title)))
  await l.add('holiday-hours-2026.pdf', readFileSync(path.join(root, 'demo-uploads', 'holiday-hours-2026.pdf')))
  const after = await idx.search(q)
  assert.match(after.hits[0].doc.title, /Christmas and New Year Opening Hours/)
})

// ---------------------------------------------------------------- HTTP
test('HTTP: ask, open the cited passage, admin upload needs the token, questions are logged', async () => {
  process.env.QUIET = '1'
  const chat = fakeChat((user) => {
    const m = user.match(/^\[(\d+)\] Fennick E1 Espresso Machine[^\n]*\n[^]*?E03 \| Pump has overheated/m)
    return m ? reply(`E03 means the pump has overheated [${m[1]}].`, [{ source: Number(m[1]), text: 'E03 | Pump has overheated' }]) : NOT_FOUND
  })
  const app = await createApp({ dataDir: tmp(), chat, embedder: null, adminToken: 'secret-test-token' })
  const server = http.createServer(app.handle).listen(0)
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const r = await (await fetch(base + '/api/ask', { method: 'POST', body: JSON.stringify({ question: 'What does error E03 mean?' }) })).json()
    assert.equal(r.refused, false)
    assert.equal(r.citations[0].filename, 'e1-user-manual.pdf')
    const p = await (await fetch(base + '/api/passage?chunk=' + encodeURIComponent(r.citations[0].chunkId))).json()
    const marked = p.lines.slice(p.highlight[0], p.highlight[1] + 1).map((l) => l.text).join('\n')
    assert.match(marked, /E03 \| Pump has overheated/)
    const file = await fetch(base + p.fileUrl)
    assert.equal(file.headers.get('content-type'), 'application/pdf')

    const body = readFileSync(path.join(root, 'demo-uploads', 'holiday-hours-2026.pdf'))
    const denied = await fetch(base + '/api/admin/documents', { method: 'POST', headers: { 'x-filename': 'holiday-hours-2026.pdf' }, body })
    assert.equal(denied.status, 401)
    const ok = await fetch(base + '/api/admin/documents', { method: 'POST', headers: { 'x-filename': 'holiday-hours-2026.pdf', 'x-admin-token': 'secret-test-token' }, body })
    assert.equal(ok.status, 201)
    const added = await ok.json()
    assert.equal(added.document.pageCount, 1)

    const log = await (await fetch(base + '/api/admin/questions', { headers: { 'x-admin-token': 'secret-test-token' } })).json()
    assert.equal(log.questions[0].q, 'What does error E03 mean?')
    assert.equal(log.questions[0].refused, false)
  } finally {
    server.close()
  }
})

test('HTTP: the public demo limit stops a visitor after the set number of questions', async () => {
  process.env.QUIET = '1'
  process.env.ASK_LIMIT_PER_IP_PER_HOUR = '2'
  const app = await createApp({ dataDir: tmp(), chat: fakeChat(() => NOT_FOUND), embedder: null })
  delete process.env.ASK_LIMIT_PER_IP_PER_HOUR
  const server = http.createServer(app.handle).listen(0)
  const ask = () => fetch(`http://127.0.0.1:${server.address().port}/api/ask`, { method: 'POST', body: JSON.stringify({ question: 'What does error E03 mean?' }) })
  try {
    assert.equal((await ask()).status, 200)
    assert.equal((await ask()).status, 200)
    const third = await ask()
    assert.equal(third.status, 429)
    assert.match((await third.json()).error, /limit for this public demo/)
  } finally {
    server.close()
  }
})
