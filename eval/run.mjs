// Runs the question set against the assistant and scores every answer.
//
//   npm run eval                 all questions, writes eval/results/ and eval/REPORT.md
//   npm run eval -- --only d01   one question (repeatable), prints only
//
// Scoring is done by rules, not by another model, so anyone can check it:
//   answer correct    answerable: not refused, and the answer matches every
//                     required pattern in questions.json. Unanswerable: refused.
//   citation correct  answerable and answered: at least one citation points at
//                     an expected document (and section, where one is given).
//   refused correctly unanswerable questions that were refused.
//   false refusals    answerable questions that were refused.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadEnv, root } from '../src/env.mjs'
import { createApp } from '../src/app.mjs'
import { answer } from '../src/answer.mjs'

loadEnv()
process.env.QUIET = '1'
const args = process.argv.slice(2)
const only = args.flatMap((a, i) => (args[i - 1] === '--only' ? [a] : []))
const { questions } = JSON.parse(readFileSync(path.join(root, 'eval', 'questions.json'), 'utf8'))
const selected = only.length ? questions.filter((q) => only.includes(q.id)) : questions

// --report: rebuild eval/REPORT.md from the latest saved result, without running anything
if (args.includes('--report')) {
  const dir = path.join(root, 'eval', 'results')
  const f = readdirSync(dir).filter((x) => x.endsWith('.json')).sort().pop()
  const saved = JSON.parse(readFileSync(path.join(dir, f), 'utf8'))
  writeFileSync(path.join(root, 'eval', 'REPORT.md'), report(saved.summary, saved.byCategory, saved.results))
  console.log(`Rebuilt eval/REPORT.md from eval/results/${f}`)
  process.exit(0)
}

// A fresh copy of the demo library, so uploads made in the admin page do not change the result.
const app = await createApp({ dataDir: mkdtempSync(path.join(os.tmpdir(), 'docchat-eval-')) })
await app.index.build()

const c = { red: (s) => `\x1b[31m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m` }
console.log(c.bold(`Evaluation: ${selected.length} questions`))
console.log(`Library   ${app.library.docs.length} documents (Fennick Coffee Co., demo business)`)
console.log(`Model     ${app.chat.name}`)
console.log(`Search    keyword${app.index.embedder ? ` + ${app.index.embedder.name}` : ' only'}\n`)

const results = []
const t0 = Date.now()
for (const q of selected) {
  const r = await answer(q.question, { index: app.index, chat: app.chat })
  const answerable = q.category !== 'unanswerable'
  let answerOk, citeOk = null
  const missing = []
  if (!answerable) answerOk = r.refused
  else if (r.refused) answerOk = false
  else {
    for (const group of q.must) if (!group.some((p) => new RegExp(p, 'i').test(r.answer))) missing.push(group.join(' or '))
    answerOk = missing.length === 0
    citeOk = r.citations.some((ct) => q.sources.some((s) => ct.filename === s.file && (!s.section || (ct.section || '').toLowerCase().includes(s.section.toLowerCase()))))
  }
  const row = {
    id: q.id, category: q.category, question: q.question, answerable,
    refused: r.refused, answerCorrect: answerOk, citationCorrect: citeOk, missing,
    answer: r.answer, citations: r.citations.map((x) => `${x.filename}, ${x.location}`), ms: r.ms,
  }
  results.push(row)
  const ok = answerOk && citeOk !== false
  const mark = ok ? c.green('PASS') : c.red('FAIL')
  const what = !answerable ? (r.refused ? 'refused, as it should' : c.red('answered a question the documents do not cover'))
    : r.refused ? c.red('refused, but the answer is in the documents')
    : [answerOk ? 'answer right' : c.red(`answer missing ${missing.join('; ')}`), citeOk ? 'citation right' : c.red('citation wrong')].join(', ')
  console.log(`  ${mark}  ${q.id.padEnd(4)} ${q.category.padEnd(14)} ${q.question.length > 58 ? q.question.slice(0, 57) + '…' : q.question.padEnd(58)}  ${what}`)
  if (only.length) {
    console.log(c.dim(`        ${r.answer.replace(/\n/g, '\n        ')}`))
    for (const ct of row.citations) console.log(c.dim(`        - ${ct}`))
  }
}
const totalS = Math.round((Date.now() - t0) / 1000)

