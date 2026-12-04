CREATE TABLE IF NOT EXISTS tool_data_migrations (
  id          text        PRIMARY KEY,
  scope       text        NOT NULL,
  tool_id     text,
  format      text        NOT NULL,
  checksum    text        NOT NULL,
  summary     text,
  applied_by  text,
  duration_ms integer     NOT NULL DEFAULT 0,
  applied_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tool_data_migrations_scope_check CHECK (
    (scope = 'tool' AND tool_id IS NOT NULL)
    OR (scope = 'global' AND tool_id IS NULL)
  ),
  CONSTRAINT tool_data_migrations_format_check CHECK (
    format IN ('json', 'mjs')
  )
);

CREATE INDEX IF NOT EXISTS tool_data_migrations_tool_id_idx
  ON tool_data_migrations (tool_id, applied_at DESC)
  WHERE tool_id IS NOT NULL;
