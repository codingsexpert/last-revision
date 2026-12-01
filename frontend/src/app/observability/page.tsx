"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";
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
    <div className="studio-bg min-h-screen text-zinc-900">
      <div className="sticky top-0 z-30 px-4 pt-3.5 sm:px-6">
        <header className="studio-nav mx-auto flex max-w-6xl items-center justify-between rounded-2xl px-4 py-2.5">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
            >
              <ArrowLeft size={13} />
              Back
            </Link>
            <div>
              <h1 className="text-sm font-semibold text-zinc-900 sm:text-base">
                Observability &amp; AI Telemetry
              </h1>
              <p className="text-[11px] text-zinc-500">
                Pipeline stage latencies, Gemini token usage, cost &amp; trace IDs
              </p>
            </div>
          </div>
          <button
            onClick={loadSummary}
            className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <RefreshCw size={12} />
            Refresh Metrics
          </button>
        </header>
      </div>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {error && (
          <div className="rounded-xl bg-rose-500/10 p-4 text-xs text-rose-700 shadow-[0_0_0_1px_rgba(239,68,68,0.2)]">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="studio-window rounded-2xl p-8 text-center text-sm text-zinc-500">
            Loading telemetry...
          </div>
        ) : data ? (
          <>
            <section className="grid gap-4 sm:grid-cols-4">
              <div className="studio-window rounded-2xl p-5">
                <div className="text-xs text-zinc-500">
                  Pipeline Success Rate
                </div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-700">
                  {data.pipeline_metrics.success_rate_pct}%
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  {data.pipeline_metrics.completed_runs} completed /{" "}
                  {data.pipeline_metrics.total_runs} runs
                </div>
              </div>

              <div className="studio-window rounded-2xl p-5">
                <div className="text-xs text-zinc-500">Avg End-to-End Time</div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#0a6de6]">
                  {data.pipeline_metrics.avg_total_ms} ms
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  Extract {data.pipeline_metrics.avg_extract_ms}ms · Gen{" "}
                  {data.pipeline_metrics.avg_generate_ms}ms · PDF{" "}
                  {data.pipeline_metrics.avg_render_ms}ms
                </div>
              </div>

              <div className="studio-window rounded-2xl p-5">
                <div className="text-xs text-zinc-500">Total Gemini Tokens</div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-zinc-900">
                  {data.ai_metrics.total_tokens.toLocaleString()}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  In {data.ai_metrics.total_input_tokens.toLocaleString()} · Out{" "}
                  {data.ai_metrics.total_output_tokens.toLocaleString()}
                </div>
              </div>

              <div className="studio-window rounded-2xl p-5">
                <div className="text-xs text-zinc-500">Est. AI Cost (USD)</div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-zinc-900">
                  ${data.ai_metrics.total_estimated_cost_usd.toFixed(4)}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  {data.ai_metrics.total_calls} calls ·{" "}
                  {data.ai_metrics.rate_limit_hits} rate-limits ·{" "}
                  {data.ai_metrics.total_retries} retries
                </div>
              </div>
            </section>

            <section className="studio-window rounded-2xl p-6">
              <h2 className="text-sm font-semibold text-zinc-900">
                Recent Pipeline Runs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-black/[0.07] text-zinc-500">
                    <tr>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Questions</th>
                      <th className="py-2.5 pr-4">Extract</th>
                      <th className="py-2.5 pr-4">Generate</th>
                      <th className="py-2.5 pr-4">PDF Render</th>
                      <th className="py-2.5 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.04] text-zinc-800">
                    {data.recent_runs.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-4 font-semibold text-[#0a6de6]">
                          {r.status}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {r.questions_extracted ?? "—"}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {r.extract_ms != null ? `${r.extract_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {r.generate_ms != null ? `${r.generate_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {r.render_ms != null ? `${r.render_ms}ms` : "—"}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-zinc-500">
                          {r.trace_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="studio-window rounded-2xl p-6">
              <h2 className="text-sm font-semibold text-zinc-900">
                Recent Gemini AI Call Logs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-black/[0.07] text-zinc-500">
                    <tr>
                      <th className="py-2.5 pr-4">Stage</th>
                      <th className="py-2.5 pr-4">Model</th>
                      <th className="py-2.5 pr-4">Tokens</th>
                      <th className="py-2.5 pr-4">Latency</th>
                      <th className="py-2.5 pr-4">HTTP</th>
                      <th className="py-2.5 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.04] text-zinc-800">
                    {data.recent_ai_calls.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-4 font-semibold text-zinc-900">
                          {c.stage}
                        </td>
                        <td className="py-2.5 pr-4 text-[#0a6de6]">
                          {c.model_name}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {c.total_tokens}
                        </td>
                        <td className="py-2.5 pr-4 tabular-nums">
                          {c.latency_ms}ms
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              c.http_status === 200
                                ? "bg-emerald-500/12 text-emerald-700"
                                : "bg-amber-500/15 text-amber-800"
                            }`}
                          >
                            {c.http_status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-zinc-500">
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
