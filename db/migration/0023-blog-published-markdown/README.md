# Blog published Markdown column

Adds `blog_posts.published_markdown` so published blog articles persist their serialized Markdown body once at publish time (mirroring `published_search`) and `/blog/[slug]/llms.txt` reads it without walking the ProseMirror AST on every request.

Apply the schema migration first:

```sh
pnpm db:migrate 0023-blog-published-markdown --env <name>
```

Then preview and run the idempotent backfill for already-published articles:

```sh
node db/scripts/backfill-blog-markdown.mjs --dry-run --env <name>
node db/scripts/backfill-blog-markdown.mjs --env <name>
```

Running the backfill does not change `version`, `updated_at`, or `published_updated_at`.
