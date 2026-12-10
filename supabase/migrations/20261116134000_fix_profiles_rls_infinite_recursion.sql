-- Migration: 20261116134000_fix_profiles_rls_infinite_recursion.sql
-- Description:
-- Fix infinite recursion detected in policy for relation "profiles" (PostgreSQL error 42P17).
-- 1. Helper functions (is_super_admin, is_company_admin, is_admin_or_hr, get_user_company_id, get_user_platform_role)
--    were previously LANGUAGE sql, which allowed the Postgres query rewriter to inline them and evaluate
--    their subqueries against public.profiles inside public.profiles' own RLS policies.
-- 2. "Admins can update profiles in company" contained an explicit subquery against public.profiles
--    directly in its USING expression: `(SELECT profiles_1.platform_role FROM profiles profiles_1 WHERE ...)`.
-- 3. We convert all helper functions to LANGUAGE plpgsql SECURITY DEFINER (which prevents inlining and
--    executes as owner with BYPASSRLS) and rewrite the profiles policies to use these safe helpers.
-- 4. Provide a dedicated assign_recruitment_team_role RPC for administrative role management.

-- ==============================================================================
-- 1. Convert RLS helper functions to PL/pgSQL SECURITY DEFINER to prevent inlining
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.jwt() -> 'user_metadata' ->> 'platform_role', '') = 'super_admin' THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles 
    WHERE id = auth.uid() 
      AND platform_role = 'super_admin'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_company_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.jwt() -> 'user_metadata' ->> 'platform_role', '') = 'company_admin' THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles 
    WHERE id = auth.uid() 
      AND platform_role = 'company_admin'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_hr()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (auth.jwt() -> 'user_metadata' ->> 'platform_role') IN ('company_admin', 'hr_manager', 'super_admin') THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles 
    WHERE id = auth.uid() 
      AND platform_role IN ('company_admin', 'hr_manager', 'super_admin')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_company_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company_id uuid;
BEGIN
  -- 1. In-memory check from JWT metadata
  v_company_id := NULLIF(auth.jwt() -> 'user_metadata' ->> 'company_id', '')::uuid;
  IF v_company_id IS NOT NULL THEN
    RETURN v_company_id;
  END IF;

  -- 2. Query profiles directly with owner privileges (RLS bypassed internally)
  SELECT company_id INTO v_company_id
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_company_id IS NOT NULL THEN
    RETURN v_company_id;
  END IF;

  -- 3. Fallback to employees table
  SELECT company_id INTO v_company_id
  FROM public.employees
  WHERE user_id = auth.uid() AND deleted_at IS NULL
  LIMIT 1;

  RETURN v_company_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_platform_role()
RETURNS platform_role
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role platform_role;
BEGIN
  -- 1. In-memory check from JWT metadata
  v_role := NULLIF(auth.jwt() -> 'user_metadata' ->> 'platform_role', '')::platform_role;
  IF v_role IS NOT NULL THEN
    RETURN v_role;
  END IF;

  -- 2. Query profiles directly with owner privileges (RLS bypassed internally)
  SELECT platform_role INTO v_role
  FROM public.profiles
  WHERE id = auth.uid();

  RETURN v_role;
END;
$$;

-- ==============================================================================
-- 2. Re-create public.profiles RLS policies cleanly without circular subqueries
-- ==============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Super admins can manage all profiles
DROP POLICY IF EXISTS "Super admins can do everything with profiles" ON public.profiles;
CREATE POLICY "Super admins can do everything with profiles"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- Admins and HR Managers can update profiles within their company
DROP POLICY IF EXISTS "Admins can update profiles in company" ON public.profiles;
CREATE POLICY "Admins can update profiles in company"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (
    company_id = public.get_user_company_id()
    AND public.is_admin_or_hr()
  )
  WITH CHECK (
    company_id = public.get_user_company_id()
    AND public.is_admin_or_hr()
  );

-- Users can view their own profile
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

-- Users can view other profiles in their company
DROP POLICY IF EXISTS "Users can view profiles in their company" ON public.profiles;
CREATE POLICY "Users can view profiles in their company"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (company_id = public.get_user_company_id());

-- Users can update their own profile
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- Users can insert their own profile
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

-- ==============================================================================
-- 3. Dedicated RPC for administrative recruitment/team role assignments
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.assign_recruitment_team_role(
  p_user_id UUID,
  p_role platform_role,
  p_manager_id UUID DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_company_id UUID;
  v_target_company_id UUID;
BEGIN
  -- 1. Ensure caller is authorized (company_admin, hr_manager, or super_admin)
  IF NOT public.is_admin_or_hr() THEN
    RAISE EXCEPTION 'Action Forbidden: Only company admins or HR managers can assign team roles';
  END IF;

  v_caller_company_id := public.get_user_company_id();

  -- 2. Verify target belongs to caller's company (unless super admin)
  SELECT company_id INTO v_target_company_id
  FROM public.profiles
  WHERE id = p_user_id;

  IF v_target_company_id IS NULL THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  IF NOT public.is_super_admin() AND v_target_company_id <> v_caller_company_id THEN
    RAISE EXCEPTION 'Action Forbidden: Target user belongs to another organization';
  END IF;

  -- 3. Update the profile
  UPDATE public.profiles
  SET 
    platform_role = p_role,
    manager_id = p_manager_id
  WHERE id = p_user_id;
END;
$$;