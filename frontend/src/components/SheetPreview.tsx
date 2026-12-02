"use client";

import { useState } from "react";
import { getSheetPreviewUrl, type QuestionRecord } from "@/lib/api";
import { AnswerRenderer } from "./AnswerRenderer";

interface SheetImageCardProps {
  src: string;
  sheetNum: number;
}

function SheetImageCard({ src, sheetNum }: SheetImageCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const imgUrl = retryTick > 0 ? `${src}&r=${retryTick}` : src;

  return (
    <div className="relative mx-auto max-w-3xl overflow-hidden rounded-xl bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_20px_45px_-14px_rgba(50,50,93,0.18)]">
      {!loaded && !failed && (
        <div className="flex aspect-[210/297] w-full animate-pulse flex-col items-center justify-center gap-2 bg-zinc-50 text-zinc-400">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600" />
          <span className="text-[11px] font-medium">
            Loading A4 Sheet {sheetNum}...
          </span>
        </div>
      )}
      {failed ? (
        <div className="flex aspect-[210/297] w-full flex-col items-center justify-center gap-2 bg-zinc-50 text-xs text-zinc-500">
          <span>Could not load Sheet {sheetNum}.</span>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setLoaded(false);
              setRetryTick((n) => n + 1);
            }}
            className="studio-btn-secondary rounded-lg px-3 py-1 text-[11px] font-medium"
          >
            Retry
          </button>
        </div>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={imgUrl}
          alt={`A4 Sheet ${sheetNum}`}
          decoding="async"
          fetchPriority={sheetNum === 1 ? "high" : "auto"}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`block h-auto w-full transition-opacity duration-200 ${
            loaded ? "opacity-100" : "h-0 opacity-0"
          }`}
        />
      )}
    </div>
  );
}

interface SheetPreviewProps {
  questions: QuestionRecord[];
  layoutMode: "2x2_a4" | "a6_booklet";
  paperId?: string;
  sheetCount?: number;
  miniPageCount?: number;
  cacheKey?: string;
}

export function SheetPreview({
  questions,
  layoutMode,
  paperId,
  sheetCount,
  miniPageCount,
  cacheKey,
}: SheetPreviewProps) {
  // When an exported PDF exists, render exact 1:1 PNGs of the generated A4 sheets
  if (paperId && sheetCount && sheetCount > 0) {
    return (
      <div className="space-y-4">
        <div className="studio-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs text-zinc-600">
          <span>
            Exact PDF Preview (
            <strong className="text-zinc-900">
              {layoutMode === "2x2_a4" ? "2×2 A4 Sheet" : "A6 Pocket Booklet"}
            </strong>
            ): <strong className="text-zinc-900">{sheetCount}</strong> A4
            sheet(s)
            {miniPageCount ? (
              <>
                {" "}
                · <strong className="text-zinc-900">{miniPageCount}</strong>{" "}
                logical page(s)
              </>
            ) : null}
          </span>
          <span className="text-[11px] text-zinc-400">
            1:1 match with downloaded PDF
          </span>
        </div>

        <div className="space-y-5">
          {Array.from({ length: sheetCount }, (_, i) => i + 1).map((num) => {
            const url = getSheetPreviewUrl(paperId, num, layoutMode, cacheKey);
            return <SheetImageCard key={url} src={url} sheetNum={num} />;
          })}
        </div>
      </div>
    );
  }

  const answered = questions.filter((q) => q.is_selected && q.answer_md);

  if (answered.length === 0) {
    return (
      <div className="studio-window rounded-2xl p-10 text-center text-xs text-zinc-500">
        Generate answers first to see the live 2×2 A4 sheet preview.
      </div>
    );
  }

  const panels: QuestionRecord[][] = [];
  for (let i = 0; i < answered.length; i += 2) {
    panels.push(answered.slice(i, i + 2));
  }

  const sheets: QuestionRecord[][][] = [];
  for (let i = 0; i < panels.length; i += 4) {
    sheets.push(panels.slice(i, i + 4));
  }

  return (
    <div className="space-y-6">
      <div className="studio-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-xs text-zinc-600">
        <span>
          Draft Preview (
          <strong className="text-zinc-900">
            {layoutMode === "2x2_a4" ? "2×2 A4 Sheet" : "A6 Pocket Booklet"}
          </strong>
          ): <strong className="text-zinc-900">{sheets.length}</strong> A4
          sheet(s) ·{" "}
          <strong className="text-zinc-900">{panels.length}</strong>{" "}
          mini-page(s)
        </span>
        <span className="text-[11px] text-zinc-400">
          Export PDF for exact continuous 4-up pagination
        </span>
      </div>

      {sheets.map((sheetPanels, sheetIdx) => (
        <div
          key={sheetIdx}
          className="mx-auto aspect-[210/297] w-full max-w-3xl rounded-xl bg-white p-3 shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_24px_50px_-14px_rgba(50,50,93,0.18)]"
        >
          <div className="grid h-full grid-cols-2 grid-rows-2 divide-x divide-y divide-dashed divide-zinc-300 border border-dashed border-zinc-300">
            {[0, 1, 2, 3].map((slot) => {
              const panelQuestions = sheetPanels[slot] || [];
              const pageNum = sheetIdx * 4 + slot + 1;
              return (
                <div
                  key={slot}
                  className="flex flex-col justify-between overflow-hidden p-3"
                >
                  <div className="space-y-2 overflow-hidden">
                    {panelQuestions.map((q) => (
                      <div key={q.id}>
                        <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-bold text-zinc-950">
                          <span>{q.original_number}</span>
                          {q.marks != null && (
                            <span className="font-normal text-zinc-500">
                              [{q.marks}M]
                            </span>
                          )}
                        </div>
                        <AnswerRenderer
                          markdown={q.answer_md || ""}
                          compact
                          theme="paper"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 border-t border-zinc-100 pt-1 text-right text-[8px] text-zinc-400">
                    Page {pageNum}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
