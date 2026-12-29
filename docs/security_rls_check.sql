-- ============================================================================
-- MY PUMP ERP — Supabase Security & RLS Verification Script
-- Target Table: public.pump_station_data
-- Purpose: Run in Supabase SQL Editor (Read-Only Checks) to verify RLS is ON,
--          policies enforce auth.uid() = user_id, and anon/public has no access.
-- ============================================================================

-- 1. Check whether Row Level Security (RLS) is ENABLED on public.pump_station_data
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'pump_station_data';

-- 2. Inspect all RLS policies on public.pump_station_data
-- Expected: Policies for SELECT, INSERT, UPDATE, DELETE targeting role 'authenticated'
--           with USING (auth.uid() = user_id) and/or WITH CHECK (auth.uid() = user_id).
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'pump_station_data'
ORDER BY cmd, policyname;

-- 3. Check table-level SQL grants (verify 'anon' / 'PUBLIC' do NOT have write/read bypasses)
SELECT
  grantee,
  privilege_type,
  is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'pump_station_data'
ORDER BY grantee, privilege_type;

-- 4. Sanity check for orphan rows missing user_id (should return 0 rows)
SELECT COUNT(*) AS rows_missing_user_id
FROM public.pump_station_data
WHERE user_id IS NULL;

-- ============================================================================
-- OPTIONAL REMEDIATION TEMPLATE (Review before uncommenting & executing!)
-- Run ONLY if checks #1-#3 reveal missing RLS or missing per-operation policies.
-- ============================================================================
/*
ALTER TABLE public.pump_station_data ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pump_station_data FROM anon;
REVOKE ALL ON TABLE public.pump_station_data FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pump_station_data TO authenticated;

DROP POLICY IF EXISTS "Users can view own station data" ON public.pump_station_data;
CREATE POLICY "Users can view own station data"
  ON public.pump_station_data
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own station data" ON public.pump_station_data;
CREATE POLICY "Users can insert own station data"
  ON public.pump_station_data
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own station data" ON public.pump_station_data;
CREATE POLICY "Users can update own station data"
  ON public.pump_station_data
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own station data" ON public.pump_station_data;
CREATE POLICY "Users can delete own station data"
  ON public.pump_station_data
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
*/
