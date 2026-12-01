export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  trace_id: string | null;
  config_loaded: {
    supabase_configured: boolean;
    gemini_configured: boolean;
  };
  supabase?: {
    connected: boolean;
    schema_ready: boolean;
    detail?: string;
  };
}

export interface PaperRecord {
  id: string;
  title: string;
  subject: string;
  exam_mode: string;
  source_file_path: string;
  source_file_type: string;
  layout_mode: "2x2_a4" | "a6_booklet";
  density: "compact" | "comfort";
  output_pdf_path?: string | null;
  created_at: string;
  pipeline_runs?: Array<{
    id: string;
    status: string;
    questions_extracted: number | null;
    created_at: string;
  }>;
}

export interface UploadPaperResponse {
  paper: PaperRecord;
  job_id: string;
  status: string;
  trace_id: string;
}

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE_URL}/health`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Health check failed with status ${res.status}`);
  }
  return res.json();
}

export async function uploadPaper(formData: FormData): Promise<UploadPaperResponse> {
  const res = await fetch(`${API_BASE_URL}/api/papers/upload`, {
    method: "POST",
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Upload failed with status ${res.status}`);
  }
  return data;
}

export interface QuestionRecord {
  id: string;
  paper_id: string;
  order_index: number;
  section: string | null;
  original_number: string;
  marks: number | null;
  is_or_choice: boolean;
  question_text: string;
  answer_md: string | null;
  is_selected: boolean;
}

export interface PaperDetailResponse {
  paper: PaperRecord;
  questions: QuestionRecord[];
}

export interface ExtractResponse {
  paper_id: string;
  job_id: string;
  status: string;
  page_count: number;
  questions_extracted: number;
  extract_ms: number;
  questions: QuestionRecord[];
  trace_id: string;
}

export async function listPapers(): Promise<PaperRecord[]> {
  const res = await fetch(`${API_BASE_URL}/api/papers`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch papers (${res.status})`);
  }
  const data = await res.json();
  return data.papers || [];
}

export async function getPaperDetails(
  paperId: string
): Promise<PaperDetailResponse> {
  const res = await fetch(`${API_BASE_URL}/api/papers/${paperId}`, {
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Failed to load paper (${res.status})`);
  }
  return data;
}

export async function extractPaperQuestions(
  paperId: string
): Promise<ExtractResponse> {
  const res = await fetch(`${API_BASE_URL}/api/papers/${paperId}/extract`, {
    method: "POST",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Extraction failed (${res.status})`);
  }
  return data;
}

export async function updateQuestion(
  questionId: string,
  payload: Partial<
    Pick<
      QuestionRecord,
      | "is_selected"
      | "question_text"
      | "answer_md"
      | "marks"
      | "original_number"
      | "section"
      | "is_or_choice"
    >
  >
): Promise<QuestionRecord> {
  const res = await fetch(`${API_BASE_URL}/api/questions/${questionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Failed to update question (${res.status})`);
  }
  return data.question;
}

export interface GenerateAnswersResponse {
  paper_id: string;
  job_id: string;
  status: string;
  generated_count: number;
  generate_ms: number;
  questions: QuestionRecord[];
  trace_id: string;
}

export async function generatePaperAnswers(
  paperId: string
): Promise<GenerateAnswersResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/papers/${paperId}/generate-answers`,
    { method: "POST" }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.detail || `Answer generation failed (${res.status})`
    );
  }
  return data;
}

export async function regenerateQuestionAnswer(
  questionId: string,
  action: "regenerate" | "shorten" | "simplify"
): Promise<QuestionRecord> {
  const res = await fetch(
    `${API_BASE_URL}/api/questions/${questionId}/regenerate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Regeneration failed (${res.status})`);
  }
  return data.question;
}

export interface ExportPdfResponse {
  paper_id: string;
  job_id: string;
  status: string;
  layout_mode: "2x2_a4" | "a6_booklet";
  density: "compact" | "comfort";
  sheet_count: number;
  mini_page_count: number;
  render_ms: number;
  download_url: string;
  trace_id: string;
}

export async function exportPaperPdf(
  paperId: string,
  layoutMode: "2x2_a4" | "a6_booklet",
  density: "compact" | "comfort" = "compact"
): Promise<ExportPdfResponse> {
  const res = await fetch(`${API_BASE_URL}/api/papers/${paperId}/export-pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ layout_mode: layoutMode, density }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `PDF export failed (${res.status})`);
  }
  return data;
}

export function getPdfDownloadUrl(downloadPath: string): string {
  return `${API_BASE_URL}${downloadPath}`;
}

