BEGIN;

-- Allow finalizing the temporary "untitled" / "untitled-<8 hex>" slug reserved
-- for AI-generated drafts once a real title is available, before the post has
-- ever been published. All real slugs and published slugs remain immutable.
-- Safe to re-run.
CREATE OR REPLACE FUNCTION prevent_blog_slug_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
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
