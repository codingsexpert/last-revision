"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  fetchBackendHealth,
  listPapers,
  uploadPaper,
  type HealthResponse,
  type PaperRecord,
  type UploadPaperResponse,
} from "@/lib/api";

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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              LR
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                Last Revision
              </h1>
              <p className="text-xs text-slate-500">
                2×2 A4 &amp; A6 Pocket Booklet Revision Generator
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/observability"
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Observability
            </Link>
            {loadingHealth ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" />
                Checking API...
              </span>
            ) : health ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                API Online ({health.version})
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                API Offline
              </span>
            )}
            <button
              onClick={() => checkHealth(true)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
        {health?.supabase && !health.supabase.schema_ready && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
            <strong>Supabase Schema Pending:</strong>{" "}
            {health.supabase.detail || "Run 001_initial_schema.sql in Supabase SQL Editor."}
          </div>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            Upload Question Paper
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Supports PDF, PNG, JPG, and WEBP (max 20 MB). Exact paper numbering
            and sequence will be preserved.
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-5">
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
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
                dragActive
                  ? "border-slate-900 bg-slate-100"
                  : "border-slate-300 bg-slate-50 hover:border-slate-400"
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
                className="cursor-pointer text-sm font-medium text-slate-700"
              >
                {file ? (
                  <span className="text-slate-900">
                    Selected: <strong>{file.name}</strong> (
                    {(file.size / 1024).toFixed(1)} KB)
                  </span>
                ) : (
                  <>
                    Drag &amp; drop your question paper here, or{" "}
                    <span className="underline">browse</span>
                  </>
                )}
              </label>
              <p className="mt-1 text-xs text-slate-400">
                PDF, PNG, JPG, WEBP up to 20 MB
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Paper Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Java Programming End-Sem 2025"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g., Object-Oriented Programming"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Exam Mode
                </label>
                <select
                  value={examMode}
                  onChange={(e) => setExamMode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  <option value="university">University / B.Tech</option>
                  <option value="board">School / Board (CBSE/ICSE)</option>
                  <option value="competitive">Competitive Exam</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Print Layout Mode
                </label>
                <select
                  value={layoutMode}
                  onChange={(e) =>
                    setLayoutMode(e.target.value as "2x2_a4" | "a6_booklet")
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  <option value="2x2_a4">2×2 A4 Sheet (4 Pages/Sheet)</option>
                  <option value="a6_booklet">A6 Pocket Mini Booklet</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Text Density
                </label>
                <select
                  value={density}
                  onChange={(e) =>
                    setDensity(e.target.value as "compact" | "comfort")
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  <option value="compact">Ultra-Compact (Max Paper Save)</option>
                  <option value="comfort">Comfort Read</option>
                </select>
              </div>
            </div>

            {uploadError && (
              <div className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
                {uploadError}
              </div>
            )}

            {uploadResult && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                <div>
                  <strong>Uploaded!</strong> Paper ID:{" "}
                  <span className="font-mono">{uploadResult.paper.id}</span> ·
                  Status: <strong>{uploadResult.status}</strong>
                </div>
                <Link
                  href={`/papers/${uploadResult.paper.id}`}
                  className="rounded-md bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800"
                >
                  Open &amp; Extract Questions →
                </Link>
              </div>
            )}

            <button
              type="submit"
              disabled={uploading || !file}
              className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? "Uploading to Supabase..." : "Upload Question Paper"}
            </button>
          </form>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Uploaded Papers
            </h3>
            <button
              onClick={loadPapers}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Reload
            </button>
          </div>

          {papers.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No papers uploaded yet. Upload your first question paper above!
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {papers.map((p) => {
                const latestRun = p.pipeline_runs?.[0];
                return (
                  <Link
                    key={p.id}
                    href={`/papers/${p.id}`}
                    className="flex items-center justify-between rounded-lg px-2 py-3 text-xs transition hover:bg-slate-50"
                  >
                    <div>
                      <div className="font-medium text-slate-900">
                        {p.title}
                      </div>
                      <div className="mt-0.5 text-slate-500">
                        {p.subject} · {p.source_file_type.toUpperCase()} ·{" "}
                        {p.layout_mode === "2x2_a4"
                          ? "2×2 A4 Sheet"
                          : "A6 Pocket Booklet"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                        {latestRun?.status || "uploaded"}
                      </span>
                      <span className="text-slate-400">→</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">
            System Connectivity &amp; Observability
          </h3>
          {healthError ? (
            <div className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
              Could not reach FastAPI backend: {healthError}.
            </div>
          ) : health ? (
            <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Supabase DB</div>
                <div className="mt-1 font-medium text-slate-900">
                  {health.supabase?.schema_ready
                    ? "Connected & Ready"
                    : health.supabase?.connected
                    ? "Connected (Schema Pending)"
                    : "Disconnected"}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Gemini AI</div>
                <div className="mt-1 font-medium text-slate-900">
                  {health.config_loaded.gemini_configured
                    ? "Configured"
                    : "Missing"}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Environment</div>
                <div className="mt-1 font-medium text-slate-900">
                  {health.environment}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Last Trace ID</div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-700">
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
