-- Migration: 20261111103500_fix_attendance_clock_out_status_tampering.sql
-- Description:
-- Fix prevent_attendance_tampering() to allow legitimate shift lifecycle transitions on status
-- and overtime_hours during clock_out (when OLD.clock_out IS NULL AND NEW.clock_out IS NOT NULL),
-- while strictly preserving anti-tampering guards against arbitrary status mutation or closed-shift tampering.

CREATE OR REPLACE FUNCTION public.prevent_attendance_tampering()
RETURNS TRIGGER AS $$
DECLARE
  v_role platform_role;
  v_is_clock_in BOOLEAN;
  v_is_clock_out BOOLEAN;
BEGIN
  -- 1. Anti-tampering validations apply ONLY to row updates.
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

  -- Identify legitimate shift lifecycle transitions
  v_is_clock_in := (OLD.clock_in IS NULL AND NEW.clock_in IS NOT NULL);
  v_is_clock_out := (OLD.clock_out IS NULL AND NEW.clock_out IS NOT NULL);

  -- 2. Core identity and tenant invariants (never mutable by employees)
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify employee_id on attendance records';
  END IF;

  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify company_id on attendance records';
  END IF;

  IF NEW.date IS DISTINCT FROM OLD.date THEN
    RAISE EXCEPTION 'Action Forbidden: You cannot modify the attendance date';
  END IF;

  -- 3. Status modifications: Allowed only during initial clock-in or shift clock-out
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT v_is_clock_in AND NOT v_is_clock_out THEN
      RAISE EXCEPTION 'Action Forbidden: You cannot directly modify attendance status';
    END IF;
  END IF;

  -- 4. Overtime modifications: Allowed only when computing metrics during clock-out
  IF NEW.overtime_hours IS DISTINCT FROM OLD.overtime_hours THEN
    IF NOT v_is_clock_out THEN
      RAISE EXCEPTION 'Action Forbidden: You cannot directly modify overtime hours';
    END IF;
  END IF;

  -- 5. Historical records lock: Employees cannot modify clock times on closed records in the past.
  -- Concluding an open shift / crossover night-shift (v_is_clock_out) is permitted.
  IF OLD.date < CURRENT_DATE AND NOT v_is_clock_out THEN
    IF NEW.clock_in IS DISTINCT FROM OLD.clock_in 
       OR NEW.clock_out IS DISTINCT FROM OLD.clock_out 
       OR NEW.total_hours IS DISTINCT FROM OLD.total_hours THEN
      RAISE EXCEPTION 'Action Forbidden: You cannot modify historical attendance clock times directly. Please submit an attendance regularization request.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

