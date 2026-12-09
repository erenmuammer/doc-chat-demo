# Document assistant demo

I built this to show how I set up an assistant that answers questions from a
business's own documents. Every answer shows where it came from, down to the
page or section, and you can click through to the passage. When the documents
don't contain the answer, it says so instead of guessing.

**This is a demo, not client work.** Fennick Coffee Co. is a made-up business. I
wrote its seven documents myself for this demo: an employee handbook (Word), two
versions of the returns policy, a price list, a machine manual and a grinder
guide (PDF), and a delivery FAQ (Markdown). There are some tricky spots in them
on purpose: tables, an old returns policy that a newer one replaced, and a
warranty that the price list and the manual state differently.

## What's in it

- **Chat** (`/`): ask a question, get a short answer with numbered citations. The
  cited PDF page opens next to the answer with the passage highlighted. For Word
  and Markdown files it shows the section.
- **Documents** (`/admin`): add a PDF, Word or Markdown file, or a new version of
  an existing one. It's indexed in a second or two and can be asked about straight
  away. A replaced document is kept and marked as superseded, so the assistant
  answers from the new one but can still say what the old rule was.
- **Website widget** (`/demo-site`): the same assistant on a plain web page,
  added with one script tag.
- **Question log** (on the admin page): recent questions, with the ones the
  documents couldn't answer marked, so it's easy to see what's missing.
- **Evaluation** (`eval/`): 51 written questions with expected answers, run
  automatically and scored by fixed rules. The latest report is `eval/REPORT.md`.

## Running it

You need Node 20 or newer and [Ollama](https://ollama.com) for the local model.
Nothing is sent to an outside service in this setup.

```bash
npm install
npm run setup     # creates .env, checks Ollama, pulls qwen2.5:7b and nomic-embed-text once (about 5 GB)
npm start         # http://127.0.0.1:3000
```

Then open:

- http://127.0.0.1:3000/ for the chat
- http://127.0.0.1:3000/admin to add documents (try `demo-uploads/holiday-hours-2026.pdf`)
- http://127.0.0.1:3000/demo-site for the widget

`npm run reset` puts the library back to the seven demo documents.

### Using a hosted model instead

Set `LLM_PROVIDER` in `.env` to `gemini` (with `GEMINI_API_KEY`) or `openai` for any
OpenAI-compatible API such as OpenAI or Groq (with `OPENAI_BASE_URL`,
`OPENAI_API_KEY`, `OPENAI_MODEL`). `EMBED_PROVIDER` can be `gemini`, `ollama` or
`none`. See `.env.example`. The numbers below were measured with the local model
only; a different model needs its own evaluation run.

### Putting the widget on a website

```html
<script src="https://YOUR-HOST/widget.js" data-title="Questions? Ask us" defer></script>
```

The widget opens the assistant in an iframe, so the website's own styles can't
break it and the site needs no other code.

### Protecting the admin page

Set `ADMIN_TOKEN` in `.env`. The admin page then has to be opened as
`/admin?token=YOUR_TOKEN`, and uploads without the token are refused.

## How it answers

1. **Reading the files.** PDFs are read page by page (`pdfjs-dist`); table cells
   stay apart and running footers are dropped. Word files (`mammoth`) and Markdown
   are split by headings. See `src/parse.mjs`.
2. **Chunks.** Each page or section is cut into passages of up to about 170
   words that never cross a page or section and remember their heading
   (`src/chunk.mjs`).
3. **Search.** Keyword search (BM25) and search by meaning (embeddings) run side
   by side and their rankings are merged. Old versions of a document rank a
   little lower (`src/search.mjs`).
4. **Answer.** The model gets the eight best passages (at most four from one
   document), numbered, each labelled with its document, page and whether it's
   current or superseded. It replies in JSON: first the sentences it relies on,
   copied word for word, then a short answer with source numbers, or "not
   found" (`src/answer.mjs`).
5. **Checks in code, not only in the prompt.**
   - If nothing in the library is related to the question, it refuses without
     calling the model.
   - Every quote is looked up in the passages. A quote that isn't there is
     dropped, and only passages with a quote that was found can be cited.
   - Every number in the answer (prices, days, percentages, times) must appear in
     a cited passage or in the question.
   - An answer that fails a check is never shown. The model gets one retry with
     the reason, then the reply is a refusal.
   The chat shows the checked quote above the cited page.

## Tests

```bash
npm test          # parsing, search, the refusal rules, replacing documents, the HTTP API
npm run eval      # the 51 questions against the real model, writes eval/REPORT.md
```

`npm test` doesn't need a model: it uses small fakes for the model so the rules
can be tested exactly. `npm run eval` needs Ollama running.

## Last evaluation

EVAL_SUMMARY

The full list, including the questions that didn't pass, is in `eval/REPORT.md`.

## Where things are

- `src/`: the server, parsing, chunking, search, answering, model providers.
- `public/`: the chat page, the admin page, the widget and the demo web page.
- `docs-src/`: the Markdown I wrote the demo documents in. `npm run build:docs`
  turns them into the PDF, Word and Markdown files in `data/seed/`.
- `data/seed/`: the seven demo documents and `manifest.json` (which one replaces which).
- `demo-uploads/`: a document to try on the admin page.
- `eval/`: the questions, the runner, the report and the raw results.
- `tests/`: the automated tests.
- `marketing/`: the demo video, gallery images, cover and the scripts that made them.

## What I didn't test

- Scanned PDFs. The demo reads PDFs that contain text; a scanned page needs OCR
  first, and the admin page says so when a file has no text.
- Follow-up questions. Each question is answered on its own, so "and for the
  Pro?" after a question about the E1 won't work.
- Large libraries. The demo library is 7 documents and 112 chunks, and the
  search index lives in memory. That's fine for a few thousand pages; a much
  bigger library would need a proper vector database.
- Other models. The evaluation numbers are for the local model named above. The
  Gemini and OpenAI-compatible providers are written to the providers' API
  documentation but I haven't run the evaluation with them.
- Word files with complex layouts (text boxes, tables inside lists). The handbook
  here is plain headings, paragraphs and lists.
- Load. Nothing here was tested with more than one person asking at a time.
