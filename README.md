# Last Revision

AI-powered exam revision platform that extracts question papers (PDF/images) in their **exact original sequence and numbering**, generates **marks-weighted, exam-oriented answers**, and exports compact **2×2 A4 sheets** and **A6 pocket-size mini booklets**.

---

## Key Features
- **Strict Paper-Sync Extraction:** Preserves exact sections (`Section A`, `Part II`), original question numbers (`1. (a)`, `1. (b)`), `OR` choices, and marks tags using `PyMuPDF` + Gemini Vision structured JSON output.
- **Marks-Aware Answer Generation:** Tailors depth, word budget, bold scoring keywords, code blocks, LaTeX math, and diagrams based on allocated marks (`1–3M`, `4–6M`, `7–10M+`), with bounded concurrency and free-tier rate-limit retries.
- **Interactive Review & Live Preview:** Filter out known questions, edit question text/marks, `Shorten` / `Simplify` / `Regenerate` answers, and preview the 2×2 sheet layout live with KaTeX math rendering.
- **2×2 A4 & A6 Pocket Booklet PDF Engine:** 2-pass Playwright Chromium pagination (`break-inside: avoid`, headings glued to answers) supporting:
  - **2×2 A4 Sheet Mode:** 4 mini-pages per A4 sheet (`1–4`, `5–8`...) with dashed cut lines.
  - **A6 Pocket Booklet Mode:** Automatic saddle-stitch booklet imposition for double-sided print + cut + fold.
- **Production Observability & Guardrails:** End-to-end `X-Trace-ID` propagation, `structlog` JSON logs, sliding-window rate limiting, and `/observability` dashboard backed by `pipeline_runs` and `ai_call_logs` in Supabase.

---

## Architecture
- **Frontend:** Next.js 16 (TypeScript, Tailwind CSS, `react-markdown`, KaTeX)
- **Backend:** Python FastAPI, `PyMuPDF`, `google-genai`, Playwright (Chromium), `structlog`
- **Database & Storage:** Supabase (PostgreSQL + RLS + Storage bucket `question-papers`)

---

## Localhost Setup

### 1. Environment Variables
Copy `.env.example` to `.env` at the repository root and fill in your Supabase and Gemini keys:
```bash
cp .env.example .env
```

### 2. Supabase Migration
Run `supabase/migrations/001_initial_schema.sql` in your Supabase **SQL Editor** to create `papers`, `questions`, `pipeline_runs`, `ai_call_logs`, RLS policies, and the `question-papers` storage bucket.

### 3. Start Backend (FastAPI)
```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install --only-binary=pymupdf -r requirements.txt
.venv/bin/playwright install chromium
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 4. Start Frontend (Next.js)
```bash
cd frontend
npm install
ln -sf ../.env .env.local
npm run dev
```

Open **http://localhost:3000** (and **http://localhost:3000/observability** for telemetry).
