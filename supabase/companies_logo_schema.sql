-- Logo por empresa (data URL base64 o URL externa). Ejecutar en Supabase SQL Editor.
alter table public.companies
  add column if not exists logo text;
