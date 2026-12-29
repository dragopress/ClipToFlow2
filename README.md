# ClipFlow

ClipFlow is a clean, offline-ready workspace for planning and automating neutral Instagram Reels from **permitted** debate and podcast sources (such as Content Rewards campaigns or podcasts with explicit repost permission).

All data is saved locally in your browser via `localStorage` with full JSON import/export support (`queue.json`, `theme.json`, and n8n workflow JSON).

## 1. How to Open

```bash
npm install
npm run dev
```

Open the app at `http://localhost:3000`. It comes pre-loaded with demo data (`Debate ep. 1`, 3 scheduled Reels for `12:00`, `18:00`, and `21:00` Morocco time, and top topic analytics for `cosmos`).

## 2. How to Add a Source

1. Click **Sources** in the top navigation bar.
2. Click **Add Source**.
3. Enter the video **Title**, **Source URL** (`https://...`), **License / Permission proof**, and **Status** (`new`, `used`, or `review`).
4. Toggle **Repost permission verified**:
   - Checked (`permission: true`) — eligible to be picked by the pipeline when status is `new`.
   - Unchecked (`permission: false`) — flagged red as **BLOCKED - Never use** and strictly skipped.
5. Use **Import queue.json** / **Export queue.json** to back up or sync your queue.

## 3. How to Run the Flow

1. Open **Pipeline** (or click **Run Flow** on the **Dashboard**).
2. Drag any of the 12 workflow nodes to arrange your flow, click any node to edit its parameters, or use the **Zoom**, **Fit**, and **Auto-arrange** controls in the toolbar.
3. Click **Run Flow** to execute step-by-step:
   - Verifies there is at least one permitted `new` source.
   - Runs the live Arabic + English **Neutrality check** against your editable banned words list.
   - If a provocative word is found in the hook or caption, the flow **stops**, marks node **8. Neutrality check** red, logs `"Blocked, provocative words: ..."`, and suggests neutral replacements.
   - If everything passes, all nodes turn green and `theme.json` updates to the highest-commented topic.

## 4. How to Export Workflows & Captions

1. **n8n & Windmill flows**: Open **Pipeline**, edit any node parameters (including Node 5 hooks, Node 8 neutrality rules, and the 12-node topic_finder workflow), then click **Export n8n** (`clipflow-n8n-workflow.json`) or **Export Windmill** (`clipflow-windmill-flow.json` with `make_clip.sh` step and manual approval gate).
2. **SRT, ASS & `job.json`**: Open any clip in **Dashboard** (Preview or Edit) or **New Clip Studio** to download `.srt`, vertical `1080×1920` `.ass` (2.5s top hook + yellow active word), and `.job.json` for `/data/scripts/make_clip.sh`.

## 5. AI Hook & Moment Finder (Optional)

- **Find Moments**: Click **Find Moments** on the Dashboard (or the sparkle button on any permitted source) to upload `.srt`, `.vtt`, or `.txt` transcripts (or paste text) and find balanced 25–40s debate moments via `POST /api/find-moments`.
- **Draft with AI**: In **New Clip Studio**, **Draft with AI** sends the transcript excerpt, topic, language (`EN + AR`, `English`, or `Darija/AR`), and active banned words to `POST /api/draft-hook`.
- Configure `GEMINI_API_KEY` server-side to enable AI routes (no browser API keys are stored). All editing, neutrality checks, campaign CPM/30-min submission tracking, and exports work fully offline.

## Running Unit Tests

```bash
npx --yes tsx --test src/utils/clipflow.test.ts
```
