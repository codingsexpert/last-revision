"use client";

import { useEffect, useState } from "react";
import { fetchBackendHealth, type HealthResponse } from "@/lib/api";

export default function Home() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const checkHealth = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBackendHealth();
      setHealth(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backend unreachable");
      setHealth(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkHealth();
  }, []);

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
            {loading ? (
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
              onClick={checkHealth}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10">
        <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Turn any Question Paper into Compact Revision Notes
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">
            Upload a PDF or image of your question paper. Last Revision preserves
            the exact section &amp; question numbering, generates marks-weighted
            exam answers, and exports crisp 2×2 A4 sheets or A6 pocket booklets.
          </p>

          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Step 1 · Paper-Sync
              </div>
              <p className="mt-1 text-sm font-medium text-slate-800">
                Exact Sequence &amp; Numbering
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Preserves 1.(a), 1.(b), OR choices, and marks tags.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Step 2 · Marks-Aware AI
              </div>
              <p className="mt-1 text-sm font-medium text-slate-800">
                Structured Exam Answers
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Bold keywords, code blocks, math formulas &amp; diagrams.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Step 3 · Compact Export
              </div>
              <p className="mt-1 text-sm font-medium text-slate-800">
                2×2 A4 &amp; A6 Booklet PDF
              </p>
              <p className="mt-1 text-xs text-slate-500">
                4 logical pages per A4 sheet with cut/fold imposition.
              </p>
            </div>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">
            System Connectivity &amp; Observability
          </h3>
          {error ? (
            <div className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
              Could not reach FastAPI backend: {error}. Make sure uvicorn is
              running on port 8000.
            </div>
          ) : health ? (
            <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Service</div>
                <div className="mt-1 font-medium text-slate-900">
                  {health.service}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-slate-500">Supabase</div>
                <div className="mt-1 font-medium text-slate-900">
                  {health.config_loaded.supabase_configured
                    ? "Configured"
                    : "Missing"}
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
