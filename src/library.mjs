// The document library: original files, their parsed text, chunks, and status.
// Everything lives in one folder (data/library by default) so a client can back
// it up or move it by copying the folder.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseFile, SUPPORTED } from './parse.mjs'
import { chunkDocument } from './chunk.mjs'
import { hash } from './text.mjs'

export class Library {
  constructor(dir, { seedDir } = {}) {
    this.dir = dir
    this.seedDir = seedDir
    this.filesDir = path.join(dir, 'files')
    this.docs = []
    this.version = 0
  }

  get indexFile() { return path.join(this.dir, 'library.json') }

  async open() {
    if (existsSync(this.indexFile)) {
      this.docs = JSON.parse(readFileSync(this.indexFile, 'utf8')).docs
      this.version++
    } else if (this.seedDir) {
      await this.resetToSeed()
    }
    return this
  }

  save() {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(this.indexFile, JSON.stringify({ docs: this.docs }, null, 1))
    this.version++
  }

  list() {
    return this.docs.map((d) => ({
      id: d.id, filename: d.filename, title: d.title, kind: d.kind, status: d.status,
      supersededBy: d.supersededBy || null, supersedes: d.supersedes || null,
      units: d.units.length, pageCount: d.pageCount || null, chunks: d.chunks.length,
      words: d.words, addedAt: d.addedAt, indexMs: d.indexMs,
    }))
  }

  get(id) { return this.docs.find((d) => d.id === id) }

  chunks() {
    const out = []
    for (const d of this.docs) for (const c of d.chunks) out.push(c)
    return out
  }

  chunk(id) {
    const docId = id.slice(0, id.lastIndexOf(':'))
    return this.get(docId)?.chunks.find((c) => c.id === id)
  }

  filePath(doc) { return path.join(this.filesDir, doc.storedAs) }

  // Adds a document. options.replaces: id of a document this one replaces.
  // options.mode: 'supersede' keeps the old one, marked as superseded (it can
  // still answer "what was the old rule"), 'remove' deletes it.
  async add(filename, buffer, { replaces = null, mode = 'supersede', addedAt = new Date().toISOString() } = {}) {
    filename = path.basename(filename).replace(/[^\w.\- ]+/g, '_')
    const ext = path.extname(filename).toLowerCase()
    if (!SUPPORTED.includes(ext)) throw new Error(`Unsupported file type ${ext || '(none)'}. Use PDF, DOCX or Markdown.`)
    const t0 = performance.now()
    const parsed = await parseFile(filename, buffer)
    const words = parsed.units.reduce((n, u) => n + u.lines.reduce((m, l) => m + l.text.split(/\s+/).length, 0), 0)
    if (words < 5) throw new Error('No text found in this file. Scanned PDFs need OCR first.')

    // Same file name again: the new upload is a new version of that document.
    const sameName = this.docs.find((d) => d.filename === filename && d.status === 'current')
    const id = `${filename.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${hash(buffer.toString('base64')).slice(0, 5)}`
    if (this.get(id)) throw new Error('This exact file is already in the library.')

    const doc = {
      id, filename, title: parsed.title, kind: parsed.kind, pageCount: parsed.pageCount || null,
      status: 'current', supersedes: null, supersededBy: null, addedAt, words,
      storedAs: `${id}${ext}`, units: parsed.units.map((u) => ({ ...u, label: u.label.replace(`${parsed.title} > `, '') })),
    }
    doc.chunks = chunkDocument(id, doc)
    doc.indexMs = Math.round(performance.now() - t0)

    mkdirSync(this.filesDir, { recursive: true })
    writeFileSync(this.filePath(doc), buffer)

    const old = replaces ? this.get(replaces) : sameName
    if (old) {
      if (mode === 'remove' || (!replaces && sameName)) this.remove(old.id, { save: false })
      else {
        old.status = 'superseded'
        old.supersededBy = id
        doc.supersedes = old.id
      }
    }
    this.docs.push(doc)
    this.save()
    return doc
  }

  setStatus(id, status, supersededBy = null) {
    const d = this.get(id)
    if (!d) throw new Error('No such document')
    d.status = status
    d.supersededBy = status === 'superseded' ? supersededBy : null
    if (supersededBy) { const n = this.get(supersededBy); if (n) n.supersedes = id }
    this.save()
  }

  remove(id, { save = true } = {}) {
    const d = this.get(id)
    if (!d) throw new Error('No such document')
    rmSync(this.filePath(d), { force: true })
    this.docs = this.docs.filter((x) => x.id !== id)
    for (const x of this.docs) {
      if (x.supersededBy === id) { x.supersededBy = null; x.status = 'current' }
      if (x.supersedes === id) x.supersedes = null
    }
    if (save) this.save()
  }

  // Back to the demo document set in data/seed (manifest.json says which
  // document replaces which).
  async resetToSeed() {
    rmSync(this.filesDir, { recursive: true, force: true })
    rmSync(this.indexFile, { force: true })
    this.docs = []
    const manifest = JSON.parse(readFileSync(path.join(this.seedDir, 'manifest.json'), 'utf8'))
    const ids = {}
    for (const entry of manifest.documents) {
      const buf = readFileSync(path.join(this.seedDir, entry.file))
      const doc = await this.add(entry.file, buf, { addedAt: manifest.addedAt })
      ids[entry.file] = doc.id
    }
    for (const entry of manifest.documents) {
      if (entry.supersededBy) this.setStatus(ids[entry.file], 'superseded', ids[entry.supersededBy])
    }
    this.save()
  }
}
