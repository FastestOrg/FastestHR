-- Migration: 20261111102500_drop_redundant_insert_tampering_trigger.sql
-- Description: Drop leftover trg_prevent_attendance_tampering_insert trigger on attendance.
-- Anti-tampering validations are only valid on row updates (preventing mutations to historical or locked fields),
-- while row insertions are governed strictly by the RLS policy "Employees can insert own attendance".

DROP TRIGGER IF EXISTS trg_prevent_attendance_tampering_insert ON public.attendance;
