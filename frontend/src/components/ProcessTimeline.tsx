"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Sparkles,
} from "lucide-react";

export type ProcessStepState = "pending" | "active" | "done" | "error";

export interface ProcessStep {
  id: string;
  label: string;
  detail?: string;
  state: ProcessStepState;
  completed?: number;
  total?: number;
}

interface ProcessTimelineProps {
  steps: ProcessStep[];
  startedAt?: number;
  durationMs?: number;
  isFinished?: boolean;
}

export function ProcessTimeline({
  steps,
  startedAt,
  durationMs,
  isFinished,
}: ProcessTimelineProps) {
  const hasActive = steps.some((s) => s.state === "active");
  const hasError = steps.some((s) => s.state === "error");
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const [liveNow, setLiveNow] = useState<number>(() => startedAt ?? 0);

  useEffect(() => {
    if (typeof durationMs === "number" || !startedAt || isFinished) return;
    const timer = window.setInterval(() => setLiveNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [startedAt, durationMs, isFinished]);

  if (!steps.length) return null;

  const expanded =
    manualExpanded !== null
      ? manualExpanded
      : hasActive || hasError || !isFinished;
  const elapsedMs =
    typeof durationMs === "number"
      ? durationMs
      : startedAt && liveNow >= startedAt
        ? liveNow - startedAt
        : 0;
  const activeStep = steps.find((s) => s.state === "active");
  const secondsText = `${(elapsedMs / 1000).toFixed(1)}s`;
  const doneCount = steps.filter((s) => s.state === "done").length;

  const headerTitle = hasError
    ? "Stopped on a step"
    : hasActive
      ? activeStep?.label || "Working..."
      : `Finished ${doneCount} steps`;

  return (
    <div className="studio-well overflow-hidden rounded-xl border border-black/[0.06] transition-all">
      <button
        type="button"
        onClick={() => setManualExpanded(!expanded)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-black/[0.02]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {hasError ? (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-600">
              <AlertCircle size={12} />
            </span>
          ) : hasActive ? (
            <span className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0a6de6]/12 text-[#0a6de6]">
              <Loader2 size={12} className="animate-spin" />
            </span>
          ) : (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700">
              <Sparkles size={11} />
            </span>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-xs font-semibold text-zinc-900">
                {headerTitle}
              </span>
              {hasActive && activeStep?.total ? (
                <span className="shrink-0 rounded-full bg-[#0a6de6]/10 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#0a6de6]">
                  {activeStep.completed ?? 0}/{activeStep.total}
                </span>
              ) : null}
            </div>
            {!expanded && activeStep?.detail && (
              <p className="truncate text-[11px] text-zinc-500">
                {activeStep.detail}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[11px] text-zinc-500">
          {(startedAt || typeof durationMs === "number") && (
            <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-600 shadow-2xs ring-1 ring-black/[0.05]">
              {secondsText}
            </span>
          )}
          <span className="flex items-center gap-0.5 text-[11px] font-medium text-zinc-500">
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-black/[0.05] bg-white/45 px-3.5 py-3">
          <div className="space-y-2.5">
            {steps.map((step, idx) => {
              const isLast = idx === steps.length - 1;
              const pct =
                typeof step.total === "number" && step.total > 0
                  ? Math.min(
                      100,
                      Math.round(((step.completed ?? 0) / step.total) * 100)
                    )
                  : undefined;

              return (
                <div key={step.id} className="relative flex gap-3">
                  {!isLast && (
                    <span
                      className={`absolute left-[9px] top-5 bottom-[-10px] w-px ${
                        step.state === "done"
                          ? "bg-emerald-500/35"
                          : "bg-zinc-200"
                      }`}
                    />
                  )}

                  <div className="relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                    {step.state === "done" ? (
                      <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-2xs">
                        <Check size={10} strokeWidth={2.8} />
                      </span>
                    ) : step.state === "active" ? (
                      <span className="relative flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[#0a6de6]/15 text-[#0a6de6] ring-2 ring-[#0a6de6]/20">
                        <Loader2 size={10} className="animate-spin" />
                      </span>
                    ) : step.state === "error" ? (
                      <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-rose-600 text-white">
                        <AlertCircle size={10} />
                      </span>
                    ) : (
                      <span className="h-2.5 w-2.5 rounded-full border border-zinc-300 bg-white" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 pb-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-medium ${
                          step.state === "pending"
                            ? "text-zinc-400"
                            : step.state === "error"
                              ? "text-rose-700"
                              : "text-zinc-800"
                        }`}
                      >
                        {step.label}
                      </span>
                      {typeof pct === "number" && (
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500">
                          {step.completed ?? 0}/{step.total}
                        </span>
                      )}
                    </div>

                    {step.detail && (
                      <p
                        className={`mt-0.5 text-[11px] leading-snug ${
                          step.state === "pending"
                            ? "text-zinc-400"
                            : step.state === "error"
                              ? "text-rose-600"
                              : "text-zinc-500"
                        }`}
                      >
                        {step.detail}
                      </p>
                    )}

                    {typeof pct === "number" && step.state !== "pending" && (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ease-out ${
                            step.state === "done"
                              ? "bg-emerald-500"
                              : step.state === "error"
                                ? "bg-rose-500"
                                : "bg-[#0a6de6]"
                          }`}
                          style={{
                            width: `${step.state === "active" && pct === 0 ? 8 : pct}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
