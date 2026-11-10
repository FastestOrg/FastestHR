-- Migration: 20261110180000_fix_attendance_clock_in_tampering_trigger.sql
-- Description:
-- 1. Ensure columns device_info and is_late exist on public.attendance.
-- 2. Harden prevent_attendance_tampering() to strictly guard against TG_OP <> 'UPDATE'.
--    On INSERT, OLD is NULL, causing NEW.employee_id IS DISTINCT FROM OLD.employee_id to evaluate
--    to true and throw "Action Forbidden: You cannot modify employee_id on attendance records".
-- 3. Ensure trg_prevent_attendance_tampering is strictly attached BEFORE UPDATE ON public.attendance.
-- 4. Upgrade record_clock_in() to handle pre-existing draft/absent rows, accept location_id and status directly,
--    and resolve company timezone.
-- 5. Upgrade record_clock_out() to accept location_id and status directly.

-- 1. Schema Upgrades: ensure columns exist
ALTER TABLE public.attendance 
  ADD COLUMN IF NOT EXISTS device_info JSONB DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_late BOOLEAN DEFAULT false;

-- 2. Fix prevent_attendance_tampering trigger function
CREATE OR REPLACE FUNCTION public.prevent_attendance_tampering()
RETURNS TRIGGER AS $$
DECLARE
  v_role platform_role;
BEGIN
  -- Strict guard: Anti-tampering validations apply ONLY to row updates.
  -- On INSERT, OLD is unassigned/NULL; evaluating OLD.* would immediately fail.
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;

  SELECT platform_role INTO v_role
  FROM public.profiles
  WHERE id = (SELECT auth.uid());

  -- Admins and HR managers can perform administrative updates/overrides
  IF v_role IN ('super_admin', 'company_admin', 'hr_manager') THEN
    RETURN NEW;
  END IF;

  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify employee_id on attendance records';
  END IF;

  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify company_id on attendance records';
  END IF;

  IF NEW.date IS DISTINCT FROM OLD.date THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify the attendance date';
  END IF;

  -- Allow updating status during first clock-in if OLD.clock_in was NULL (e.g. updating pre-created absent/draft record)
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.clock_in IS NOT NULL THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot directly modify attendance status';
  END IF;

  IF NEW.overtime_hours IS DISTINCT FROM OLD.overtime_hours THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot directly modify overtime hours';
  END IF;

  -- Historical attendance lock: employees cannot modify clock times for days in the past
  IF OLD.date < CURRENT_DATE THEN
    IF NEW.clock_in IS DISTINCT FROM OLD.clock_in 
       OR NEW.clock_out IS DISTINCT FROM OLD.clock_out 
       OR NEW.total_hours IS DISTINCT FROM OLD.total_hours THEN
      RAISE EXCEPTION 'Action Forbidden: You cannot modify historical attendance clock times directly. Please submit an attendance regularization request.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- 3. Re-create trigger strictly on BEFORE UPDATE
DROP TRIGGER IF EXISTS trg_prevent_attendance_tampering ON public.attendance;
CREATE TRIGGER trg_prevent_attendance_tampering
  BEFORE UPDATE ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_attendance_tampering();

