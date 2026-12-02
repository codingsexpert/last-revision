"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUp,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Grid2x2,
  Menu,
  Paperclip,
  Plus,
  X,
} from "lucide-react";
import {
  exportPaperPdf,
  fetchBackendHealth,
  getPaperDetails,
  getPdfDownloadUrl,
  getSheetPreviewUrl,
  listPapers,
  streamPaperChat,
  streamPaperPipeline,
  uploadPaper,
  type HealthResponse,
  type PaperRecord,
  type QuestionRecord,
  type StreamEvent,
} from "@/lib/api";
import { LastRevisionStage } from "@/components/LastRevisionStage";
import {
  ProcessTimeline,
  type ProcessStep,
} from "@/components/ProcessTimeline";
import { SheetPreview } from "@/components/SheetPreview";

interface PdfAttachment {
  layout_mode: "2x2_a4" | "a6_booklet";
  sheet_count: number;
  mini_page_count: number;
  download_url: string;
  version?: number;
}

interface ThreadMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  fileName?: string;
  steps?: ProcessStep[];
  startedAt?: number;
  durationMs?: number;
  isFinished?: boolean;
  questions?: QuestionRecord[];
  pdf?: PdfAttachment;
  showPreview?: boolean;
  error?: string;
}

export default function Home() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [papers, setPapers] = useState<PaperRecord[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [activePaper, setActivePaper] = useState<PaperRecord | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [busy, setBusy] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [input, setInput] = useState("");
  const [layoutMode, setLayoutMode] = useState<"2x2_a4" | "a6_booklet">("2x2_a4");
  const [density, setDensity] = useState<"compact" | "comfort">("compact");

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshPapers = useCallback(async () => {
    try {
      const items = await listPapers();
      setPapers(items);
    } catch {
      // Ignore if schema is not ready yet
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchBackendHealth()
      .then((data) => {
        if (!active) return;
        setHealth(data);
        if (data.supabase?.schema_ready) {
          listPapers()
            .then((items) => {
              if (active) setPapers(items);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (active) setHealth(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  const startNewChat = () => {
    if (busy) return;
    setActivePaper(null);
    setMessages([]);
    setFile(null);
    setInput("");
  };

  const openExistingPaper = async (paperId: string) => {
    if (busy) return;
    try {
      const details = await getPaperDetails(paperId);
      setActivePaper(details.paper);
      setLayoutMode(details.paper.layout_mode || "2x2_a4");
      setDensity(details.paper.density || "compact");

      const qs = details.questions || [];
      const hasAnswers = qs.some((q) => q.answer_md);
      const msgs: ThreadMessage[] = [
        {
          id: `u-${paperId}`,
          role: "user",
          text: `Loaded ${details.paper.title}`,
          fileName: `${details.paper.title}.${details.paper.source_file_type}`,
        },
        {
          id: `a-${paperId}`,
          role: "assistant",
          text: hasAnswers
            ? `Ready (${qs.length} questions). Ask below to edit in English or Hinglish.`
            : `${qs.length} questions loaded.`,
          questions: qs,
          pdf: details.paper.output_pdf_path
            ? {
                layout_mode: details.paper.layout_mode || "2x2_a4",
                sheet_count: Math.max(1, Math.ceil(qs.length / 8)),
                mini_page_count: Math.max(1, Math.ceil(qs.length / 2)),
                download_url: `/api/papers/${paperId}/download-pdf?layout_mode=${
                  details.paper.layout_mode || "2x2_a4"
                }`,
              }
            : undefined,
        },
      ];
      setMessages(msgs);
    } catch {
      // Ignore transient error
    }
  };

  const updateAssistantMsg = (
    msgId: string,
    updater: (m: ThreadMessage) => ThreadMessage
  ) => {
    setMessages((prev) => prev.map((m) => (m.id === msgId ? updater(m) : m)));
  };

  const upsertStep = (
    steps: ProcessStep[] | undefined,
    incoming: ProcessStep
  ): ProcessStep[] => {
    const list = steps ? [...steps] : [];
    const idx = list.findIndex((s) => s.id === incoming.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...incoming };
      return list;
    }
    return [...list, incoming];
  };

  const preloadSheetPreviews = useCallback(
    (
      paperId: string | undefined,
      sheetCount: number,
      mode: "2x2_a4" | "a6_booklet",
      cacheKey: string
    ) => {
      if (!paperId || sheetCount <= 0 || typeof window === "undefined") return;
      for (let num = 1; num <= Math.min(sheetCount, 6); num += 1) {
        const img = new window.Image();
        img.src = getSheetPreviewUrl(paperId, num, mode, cacheKey);
      }
    },
    []
  );

  const handleStreamEvent = (
    msgId: string,
    ev: StreamEvent,
    targetPaperId?: string
  ) => {
    if (ev.type === "step") {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        steps: upsertStep(m.steps, {
          id: ev.id,
          state: ev.state,
          label: ev.label,
          detail: ev.detail,
          completed: ev.completed,
          total: ev.total,
          duration_ms: ev.duration_ms,
        }),
      }));
    } else if (ev.type === "questions") {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        questions: ev.questions,
      }));
    } else if (ev.type === "chat_reply") {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        text: ev.reply,
        questions: ev.updated_question_ids.length > 0 ? ev.questions : m.questions,
      }));
    } else if (ev.type === "pdf_ready") {
      const pdfVersion = Date.now();
      const cacheKey = `${msgId}-${pdfVersion}`;
      preloadSheetPreviews(
        targetPaperId || activePaper?.id,
        ev.sheet_count,
        ev.layout_mode,
        cacheKey
      );
      updateAssistantMsg(msgId, (m) => {
        const qCount = ev.questions_count ?? m.questions?.length ?? 0;
        const summaryText =
          m.text ||
          `Ready — ${qCount > 0 ? `${qCount} question(s)` : "All answers"} packed into ${ev.sheet_count} A4 sheet(s) (${ev.mini_page_count} mini-pages). Answers are inside your Micro PDF below.`;
        return {
          ...m,
          text: summaryText,
          pdf: {
            layout_mode: ev.layout_mode,
            sheet_count: ev.sheet_count,
            mini_page_count: ev.mini_page_count,
            download_url: ev.download_url,
            version: pdfVersion,
          },
        };
      });
    } else if (ev.type === "done") {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        isFinished: true,
        durationMs:
          typeof ev.duration_ms === "number"
            ? ev.duration_ms
            : m.startedAt
              ? Date.now() - m.startedAt
              : m.durationMs,
        steps: (m.steps || []).map((s) =>
          s.state === "active" ? { ...s, state: "done" } : s
        ),
      }));
    } else if (ev.type === "error") {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        isFinished: true,
        durationMs: m.startedAt ? Date.now() - m.startedAt : m.durationMs,
        steps: (m.steps || []).map((s) =>
          s.state === "active" ? { ...s, state: "error" } : s
        ),
        error: ev.message,
      }));
    }
  };

  const handleSend = async (promptOverride?: string) => {
    const prompt = (promptOverride ?? input).trim();
    if (busy) return;
    if (!file && !prompt) return;

    // Case 1: New paper uploaded (or attached) -> Upload + Stream Extract -> Answers -> Micro PDF
    if (file) {
      const selectedFile = file;
      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now()}`;
      const userText =
        prompt || "Extract all questions, generate answers & build 2×2 micro PDF";

      const startedAt = Date.now();
      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: "user",
          text: userText,
          fileName: selectedFile.name,
        },
        {
          id: assistantMsgId,
          role: "assistant",
          text: "",
          startedAt,
          steps: [
            {
              id: "upload",
              label: "Uploading question paper",
              detail: selectedFile.name,
              state: "active",
            },
            {
              id: "extract",
              label: "Extracting text & question numbering",
              state: "pending",
            },
            {
              id: "answers",
              label: "Generating concise exam answers",
              state: "pending",
            },
            {
              id: "pdf",
              label:
                layoutMode === "a6_booklet"
                  ? "Packing A6 Pocket Booklet"
                  : "Packing 2×2 A4 micro PDF",
              state: "pending",
            },
          ],
          questions: [],
        },
      ]);
      setFile(null);
      if (!promptOverride) setInput("");
      setBusy(true);

      try {
        const formData = new FormData();
        formData.append("file", selectedFile);
        formData.append(
          "title",
          selectedFile.name.replace(/\.[^/.]+$/, "") || "Revision Paper"
        );
        formData.append("subject", "General");
        formData.append("exam_mode", "university");
        formData.append("layout_mode", layoutMode);
        formData.append("density", density);

        const uploaded = await uploadPaper(formData);
        setActivePaper(uploaded.paper);
        updateAssistantMsg(assistantMsgId, (m) => ({
          ...m,
          steps: upsertStep(m.steps, {
            id: "upload",
            label: "Uploaded question paper",
            detail: selectedFile.name,
            state: "done",
          }),
        }));
        refreshPapers();

        await streamPaperPipeline(
          uploaded.paper.id,
          {
            user_instruction: prompt,
            layout_mode: layoutMode,
            density,
          },
          (ev) => handleStreamEvent(assistantMsgId, ev, uploaded.paper.id)
        );
        refreshPapers();
      } catch (err) {
        updateAssistantMsg(assistantMsgId, (m) => ({
          ...m,
          isFinished: true,
          durationMs: m.startedAt ? Date.now() - m.startedAt : undefined,
          steps: (m.steps || []).map((s) =>
            s.state === "active" ? { ...s, state: "error" } : s
          ),
          error: err instanceof Error ? err.message : "Pipeline failed",
        }));
      } finally {
        setBusy(false);
      }
      return;
    }

    // Case 2: Follow-up Chat on active paper (English or Hinglish edits + auto Micro PDF)
    if (!activePaper) {
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "user", text: prompt },
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: "Please attach a question paper PDF or image first using the clip button below, or pick a paper from the sidebar.",
        },
      ]);
      if (!promptOverride) setInput("");
      return;
    }

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;
    const history = messages
      .filter((m) => m.text)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.text }));

    const chatStartedAt = Date.now();
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text: prompt },
      {
        id: assistantMsgId,
        role: "assistant",
        text: "",
        startedAt: chatStartedAt,
        steps: [
          {
            id: "chat",
            label: "Reviewing instructions & revision notes",
            detail: "Applying changes in background...",
            state: "active",
          },
        ],
      },
    ]);
    if (!promptOverride) setInput("");
    setBusy(true);

    try {
      await streamPaperChat(
        activePaper.id,
        {
          message: prompt,
          history,
          layout_mode: layoutMode,
          density,
        },
        (ev) => handleStreamEvent(assistantMsgId, ev, activePaper.id)
      );
      refreshPapers();
    } catch (err) {
      updateAssistantMsg(assistantMsgId, (m) => ({
        ...m,
        isFinished: true,
        durationMs: m.startedAt ? Date.now() - m.startedAt : undefined,
        steps: (m.steps || []).map((s) =>
          s.state === "active" ? { ...s, state: "error" } : s
        ),
        error: err instanceof Error ? err.message : "Chat failed",
      }));
    } finally {
      setBusy(false);
    }
  };

  const handleExportSwitch = async (
    msgId: string,
    mode: "2x2_a4" | "a6_booklet"
  ) => {
    if (!activePaper || busy) return;
    setBusy(true);
    const switchStartedAt = Date.now();
    const targetLabel =
      mode === "a6_booklet" ? "A6 Pocket Booklet" : "2×2 A4 micro PDF";
    updateAssistantMsg(msgId, (m) => ({
      ...m,
      isFinished: false,
      startedAt: switchStartedAt,
      durationMs: undefined,
      steps: upsertStep(m.steps, {
        id: "switch_pdf",
        label: `Re-packing ${targetLabel}`,
        detail: "Rendering updated vector sheets...",
        state: "active",
      }),
    }));
    try {
      const res = await exportPaperPdf(activePaper.id, mode, density);
      const pdfVersion = Date.now();
      preloadSheetPreviews(
        activePaper.id,
        res.sheet_count,
        res.layout_mode,
        `${msgId}-${pdfVersion}`
      );
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        isFinished: true,
        durationMs: Date.now() - switchStartedAt,
        steps: upsertStep(m.steps, {
          id: "switch_pdf",
          label: `Switched to ${targetLabel}`,
          detail: `${res.sheet_count} A4 sheet(s) · ${res.mini_page_count} mini-pages`,
          state: "done",
        }),
        pdf: {
          layout_mode: res.layout_mode,
          sheet_count: res.sheet_count,
          mini_page_count: res.mini_page_count,
          download_url: res.download_url,
          version: pdfVersion,
        },
      }));
      window.open(getPdfDownloadUrl(res.download_url), "_blank", "noopener");
    } catch (err) {
      updateAssistantMsg(msgId, (m) => ({
        ...m,
        isFinished: true,
        durationMs: Date.now() - switchStartedAt,
        steps: upsertStep(m.steps, {
          id: "switch_pdf",
          label: "Layout switch failed",
          detail: err instanceof Error ? err.message : "PDF export failed",
          state: "error",
        }),
        error: err instanceof Error ? err.message : "PDF export failed",
      }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="studio-bg flex h-screen overflow-hidden text-zinc-900"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const dropped = e.dataTransfer.files?.[0] || null;
        if (dropped) setFile(dropped);
      }}
    >
      {/* Collapsible ChatGPT-Style Sidebar */}
      {sidebarOpen && (
        <aside className="hidden w-64 shrink-0 flex-col border-r border-black/[0.06] bg-white/65 backdrop-blur-xl md:flex">
          <div className="flex items-center justify-between px-4 py-3.5">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white">
                <Grid2x2 size={14} />
              </div>
              <span className="text-xs font-semibold text-zinc-900">
                Last Revision
              </span>
            </div>
            <button
              onClick={startNewChat}
              className="studio-btn-secondary flex h-7 w-7 items-center justify-center rounded-lg"
              title="New Revision"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto px-2.5 py-2">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Recent Papers
            </div>
            {papers.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-zinc-400">
                No papers yet
              </p>
            ) : (
              papers.map((p) => (
                <button
                  key={p.id}
                  onClick={() => openExistingPaper(p.id)}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                    activePaper?.id === p.id
                      ? "bg-white font-semibold text-zinc-900 shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_1px_3px_rgba(0,0,0,0.04)]"
                      : "text-zinc-600 hover:bg-white/60 hover:text-zinc-900"
                  }`}
                >
                  <FileText size={13} className="shrink-0 text-zinc-400" />
                  <span className="truncate">{p.title}</span>
                </button>
              ))
            )}
          </div>

          <div className="border-t border-black/[0.06] p-3 text-[11px] text-zinc-500">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-500">Paper-Sync AI</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  health
                    ? "bg-emerald-500/12 text-emerald-700"
                    : "bg-rose-500/12 text-rose-700"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health ? "bg-emerald-500" : "bg-rose-500"
                  }`}
                />
                {health ? "Online" : "Offline"}
              </span>
            </div>
          </div>
        </aside>
      )}

      {/* Main Chat Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Minimal Studio Bar */}
        <header className="flex items-center justify-between border-b border-black/[0.05] bg-white/55 px-4 py-2.5 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="studio-btn-secondary hidden h-8 w-8 items-center justify-center rounded-lg md:flex"
              aria-label="Toggle sidebar"
            >
              <Menu size={14} />
            </button>
            <span className="text-xs font-semibold text-zinc-800">
              {activePaper ? activePaper.title : "New Revision Chat"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activePaper && (
              <Link
                href={`/papers/${activePaper.id}`}
                className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
              >
                Edit Studio
                <ExternalLink size={11} />
              </Link>
            )}
            <Link
              href="/observability"
              className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
            >
              <Activity size={12} />
              <span className="hidden sm:inline">Telemetry</span>
            </Link>
          </div>
        </header>

        {/* Scrollable Chat Thread */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          {messages.length === 0 ? (
            <div className="mx-auto max-w-3xl space-y-6 pt-2 text-center">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
                  Drop a question paper. Chat &amp; print in 2×2.
                </h1>
                <p className="mt-1.5 text-xs text-zinc-500">
                  Converts PDFs & photos into print-ready 2×2 A4 micro sheets in
                  seconds. Ask follow-ups in English or Hinglish.
                </p>
              </div>

              <LastRevisionStage />
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${
                    m.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  {m.role === "user" ? (
                    <div className="max-w-[85%] space-y-1.5 rounded-2xl bg-zinc-900 px-4 py-2.5 text-xs text-white shadow-sm">
                      {m.fileName && (
                        <div className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-medium text-zinc-100">
                          <FileText size={12} />
                          {m.fileName}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {m.text}
                      </p>
                    </div>
                  ) : (
                    <div className="studio-window w-full space-y-3.5 rounded-2xl p-5">
                      {m.steps && m.steps.length > 0 && (
                        <ProcessTimeline
                          steps={m.steps}
                          startedAt={m.startedAt}
                          durationMs={m.durationMs}
                          isFinished={m.isFinished}
                        />
                      )}

                      {m.text && (
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-800">
                          {m.text}
                        </p>
                      )}

                      {m.error && (
                        <div className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700">
                          {m.error}
                        </div>
                      )}

                      {m.pdf && (
                        <div className="space-y-3 border-t border-black/[0.06] pt-3.5">
                          <div className="studio-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-xs">
                                <Grid2x2 size={17} />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-semibold text-zinc-900">
                                    {m.pdf.layout_mode === "2x2_a4"
                                      ? "2×2 A4 Micro Sheet PDF"
                                      : "A6 Pocket Booklet PDF"}
                                  </span>
                                  <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                    Print-Ready
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-zinc-500">
                                  {m.pdf.sheet_count} A4 sheet(s) ·{" "}
                                  {m.pdf.mini_page_count} vector mini-page(s)
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={getPdfDownloadUrl(m.pdf.download_url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="studio-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                              >
                                <Download size={13} />
                                Download PDF
                              </a>
                              <button
                                onClick={() =>
                                  handleExportSwitch(
                                    m.id,
                                    m.pdf?.layout_mode === "2x2_a4"
                                      ? "a6_booklet"
                                      : "2x2_a4"
                                  )
                                }
                                className="studio-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                              >
                                <BookOpen size={12} />
                                {m.pdf.layout_mode === "2x2_a4"
                                  ? "Make A6 Booklet"
                                  : "Make 2×2 A4"}
                              </button>
                              <button
                                onClick={() =>
                                  updateAssistantMsg(m.id, (cur) => ({
                                    ...cur,
                                    showPreview: !cur.showPreview,
                                  }))
                                }
                                className="studio-btn-secondary rounded-lg px-3 py-1.5 text-xs font-medium"
                              >
                                {m.showPreview ? "Hide Preview" : "Preview 2×2"}
                              </button>
                            </div>
                          </div>

                          {activePaper && m.id === messages[messages.length - 1]?.id && !busy && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[
                                "Hinglish me easy kar do",
                                "Answers thode aur short kar do",
                                "Har answer me key formulas add karo",
                              ].map((quickPrompt) => (
                                <button
                                  key={quickPrompt}
                                  type="button"
                                  onClick={() => handleSend(quickPrompt)}
                                  className="rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
                                >
                                  {quickPrompt}
                                </button>
                              ))}
                            </div>
                          )}

                          {m.showPreview && (m.questions || activePaper?.id) && (
                            <SheetPreview
                              questions={m.questions || []}
                              layoutMode={m.pdf.layout_mode}
                              paperId={activePaper?.id}
                              sheetCount={m.pdf.sheet_count}
                              miniPageCount={m.pdf.mini_page_count}
                              cacheKey={`${m.id}-${m.pdf.version ?? 0}`}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom ChatGPT-Style Composer */}
        <div className="px-4 pb-4 pt-2 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className={`studio-window mx-auto max-w-3xl rounded-2xl p-3 transition ${
              dragActive ? "ring-2 ring-[#0a6de6]" : ""
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />

            {file && (
              <div className="mb-2 inline-flex items-center gap-2 rounded-xl bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-800">
                <FileText size={13} className="text-[#0a6de6]" />
                <span className="max-w-[220px] truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="text-zinc-400 hover:text-zinc-700"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className="studio-btn-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                title="Attach PDF or Image"
              >
                <Paperclip size={15} />
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={busy}
                placeholder={
                  activePaper
                    ? "Ask to edit answers (e.g. hinglish me bna de, 1.(a) short kar)..."
                    : "Attach question paper (PDF/Image) or add instruction (e.g. Hinglish me bna)..."
                }
                className="flex-1 bg-transparent px-2 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
              />

              <button
                type="submit"
                disabled={busy || (!file && !input.trim())}
                className="studio-btn-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-xl disabled:opacity-35"
                aria-label="Send"
              >
                <ArrowUp size={15} />
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-2">
              <div className="flex items-center gap-1.5">
                <div className="studio-segmented inline-flex rounded-lg p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("2x2_a4")}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      layoutMode === "2x2_a4"
                        ? "studio-segment-active"
                        : "text-zinc-500"
                    }`}
                  >
                    2×2 A4
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("a6_booklet")}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      layoutMode === "a6_booklet"
                        ? "studio-segment-active"
                        : "text-zinc-500"
                    }`}
                  >
                    A6 Booklet
                  </button>
                </div>

                <div className="studio-segmented inline-flex rounded-lg p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDensity("compact")}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      density === "compact"
                        ? "studio-segment-active"
                        : "text-zinc-500"
                    }`}
                  >
                    Compact
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity("comfort")}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      density === "comfort"
                        ? "studio-segment-active"
                        : "text-zinc-500"
                    }`}
                  >
                    Comfort
                  </button>
                </div>
              </div>

              {activePaper && !busy && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSend("Convert all answers to Hinglish")}
                    className="rounded-full bg-black/[0.045] px-2.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-black/[0.08] hover:text-zinc-900"
                  >
                    Hinglish me bna
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleSend("Make all answers shorter for quick revision")
                    }
                    className="rounded-full bg-black/[0.045] px-2.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-black/[0.08] hover:text-zinc-900"
                  >
                    Shorten all
                  </button>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
