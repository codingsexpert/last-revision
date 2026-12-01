"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

interface AnswerRendererProps {
  markdown: string;
  compact?: boolean;
  theme?: "dark" | "paper";
}

export function AnswerRenderer({
  markdown,
  compact = false,
  theme = "dark",
}: AnswerRendererProps) {
  const themeClasses =
    theme === "paper"
      ? "text-slate-800 [&_strong]:text-slate-950 [&_pre]:bg-slate-100 [&_pre]:text-slate-900"
      : "text-slate-200 [&_strong]:text-white [&_pre]:border [&_pre]:border-white/10 [&_pre]:bg-black/35 [&_pre]:text-cyan-100";

  return (
    <div
      className={`prose max-w-none ${themeClasses} ${
        compact
          ? "text-[9.5px] leading-[1.35] [&_p]:my-1 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0.5 [&_pre]:my-1 [&_pre]:p-1.5 [&_pre]:text-[8.5px]"
          : "text-xs leading-relaxed [&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_li]:my-0.5 [&_pre]:my-2 [&_pre]:p-2.5 [&_pre]:text-[11px]"
      } [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_strong]:font-semibold [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:font-mono [&_code]:font-mono`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
