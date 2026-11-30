-- ==========================================================
-- Last Revision — Phase 4: Initial Schema & Observability
-- ==========================================================

-- Enable UUID extension if not already enabled
create extension if not exists "pgcrypto";

-- 1. Papers table
create table if not exists public.papers (
    id uuid primary key default gen_random_uuid(),
    user_id uuid null,
    title text not null,
    subject text not null default 'General',
    exam_mode text not null default 'university',
    source_file_path text not null,
    source_file_type text not null,
    layout_mode text not null default '2x2_a4' check (layout_mode in ('2x2_a4', 'a6_booklet')),
    density text not null default 'compact' check (density in ('compact', 'comfort')),
    output_pdf_path text null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 2. Questions table (preserves exact paper sequence & numbering)
create table if not exists public.questions (
    id uuid primary key default gen_random_uuid(),
    paper_id uuid not null references public.papers(id) on delete cascade,
    order_index integer not null,
    section text null,
    original_number text not null,
    marks integer null,
    is_or_choice boolean not null default false,
    question_text text not null,
    answer_md text null,
    is_selected boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists idx_questions_paper_order
    on public.questions (paper_id, order_index);

-- 3. Pipeline Runs (Job-level observability & state machine)
create table if not exists public.pipeline_runs (
    id uuid primary key default gen_random_uuid(),
    paper_id uuid not null references public.papers(id) on delete cascade,
    user_id uuid null,
    trace_id text not null,
    status text not null default 'uploaded'
        check (status in ('uploaded', 'extracting', 'extracted', 'generating', 'generated', 'rendering', 'completed', 'failed')),
    file_size_bytes bigint null,
    page_count integer null,
    questions_extracted integer null,
    extract_ms integer null,
    generate_ms integer null,
    render_ms integer null,
    total_ms integer null,
    failed_stage text null,
    error_message text null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists idx_pipeline_runs_paper_id on public.pipeline_runs (paper_id);
create index if not exists idx_pipeline_runs_trace_id on public.pipeline_runs (trace_id);

-- 4. AI Call Logs (Token, latency & retry telemetry per Gemini call)
create table if not exists public.ai_call_logs (
    id uuid primary key default gen_random_uuid(),
    job_id uuid null references public.pipeline_runs(id) on delete set null,
    paper_id uuid null references public.papers(id) on delete cascade,
    trace_id text not null,
    stage text not null check (stage in ('extract', 'answer', 'regenerate')),
    model_name text not null,
    prompt_version text not null default 'v1',
    input_tokens integer not null default 0,
    output_tokens integer not null default 0,
    total_tokens integer not null default 0,
    estimated_cost_usd numeric(10, 6) not null default 0,
    latency_ms integer not null default 0,
    retry_count integer not null default 0,
    http_status integer not null default 200,
    error_message text null,
    created_at timestamptz not null default now()
);

create index if not exists idx_ai_call_logs_job_id on public.ai_call_logs (job_id);
create index if not exists idx_ai_call_logs_paper_id on public.ai_call_logs (paper_id);
create index if not exists idx_ai_call_logs_trace_id on public.ai_call_logs (trace_id);

-- ==========================================================
-- Row Level Security (RLS)
-- Note: FastAPI uses service_role key which bypasses RLS.
-- Authenticated frontend users only access their own rows.
-- ==========================================================
alter table public.papers enable row level security;
alter table public.questions enable row level security;
alter table public.pipeline_runs enable row level security;
alter table public.ai_call_logs enable row level security;

create policy "Users can view own papers"
    on public.papers for select
    using (auth.uid() = user_id);

create policy "Users can insert own papers"
    on public.papers for insert
    with check (auth.uid() = user_id);

create policy "Users can update own papers"
    on public.papers for update
    using (auth.uid() = user_id);

create policy "Users can view questions for own papers"
    on public.questions for select
    using (
        exists (
            select 1 from public.papers
            where papers.id = questions.paper_id
              and papers.user_id = auth.uid()
        )
    );

create policy "Users can view own pipeline_runs"
    on public.pipeline_runs for select
    using (auth.uid() = user_id);

-- ==========================================================
-- Storage Bucket for Uploaded Question Papers & Output PDFs
-- ==========================================================
insert into storage.buckets (id, name, public)
values ('question-papers', 'question-papers', false)
on conflict (id) do nothing;
