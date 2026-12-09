// Answers a question from the library, with citations, or says it does not know.
//
// The rules that keep it honest are in code, not only in the prompt:
//  1. If nothing in the library is close to the question, it refuses without
//     asking the model at all.
//  2. The model must first copy the sentences it relies on, word for word. Each
//     quote is looked up in the source it names; a quote that is not there is
//     thrown away, and a source can only be cited if one of its quotes was found.
//  3. Every number in the answer (prices, days, percentages, dates) must appear
//     in a cited passage or in the question itself.
//  4. An answer that fails 2 or 3 is never shown. The model gets one more try
//     with the reason; if it fails again, the reply is a refusal.
import { words } from './text.mjs'

export const REFUSAL_TEXT = "I couldn't find that in the documents I have. Please ask a member of the team, or try asking it another way."

export const SYSTEM_PROMPT = `You answer questions using only the numbered sources you are given. The sources are documents of one business.

Reply with JSON only, in exactly this form:
{"found": true, "quotes": [{"source": 2, "text": "a sentence copied from source 2"}], "answer": "your answer [2]"}

Rules:
1. First, in "quotes", copy word for word the sentences or table rows that answer the question. Read every source first: if more than one source states a value for what is asked, quote each of them, even when they disagree.
2. Then write "answer" using only what your quotes say. Put the source number in square brackets after each sentence, like [2].
3. Set "found" to false only when no source says anything about what is asked; then reply {"found": false, "quotes": [], "answer": ""}. Never answer from general knowledge, and never work out dates, prices or rules that the sources do not state.
4. A source marked SUPERSEDED is an old version that a newer document replaced. For current rules use the current source. When the question asks about the old version or what changed, answer from the superseded source and say it is the old rule.
5. If your quotes give different values for the same thing, start the answer by saying the documents disagree, then give each value with its source number.
6. If the question assumes something the sources contradict (a wrong number, a wrong fact), "found" is true: say that it is not the case and give what the sources say.
7. If the answer is no, or only applies in some cases, say that plainly in the first sentence.
8. Keep the answer short: one to four sentences, plain English.`

export function locationOf(doc, chunk) {
  const unit = doc.units[chunk.unit]
  if (doc.kind === 'pdf') return { page: unit.page, section: chunk.heading || null, label: `page ${unit.page}${chunk.heading ? `, ${chunk.heading}` : ''}` }
  return { page: null, section: unit.label, label: `section ${unit.label}` }
}

export function formatSources(hits, library) {
  return hits.map((h, i) => {
    const loc = locationOf(h.doc, h.chunk)
    let status = 'CURRENT'
    if (h.doc.status === 'superseded') {
      const newer = library?.get(h.doc.supersededBy)
      status = `SUPERSEDED, old version${newer ? `, replaced by "${newer.title}"` : ''}`
    }
    return `[${i + 1}] ${h.doc.title} | ${loc.label} | ${status}\n${h.chunk.text}`
  }).join('\n\n')
}

// ------------------------------------------------------------------ checks
const flat = (t) => words(t).join(' ')

// A quote counts if it appears in the source after ignoring case, punctuation
// and line breaks, or if nearly all of its words appear in the source in one
// stretch (small models sometimes drop a word or change "£" to "GBP").
export function quoteInSource(quote, sourceText) {
  const q = flat(quote)
  if (q.length < 3) return false
  const s = flat(sourceText)
  if (s.includes(q)) return true
  const qw = q.split(' ')
  if (qw.length < 4) return false
  const sw = new Set(s.split(' '))
  return qw.filter((w) => sw.has(w)).length / qw.length >= 0.9
}

export function numbersIn(text) {
  return new Set((text.replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?/g) || []).map((n) => String(Number(n))))
}

// Numbers in the answer that are neither in the cited passages nor in the question.
export function unsupportedNumbers(answerText, citedTexts, question) {
  const allowed = numbersIn(citedTexts.join('\n') + '\n' + question)
  const body = answerText.replace(/\[\d+(?:,\s*\d+)*\]/g, '')
  return [...numbersIn(body)].filter((n) => !allowed.has(n))
}

