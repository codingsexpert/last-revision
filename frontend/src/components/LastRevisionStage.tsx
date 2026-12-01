"use client";

import { Check, Download, FileText, Grid2x2, Wand2 } from "lucide-react";
import {
  Badge,
  Bar,
  Button,
  Collapse,
  Meter,
  Stage,
  Window,
  type Act,
} from "@/stageshow-kit";
import "./LastRevisionStage.css";

interface DemoState {
  generated: boolean;
  progress: number;
  exported: boolean;
}

const INITIAL: DemoState = {
  generated: false,
  progress: 0.25,
  exported: false,
};

const POSTER: DemoState = {
  generated: true,
  progress: 1,
  exported: true,
};

async function script(a: Act<DemoState>) {
  await a.wait(650);

  a.mark("generate");
  await a.move("gen-btn");
  await a.click("gen-btn");
  await a.set({ progress: 0.65 });
  await a.wait(320);
  await a.set({ progress: 1, generated: true });
  await a.wait(1100);

  a.mark("export");
  await a.move("export-btn");
  await a.click("export-btn");
  await a.set({ exported: true });
  await a.wait(2600);

  a.mark("reset");
  await a.set(INITIAL);
  await a.wait(500);
}

const DEMO_QUESTIONS = [
  {
    num: "1. (a)",
    marks: "5M",
    title: "Structured Programming vs OOP",
    answer: (
      <>
        <strong>Approach:</strong> Top-down functions vs bottom-up objects ·{" "}
        <strong>Security:</strong> Encapsulation hides internal state.
      </>
    ),
  },
  {
    num: "1. (b)",
    marks: "2M",
    title: "Why main() is always static in Java",
    answer: (
      <>
        <strong>JVM Entry:</strong> Invoked directly on the class before any{" "}
        <strong>object instantiation</strong> occurs.
      </>
    ),
  },
  {
    num: "2. (a)",
    marks: "5M",
    title: "Interfaces vs Abstract Classes",
    answer: (
      <>
        <strong>Multiple Inheritance:</strong> Implements multiple{" "}
        <strong>interfaces</strong>; extends one abstract class.
      </>
    ),
  },
];

export function LastRevisionStage() {
  return (
    <div className="lr-stage-wrap">
      <Stage<DemoState>
        width={760}
        height={380}
        compact={{ below: 560, width: 358, height: 360 }}
        initial={INITIAL}
        poster={POSTER}
        script={script}
        theme="glass"
        accent="#0284c7"
        cursor={{
          at: {
            wide: { at: "gen-btn", x: 0.5, y: 0.5 },
            compact: { at: "gen-btn", x: 0.5, y: 0.5 },
          },
          ripple: true,
        }}
        className="lr-stage"
      >
        {(s) => (
          <>
            <Window
              className="lr-window"
              lead={
                <span className="lr-lead">
                  <FileText size={14} strokeWidth={2} />
                  <span>Java_EndSem_2025.pdf</span>
                </span>
              }
              toolbar={
                <span className="lr-tools">
                  <Button
                    data-target="gen-btn"
                    size="small"
                    variant="secondary"
                    icon={<Wand2 size={12} />}
                  >
                    {s.generated ? "Answered" : "Generate"}
                  </Button>
                  <Button
                    data-target="export-btn"
                    size="small"
                    variant="primary"
                    icon={
                      s.exported ? <Check size={12} /> : <Download size={12} />
                    }
                  >
                    {s.exported ? "Exported PDF" : "Export 2×2 A4"}
                  </Button>
                </span>
              }
            >
              <div className="lr-body">
                <div className="lr-status-bar">
                  <span>
                    {s.exported
                      ? "Ready · 2×2 A4 & A6 Booklet imposed"
                      : s.generated
                      ? "3/3 marks-weighted answers generated"
                      : "3 questions extracted in exact paper order"}
                  </span>
                  <span className="lr-meter-wrap">
                    <Meter
                      value={s.progress}
                      tone={s.exported ? "success" : "accent"}
                    />
                  </span>
                </div>

                <div className="lr-q-list">
                  {DEMO_QUESTIONS.map((q) => (
                    <div key={q.num} className="lr-q-card">
                      <div className="lr-q-top">
                        <div className="lr-q-left">
                          <span className="lr-q-num">{q.num}</span>
                          <span className="lr-q-title">{q.title}</span>
                        </div>
                        <Badge tone={s.generated ? "success" : "neutral"}>
                          {q.marks}
                        </Badge>
                      </div>
                      <Collapse open={s.generated}>
                        <div className="lr-q-ans">{q.answer}</div>
                      </Collapse>
                    </div>
                  ))}
                </div>
              </div>
            </Window>

            <div
              className="lr-satellite ss-glass"
              data-active={s.exported ? "true" : "false"}
            >
              <div className="lr-sat-head">
                <span className="inline-flex items-center gap-1.5">
                  <Grid2x2 size={13} strokeWidth={2} />
                  Sheet 1 · A4 (2×2)
                </span>
                <Badge tone={s.exported ? "success" : "accent"} dot>
                  {s.exported ? "4-up PDF" : "Preview"}
                </Badge>
              </div>

              <div className="lr-sheet-grid">
                {[1, 2, 3, 4].map((p) => (
                  <div key={p} className="lr-sheet-cell">
                    <span className="lr-cell-num">
                      {p === 1
                        ? "1. (a)"
                        : p === 2
                        ? "1. (b)"
                        : p === 3
                        ? "2. (a)"
                        : "2. (b)"}
                    </span>
                    <div className="lr-cell-lines">
                      <Bar w={58} h={4} r={2} tone={3} />
                      <Bar w={70} h={3.5} r={2} tone={2} />
                      <Bar w={48} h={3.5} r={2} tone={2} />
                    </div>
                    <span className="lr-cell-foot">Page {p}</span>
                  </div>
                ))}
              </div>

              <div className="lr-sat-foot">
                <span>75% paper saved</span>
                <strong>A6 Pocket Ready</strong>
              </div>
            </div>
          </>
        )}
      </Stage>
    </div>
  );
}
