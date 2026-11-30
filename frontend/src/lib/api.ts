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
