// Checks what the demo needs and pulls the local models if they are missing.
//
//   npm run setup
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { loadEnv, root } from '../src/env.mjs'

if (!existsSync(path.join(root, '.env'))) {
  copyFileSync(path.join(root, '.env.example'), path.join(root, '.env'))
  console.log('Created .env from .env.example')
}
loadEnv()
const major = Number(process.versions.node.split('.')[0])
if (major < 20) { console.error(`Node 20 or newer is needed, this is ${process.version}`); process.exit(1) }

const needOllama = (process.env.LLM_PROVIDER || 'ollama') === 'ollama' || (process.env.EMBED_PROVIDER || 'ollama') === 'ollama'
if (needOllama) {
  const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
  let tags
  try { tags = await (await fetch(url + '/api/tags')).json() } catch {
    console.error(`Ollama is not answering at ${url}.\nInstall it from https://ollama.com (or "brew install ollama"), start it with "ollama serve", then run this again.`)
    process.exit(1)
  }
  const have = new Set(tags.models.map((m) => m.name.replace(/:latest$/, '')))
  const want = []
  if ((process.env.LLM_PROVIDER || 'ollama') === 'ollama') want.push(process.env.OLLAMA_MODEL || 'qwen2.5:7b')
  if ((process.env.EMBED_PROVIDER || 'ollama') === 'ollama') want.push(process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text')
  for (const m of want) {
    if (have.has(m.replace(/:latest$/, ''))) { console.log(`Model ${m} is there`); continue }
    console.log(`Pulling ${m} (one time download)...`)
    const r = spawnSync('ollama', ['pull', m], { stdio: 'inherit' })
    if (r.status !== 0) process.exit(1)
  }
}
if (!existsSync(path.join(root, 'node_modules'))) execFileSync('npm', ['install'], { stdio: 'inherit', cwd: root })
console.log('Ready. Start the demo with: npm start')
