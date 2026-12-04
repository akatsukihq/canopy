BEGIN;

-- A run can pause to wait for registered browser frontend actions to execute and return tool results.
-- Pending calls and the provider loop state live in assistant_runs.continuation. Safe to re-run.
ALTER TABLE assistant_runs DROP CONSTRAINT IF EXISTS assistant_runs_status_check;
ALTER TABLE assistant_runs ADD CONSTRAINT assistant_runs_status_check
  CHECK(status IN ('queued','running','completed','failed','cancelled','unknown','awaiting-approval','awaiting-client-action'));

COMMIT;
