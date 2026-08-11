-- ============================================================
-- Broadcast lifecycle: paused / cancelled states + cron index.
--
-- Expands broadcasts.status to support queue control without
-- breaking existing rows (draft/scheduled/sending/sent/failed).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcasts DROP CONSTRAINT IF EXISTS broadcasts_status_check;

ALTER TABLE broadcasts ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN (
    'draft',
    'scheduled',
    'sending',
    'paused',
    'cancelled',
    'sent',
    'failed'
  ));

CREATE INDEX IF NOT EXISTS idx_broadcasts_status_scheduled_at
  ON broadcasts (status, scheduled_at);
