"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  FileText,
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
    <div className="studio-bg min-h-screen text-zinc-900">
      {/* Floating Frosted Navigation Bar */}
      <div className="sticky top-0 z-30 px-4 pt-3.5 sm:px-6">
        <header className="studio-nav mx-auto flex max-w-5xl items-center justify-between rounded-2xl px-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm">
              <Grid2x2 size={18} strokeWidth={2} />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-900">
                Last Revision
              </h1>
              <p className="text-[11px] text-zinc-500">
                2×2 A4 &amp; A6 Pocket Booklet Studio
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/observability"
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
            >
              <Activity size={13} className="text-zinc-500" />
              Observability
            </Link>

            {loadingHealth ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-zinc-600">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400" />
                Connecting...
              </span>
            ) : health ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                API Online ({health.version})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/12 px-2.5 py-1 text-[11px] font-medium text-rose-700">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                API Offline
              </span>
            )}

            <button
              onClick={() => checkHealth(true)}
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
            >
              <RefreshCw size={12} className="text-zinc-500" />
              Refresh
            </button>
          </div>
        </header>
      </div>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
        {/* Editorial Hero + Stageshow Interactive Glass Demo */}
        <section className="text-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/80 px-3 py-1 text-[11px] font-medium text-zinc-600 shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0a6de6]" />
            Paper-Sync Numbering · Marks-Weighted Answers · Pocket Print
          </div>
          <h2 className="mt-3.5 text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl">
            Turn Question Papers into Pocket Revision Sheets
          </h2>
          <p className="mx-auto mt-2.5 max-w-2xl text-sm text-zinc-600">
            Upload any PDF or photo of your exam paper. We preserve the exact
            question numbering, generate marks-aware exam answers, and pack 4
            pages onto every A4 sheet or foldable A6 mini booklet.
          </p>

          <div className="mx-auto mt-7 max-w-3xl">
            <LastRevisionStage />
          </div>
        </section>

        {health?.supabase && !health.supabase.schema_ready && (
          <div className="rounded-xl bg-amber-500/12 p-4 text-xs text-amber-800 shadow-[0_0_0_1px_rgba(245,158,11,0.25)]">
            <strong>Supabase Schema Pending:</strong>{" "}
            {health.supabase.detail ||
              "Run 001_initial_schema.sql in Supabase SQL Editor."}
          </div>
        )}

        {/* Stageshow-Styled Upload Studio Window */}
        <section className="studio-window overflow-hidden rounded-2xl">
          {/* Desktop Window Titlebar */}
          <div className="flex items-center justify-between border-b border-black/[0.06] bg-white/70 px-5 py-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
              </div>
              <span className="text-xs font-semibold text-zinc-800">
                Upload Question Paper
              </span>
            </div>
            <span className="rounded-full bg-black/[0.045] px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">
              Exact Sequence Preserved
            </span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5 p-6 sm:p-7">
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
              className={`studio-well flex flex-col items-center justify-center rounded-xl border border-dashed p-8 text-center transition-all ${
                dragActive
                  ? "border-[#0a6de6] bg-[#0a6de6]/[0.06]"
                  : file
                  ? "border-emerald-500/50 bg-emerald-500/[0.06]"
                  : "border-zinc-300 hover:border-zinc-400"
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
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-xl bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_2px_6px_rgba(0,0,0,0.05)] ${
                    file ? "text-emerald-600" : "text-zinc-700"
                  }`}
                >
                  {file ? <Check size={20} /> : <UploadCloud size={20} />}
                </div>
                {file ? (
                  <div className="text-sm text-emerald-800">
                    Selected: <strong>{file.name}</strong>{" "}
                    <span className="text-xs text-emerald-600">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                ) : (
                  <div className="text-sm font-medium text-zinc-800">
                    Drag &amp; drop your question paper here, or{" "}
                    <span className="text-[#0a6de6] underline underline-offset-4">
                      browse files
                    </span>
                  </div>
                )}
                <span className="text-xs text-zinc-500">
                  PDF, PNG, JPG, WEBP up to 20 MB
                </span>
              </label>
            </div>

            {/* Metadata Fields */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-700">
                  Paper Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Java Programming End-Sem 2025"
                  className="studio-input mt-1.5 w-full rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g., Java OOP"
                  className="studio-input mt-1.5 w-full rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            {/* Tactile Segmented Controls */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Exam Mode
                </label>
                <select
                  value={examMode}
                  onChange={(e) => setExamMode(e.target.value)}
                  className="studio-input mt-1.5 w-full rounded-lg px-3 py-2 text-sm"
                >
                  <option value="university">University / B.Tech</option>
                  <option value="board">School / Board (CBSE/ICSE)</option>
                  <option value="competitive">Competitive Exam</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Print Layout Mode
                </label>
                <div className="studio-segmented mt-1.5 grid grid-cols-2 gap-1 rounded-lg p-1">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("2x2_a4")}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      layoutMode === "2x2_a4"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    <Grid2x2 size={13} />
                    2×2 A4
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("a6_booklet")}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      layoutMode === "a6_booklet"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    <BookOpen size={13} />
                    A6 Booklet
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Text Density
                </label>
                <div className="studio-segmented mt-1.5 grid grid-cols-2 gap-1 rounded-lg p-1">
                  <button
                    type="button"
                    onClick={() => setDensity("compact")}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      density === "compact"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    Compact
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity("comfort")}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      density === "comfort"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    Comfort
                  </button>
                </div>
              </div>
            </div>

            {uploadError && (
              <div className="rounded-lg bg-rose-500/10 p-3 text-xs text-rose-700 shadow-[0_0_0_1px_rgba(239,68,68,0.2)]">
                {uploadError}
              </div>
            )}

            {uploadResult && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-500/10 p-3.5 text-xs text-emerald-800 shadow-[0_0_0_1px_rgba(34,197,94,0.22)]">
                <div>
                  <strong>Uploaded!</strong> Paper ID:{" "}
                  <span className="font-mono">{uploadResult.paper.id}</span> ·
                  Status: <strong>{uploadResult.status}</strong>
                </div>
                <Link
                  href={`/papers/${uploadResult.paper.id}`}
                  className="studio-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                >
                  Open &amp; Extract Questions
                  <ArrowRight size={13} />
                </Link>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-black/[0.05] pt-4">
              <span className="text-[11px] text-zinc-400">
                {layoutMode === "2x2_a4"
                  ? "4 mini-pages per A4 sheet with cut guides"
                  : "Imposed A6 pocket booklet for fold & carry"}
              </span>
              <button
                type="submit"
                disabled={uploading || !file}
                className="studio-btn-accent inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                {uploading ? (
                  "Uploading to Supabase..."
                ) : (
                  <>
                    Upload Question Paper
                    <ArrowRight size={14} />
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Recent Uploaded Papers */}
        <section className="studio-window rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900">
              Recent Uploaded Papers
            </h3>
            <button
              onClick={loadPapers}
              className="studio-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
            >
              Reload
            </button>
          </div>

          {papers.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">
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
                    className="studio-card group flex items-center justify-between rounded-xl p-3.5 text-xs transition hover:shadow-[0_0_0_1px_rgba(10,109,230,0.35),0_6px_18px_-6px_rgba(10,109,230,0.16)]"
                  >
                    <div className="flex min-w-0 items-center gap-3 pr-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600">
                        <FileText size={15} />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-zinc-900 group-hover:text-[#0a6de6]">
                          {p.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">
                          {p.subject} · {p.source_file_type.toUpperCase()} ·{" "}
                          {p.layout_mode === "2x2_a4"
                            ? "2×2 A4 Sheet"
                            : "A6 Pocket Booklet"}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
                        {latestRun?.status || "uploaded"}
                      </span>
                      <ArrowRight
                        size={13}
                        className="text-zinc-400 transition group-hover:translate-x-0.5 group-hover:text-[#0a6de6]"
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* System Connectivity Strip */}
        <section className="studio-window rounded-2xl p-5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            System Connectivity &amp; Observability
          </h3>
          {healthError ? (
            <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-700">
              Could not reach FastAPI backend: {healthError}.
            </div>
          ) : health ? (
            <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
              <div className="studio-well rounded-xl p-3">
                <div className="text-zinc-500">Supabase DB</div>
                <div className="mt-1 font-semibold text-emerald-700">
                  {health.supabase?.schema_ready
                    ? "Connected & Ready"
                    : health.supabase?.connected
                    ? "Connected (Schema Pending)"
                    : "Disconnected"}
                </div>
              </div>
              <div className="studio-well rounded-xl p-3">
                <div className="text-zinc-500">Gemini AI</div>
                <div className="mt-1 font-semibold text-[#0a6de6]">
                  {health.config_loaded.gemini_configured
                    ? "Configured"
                    : "Missing"}
                </div>
              </div>
              <div className="studio-well rounded-xl p-3">
                <div className="text-zinc-500">Environment</div>
                <div className="mt-1 font-semibold text-zinc-900">
                  {health.environment}
                </div>
              </div>
              <div className="studio-well rounded-xl p-3">
                <div className="text-zinc-500">Last Trace ID</div>
                <div className="mt-1 truncate font-mono text-[11px] text-zinc-600">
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