-- 4. Server-Side Clock Authority: record_clock_in
DROP FUNCTION IF EXISTS public.record_clock_in(UUID, JSONB, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.record_clock_in(UUID, JSONB, TEXT, JSONB, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.record_clock_in(
  p_employee_id UUID,
  p_location JSONB DEFAULT NULL,
  p_ip_address TEXT DEFAULT NULL,
  p_device_info JSONB DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_location_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_caller_role platform_role;
  v_caller_company_id UUID;
  v_emp_company_id UUID;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_comp_tz TEXT := 'UTC';
  v_today DATE;
  v_existing_record public.attendance%ROWTYPE;
  v_new_record public.attendance%ROWTYPE;
  v_shift_start TIME := '09:00:00';
  v_grace_mins INT := 15;
  v_is_late BOOLEAN := false;
  v_company_settings JSONB;
  v_status_to_set public.attendance_status := 'present';
  v_resolved_location_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
  END IF;

  SELECT platform_role, company_id INTO v_caller_role, v_caller_company_id
  FROM public.profiles WHERE id = v_user_id;

  SELECT company_id INTO v_emp_company_id
  FROM public.employees WHERE id = p_employee_id AND deleted_at IS NULL;

  IF v_emp_company_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Employee not found');
  END IF;

  -- Verify tenant boundary: caller must be employee themselves OR staff in the same company
  IF v_caller_role <> 'super_admin' AND v_caller_company_id <> v_emp_company_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Company mismatch');
  END IF;

  -- Non-admin callers can only clock in for their own employee profile
  IF v_caller_role NOT IN ('super_admin', 'company_admin', 'hr_manager') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.employees 
      WHERE id = p_employee_id AND user_id = v_user_id AND deleted_at IS NULL
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Forbidden: You can only clock in for yourself');
    END IF;
  END IF;

  -- Fetch company settings and timezone
  SELECT timezone, attendance_settings INTO v_comp_tz, v_company_settings
  FROM public.companies WHERE id = v_emp_company_id;

  v_comp_tz := COALESCE(v_comp_tz, 'UTC');
  v_today := (v_now AT TIME ZONE v_comp_tz)::date;

  -- Determine late grace and handling
  IF v_company_settings IS NOT NULL AND v_company_settings->>'late_grace_period_mins' IS NOT NULL THEN
    v_grace_mins := (v_company_settings->>'late_grace_period_mins')::INT;
  END IF;

  -- Check if late relative to shift start + grace
  IF ((v_now AT TIME ZONE v_comp_tz)::time > (v_shift_start + (v_grace_mins || ' minutes')::interval)) THEN
    v_is_late := true;
  END IF;

  -- Determine status
  IF p_status IS NOT NULL AND p_status IN ('present', 'late', 'half_day', 'absent') THEN
    v_status_to_set := p_status::public.attendance_status;
  ELSIF v_is_late THEN
    v_status_to_set := 'late'::public.attendance_status;
  ELSE
    v_status_to_set := 'present'::public.attendance_status;
  END IF;

  -- Resolve location_id
  v_resolved_location_id := COALESCE(
    p_location_id,
    NULLIF(p_location->'gps'->>'location_id', '')::UUID,
    NULLIF(p_location->>'location_id', '')::UUID
  );

  -- Check for existing record on today's date
  SELECT * INTO v_existing_record
  FROM public.attendance
  WHERE employee_id = p_employee_id AND date = v_today
  LIMIT 1;

  IF v_existing_record.id IS NOT NULL THEN
    -- If already clocked in with a clock_in timestamp, reject duplicate punch
    IF v_existing_record.clock_in IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Already clocked in today', 'id', v_existing_record.id);
    END IF;

    -- Update pre-existing record (e.g. absent/draft placeholder)
    UPDATE public.attendance
    SET
      clock_in = v_now,
      clock_in_location = p_location,
      clock_in_ip = p_ip_address,
      device_info = p_device_info,
      location_id = COALESCE(v_resolved_location_id, v_existing_record.location_id),
      status = v_status_to_set,
      is_late = v_is_late,
      updated_at = v_now
    WHERE id = v_existing_record.id
    RETURNING * INTO v_new_record;
  ELSE
    -- Insert new attendance record
    INSERT INTO public.attendance (
      company_id,
      employee_id,
      date,
      clock_in,
      clock_in_location,
      clock_in_ip,
      device_info,
      location_id,
      status,
      is_late
    ) VALUES (
      v_emp_company_id,
      p_employee_id,
      v_today,
      v_now,
      p_location,
      p_ip_address,
      p_device_info,
      v_resolved_location_id,
      v_status_to_set,
      v_is_late
    )
    RETURNING * INTO v_new_record;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_new_record.id,
    'clock_in', v_new_record.clock_in,
    'date', v_new_record.date,
    'is_late', v_new_record.is_late,
    'status', v_new_record.status
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_clock_in(UUID, JSONB, TEXT, JSONB, TEXT, UUID) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.record_clock_in(UUID, JSONB, TEXT, JSONB, TEXT, UUID) TO authenticated, service_role;

-- 5. Server-Side Clock Authority: record_clock_out
DROP FUNCTION IF EXISTS public.record_clock_out(UUID, JSONB);
DROP FUNCTION IF EXISTS public.record_clock_out(UUID, JSONB, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.record_clock_out(
  p_attendance_id UUID,
  p_location JSONB DEFAULT NULL,
  p_location_id UUID DEFAULT NULL,
  p_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_caller_role platform_role;
  v_caller_company_id UUID;
  v_record public.attendance;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_final_break_minutes INT;
  v_total_hours NUMERIC;
  v_overtime_hours NUMERIC := 0;
  v_shift_hours NUMERIC := 9;
  v_status_to_set public.attendance_status;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_record
  FROM public.attendance WHERE id = p_attendance_id;

  IF v_record.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Attendance record not found');
  END IF;

  IF v_record.clock_out IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already clocked out');
  END IF;

  SELECT platform_role, company_id INTO v_caller_role, v_caller_company_id
  FROM public.profiles WHERE id = v_user_id;

  IF v_caller_role <> 'super_admin' AND v_caller_company_id <> v_record.company_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Company mismatch');
  END IF;

  v_final_break_minutes := COALESCE(v_record.break_minutes, 0);

  -- If currently on active break, finalize it using server time
  IF v_record.active_break_start IS NOT NULL THEN
    v_final_break_minutes := v_final_break_minutes + GREATEST(1, ROUND(EXTRACT(EPOCH FROM (v_now - v_record.active_break_start)) / 60)::INT);
  END IF;

  -- Calculate total hours on server: (now - clock_in) - break
  v_total_hours := GREATEST(0, (EXTRACT(EPOCH FROM (v_now - v_record.clock_in)) / 3600.0) - (v_final_break_minutes / 60.0));
  v_total_hours := ROUND(v_total_hours, 2);

  IF v_total_hours > v_shift_hours THEN
    v_overtime_hours := ROUND(v_total_hours - v_shift_hours, 2);
  END IF;

  v_status_to_set := v_record.status;
  IF p_status IS NOT NULL AND p_status IN ('present', 'late', 'half_day', 'absent') THEN
    v_status_to_set := p_status::public.attendance_status;
  END IF;

  UPDATE public.attendance
  SET
    clock_out = v_now,
    clock_out_location = p_location,
    location_id = COALESCE(p_location_id, v_record.location_id),
    status = v_status_to_set,
    break_minutes = v_final_break_minutes,
    active_break_start = NULL,
    total_hours = v_total_hours,
    overtime_hours = v_overtime_hours,
    updated_at = v_now
  WHERE id = p_attendance_id
  RETURNING * INTO v_record;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_record.id,
    'clock_out', v_record.clock_out,
    'total_hours', v_record.total_hours,
    'overtime_hours', v_record.overtime_hours,
    'break_minutes', v_record.break_minutes,
    'status', v_record.status
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_clock_out(UUID, JSONB, UUID, TEXT) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.record_clock_out(UUID, JSONB, UUID, TEXT) TO authenticated, service_role;

