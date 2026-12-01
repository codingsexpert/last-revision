-- Allow 'chat' stage in ai_call_logs
alter table public.ai_call_logs
    drop constraint if exists ai_call_logs_stage_check;

alter table public.ai_call_logs
    add constraint ai_call_logs_stage_check
    check (stage in ('extract', 'answer', 'regenerate', 'chat'));
