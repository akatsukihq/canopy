BEGIN;

-- Allow explicit slug updates from the audited updateBlogSlug mutation using a
-- transaction-local PostgreSQL setting (`set_config('app.allow_blog_slug_update', 'on', true)`),
-- while continuing to block accidental or direct slug changes and still allowing
-- placeholder "untitled" / "untitled-<8 hex>" drafts to finalize on first title.
-- Safe to re-run.
CREATE OR REPLACE FUNCTION prevent_blog_slug_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    IF current_setting('app.allow_blog_slug_update', true) = 'on' THEN
      RETURN NEW;
    END IF;
    IF OLD.first_published_at IS NULL
      AND OLD.published_revision_id IS NULL
      AND (OLD.slug = 'untitled' OR OLD.slug ~ '^untitled-[0-9a-f]{8}$')
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Blog slug is immutable after creation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
