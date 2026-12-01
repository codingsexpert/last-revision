"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Grid2x2,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import {
  fetchBackendHealth,
  listPapers,
  uploadPaper,
  type HealthResponse,
  type PaperRecord,
  type UploadPaperResponse,
} from "@/lib/api";
import { LastRevisionStage } from "@/components/LastRevisionStage";

export default function Home() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);

  const [papers, setPapers] = useState<PaperRecord[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("Computer Science");
  const [examMode, setExamMode] = useState("university");
  const [layoutMode, setLayoutMode] = useState<"2x2_a4" | "a6_booklet">("2x2_a4");
  const [density, setDensity] = useState<"compact" | "comfort">("compact");

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<UploadPaperResponse | null>(null);

  const loadPapers = useCallback(async () => {
    try {
      const items = await listPapers();
      setPapers(items);
    } catch {
      // Ignore if schema is not ready yet
    }
  }, []);

  const checkHealth = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setLoadingHealth(true);
    }
    setHealthError(null);
    try {
      const data = await fetchBackendHealth();
      setHealth(data);
      if (data.supabase?.schema_ready) {
        const items = await listPapers().catch(() => []);
        setPapers(items);
      }
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : "Backend unreachable");
      setHealth(null);
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchBackendHealth()
      .then((data) => {
        if (!active) return;
        setHealth(data);
        setHealthError(null);
        if (data.supabase?.schema_ready) {
          listPapers()
            .then((items) => {
              if (active) setPapers(items);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (!active) return;
        setHealthError(err instanceof Error ? err.message : "Backend unreachable");
        setHealth(null);
      })
      .finally(() => {
        if (active) setLoadingHealth(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFileSelect = (selected: File | null) => {
    setUploadError(null);
    setUploadResult(null);
    setFile(selected);
    if (selected && !title.trim()) {
      setTitle(selected.name.replace(/\.[^/.]+$/, ""));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setUploadError("Please select a PDF or image file first.");
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadResult(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("title", title.trim() || file.name);
      formData.append("subject", subject);
      formData.append("exam_mode", examMode);
      formData.append("layout_mode", layoutMode);
      formData.append("density", density);

      const res = await uploadPaper(formData);
      setUploadResult(res);
      setFile(null);
      setTitle("");
      await loadPapers();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="liquid-bg relative min-h-screen text-slate-100">
      {/* Floating Liquid Glass Navbar */}
      <div className="sticky top-0 z-30 px-4 pt-4 sm:px-6">
        <header className="glass-panel mx-auto flex max-w-5xl items-center justify-between rounded-2xl px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/35 bg-gradient-to-br from-cyan-400/25 to-indigo-500/25 text-cyan-300 shadow-lg shadow-cyan-500/15">
              <Grid2x2 size={20} strokeWidth={2} />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white">
                Last Revision
              </h1>
              <p className="text-[11px] text-slate-300/80">
                2×2 A4 &amp; A6 Pocket Booklet AI Studio
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/observability"
              className="glass-card inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15 hover:text-white"
            >
              <Activity size={13} />
              Observability
            </Link>

            {loadingHealth ? (
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-slate-200">
                <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
                Connecting...
              </span>
            ) : health ? (
              <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-200">
                <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                API Online ({health.version})
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-500/15 px-3 py-1 text-xs font-medium text-rose-200">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                API Offline
              </span>
            )}

            <button
              onClick={() => checkHealth(true)}
              className="glass-card inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              <RefreshCw size={12} />
              Refresh
            </button>
          </div>
        </header>
      </div>

      <main className="mx-auto max-w-5xl space-y-7 px-4 py-8 sm:px-6">
        {/* Hero Intro */}
        <section className="text-center">
          <div className="glass-card inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[11px] font-medium text-cyan-200">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
            Paper-Sync Numbering · Marks-Weighted Answers · Pocket Print
          </div>
          <h2 className="mt-4 bg-gradient-to-r from-white via-slate-100 to-cyan-200 bg-clip-text text-3xl font-bold tracking-tight text-transparent sm:text-4xl">
            Turn Question Papers into Pocket Revision Sheets
          </h2>
          <p className="mx-auto mt-2.5 max-w-2xl text-sm text-slate-300/85">
            Upload any PDF or photo of your exam paper. We preserve the exact
            question numbering, write crisp marks-aware answers, and pack 4 pages
            onto every A4 sheet or foldable A6 mini booklet.
          </p>

          <div className="mx-auto mt-7 max-w-3xl">
            <LastRevisionStage />
          </div>
        </section>

        {health?.supabase && !health.supabase.schema_ready && (
          <div className="glass-panel rounded-2xl border-amber-400/35 bg-amber-500/10 p-4 text-xs text-amber-200">
            <strong>Supabase Schema Pending:</strong>{" "}
            {health.supabase.detail ||
              "Run 001_initial_schema.sql in Supabase SQL Editor."}
          </div>
        )}

        {/* Main Glass Upload Studio */}
        <section className="glass-panel rounded-3xl p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-semibold text-white">
                Upload Question Paper
              </h3>
              <p className="mt-0.5 text-xs text-slate-300/80">
                PDF, PNG, JPG, or WEBP up to 20 MB
              </p>
            </div>
            <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-slate-300">
              Exact Sequence Preserved
            </span>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0] || null;
                handleFileSelect(dropped);
              }}
              className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
                dragActive
                  ? "border-cyan-400 bg-cyan-500/15 shadow-[0_0_40px_-10px_rgba(34,211,238,0.45)]"
                  : file
                  ? "border-emerald-400/50 bg-emerald-500/10"
                  : "border-white/20 bg-white/[0.03] hover:border-cyan-300/50 hover:bg-white/[0.06]"
              }`}
            >
              <input
                id="paper-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
              />
              <label
                htmlFor="paper-file"
                className="flex cursor-pointer flex-col items-center gap-2"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/20 bg-white/10 text-cyan-300 shadow-inner">
                  {file ? <Check size={22} /> : <UploadCloud size={22} />}
                </div>
                {file ? (
                  <div className="text-sm text-emerald-200">
                    Selected: <strong className="text-white">{file.name}</strong>{" "}
                    <span className="text-xs text-emerald-300/80">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                ) : (
                  <div className="text-sm font-medium text-slate-200">
                    Drag &amp; drop your question paper here, or{" "}
                    <span className="text-cyan-300 underline underline-offset-4">
                      browse files
                    </span>
                  </div>
                )}
                <span className="text-xs text-slate-400">
                  Supports multi-page PDFs &amp; clear mobile photos
                </span>
              </label>
            </div>

            {/* Metadata Fields */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300">
                  Paper Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Java Programming End-Sem 2025"
                  className="glass-input mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g., Java OOP"
                  className="glass-input mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            {/* Visual Layout & Mode Controls */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Exam Mode
                </label>
                <select
                  value={examMode}
                  onChange={(e) => setExamMode(e.target.value)}
                  className="glass-input mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="university">University / B.Tech</option>
                  <option value="board">School / Board (CBSE/ICSE)</option>
                  <option value="competitive">Competitive Exam</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Print Layout Mode
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("2x2_a4")}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                      layoutMode === "2x2_a4"
                        ? "border-cyan-400/70 bg-cyan-500/20 text-white shadow-[0_0_20px_-6px_rgba(34,211,238,0.5)]"
                        : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <Grid2x2 size={13} />
                      2×2 A4
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-75">4 pages/sheet</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("a6_booklet")}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                      layoutMode === "a6_booklet"
                        ? "border-indigo-400/70 bg-indigo-500/20 text-white shadow-[0_0_20px_-6px_rgba(129,140,248,0.5)]"
                        : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <BookOpen size={13} />
                      A6 Booklet
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-75">Fold &amp; carry</div>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Text Density
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDensity("compact")}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                      density === "compact"
                        ? "border-cyan-400/70 bg-cyan-500/20 text-white"
                        : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    <div className="font-semibold">Compact</div>
                    <div className="text-[10px] opacity-75">Max paper save</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity("comfort")}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                      density === "comfort"
                        ? "border-cyan-400/70 bg-cyan-500/20 text-white"
                        : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    <div className="font-semibold">Comfort</div>
                    <div className="text-[10px] opacity-75">Larger font</div>
                  </button>
                </div>
              </div>
            </div>

            {uploadError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5 text-xs text-rose-200">
                {uploadError}
              </div>
            )}

            {uploadResult && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-400/35 bg-emerald-500/15 p-4 text-xs text-emerald-100">
                <div>
                  <strong>Uploaded!</strong> Paper ID:{" "}
                  <span className="font-mono text-emerald-200">
                    {uploadResult.paper.id}
                  </span>{" "}
                  · Status: <strong>{uploadResult.status}</strong>
                </div>
                <Link
                  href={`/papers/${uploadResult.paper.id}`}
                  className="rounded-xl bg-emerald-400 px-4 py-2 font-semibold text-slate-950 transition hover:bg-emerald-300"
                >
                  Open &amp; Extract Questions →
                </Link>
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="submit"
                disabled={uploading || !file}
                className="btn-liquid inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {uploading ? (
                  "Uploading to Supabase..."
                ) : (
                  <>
                    Upload Question Paper
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Recent Uploaded Papers */}
        <section className="glass-panel rounded-3xl p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              Recent Uploaded Papers
            </h3>
            <button
              onClick={loadPapers}
              className="glass-card rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white"
            >
              Reload
            </button>
          </div>

          {papers.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">
              No papers uploaded yet. Upload your first question paper above!
            </p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {papers.map((p) => {
                const latestRun = p.pipeline_runs?.[0];
                return (
                  <Link
                    key={p.id}
                    href={`/papers/${p.id}`}
                    className="glass-card group flex items-center justify-between rounded-2xl p-4 text-xs transition hover:border-cyan-400/40 hover:bg-white/10"
                  >
                    <div className="min-w-0 pr-3">
                      <div className="truncate font-semibold text-white group-hover:text-cyan-200">
                        {p.title}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {p.subject} · {p.source_file_type.toUpperCase()} ·{" "}
                        {p.layout_mode === "2x2_a4"
                          ? "2×2 A4 Sheet"
                          : "A6 Pocket Booklet"}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-200">
                        {latestRun?.status || "uploaded"}
                      </span>
                      <span className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-cyan-300">
                        →
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* System Connectivity Strip */}
        <section className="glass-panel rounded-3xl p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            System Connectivity &amp; Observability
          </h3>
          {healthError ? (
            <div className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/15 p-3 text-xs text-rose-200">
              Could not reach FastAPI backend: {healthError}.
            </div>
          ) : health ? (
            <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
              <div className="glass-card rounded-xl p-3">
                <div className="text-slate-400">Supabase DB</div>
                <div className="mt-1 font-semibold text-emerald-300">
                  {health.supabase?.schema_ready
                    ? "Connected & Ready"
                    : health.supabase?.connected
                    ? "Connected (Schema Pending)"
                    : "Disconnected"}
                </div>
              </div>
              <div className="glass-card rounded-xl p-3">
                <div className="text-slate-400">Gemini AI</div>
                <div className="mt-1 font-semibold text-cyan-300">
                  {health.config_loaded.gemini_configured
                    ? "Configured"
                    : "Missing"}
                </div>
              </div>
              <div className="glass-card rounded-xl p-3">
                <div className="text-slate-400">Environment</div>
                <div className="mt-1 font-semibold text-white">
                  {health.environment}
                </div>
              </div>
              <div className="glass-card rounded-xl p-3">
                <div className="text-slate-400">Last Trace ID</div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-300">
                  {health.trace_id || "—"}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
