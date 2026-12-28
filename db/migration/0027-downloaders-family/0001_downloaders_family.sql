-- Allow the downloaders tool family in managed_tools.app.

ALTER TABLE managed_tools
  DROP CONSTRAINT IF EXISTS managed_tools_app_check;

ALTER TABLE managed_tools
  ADD CONSTRAINT managed_tools_app_check
  CHECK (app IN ('paperwork', 'devtools', 'media', 'pdf', 'design', 'downloaders'));
