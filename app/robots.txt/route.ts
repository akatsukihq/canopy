import config from "@/lib/config/config.ts";

const ALLOW_DIRECTIVES = [
  "Allow: /",
  "Disallow: /admin",
  "Disallow: /admin/",
  "Disallow: /*/admin",
  "Disallow: /*/admin/",
  "Disallow: /api",
  "Disallow: /auth",
  "Disallow: /account",
  "Disallow: /offline",
  "Disallow: /cdn-cgi/",
  "Disallow: /*?q=*",
  "Disallow: /*?returnTo=*",
  "Content-Signal: search=yes, ai-input=yes, ai-train=no",
];

const BLOCK_TRAINING_DIRECTIVES = ["Disallow: /", "Content-Signal: search=no, ai-input=no, ai-train=no"];

const AGENT_GROUPS: readonly { agents: readonly string[]; directives: readonly string[] }[] = [
  { agents: ["*"], directives: ALLOW_DIRECTIVES },
  // AI Search & Citability
  { agents: ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"], directives: ALLOW_DIRECTIVES },
  // User-Triggered Agents
  { agents: ["ChatGPT-User", "Claude-User", "Perplexity-User"], directives: ALLOW_DIRECTIVES },
  // Model Training (aligned with production ai-train=no opt-out)
  {
    agents: ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot"],
    directives: BLOCK_TRAINING_DIRECTIVES,
  },
];

function buildRobotsTxt(appUrl: string): string {
  const groups = AGENT_GROUPS.map(({ agents, directives }) =>
    [...agents.map((agent) => `User-agent: ${agent}`), ...directives].join("\n"),
  );
  const sitemap = new URL("/sitemap.xml", appUrl).toString();
  return `${groups.join("\n\n")}\n\nSitemap: ${sitemap}\n`;
}

export function GET() {
  return new Response(buildRobotsTxt(config.appUrl), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
