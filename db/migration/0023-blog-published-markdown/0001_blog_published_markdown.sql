-- Materialized Markdown body for published blog articles (serves /blog/[slug]/llms.txt without read-time AST traversal).
ALTER TABLE blog_posts
  ADD COLUMN IF NOT EXISTS published_markdown text;