const ans = results.filter((r) => r.answerable)
const una = results.filter((r) => !r.answerable)
const answered = ans.filter((r) => !r.refused)
const n = (arr, f) => arr.filter(f).length
const summary = {
  questions: results.length,
  answerable: ans.length,
  unanswerable: una.length,
  answerCorrect: n(ans, (r) => r.answerCorrect),
  citationCorrect: n(answered, (r) => r.citationCorrect),
  answered: answered.length,
  refusedCorrectly: n(una, (r) => r.refused),
  falseRefusals: n(ans, (r) => r.refused),
  overallCorrect: n(results, (r) => r.answerCorrect && r.citationCorrect !== false),
  medianSeconds: median(results.map((r) => r.ms)) / 1000,
  totalSeconds: totalS,
  model: app.chat.name,
  embeddings: app.index.embedder?.name || null,
  date: new Date().toISOString().slice(0, 10),
}
const byCat = {}
for (const r of results) {
  byCat[r.category] ||= { total: 0, ok: 0 }
  byCat[r.category].total++
  if (r.answerCorrect && r.citationCorrect !== false) byCat[r.category].ok++
}

console.log('')
console.log(`Answers correct      ${summary.answerCorrect} of ${summary.answerable} answerable questions`)
console.log(`Citations correct    ${summary.citationCorrect} of ${summary.answered} answers given`)
console.log(`Refused correctly    ${summary.refusedCorrectly} of ${summary.unanswerable} questions the documents do not cover`)
console.log(`False refusals       ${summary.falseRefusals}`)
console.log(c.bold(`All checks passed    ${summary.overallCorrect} of ${summary.questions} questions`) + c.dim(`   (median ${summary.medianSeconds.toFixed(1)} s per answer, ${totalS} s in total)`))

if (!only.length) {
  const dir = path.join(root, 'eval', 'results')
  mkdirSync(dir, { recursive: true })
  const slug = summary.model.split(' ')[0].replace(/[^a-z0-9.]+/gi, '-')
  writeFileSync(path.join(dir, `${summary.date}-${slug}.json`), JSON.stringify({ summary, byCategory: byCat, results }, null, 2))
  writeFileSync(path.join(root, 'eval', 'REPORT.md'), report(summary, byCat, results))
  console.log(c.dim(`\nSaved eval/REPORT.md and eval/results/${summary.date}-${slug}.json`))
}

function median(xs) { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

function report(s, cats, rows) {
  const fails = rows.filter((r) => !(r.answerCorrect && r.citationCorrect !== false))
  return `# Evaluation report

Run on ${s.date} against the Fennick Coffee Co. demo library (7 documents, all made up).
Answers by ${s.model}. Search by keyword${s.embeddings ? ` and by meaning with ${s.embeddings}` : ' only'}.
Questions and expected answers: \`eval/questions.json\`. Raw output: \`eval/results/\`.
Every answer is scored by fixed rules (required words or numbers, the cited file and section), not by another model.
The rules are strict: "No, you cannot use vinegar" fails because the expected answer also gives the reason (it damages the seals).

I built and tuned the pipeline while running these questions (prompt wording, number of passages, the second-look threshold),
so these numbers are likely better than what the same setup scores on new questions. On a real project, the client's own questions are the test.

## Results

| Check | Result |
|---|---|
| Answer correct (answerable questions) | ${s.answerCorrect} of ${s.answerable} |
| Citation points at the right document and section | ${s.citationCorrect} of ${s.answered} answers given |
| Refused correctly (question not covered by the documents) | ${s.refusedCorrectly} of ${s.unanswerable} |
| Refused although the answer was in the documents | ${s.falseRefusals} |
| All checks passed | ${s.overallCorrect} of ${s.questions} |
| Median time per answer, on this Mac | ${s.medianSeconds.toFixed(1)} s |

## By kind of question

| Kind | What it tests | Passed |
|---|---|---|
${Object.entries(cats).map(([k, v]) => `| ${k} | ${({ direct: 'a fact stated once in one document', table: 'a value that sits in a table', superseded: 'the current policy has replaced an older one that is still in the library', conflict: 'two current documents disagree (warranty in the price list and in the manual)', 'false premise': 'the question assumes something the documents contradict', unanswerable: 'the documents do not contain the answer' })[k] || ''} | ${v.ok} of ${v.total} |`).join('\n')}

## Questions that did not pass

${fails.length ? fails.map((r) => `**${r.id}: ${r.question}**
${r.refused ? (r.answerable ? 'Refused, but the answer is in the documents.' : '') : `Answer: ${r.answer.replace(/\n/g, ' ')}`}
${r.answerable && !r.refused ? `${r.answerCorrect ? '' : `Missing: ${r.missing.join('; ')}. `}${r.citationCorrect ? '' : `Cited: ${r.citations.join(' / ') || 'nothing'}.`}` : !r.answerable && !r.refused ? 'This should have been refused.' : ''}
`).join('\n') : 'None.'}

## All questions

| ID | Kind | Question | Result | Cited |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.category} | ${r.question.replace(/\|/g, '/')} | ${r.answerCorrect && r.citationCorrect !== false ? 'pass' : 'fail'}${r.refused ? ' (refused)' : ''} | ${r.citations.join('; ').replace(/\|/g, '/') || ''} |`).join('\n')}
`
}
