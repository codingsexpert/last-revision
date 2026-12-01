"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  bulkSelectQuestions,
  extractPaperQuestions,
  getPaperDetails,
  updateQuestion,
  type PaperRecord,
  type QuestionRecord,
} from "@/lib/api";

function PaperReviewContent() {
  const params = useParams<{ id: string }>();
  const paperId = params.id;

  const [paper, setPaper] = useState<PaperRecord | null>(null);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editMarks, setEditMarks] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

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

  const handleToggleSelect = async (q: QuestionRecord) => {
    const next = !q.is_selected;
    setQuestions((prev) =>
      prev.map((item) => (item.id === q.id ? { ...item, is_selected: next } : item))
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

  const selectedCount = questions.filter((q) => q.is_selected).length;
  const latestStatus = paper?.pipeline_runs?.[0]?.status || "uploaded";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              ← Back
            </Link>
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                {paper ? paper.title : "Loading Paper..."}
              </h1>
              {paper && (
                <p className="text-xs text-slate-500">
                  {paper.subject} · {paper.exam_mode} ·{" "}
                  {paper.layout_mode === "2x2_a4"
                    ? "2×2 A4 Sheet"
                    : "A6 Pocket Booklet"}{" "}
                  · Status: <strong>{latestStatus}</strong>
                </p>
              )}
            </div>
          </div>

          <button
            onClick={handleExtract}
            disabled={extracting || loading}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {extracting
              ? "Extracting with Gemini Vision..."
              : questions.length > 0
              ? "Re-Extract Questions"
              : "Extract Questions (AI)"}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-6 py-8">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading paper details...
          </div>
        ) : questions.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="text-base font-semibold text-slate-900">
              Ready to Extract Questions
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Click <strong>Extract Questions (AI)</strong> above to parse this
              paper in its exact original sequence and numbering.
            </p>
          </div>
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Paper-Sync Question Review ({selectedCount} of{" "}
                  {questions.length} selected)
                </h2>
                <p className="text-xs text-slate-500">
                  Uncheck questions you already know to save pages, or edit any
                  question text/marks before generating answers.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleBulkSelect(true)}
                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Select All
                </button>
                <button
                  onClick={() => handleBulkSelect(false)}
                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Deselect All
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {questions.map((q, index) => {
                const prevSection = index > 0 ? questions[index - 1].section : null;
                const showSectionHeader = q.section && q.section !== prevSection;
                const isEditing = editingId === q.id;

                return (
                  <div key={q.id}>
                    {showSectionHeader && (
                      <div className="mb-2 mt-4 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                        {q.section}
                      </div>
                    )}

                    <div
                      className={`rounded-xl border p-4 transition ${
                        q.is_selected
                          ? "border-slate-200 bg-white"
                          : "border-slate-100 bg-slate-50 opacity-60"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={q.is_selected}
                          onChange={() => handleToggleSelect(q)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900"
                        />

                        <div className="flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                              {q.original_number}
                            </span>
                            {q.is_or_choice && (
                              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                OR
                              </span>
                            )}
                            {q.marks != null && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                {q.marks} Marks
                              </span>
                            )}
                          </div>

                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                rows={3}
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                className="w-full rounded-lg border border-slate-300 p-2 text-xs focus:border-slate-900 focus:outline-none"
                              />
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  value={editMarks}
                                  onChange={(e) => setEditMarks(e.target.value)}
                                  placeholder="Marks"
                                  className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                                />
                                <button
                                  onClick={() => saveEdit(q.id)}
                                  disabled={savingId === q.id}
                                  className="rounded-md bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800"
                                >
                                  {savingId === q.id ? "Saving..." : "Save"}
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className="rounded-md border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                              {q.question_text}
                            </p>
                          )}
                        </div>

                        {!isEditing && (
                          <button
                            onClick={() => startEdit(q)}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default function PaperReviewPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 p-8 text-center text-sm text-slate-500">
          Loading paper workspace...
        </div>
      }
    >
      <PaperReviewContent />
    </Suspense>
  );
}
