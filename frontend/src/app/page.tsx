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
  SlidersHorizontal,
  UploadCloud,
  X,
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
  const [loadingHealth, setLoadingHealth] = useState(true);

  const [papers, setPapers] = useState<PaperRecord[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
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

  useEffect(() => {
    let active = true;
    fetchBackendHealth()
      .then((data) => {
        if (!active) return;
        setHealth(data);
        if (data.supabase?.schema_ready) {
          listPapers()
            .then((items) => {
              if (active) setPapers(items);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (!active) return;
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
      setUploadError("Select a PDF or image first.");
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadResult(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("title", title.trim() || file.name);
      formData.append("subject", subject.trim() || "General");
      formData.append("exam_mode", examMode);
      formData.append("layout_mode", layoutMode);
      formData.append("density", density);

      const res = await uploadPaper(formData);
      setUploadResult(res);
      setFile(null);
      setTitle("");
      setSubject("");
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
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-white shadow-sm">
              <Grid2x2 size={16} strokeWidth={2} />
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-900">
              Last Revision
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/observability"
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
            >
              <Activity size={13} className="text-zinc-500" />
              Telemetry
            </Link>

            {loadingHealth ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-zinc-500">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400" />
                Connecting
              </span>
            ) : health ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Online
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/12 px-2.5 py-1 text-[11px] font-medium text-rose-700">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                Offline
              </span>
            )}
          </div>
        </header>
      </div>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
        {/* Minimal Editorial Hero + Stageshow Product Showcase */}
        <section className="text-center">
          <h2 className="text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl">
            Pocket revision sheets, in one click.
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-zinc-500">
            Exact paper numbering · Marks-weighted answers · 4 pages per A4
          </p>

          <div className="mx-auto mt-6 max-w-3xl">
            <LastRevisionStage />
          </div>
        </section>

        {health?.supabase && !health.supabase.schema_ready && (
          <div className="mx-auto max-w-3xl rounded-xl bg-amber-500/12 px-4 py-3 text-xs text-amber-800 shadow-[0_0_0_1px_rgba(245,158,11,0.25)]">
            <strong>Schema Pending:</strong> Run{" "}
            <code className="font-mono">001_initial_schema.sql</code> in
            Supabase SQL Editor.
          </div>
        )}

        {/* Minimal, Ultra-Clean Upload Studio Window */}
        <section className="studio-window mx-auto max-w-3xl overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-black/[0.06] bg-white/75 px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
              </div>
              <span className="text-xs font-medium text-zinc-700">
                New Revision Sheet
              </span>
            </div>
            <span className="text-[11px] text-zinc-400">PDF · PNG · JPG</span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {/* Minimal Dropzone */}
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
              className={`studio-well relative flex flex-col items-center justify-center rounded-xl border border-dashed py-9 px-4 text-center transition-all ${
                dragActive
                  ? "border-[#0a6de6] bg-[#0a6de6]/[0.05]"
                  : file
                  ? "border-emerald-500/45 bg-emerald-500/[0.05]"
                  : "border-zinc-300/90 hover:border-zinc-400"
              }`}
            >
              <input
                id="paper-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
              />

              {file ? (
                <div className="flex items-center gap-3 rounded-xl bg-white px-4 py-2.5 shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_4px_12px_rgba(0,0,0,0.05)]">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700">
                    <Check size={15} />
                  </div>
                  <div className="text-left">
                    <div className="max-w-[240px] truncate text-xs font-semibold text-zinc-900">
                      {file.name}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {(file.size / 1024).toFixed(0)} KB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleFileSelect(null)}
                    className="ml-1 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                    aria-label="Remove file"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="paper-file"
                  className="flex cursor-pointer flex-col items-center gap-2"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-zinc-700 shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_2px_6px_rgba(0,0,0,0.05)]">
                    <UploadCloud size={18} />
                  </div>
                  <span className="text-xs font-medium text-zinc-700">
                    Drop question paper or{" "}
                    <span className="text-[#0a6de6] underline underline-offset-4">
                      browse
                    </span>
                  </span>
                </label>
              )}
            </div>

            {/* Clean Inline Fields */}
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Paper title"
                className="studio-input rounded-lg px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject (optional)"
                className="studio-input rounded-lg px-3 py-2 text-xs"
              />
            </div>

            {/* Compact Control Dock */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="studio-segmented inline-flex rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("2x2_a4")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      layoutMode === "2x2_a4"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    <Grid2x2 size={12} />
                    2×2 A4
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("a6_booklet")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      layoutMode === "a6_booklet"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    <BookOpen size={12} />
                    A6 Booklet
                  </button>
                </div>

                <div className="studio-segmented inline-flex rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setDensity("compact")}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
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
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      density === "comfort"
                        ? "studio-segment-active"
                        : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    Comfort
                  </button>
                </div>

                <div className="relative inline-flex items-center">
                  <SlidersHorizontal
                    size={11}
                    className="pointer-events-none absolute left-2.5 text-zinc-400"
                  />
                  <select
                    value={examMode}
                    onChange={(e) => setExamMode(e.target.value)}
                    aria-label="Exam mode"
                    className="studio-input rounded-lg py-1 pl-7 pr-2.5 text-[11px] font-medium text-zinc-700"
                  >
                    <option value="university">University</option>
                    <option value="board">Board</option>
                    <option value="competitive">Competitive</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={uploading || !file}
                className="studio-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
              >
                {uploading ? (
                  "Uploading..."
                ) : (
                  <>
                    Continue
                    <ArrowRight size={13} />
                  </>
                )}
              </button>
            </div>

            {uploadError && (
              <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-700">
                {uploadError}
              </div>
            )}

            {uploadResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800">
                <span className="font-medium">Paper ready for extraction</span>
                <Link
                  href={`/papers/${uploadResult.paper.id}`}
                  className="studio-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold"
                >
                  Open Studio
                  <ArrowRight size={12} />
                </Link>
              </div>
            )}
          </form>
        </section>

        {/* Recent Papers — shown cleanly only when papers exist */}
        {papers.length > 0 && (
          <section className="mx-auto max-w-3xl space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-zinc-500">
                Recent Papers
              </span>
              <button
                onClick={loadPapers}
                className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700"
              >
                Refresh
              </button>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {papers.map((p) => {
                const latestRun = p.pipeline_runs?.[0];
                return (
                  <Link
                    key={p.id}
                    href={`/papers/${p.id}`}
                    className="studio-card group flex items-center justify-between rounded-xl px-3.5 py-3 text-xs transition hover:shadow-[0_0_0_1px_rgba(10,109,230,0.35),0_6px_18px_-6px_rgba(10,109,230,0.14)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5 pr-2">
                      <FileText
                        size={14}
                        className="shrink-0 text-zinc-400 group-hover:text-[#0a6de6]"
                      />
                      <span className="truncate font-medium text-zinc-800 group-hover:text-zinc-950">
                        {p.title}
                      </span>
                    </div>
                    <span className="shrink-0 rounded-full bg-black/[0.045] px-2 py-0.5 text-[10px] font-medium text-zinc-600">
                      {latestRun?.status || "uploaded"}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Quiet Minimal Footer */}
        <footer className="mx-auto flex max-w-3xl items-center justify-between border-t border-black/[0.05] pt-4 text-[11px] text-zinc-400">
          <span>Last Revision · Paper-Sync AI</span>
          <span>
            {health?.supabase?.schema_ready ? "Supabase Ready" : "Checking DB"} ·{" "}
            {health?.config_loaded.gemini_configured ? "Gemini Ready" : "AI Off"}
          </span>
        </footer>
      </main>
    </div>
  );
}
