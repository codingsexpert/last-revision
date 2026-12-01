"use client";

import { useEffect, useRef, useState } from "react";
import { Check, MessageSquare, Send, X } from "lucide-react";
import {
  sendPaperChat,
  type ChatMessage,
  type QuestionRecord,
} from "@/lib/api";

interface PaperChatPanelProps {
  paperId: string;
  onQuestionsUpdated: (questions: QuestionRecord[]) => void;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  "Convert all answers to Hinglish",
  "Saare answers ko short aur crisp kar do",
  "Add simple examples to each answer",
];

export function PaperChatPanel({
  paperId,
  onQuestionsUpdated,
  onClose,
}: PaperChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, sending]);

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    const historyPayload = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, { role: "user", content: text }]);
    if (!textOverride) setInput("");
    setSending(true);
    setError(null);

    try {
      const res = await sendPaperChat(paperId, text, historyPayload);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.reply,
          updatedCount: res.updated_question_ids.length,
        },
      ]);
      if (res.updated_question_ids.length > 0 && res.questions) {
        onQuestionsUpdated(res.questions);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="studio-window flex h-[620px] flex-col overflow-hidden rounded-2xl lg:sticky lg:top-20">
      <div className="flex items-center justify-between border-b border-black/[0.06] bg-white/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <MessageSquare size={14} />
          </div>
          <div>
            <div className="text-xs font-semibold text-zinc-900">
              AI Revision Chat
            </div>
            <div className="text-[10px] text-zinc-500">
              English default · Hinglish on request
            </div>
          </div>
        </div>
        <button
          onClick={onClose}
          className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          aria-label="Close chat"
        >
          <X size={15} />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="space-y-3 pt-4">
            <p className="text-center text-xs text-zinc-500">
              Ask doubts or tell me how to edit your answers.
            </p>
            <div className="space-y-1.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => handleSend(prompt)}
                  className="studio-card block w-full rounded-xl px-3 py-2 text-left text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50 hover:text-[#0a6de6]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${
                m.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === "user"
                    ? "bg-zinc-900 text-white"
                    : "studio-well text-zinc-800"
                }`}
              >
                <p className="whitespace-pre-wrap">{m.content}</p>
                {m.updatedCount != null && m.updatedCount > 0 && (
                  <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    <Check size={10} />
                    Updated {m.updatedCount} answer(s)
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="studio-well inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs text-zinc-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400" />
            Thinking...
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-rose-500/10 p-2.5 text-[11px] text-rose-700">
            {error}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="border-t border-black/[0.06] bg-white/80 p-3"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask or edit (e.g. hinglish me bna de)..."
            className="studio-input flex-1 rounded-xl px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="studio-btn-accent flex h-8 w-8 shrink-0 items-center justify-center rounded-xl disabled:opacity-40"
            aria-label="Send message"
          >
            <Send size={13} />
          </button>
        </div>
      </form>
    </aside>
  );
}
