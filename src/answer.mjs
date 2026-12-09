// Answers a question from the library, with citations, or says it does not know.
//
// The rules that keep it honest are in code, not only in the prompt:
//  1. If nothing in the library is close to the question, it refuses without
//     asking the model at all.
//  2. The model may only cite sources it was given. Citations to anything else
//     are removed.
//  3. An answer with no valid citation is never shown. The model gets one more
//     try with a reminder; if it still cites nothing, the reply is a refusal.

export const NOT_FOUND = 'NOT_IN_DOCUMENTS'
export const REFUSAL_TEXT = "I couldn't find that in the documents I have. Please ask a member of the team, or try asking it another way."

export const SYSTEM_PROMPT = `You answer questions using only the numbered sources you are given. The sources are internal documents of a business.

Rules:
1. Use only facts written in the sources. Never use outside knowledge and never guess.
2. Put the source number in square brackets after each sentence that uses it, like [2]. Cite only sources you actually used.
3. If the sources do not answer the question, reply with exactly ${NOT_FOUND} and nothing else.
4. A source marked SUPERSEDED is an old version. Answer from the current source. Mention the old rule only when the question asks about the past or about what changed.
5. If two current sources disagree, say clearly that the documents disagree, give both values and cite both.
6. If the question assumes something the sources contradict, say so and give what the sources say.
7. Keep it short: one to four sentences, or a short list. Plain English, no headings.`

export function locationOf(doc, chunk) {
  const unit = doc.units[chunk.unit]
  if (doc.kind === 'pdf') return { page: unit.page, section: chunk.heading || null, label: `page ${unit.page}${chunk.heading ? `, ${chunk.heading}` : ''}` }
  return { page: null, section: unit.label, label: `section ${unit.label}` }
}

export function formatSources(hits) {
  return hits.map((h, i) => {
    const loc = locationOf(h.doc, h.chunk)
    let status = 'CURRENT'
    if (h.doc.status === 'superseded') status = 'SUPERSEDED (replaced by a newer version, do not use for current rules)'
    return `[${i + 1}] ${h.doc.title} | ${loc.label} | ${status}\n${h.chunk.text}`
  }).join('\n\n')
}

export function parseReply(reply, sourceCount) {
  const text = (reply || '').trim()
  if (!text || text.replace(/[^A-Z_]/g, '') === NOT_FOUND || text.startsWith(NOT_FOUND)) return { refused: true, text: '', cited: [] }
  const cited = []
  const cleaned = text
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (m, list) => {
      const nums = list.split(',').map((n) => Number(n.trim())).filter((n) => n >= 1 && n <= sourceCount)
      for (const n of nums) if (!cited.includes(n)) cited.push(n)
      return nums.length ? `[${nums.join(', ')}]` : ''
    })
    .replace(new RegExp(`\\s*${NOT_FOUND}\\s*`, 'g'), ' ')
    .replace(/[ \t]+\./g, '.')
    .trim()
  return { refused: false, text: cleaned, cited }
}

// Decides from the search signals whether the library could cover the
// question at all. Deliberately lenient: the model makes the final call, this
// only catches questions with nothing related in the documents.
export function looksAnswerable(signals, { minCoverage = 0.34, minSimilarity = 0.55 } = {}) {
  if (signals.bestSimilarity !== null && signals.bestSimilarity >= minSimilarity) return true
  return signals.bestCoverage >= minCoverage
}

export async function answer(question, { index, chat, k = 6 } = {}) {
  const t0 = performance.now()
  question = String(question || '').trim().slice(0, 1000)
  if (!question) throw new Error('Empty question')
  const { hits, signals } = await index.search(question, { k })
  const base = { question, signals, retrieved: hits.map((h) => ({ chunkId: h.chunk.id, docTitle: h.doc.title, location: locationOf(h.doc, h.chunk).label, score: round(h.score) })) }

  if (!hits.length || !looksAnswerable(signals)) {
    return { ...base, refused: true, reason: 'no related passage found', answer: REFUSAL_TEXT, citations: [], attempts: 0, ms: Math.round(performance.now() - t0) }
  }

  const sources = formatSources(hits)
  let user = `Sources:\n\n${sources}\n\nQuestion: ${question}`
  let parsed
  let attempts = 0
  for (; attempts < 2; ) {
    attempts++
    const reply = await chat.complete(SYSTEM_PROMPT, user)
    parsed = parseReply(reply, hits.length)
    if (parsed.refused || parsed.cited.length) break
    user += `\n\nYour last answer had no source numbers. Answer again and put the source number in square brackets after each sentence, or reply ${NOT_FOUND} if the sources do not answer the question.`
  }

  if (parsed.refused || !parsed.cited.length) {
    return { ...base, refused: true, reason: parsed.refused ? 'the model found no answer in the sources' : 'the answer had no valid citation', answer: REFUSAL_TEXT, citations: [], attempts, ms: Math.round(performance.now() - t0) }
  }

  // Renumber citations 1..n in the order they first appear.
  const order = parsed.cited
  const text = parsed.text.replace(/\[(\d+(?:, \d+)*)\]/g, (m, list) => `[${list.split(', ').map((n) => order.indexOf(Number(n)) + 1).join(', ')}]`)
  const citations = order.map((n, i) => {
    const h = hits[n - 1]
    const loc = locationOf(h.doc, h.chunk)
    return {
      n: i + 1, chunkId: h.chunk.id, docId: h.doc.id, docTitle: h.doc.title, filename: h.doc.filename, kind: h.doc.kind,
      status: h.doc.status, page: loc.page, section: loc.section, location: loc.label, quote: h.chunk.text,
    }
  })
  return { ...base, refused: false, answer: text, citations, attempts, ms: Math.round(performance.now() - t0) }
}

const round = (x) => Math.round(x * 10000) / 10000
