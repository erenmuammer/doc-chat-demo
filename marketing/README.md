# Marketing files

Everything here was made from the running demo. The gallery images are
captures of the real app answering with the local model; the cover and the
closing card of the video are designed, and their numbers are read from the
latest file in `eval/results/`.

| File | What it is | Size |
|---|---|---|
| `doc-chat-demo.mp4` | 60 second screen recording, no sound, captions under the picture | 1920 x 1080 |
| `gallery/00-cover.png` | Cover, blue with the measured numbers | 1600 x 1200 |
| `gallery/01-answer-with-source.png` | An answer with its PDF page open and the passage highlighted | 1600 x 1200 |
| `gallery/02-old-policy-marked.png` | A question about the replaced 2024 policy, answered from it and marked as old | 1600 x 1200 |
| `gallery/03-not-in-the-documents.png` | A question the documents don't cover, refused | 1600 x 1200 |
| `gallery/04-admin-new-document.png` | The admin page right after a new PDF was added and indexed | 1600 x 1200 |
| `gallery/05-website-widget.png` | The widget answering on a plain web page | 1600 x 1200 |
| `gallery/06-evaluation.png` | The terminal output of `npm run eval` | 1600 x 1200 |

Upwork limits I worked to (Upwork help pages and community answers, December
2026): Project Catalog video MP4, up to 60 seconds and 100 MB; gallery images
JPG or PNG, 4:3, at least 1000 x 750 and at most 4000 px on a side, under
10 MB. Metadata is stripped from every file (ffmpeg `-map_metadata -1`).

## Making them again

```bash
npm start                          # in one terminal, with Ollama running
node marketing/capture.mjs         # gallery/01 to 05
node marketing/frames.mjs          # gallery/00 and 06, from the latest eval run
node marketing/video/record.mjs    # the video, about 10 minutes with the local model
```

The video script records each shot with Chrome's screencast, cuts out the
seconds while the model is working, speeds up some typing, and adds the
captions and the closing card with ffmpeg. `--edit` rebuilds the video from the
clips already recorded.
