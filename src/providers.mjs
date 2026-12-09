// Language model and embedding providers. Pick one with LLM_PROVIDER in .env:
//
//   ollama   a model running on this computer (default; free, nothing leaves the machine)
//   gemini   Google Gemini API (GEMINI_API_KEY)
//   openai   any OpenAI-compatible API, e.g. Groq or OpenAI (OPENAI_BASE_URL, OPENAI_API_KEY)
//
// Embeddings use EMBED_PROVIDER (ollama, gemini or none). With none, search is
// keyword only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { hash } from './text.mjs'

const env = (k, d) => process.env[k] || d

export function makeChat() {
  const p = env('LLM_PROVIDER', 'ollama')
  if (p === 'ollama') return ollamaChat(env('OLLAMA_URL', 'http://127.0.0.1:11434'), env('OLLAMA_MODEL', 'qwen2.5:7b'))
  if (p === 'gemini') return geminiChat(need('GEMINI_API_KEY'), env('GEMINI_MODEL', 'gemini-2.5-flash'))
  if (p === 'openai') return openaiChat(env('OPENAI_BASE_URL', 'https://api.openai.com/v1'), need('OPENAI_API_KEY'), need('OPENAI_MODEL'))
  throw new Error(`Unknown LLM_PROVIDER ${p}`)
}

export function makeEmbedder(cacheDir) {
  const p = env('EMBED_PROVIDER', 'ollama')
  if (p === 'none') return null
  let base
  if (p === 'ollama') base = ollamaEmbed(env('OLLAMA_URL', 'http://127.0.0.1:11434'), env('OLLAMA_EMBED_MODEL', 'nomic-embed-text'))
  else if (p === 'gemini') base = geminiEmbed(need('GEMINI_API_KEY'), env('GEMINI_EMBED_MODEL', 'gemini-embedding-001'))
  else throw new Error(`Unknown EMBED_PROVIDER ${p}`)
  return cached(base, cacheDir)
}

function need(k) {
  const v = process.env[k]
  if (!v) throw new Error(`${k} is not set. Put it in .env (see .env.example).`)
  return v
}

async function post(url, body, headers = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) })
  const text = await res.text()
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}: ${text.slice(0, 300)}`)
  return JSON.parse(text)
}

// ------------------------------------------------------------------ chat
function ollamaChat(baseUrl, model) {
  return {
    name: `${model} (Ollama, local)`,
    async complete(system, user, { json = false } = {}) {
      const r = await post(`${baseUrl}/api/chat`, {
        model, stream: false, keep_alive: '30m', ...(json ? { format: 'json' } : {}),
        options: { temperature: 0, num_ctx: Number(process.env.OLLAMA_NUM_CTX || 8192), seed: 7 },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      })
      return r.message.content
    },
  }
}

function geminiChat(key, model) {
  return {
    name: `${model} (Gemini API)`,
    async complete(system, user, { json = false } = {}) {
      const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }, { 'x-goog-api-key': key })
      return (r.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')
    },
  }
}

function openaiChat(baseUrl, key, model) {
  return {
    name: `${model} (${new URL(baseUrl).host})`,
    async complete(system, user, { json = false } = {}) {
      const r = await post(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        model, temperature: 0, ...(json ? { response_format: { type: 'json_object' } } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }, { authorization: `Bearer ${key}` })
      return r.choices[0].message.content
    },
  }
}

// ------------------------------------------------------------------ embeddings
function ollamaEmbed(baseUrl, model) {
  const prefix = model.includes('nomic') ? { document: 'search_document: ', query: 'search_query: ' } : { document: '', query: '' }
  return {
    name: `${model} (Ollama)`,
    async embed(texts, kind) {
      const r = await post(`${baseUrl}/api/embed`, { model, input: texts.map((t) => prefix[kind] + t), keep_alive: '30m' })
      return r.embeddings
    },
  }
}

function geminiEmbed(key, model) {
  return {
    name: `${model} (Gemini API)`,
    async embed(texts, kind) {
      const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`, {
        requests: texts.map((t) => ({ model: `models/${model}`, content: { parts: [{ text: t }] }, taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT', outputDimensionality: 768 })),
      }, { 'x-goog-api-key': key })
      return r.embeddings.map((e) => e.values)
    },
  }
}

// Document vectors are cached on disk, so a restart or a new upload only
// embeds the chunks it has not seen before.
function cached(base, cacheDir) {
  const file = cacheDir ? path.join(cacheDir, 'embeddings.json') : null
  let store = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  return {
    name: base.name,
    async embedMany(texts, kind) {
      const keys = texts.map((t) => `${base.name}|${kind}|${hash(t)}`)
      const missing = [...new Set(keys.filter((k) => !store[k]))]
      if (missing.length) {
        const byKey = new Map(keys.map((k, i) => [k, texts[i]]))
        for (let i = 0; i < missing.length; i += 32) {
          const batch = missing.slice(i, i + 32)
          const vecs = await base.embed(batch.map((k) => byKey.get(k)), kind)
          batch.forEach((k, j) => { store[k] = normalize(vecs[j]) })
        }
        if (file && kind === 'document') {
          mkdirSync(cacheDir, { recursive: true })
          writeFileSync(file, JSON.stringify(store))
        }
      }
      return keys.map((k) => store[k])
    },
  }
}

function normalize(v) {
  const n = Math.hypot(...v) || 1
  return v.map((x) => Math.round((x / n) * 1e5) / 1e5)
}
