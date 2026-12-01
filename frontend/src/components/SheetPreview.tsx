"use client";

import type { QuestionRecord } from "@/lib/api";
import { AnswerRenderer } from "./AnswerRenderer";

interface SheetPreviewProps {
  questions: QuestionRecord[];
  layoutMode: "2x2_a4" | "a6_booklet";
}

export function SheetPreview({ questions, layoutMode }: SheetPreviewProps) {
  const answered = questions.filter((q) => q.is_selected && q.answer_md);

  if (answered.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
        Generate answers first to see the live 2×2 A4 sheet preview.
      </div>
    );
  }

  // Group into approximate mini-pages (2 questions per panel for live preview)
  const panels: QuestionRecord[][] = [];
  for (let i = 0; i < answered.length; i += 2) {
    panels.push(answered.slice(i, i + 2));
  }

  // Group panels into A4 sheets (4 panels per sheet)
  const sheets: QuestionRecord[][][] = [];
  for (let i = 0; i < panels.length; i += 4) {
    sheets.push(panels.slice(i, i + 4));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <span>
          Live Preview ({layoutMode === "2x2_a4" ? "2×2 A4 Sheet" : "A6 Pocket Booklet"}):{" "}
          <strong>{sheets.length}</strong> A4 sheet(s) ·{" "}
          <strong>{panels.length}</strong> mini-page(s)
        </span>
        <span className="text-[11px] text-slate-400">
          Final pixel-perfect pagination happens in Playwright PDF export (Phase 10)
        </span>
      </div>

      {sheets.map((sheetPanels, sheetIdx) => (
        <div
          key={sheetIdx}
          className="mx-auto aspect-[210/297] w-full max-w-3xl rounded-xl border border-slate-300 bg-white p-3 shadow-md"
        >
          <div className="grid h-full grid-cols-2 grid-rows-2 divide-x divide-y divide-dashed divide-slate-300 border border-dashed border-slate-300">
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
                        <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-bold text-slate-950">
                          <span>{q.original_number}</span>
                          {q.marks != null && (
                            <span className="font-normal text-slate-500">
                              [{q.marks}M]
                            </span>
                          )}
                        </div>
                        <AnswerRenderer markdown={q.answer_md || ""} compact />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 border-t border-slate-100 pt-1 text-right text-[8px] text-slate-400">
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
