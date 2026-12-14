-- Expand managed_tools.app to support dedicated pdf and design families,
-- and add ON UPDATE CASCADE to foreign keys referencing managed_tools(tool_id)
-- so moving tools across families preserves tool_content and tool_saves atomically.

ALTER TABLE managed_tools
  DROP CONSTRAINT IF EXISTS managed_tools_app_check;

ALTER TABLE managed_tools
  ADD CONSTRAINT managed_tools_app_check
  CHECK (app IN ('paperwork', 'devtools', 'media', 'pdf', 'design'));

ALTER TABLE tool_content
  DROP CONSTRAINT IF EXISTS tool_content_tool_id_fkey;

ALTER TABLE tool_content
  ADD CONSTRAINT tool_content_tool_id_fkey
  FOREIGN KEY (tool_id) REFERENCES managed_tools(tool_id)
  ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE tool_saves
  DROP CONSTRAINT IF EXISTS tool_saves_tool_id_fkey;

ALTER TABLE tool_saves
  ADD CONSTRAINT tool_saves_tool_id_fkey
  FOREIGN KEY (tool_id) REFERENCES managed_tools(tool_id)
  ON UPDATE CASCADE ON DELETE CASCADE;

DO $$
BEGIN
  IF to_regclass('tool_content_drafts') IS NOT NULL THEN
    ALTER TABLE tool_content_drafts
      DROP CONSTRAINT IF EXISTS tool_content_drafts_tool_id_fkey;
    ALTER TABLE tool_content_drafts
      ADD CONSTRAINT tool_content_drafts_tool_id_fkey
      FOREIGN KEY (tool_id) REFERENCES managed_tools(tool_id)
      ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
END $$;
