"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  fetchObservabilitySummary,
  type ObservabilitySummary,
} from "@/lib/api";

export default function ObservabilityPage() {
  const [data, setData] = useState<ObservabilitySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadSummary = () => {
    setLoading(true);
    setError(null);
    fetchObservabilitySummary()
      .then((res) => setData(res))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load telemetry")
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    let active = true;
    fetchObservabilitySummary()
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load telemetry"
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="liquid-bg min-h-screen text-slate-100">
      <div className="sticky top-0 z-30 px-4 pt-4 sm:px-6">
        <header className="glass-panel mx-auto flex max-w-6xl items-center justify-between rounded-2xl px-5 py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="glass-card rounded-xl px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15 hover:text-white"
            >
              ← Back
            </Link>
            <div>
              <h1 className="text-base font-semibold text-white">
                Observability &amp; AI Telemetry
              </h1>
              <p className="text-[11px] text-slate-300/80">
                Pipeline stage latencies, Gemini token usage, cost &amp; trace IDs
              </p>
            </div>
          </div>
          <button
            onClick={loadSummary}
            className="glass-card rounded-xl px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15 hover:text-white"
          >
            Refresh Metrics
          </button>
        </header>
      </div>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {error && (
          <div className="rounded-2xl border border-rose-400/35 bg-rose-500/15 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="glass-panel rounded-3xl p-8 text-center text-sm text-slate-300">
            Loading telemetry...
          </div>
        ) : data ? (
          <>
            <section className="grid gap-4 sm:grid-cols-4">
              <div className="glass-panel rounded-3xl p-5">
                <div className="text-xs text-slate-400">
                  Pipeline Success Rate
                </div>
                <div className="mt-1.5 text-2xl font-bold text-emerald-300">
                  {data.pipeline_metrics.success_rate_pct}%
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {data.pipeline_metrics.completed_runs} completed /{" "}
                  {data.pipeline_metrics.total_runs} runs
                </div>
              </div>

              <div className="glass-panel rounded-3xl p-5">
                <div className="text-xs text-slate-400">
                  Avg End-to-End Time
                </div>
                <div className="mt-1.5 text-2xl font-bold text-cyan-300">
                  {data.pipeline_metrics.avg_total_ms} ms
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  Extract {data.pipeline_metrics.avg_extract_ms}ms · Gen{" "}
                  {data.pipeline_metrics.avg_generate_ms}ms · PDF{" "}
                  {data.pipeline_metrics.avg_render_ms}ms
                </div>
              </div>

              <div className="glass-panel rounded-3xl p-5">
                <div className="text-xs text-slate-400">
                  Total Gemini Tokens
                </div>
                <div className="mt-1.5 text-2xl font-bold text-white">
                  {data.ai_metrics.total_tokens.toLocaleString()}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  In {data.ai_metrics.total_input_tokens.toLocaleString()} · Out{" "}
                  {data.ai_metrics.total_output_tokens.toLocaleString()}
                </div>
              </div>

              <div className="glass-panel rounded-3xl p-5">
                <div className="text-xs text-slate-400">Est. AI Cost (USD)</div>
                <div className="mt-1.5 text-2xl font-bold text-indigo-300">
                  ${data.ai_metrics.total_estimated_cost_usd.toFixed(4)}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {data.ai_metrics.total_calls} calls ·{" "}
                  {data.ai_metrics.rate_limit_hits} rate-limits ·{" "}
                  {data.ai_metrics.total_retries} retries
                </div>
              </div>
            </section>

            <section className="glass-panel rounded-3xl p-6">
              <h2 className="text-sm font-semibold text-white">
                Recent Pipeline Runs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-slate-400">
                    <tr>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Questions</th>
                      <th className="py-2.5 pr-4">Extract</th>
                      <th className="py-2.5 pr-4">Generate</th>
                      <th className="py-2.5 pr-4">PDF Render</th>
                      <th className="py-2.5 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-slate-200">
                    {data.recent_runs.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-4 font-semibold text-cyan-300">
                          {r.status}
                        </td>
                        <td className="py-2.5 pr-4">
                          {r.questions_extracted ?? "—"}
                        </td>
                        <td className="py-2.5 pr-4">
                          {r.extract_ms != null ? `${r.extract_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4">
                          {r.generate_ms != null ? `${r.generate_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4">
                          {r.render_ms != null ? `${r.render_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-400">
                          {r.trace_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="glass-panel rounded-3xl p-6">
              <h2 className="text-sm font-semibold text-white">
                Recent Gemini AI Call Logs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-slate-400">
                    <tr>
                      <th className="py-2.5 pr-4">Stage</th>
                      <th className="py-2.5 pr-4">Model</th>
                      <th className="py-2.5 pr-4">Tokens</th>
                      <th className="py-2.5 pr-4">Latency</th>
                      <th className="py-2.5 pr-4">HTTP</th>
                      <th className="py-2.5 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-slate-200">
                    {data.recent_ai_calls.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-4 font-semibold text-white">
                          {c.stage}
                        </td>
                        <td className="py-2.5 pr-4 text-cyan-200">
                          {c.model_name}
                        </td>
                        <td className="py-2.5 pr-4">{c.total_tokens}</td>
                        <td className="py-2.5 pr-4">{c.latency_ms}ms</td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={
                              c.http_status === 200
                                ? "text-emerald-300"
                                : "text-amber-300"
                            }
                          >
                            {c.http_status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-400">
                          {c.trace_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
