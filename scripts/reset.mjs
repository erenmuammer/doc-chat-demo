// Puts the library back to the demo document set (removes uploads).
import path from 'node:path'
import { loadEnv, root } from '../src/env.mjs'
import { Library } from '../src/library.mjs'

loadEnv()
const lib = new Library(path.join(root, 'data', 'library'), { seedDir: path.join(root, 'data', 'seed') })
await lib.resetToSeed()
console.log(`Library reset: ${lib.docs.length} documents, ${lib.chunks().length} chunks.`)