export function parseModelJson(reply) {
  const text = String(reply || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
  try { return JSON.parse(text) } catch {}
  const m = text.match(/\{[\s\S]*\}/)
  if (m) try { return JSON.parse(m[0]) } catch {}
  return null
}

// Checks one model reply against the sources. Returns either a refusal, a
// problem to send back to the model, or the verified answer.
export function checkReply(reply, hits, question) {
  const r = parseModelJson(reply)
  if (!r) return { problem: 'Your reply was not valid JSON in the required form.' }
  if (r.found === false || (!String(r.answer || '').trim() && !(r.quotes || []).length)) return { refused: true }
  const answerText = String(r.answer || '').trim()
  if (!answerText) return { problem: 'The "answer" field was empty.' }

  // A quote is checked against the source it names first, then against the
  // others (small models sometimes give the wrong source number).
  const verified = new Set()
  const goodQuotes = []
  for (const q of Array.isArray(r.quotes) ? r.quotes : []) {
    const text = String(q?.text || '')
    const named = Number(q?.source)
    const order = [named, ...hits.map((_, i) => i + 1).filter((i) => i !== named)]
    const n = order.find((i) => i >= 1 && i <= hits.length && quoteInSource(text, hits[i - 1].chunk.text))
    if (n) { verified.add(n); goodQuotes.push({ source: n, text }) }
  }
  if (!verified.size) return { problem: 'None of your quotes could be found word for word in the sources. Copy the sentences exactly, or reply with found false.' }

  // Keep citations to sources with a verified quote. If the answer cites none
  // of them, the sources its quotes came from are cited at the end.
  const cited = []
  let cleaned = answerText
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (m, list) => {
      const nums = list.split(',').map((x) => Number(x.trim())).filter((x) => verified.has(x))
      for (const x of nums) if (!cited.includes(x)) cited.push(x)
      return nums.length ? `[${nums.join(', ')}]` : ''
    })
    .replace(/[ \t]+([.,;])/g, '$1')
    .trim()
  if (!cited.length) {
    cited.push(...[...verified].sort((a, b) => a - b))
    cleaned = cleaned.replace(/([.!?]?)$/, ` [${cited.join(', ')}]$1`)
  }
  const extra = unsupportedNumbers(cleaned, cited.map((n) => hits[n - 1].chunk.text), question)
  if (extra.length) return { problem: `The answer contains ${extra.join(', ')}, which is not in the sources you cited. Use only values from the sources, or reply with found false.` }
  return { refused: false, text: cleaned, cited, quotes: goodQuotes.filter((q) => cited.includes(q.source)) }
}

// Decides from the search signals whether the library could cover the
// question at all. Deliberately lenient: the model and the checks above make
// the final call, this only catches questions with nothing related in the documents.
// Set from the evaluation: refused questions outside the documents scored at
// most 0.67 with nomic-embed-text; questions with a wrong assumption 0.73 to 0.75.
export const SECOND_LOOK_SIMILARITY = Number(process.env.SECOND_LOOK_SIMILARITY || 0.7)

export function looksAnswerable(signals, { minCoverage = 0.34, minSimilarity = 0.55 } = {}) {
  if (signals.bestSimilarity !== null && signals.bestSimilarity >= minSimilarity) return true
  return signals.bestCoverage >= minCoverage
}

export async function answer(question, { index, chat, k = 8 } = {}) {
  const t0 = performance.now()
  question = String(question || '').trim().slice(0, 1000)
  if (!question) throw new Error('Empty question')
  const { hits, signals } = await index.search(question, { k })
  const base = { question, signals, retrieved: hits.map((h) => ({ chunkId: h.chunk.id, docTitle: h.doc.title, location: locationOf(h.doc, h.chunk).label, score: round(h.score) })) }
  const refuse = (reason, attempts) => ({ ...base, refused: true, reason, answer: REFUSAL_TEXT, citations: [], attempts, ms: Math.round(performance.now() - t0) })

  if (!hits.length || !looksAnswerable(signals)) return refuse('no related passage found', 0)

  let user = `Sources:\n\n${formatSources(hits, index.library)}\n\nQuestion: ${question}`
  let result
  const problems = []
  let attempts = 0
  while (attempts < 2) {
    attempts++
    const reply = await chat.complete(SYSTEM_PROMPT, user, { json: true })
    result = checkReply(reply, hits, question)
    // A "not found" when search found passages very close to the question gets
    // one second look. This catches questions built on a wrong assumption,
    // which small models tend to refuse instead of correcting.
    if (result.refused && attempts === 1 && (signals.bestSimilarity ?? 0) >= SECOND_LOOK_SIMILARITY) {
      problems.push('second look')
      user += `\n\nYou replied found false. Look again: some sources are closely related to this question. If they answer it, or show that something in the question is wrong, answer from them and correct the question. Reply found false only if none of them says anything about what is asked.`
      continue
    }
    if (!result.problem) break
    problems.push(result.problem)
    user += `\n\nYour previous reply was rejected: ${result.problem} Reply again with JSON in the required form.`
  }
  if (result.problem) return { ...refuse(`the answer failed the checks: ${problems.join(' / ')}`, attempts), problems }
  if (result.refused) return refuse('the model found no answer in the sources', attempts)

  // Renumber citations 1..n in the order they first appear.
  const order = result.cited
  const text = result.text.replace(/\[(\d+(?:, \d+)*)\]/g, (m, list) => `[${list.split(', ').map((n) => order.indexOf(Number(n)) + 1).join(', ')}]`)
  const citations = order.map((n, i) => {
    const h = hits[n - 1]
    const loc = locationOf(h.doc, h.chunk)
    return {
      n: i + 1, chunkId: h.chunk.id, docId: h.doc.id, docTitle: h.doc.title, filename: h.doc.filename, kind: h.doc.kind,
      status: h.doc.status, page: loc.page, section: loc.section, location: loc.label,
      quotes: result.quotes.filter((q) => q.source === n).map((q) => q.text),
    }
  })
  return { ...base, refused: false, answer: text, citations, attempts, problems, ms: Math.round(performance.now() - t0) }
}

const round = (x) => Math.round(x * 10000) / 10000
