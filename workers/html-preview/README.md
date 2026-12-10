# Isolated HTML Compiler Preview Host (Cloudflare Pages)

Static preview runner for Canopy's HTML Compiler (`tools/html-compiler`).

Because Canopy sets cross-subdomain auth cookies (`crossSubDomainCookies` on `smarttools.lol`), user HTML previews **must** run on a completely separate registrable domain (such as `*.pages.dev`, never a `*.smarttools.lol` subdomain). Running on a separate origin lets the preview iframe safely include `allow-same-origin`, enabling `localStorage`, `sessionStorage`, `IndexedDB`, and third-party widgets without exposing Canopy's origin, DOM, or cookies.

## Deploy on Cloudflare Pages

### Option A — CLI (Fastest)

```bash
npx wrangler login
pnpm preview:deploy
```

This creates/updates `https://canopy-compiler-preview.pages.dev` (no account username in the URL).

### Option B — Cloudflare Dashboard (Git auto-deploy)

1. Go to **Cloudflare Dashboard -> Workers & Pages -> Create** and click **"Looking to deploy Pages? Get started"** at the bottom.
2. Connect this repository and configure:
   - **Project name:** `canopy-compiler-preview`
   - **Production branch:** `main`
   - **Framework preset:** `None`
   - **Build command:** *(leave empty)*
   - **Build output directory:** `workers/html-preview/public`
3. Click **Save and Deploy**.

Then set `NEXT_PUBLIC_HTML_PREVIEW_ORIGIN=https://canopy-compiler-preview.pages.dev` in Canopy's **build-time** environment and redeploy Canopy.

## Local Development

1. Start the Pages preview server on a cross-site origin (`127.0.0.1:5001` vs `localhost:5000`):

   ```bash
   pnpm preview:dev
   ```

2. Add to your root `.env` and restart `pnpm dev`:

   ```env
   NEXT_PUBLIC_HTML_PREVIEW_ORIGIN=http://127.0.0.1:5001
   ```
