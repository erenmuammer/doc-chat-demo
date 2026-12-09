// Finds the chunks most likely to hold the answer.
//
// Keyword search (BM25) always runs. When an embedding model is available the
// chunks are also ranked by meaning, and the two rankings are merged with
// reciprocal rank fusion, so a question worded differently from the document
// ("send back" vs "return") still finds the right passage.
import { tokens } from './text.mjs'

const K1 = 1.2
const B = 0.75
const RRF_K = 60

export class SearchIndex {
  constructor(library, { embedder = null } = {}) {
    this.library = library
    this.embedder = embedder
    this.builtFor = -1
  }

  docText(chunk) {
    const doc = this.library.get(chunk.docId)
    return `${doc.title}\n${chunk.heading}\n${chunk.text}`
  }

  async build() {
    if (this.builtFor === this.library.version) return
    const chunks = this.library.chunks()
    this.chunks = chunks
    this.tf = []
    this.len = []
    const df = new Map()
    for (const c of chunks) {
      const toks = tokens(this.docText(c))
      const tf = new Map()
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1)
      for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1)
      this.tf.push(tf)
      this.len.push(toks.length)
    }
    this.df = df
    this.avgLen = this.len.reduce((a, b) => a + b, 0) / Math.max(1, chunks.length)
    if (this.embedder) this.vectors = await this.embedder.embedMany(chunks.map((c) => this.docText(c)), 'document')
    this.builtFor = this.library.version
  }

  bm25(query) {
    const q = [...new Set(tokens(query))]
    const N = this.chunks.length
    return this.chunks.map((c, i) => {
      let s = 0
      const matched = []
      for (const t of q) {
        const f = this.tf[i].get(t)
        if (!f) continue
        matched.push(t)
        const idf = Math.log(1 + (N - this.df.get(t) + 0.5) / (this.df.get(t) + 0.5))
        s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * this.len[i]) / this.avgLen)))
      }
      return { i, score: s, coverage: q.length ? matched.length / q.length : 0 }
    })
  }

  // Returns the top k chunks with their scores and the signals the answer step
  // uses to decide whether the documents cover the question at all.
  async search(query, { k = 8, perDoc = 4 } = {}) {
    await this.build()
    if (!this.chunks.length) return { hits: [], signals: { bestCoverage: 0, bestSimilarity: null } }
    const kw = this.bm25(query)
    const kwRank = [...kw].sort((a, b) => b.score - a.score)
    const fused = new Map()
    kwRank.forEach((r, rank) => { if (r.score > 0) fused.set(r.i, 1 / (RRF_K + rank + 1)) })

    let sims = null
    if (this.embedder) {
      const [qv] = await this.embedder.embedMany([query], 'query')
      sims = this.vectors.map((v) => dot(v, qv))
      const semRank = sims.map((s, i) => ({ i, s })).sort((a, b) => b.s - a.s)
      semRank.forEach((r, rank) => fused.set(r.i, (fused.get(r.i) || 0) + 1 / (RRF_K + rank + 1)))
    }

    const ranked = [...fused.entries()]
      .map(([i, score]) => {
        const chunk = this.chunks[i]
        const doc = this.library.get(chunk.docId)
        // Old versions stay searchable but rank a little lower than current ones.
        const status = doc.status
        return { chunk, doc, score: status === 'superseded' ? score * 0.85 : score, keyword: kw[i].score, coverage: kw[i].coverage, similarity: sims ? sims[i] : null }
      })
      .sort((a, b) => b.score - a.score)
    // At most `perDoc` passages from one document, so a second document that
    // says something different about the same thing still reaches the model.
    const picked = []
    const perDocCount = new Map()
    for (const h of ranked) {
      const n = perDocCount.get(h.doc.id) || 0
      if (n >= perDoc) continue
      perDocCount.set(h.doc.id, n + 1)
      picked.push(h)
      if (picked.length === k) break
    }

    return {
      hits: picked,
      signals: {
        bestCoverage: Math.max(0, ...kw.map((r) => r.coverage)),
        bestSimilarity: sims ? Math.max(...sims) : null,
      },
    }
  }
}

function dot(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}
