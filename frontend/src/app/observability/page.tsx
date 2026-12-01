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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              ← Back
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                Observability &amp; AI Telemetry
              </h1>
              <p className="text-xs text-slate-500">
                Pipeline stage latencies, Gemini token usage, cost &amp; trace IDs
              </p>
            </div>
          </div>
          <button
            onClick={loadSummary}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Refresh Metrics
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading telemetry...
          </div>
        ) : data ? (
          <>
            <section className="grid gap-4 sm:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs text-slate-500">Pipeline Success Rate</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {data.pipeline_metrics.success_rate_pct}%
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {data.pipeline_metrics.completed_runs} completed /{" "}
                  {data.pipeline_metrics.total_runs} runs
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs text-slate-500">Avg End-to-End Time</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {data.pipeline_metrics.avg_total_ms} ms
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  Extract {data.pipeline_metrics.avg_extract_ms}ms · Gen{" "}
                  {data.pipeline_metrics.avg_generate_ms}ms · PDF{" "}
                  {data.pipeline_metrics.avg_render_ms}ms
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs text-slate-500">Total Gemini Tokens</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {data.ai_metrics.total_tokens.toLocaleString()}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  In {data.ai_metrics.total_input_tokens.toLocaleString()} · Out{" "}
                  {data.ai_metrics.total_output_tokens.toLocaleString()}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs text-slate-500">Est. AI Cost (USD)</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  ${data.ai_metrics.total_estimated_cost_usd.toFixed(4)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {data.ai_metrics.total_calls} calls ·{" "}
                  {data.ai_metrics.rate_limit_hits} rate-limits ·{" "}
                  {data.ai_metrics.total_retries} retries
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">
                Recent Pipeline Runs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Questions</th>
                      <th className="py-2 pr-4">Extract</th>
                      <th className="py-2 pr-4">Generate</th>
                      <th className="py-2 pr-4">PDF Render</th>
                      <th className="py-2 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recent_runs.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-4 font-medium text-slate-900">
                          {r.status}
                        </td>
                        <td className="py-2 pr-4">{r.questions_extracted ?? "—"}</td>
                        <td className="py-2 pr-4">
                          {r.extract_ms != null ? `${r.extract_ms}ms` : "—"}
                        </td>
                        <td className="py-2 pr-4">
                          {r.generate_ms != null ? `${r.generate_ms}ms` : "—"}
                        </td>
                        <td className="py-2 pr-4">
                          {r.render_ms != null ? `${r.render_ms}ms` : "—"}
                        </td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-slate-500">
                          {r.trace_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">
                Recent Gemini AI Call Logs
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Stage</th>
                      <th className="py-2 pr-4">Model</th>
                      <th className="py-2 pr-4">Tokens</th>
                      <th className="py-2 pr-4">Latency</th>
                      <th className="py-2 pr-4">HTTP</th>
                      <th className="py-2 pr-4">Trace ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recent_ai_calls.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-4 font-medium text-slate-900">
                          {c.stage}
                        </td>
                        <td className="py-2 pr-4">{c.model_name}</td>
                        <td className="py-2 pr-4">{c.total_tokens}</td>
                        <td className="py-2 pr-4">{c.latency_ms}ms</td>
                        <td className="py-2 pr-4">{c.http_status}</td>
                        <td className="py-2 pr-4 font-mono text-[11px] text-slate-500">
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