export function getSheetPreviewUrl(
  paperId: string,
  sheetNum: number,
  layoutMode: "2x2_a4" | "a6_booklet",
  cacheBust?: string
): string {
  const q = new URLSearchParams({ layout_mode: layoutMode });
  if (cacheBust) q.set("v", cacheBust);
  return `${API_BASE_URL}/api/papers/${paperId}/preview-sheet/${sheetNum}?${q.toString()}`;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  updatedCount?: number;
}

export interface PaperChatResponse {
  reply: string;
  updated_question_ids: string[];
  questions: QuestionRecord[];
  trace_id: string;
}

export async function sendPaperChat(
  paperId: string,
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>
): Promise<PaperChatResponse> {
  const res = await fetch(`${API_BASE_URL}/api/papers/${paperId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Chat failed (${res.status})`);
  }
  return data;
}

export type StreamStepEvent = {
  type: "step";
  id: string;
  state: "active" | "done" | "error";
  label: string;
  detail?: string;
  completed?: number;
  total?: number;
  duration_ms?: number;
};

export type StreamEvent =
  | StreamStepEvent
  | { type: "status"; stage?: string; message: string }
  | { type: "questions"; page_count: number; questions: QuestionRecord[] }
  | {
      type: "answer_start";
      question_id: string;
      original_number: string;
      index: number;
      total: number;
    }
  | { type: "answer_delta"; question_id: string; delta: string }
  | { type: "answer_reset"; question_id: string }
  | { type: "answer_done"; question_id: string; answer_md: string }
  | {
      type: "chat_reply";
      reply: string;
      updated_question_ids: string[];
      questions: QuestionRecord[];
    }
  | {
      type: "pdf_ready";
      layout_mode: "2x2_a4" | "a6_booklet";
      density: "compact" | "comfort";
      sheet_count: number;
      mini_page_count: number;
      render_ms?: number;
      questions_count?: number;
      download_url: string;
    }
  | { type: "done"; trace_id?: string; duration_ms?: number }
  | { type: "error"; message: string };

async function consumeSseStream(
  url: string,
  body: unknown,
  onEvent: (ev: StreamEvent) => void
): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || `Stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      const line = part
        .split("\n")
        .find((l) => l.startsWith("data: "));
      if (!line) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) continue;
      try {
        onEvent(JSON.parse(jsonStr) as StreamEvent);
      } catch {
        // Skip malformed chunk
      }
    }
  }
}

export async function streamPaperPipeline(
  paperId: string,
  params: {
    user_instruction?: string;
    layout_mode?: "2x2_a4" | "a6_booklet";
    density?: "compact" | "comfort";
  },
  onEvent: (ev: StreamEvent) => void
): Promise<void> {
  return consumeSseStream(
    `${API_BASE_URL}/api/papers/${paperId}/stream-pipeline`,
    params,
    onEvent
  );
}

export async function streamPaperChat(
  paperId: string,
  params: {
    message: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    layout_mode?: "2x2_a4" | "a6_booklet";
    density?: "compact" | "comfort";
  },
  onEvent: (ev: StreamEvent) => void
): Promise<void> {
  return consumeSseStream(
    `${API_BASE_URL}/api/papers/${paperId}/chat-stream`,
    params,
    onEvent
  );
}

export interface ObservabilitySummary {
  pipeline_metrics: {
    total_runs: number;
    completed_runs: number;
    failed_runs: number;
    success_rate_pct: number;
    avg_extract_ms: number;
    avg_generate_ms: number;
    avg_render_ms: number;
    avg_total_ms: number;
  };
  ai_metrics: {
    total_calls: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_tokens: number;
    total_estimated_cost_usd: number;
    total_retries: number;
    rate_limit_hits: number;
  };
  recent_runs: Array<{
    id: string;
    paper_id: string;
    trace_id: string;
    status: string;
    page_count: number | null;
    questions_extracted: number | null;
    extract_ms: number | null;
    generate_ms: number | null;
    render_ms: number | null;
    total_ms: number | null;
    failed_stage: string | null;
    created_at: string;
  }>;
  recent_ai_calls: Array<{
    id: string;
    trace_id: string;
    stage: string;
    model_name: string;
    prompt_version: string;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    latency_ms: number;
    retry_count: number;
    http_status: number;
    created_at: string;
  }>;
}

export async function fetchObservabilitySummary(): Promise<ObservabilitySummary> {
  const res = await fetch(`${API_BASE_URL}/api/observability/summary`, {
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Failed to load telemetry (${res.status})`);
  }
  return data;
}

export async function bulkSelectQuestions(
  paperId: string,
  isSelected: boolean
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/api/papers/${paperId}/questions/select-all`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_selected: isSelected }),
    }
  );
  if (!res.ok) {
    throw new Error(`Bulk select failed (${res.status})`);
  }
}
