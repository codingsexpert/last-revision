"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Download,
  Grid2x2,
  MessageSquare,
  RefreshCw,
  Wand2,
} from "lucide-react";
import {
  bulkSelectQuestions,
  exportPaperPdf,
  extractPaperQuestions,
  generatePaperAnswers,
  getPaperDetails,
  getPdfDownloadUrl,
  regenerateQuestionAnswer,
  updateQuestion,
  type PaperRecord,
  type QuestionRecord,
} from "@/lib/api";
import { AnswerRenderer } from "@/components/AnswerRenderer";
import { PaperChatPanel } from "@/components/PaperChatPanel";
import { SheetPreview } from "@/components/SheetPreview";

function PaperReviewContent() {
  const params = useParams<{ id: string }>();
  const paperId = params.id;

  const [paper, setPaper] = useState<PaperRecord | null>(null);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [exportingMode, setExportingMode] = useState<
    "2x2_a4" | "a6_booklet" | null
  >(null);
  const [exportInfo, setExportInfo] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"editor" | "preview">("editor");
  const [chatOpen, setChatOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editMarks, setEditMarks] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const [editingAnswerId, setEditingAnswerId] = useState<string | null>(null);
  const [editAnswerMd, setEditAnswerMd] = useState("");
  const [regenId, setRegenId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const data = await getPaperDetails(paperId);
      setPaper(data.paper);
      setQuestions(data.questions || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load paper");
    } finally {
      setLoading(false);
    }
  }, [paperId]);

  useEffect(() => {
    let active = true;
    getPaperDetails(paperId)
      .then((data) => {
        if (!active) return;
        setPaper(data.paper);
        setQuestions(data.questions || []);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load paper");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [paperId]);

  const handleExtract = async () => {
    setExtracting(true);
    setError(null);
    try {
      const res = await extractPaperQuestions(paperId);
      setQuestions(res.questions || []);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Extraction failed");
    } finally {
      setExtracting(false);
    }
  };

  const handleGenerateAnswers = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await generatePaperAnswers(paperId);
      setQuestions(res.questions || []);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Answer generation failed"
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleExportPdf = async (mode: "2x2_a4" | "a6_booklet") => {
    setExportingMode(mode);
    setError(null);
    setExportInfo(null);
    try {
      const res = await exportPaperPdf(
        paperId,
        mode,
        paper?.density || "compact"
      );
      setExportInfo(
        `Exported ${res.mini_page_count} mini-page(s) across ${res.sheet_count} A4 sheet(s) in ${res.render_ms}ms.`
      );
      window.open(getPdfDownloadUrl(res.download_url), "_blank", "noopener");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDF export failed");
    } finally {
      setExportingMode(null);
    }
  };

  const handleRegenerate = async (
    qId: string,
    action: "regenerate" | "shorten" | "simplify"
  ) => {
    setRegenId(qId);
    setError(null);
    try {
      const updated = await regenerateQuestionAnswer(qId, action);
      setQuestions((prev) => prev.map((q) => (q.id === qId ? updated : q)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Regeneration failed");
    } finally {
      setRegenId(null);
    }
  };

  const handleToggleSelect = async (q: QuestionRecord) => {
    const next = !q.is_selected;
    setQuestions((prev) =>
      prev.map((item) =>
        item.id === q.id ? { ...item, is_selected: next } : item
      )
    );
    try {
      await updateQuestion(q.id, { is_selected: next });
    } catch {
      setQuestions((prev) =>
        prev.map((item) =>
          item.id === q.id ? { ...item, is_selected: q.is_selected } : item
        )
      );
    }
  };

  const handleBulkSelect = async (selectAll: boolean) => {
    setQuestions((prev) => prev.map((q) => ({ ...q, is_selected: selectAll })));
    try {
      await bulkSelectQuestions(paperId, selectAll);
    } catch {
      await loadData();
    }
  };

  const startEdit = (q: QuestionRecord) => {
    setEditingId(q.id);
    setEditText(q.question_text);
    setEditMarks(q.marks != null ? String(q.marks) : "");
  };

  const saveEdit = async (qId: string) => {
    setSavingId(qId);
    try {
      const parsedMarks = editMarks.trim() === "" ? null : Number(editMarks);
      const updated = await updateQuestion(qId, {
        question_text: editText.trim(),
        marks: Number.isNaN(parsedMarks) ? null : parsedMarks,
      });
      setQuestions((prev) => prev.map((q) => (q.id === qId ? updated : q)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save edit");
    } finally {
      setSavingId(null);
    }
  };

  const startAnswerEdit = (q: QuestionRecord) => {
    setEditingAnswerId(q.id);
    setEditAnswerMd(q.answer_md || "");
  };

  const saveAnswerEdit = async (qId: string) => {
    setSavingId(qId);
    try {
      const updated = await updateQuestion(qId, { answer_md: editAnswerMd });
      setQuestions((prev) => prev.map((q) => (q.id === qId ? updated : q)));
      setEditingAnswerId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save answer");
    } finally {
      setSavingId(null);
    }
  };

  const selectedCount = questions.filter((q) => q.is_selected).length;
  const answeredCount = questions.filter(
    (q) => q.is_selected && q.answer_md
  ).length;
  const latestStatus = paper?.pipeline_runs?.[0]?.status || "uploaded";

  return (
    <div className="studio-bg min-h-screen text-zinc-900">
      <div className="sticky top-0 z-30 px-4 pt-3.5 sm:px-6">
        <header className="studio-nav mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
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
                {paper ? paper.title : "Loading Paper..."}
              </h1>
              {paper && (
                <p className="text-[11px] text-zinc-500">
                  {paper.subject} · {paper.exam_mode} ·{" "}
                  {paper.layout_mode === "2x2_a4"
                    ? "2×2 A4 Sheet"
                    : "A6 Pocket Booklet"}{" "}
                  · Status:{" "}
                  <strong className="text-[#0a6de6]">{latestStatus}</strong>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setChatOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                chatOpen
                  ? "studio-btn-primary"
                  : "studio-btn-secondary"
              }`}
            >
              <MessageSquare size={12} />
              AI Chat
            </button>

            <button
              onClick={handleExtract}
              disabled={extracting || generating || loading}
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-45"
            >
              <RefreshCw
                size={12}
                className={extracting ? "animate-spin" : ""}
              />
              {extracting
                ? "Extracting..."
                : questions.length > 0
                ? "Re-Extract"
                : "Extract Questions (AI)"}
            </button>

            {questions.length > 0 && (
              <button
                onClick={handleGenerateAnswers}
                disabled={generating || extracting || selectedCount === 0}
                className="studio-btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                <Wand2 size={13} />
                {generating
                  ? "Generating Answers..."
                  : answeredCount > 0
                  ? "Regenerate All"
                  : `Generate Answers (${selectedCount})`}
              </button>
            )}

            {answeredCount > 0 && (
              <>
                <button
                  onClick={() => handleExportPdf("2x2_a4")}
                  disabled={exportingMode !== null}
                  className="studio-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  <Download size={13} />
                  {exportingMode === "2x2_a4"
                    ? "Rendering 2×2..."
                    : "Export 2×2 A4"}
                </button>
                <button
                  onClick={() => handleExportPdf("a6_booklet")}
                  disabled={exportingMode !== null}
                  className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  <BookOpen size={13} />
                  {exportingMode === "a6_booklet"
                    ? "Rendering Booklet..."
                    : "A6 Booklet"}
                </button>
              </>
            )}
          </div>
        </header>
      </div>

      <main
        className={`mx-auto px-4 py-8 sm:px-6 ${
          chatOpen && questions.length > 0 ? "max-w-7xl" : "max-w-5xl"
        } space-y-5`}
      >
        {error && (
          <div className="rounded-xl bg-rose-500/10 p-4 text-xs text-rose-700 shadow-[0_0_0_1px_rgba(239,68,68,0.2)]">
            {error}
          </div>
        )}

        {exportInfo && (
          <div className="rounded-xl bg-emerald-500/10 p-4 text-xs text-emerald-800 shadow-[0_0_0_1px_rgba(34,197,94,0.22)]">
            {exportInfo}
          </div>
        )}

        {questions.length > 0 && (
          <div className="flex items-center justify-between">
            <div className="studio-segmented inline-flex rounded-xl p-1 text-xs">
              <button
                onClick={() => setViewMode("editor")}
                className={`rounded-lg px-3.5 py-1.5 font-medium transition ${
                  viewMode === "editor"
                    ? "studio-segment-active"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                Questions &amp; Answers ({answeredCount}/{selectedCount})
              </button>
              <button
                onClick={() => setViewMode("preview")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium transition ${
                  viewMode === "preview"
                    ? "studio-segment-active"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <Grid2x2 size={13} />
                Live 2×2 Sheet Preview
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="studio-window rounded-2xl p-8 text-center text-sm text-zinc-500">
            Loading paper details...
          </div>
        ) : questions.length === 0 ? (
          <div className="studio-window rounded-2xl p-10 text-center">
            <h2 className="text-base font-semibold text-zinc-900">
              Ready to Extract Questions
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Click <strong>Extract Questions (AI)</strong> above to parse this
              paper in its exact original sequence and numbering.
            </p>
          </div>
        ) : (
          <div
            className={`grid gap-6 ${
              chatOpen ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""
            }`}
          >
            <div>
              {viewMode === "preview" ? (
                <SheetPreview
                  questions={questions}
                  layoutMode={paper?.layout_mode || "2x2_a4"}
                />
              ) : (
                <section className="studio-window overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-white/75 px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">
                  Paper-Sync Question &amp; Answer Studio ({selectedCount} of{" "}
                  {questions.length} selected)
                </h2>
                <p className="text-xs text-zinc-500">
                  Review, filter, edit, shorten, or regenerate answers before
                  exporting.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleBulkSelect(true)}
                  className="studio-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
                >
                  Select All
                </button>
                <button
                  onClick={() => handleBulkSelect(false)}
                  className="studio-btn-secondary rounded-lg px-2.5 py-1 text-xs font-medium"
                >
                  Deselect All
                </button>
              </div>
            </div>

            <div className="space-y-4 p-6">
              {questions.map((q, index) => {
                const prevSection =
                  index > 0 ? questions[index - 1].section : null;
                const showSectionHeader = q.section && q.section !== prevSection;
                const isEditing = editingId === q.id;
                const isEditingAnswer = editingAnswerId === q.id;

                return (
                  <div key={q.id}>
                    {showSectionHeader && (
                      <div className="mb-2 mt-4 rounded-lg bg-black/[0.045] px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-700">
                        {q.section}
                      </div>
                    )}

                    <div
                      className={`studio-card rounded-xl p-4 transition ${
                        q.is_selected ? "opacity-100" : "opacity-55"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={q.is_selected}
                          onChange={() => handleToggleSelect(q)}
                          className="mt-1 h-4 w-4 rounded border-zinc-300 accent-[#0a6de6]"
                        />

                        <div className="flex-1 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-zinc-900 px-2 py-0.5 text-xs font-bold text-white">
                                {q.original_number}
                              </span>
                              {q.is_or_choice && (
                                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                  OR
                                </span>
                              )}
                              {q.marks != null && (
                                <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">
                                  {q.marks} Marks
                                </span>
                              )}
                            </div>

                            {!isEditing && (
                              <button
                                onClick={() => startEdit(q)}
                                className="studio-btn-secondary rounded-md px-2.5 py-1 text-[11px] font-medium"
                              >
                                Edit Q
                              </button>
                            )}
                          </div>

                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                rows={3}
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                className="studio-input w-full rounded-lg p-2.5 text-xs"
                              />
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  value={editMarks}
                                  onChange={(e) => setEditMarks(e.target.value)}
                                  placeholder="Marks"
                                  className="studio-input w-24 rounded-lg px-2.5 py-1 text-xs"
                                />
                                <button
                                  onClick={() => saveEdit(q.id)}
                                  disabled={savingId === q.id}
                                  className="studio-btn-primary rounded-md px-3 py-1 text-xs font-semibold"
                                >
                                  {savingId === q.id ? "Saving..." : "Save"}
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className="studio-btn-secondary rounded-md px-3 py-1 text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap text-xs font-medium leading-relaxed text-zinc-900">
                              {q.question_text}
                            </p>
                          )}

                          {q.answer_md && (
                            <div className="studio-well mt-3 rounded-xl p-3.5">
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-2">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                                  Generated Answer
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    onClick={() =>
                                      handleRegenerate(q.id, "shorten")
                                    }
                                    disabled={regenId === q.id}
                                    className="studio-btn-secondary rounded-md px-2 py-0.5 text-[11px] disabled:opacity-50"
                                  >
                                    {regenId === q.id ? "..." : "Shorten"}
                                  </button>
                                  <button
                                    onClick={() =>
                                      handleRegenerate(q.id, "simplify")
                                    }
                                    disabled={regenId === q.id}
                                    className="studio-btn-secondary rounded-md px-2 py-0.5 text-[11px] disabled:opacity-50"
                                  >
                                    Simplify
                                  </button>
                                  <button
                                    onClick={() =>
                                      handleRegenerate(q.id, "regenerate")
                                    }
                                    disabled={regenId === q.id}
                                    className="studio-btn-secondary rounded-md px-2 py-0.5 text-[11px] disabled:opacity-50"
                                  >
                                    Regenerate
                                  </button>
                                  <button
                                    onClick={() => startAnswerEdit(q)}
                                    className="studio-btn-secondary rounded-md px-2 py-0.5 text-[11px]"
                                  >
                                    Edit Answer
                                  </button>
                                </div>
                              </div>

                              {isEditingAnswer ? (
                                <div className="space-y-2">
                                  <textarea
                                    rows={6}
                                    value={editAnswerMd}
                                    onChange={(e) =>
                                      setEditAnswerMd(e.target.value)
                                    }
                                    className="studio-input w-full rounded-lg p-2.5 font-mono text-xs"
                                  />
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={() => saveAnswerEdit(q.id)}
                                      disabled={savingId === q.id}
                                      className="studio-btn-primary rounded-md px-3 py-1 text-xs font-semibold"
                                    >
                                      {savingId === q.id
                                        ? "Saving..."
                                        : "Save Answer"}
                                    </button>
                                    <button
                                      onClick={() => setEditingAnswerId(null)}
                                      className="studio-btn-secondary rounded-md px-3 py-1 text-xs"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <AnswerRenderer
                                  markdown={q.answer_md}
                                  theme="paper"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
              )}
            </div>

            {chatOpen && (
              <PaperChatPanel
                paperId={paperId}
                onQuestionsUpdated={(updatedList) => setQuestions(updatedList)}
                onClose={() => setChatOpen(false)}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function PaperReviewPage() {
  return (
    <Suspense
      fallback={
        <div className="studio-bg min-h-screen p-8 text-center text-sm text-zinc-500">
          Loading paper workspace...
        </div>
      }
    >
      <PaperReviewContent />
    </Suspense>
  );
}
