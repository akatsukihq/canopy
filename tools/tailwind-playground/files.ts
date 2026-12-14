/**
 * Serialization, Tailwind CSS v4 Play CDN document builder, and instant
 * starter templates for Tailwind Playground.
 */

export const TAILWIND_BROWSER_CDN = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4";

export type TailwindFiles = {
  readonly html: string;
  readonly css: string;
};

export type TailwindTemplateKey = "hero-card" | "pricing-grid" | "dashboard-kpi" | "auth-form";

export type TailwindTemplate = {
  readonly key: TailwindTemplateKey;
  readonly label: string;
  readonly files: TailwindFiles;
};

export const TAILWIND_TEMPLATES: readonly TailwindTemplate[] = [
  {
    key: "hero-card",
    label: "Editorial Studio",
    files: {
      html: `<main class="relative min-h-screen overflow-hidden bg-ink text-white flex items-center justify-center p-5 sm:p-8">
  <!-- Ambient studio atmosphere & sculptural light fields -->
  <div class="pointer-events-none absolute inset-0 bg-studio-grid opacity-40"></div>
  <div class="pointer-events-none absolute -top-28 -left-24 size-96 rounded-full bg-aurora/30 blur-3xl animate-float-slow"></div>
  <div class="pointer-events-none absolute -bottom-32 -right-20 size-[28rem] rounded-full bg-ember/25 blur-3xl animate-float-delayed"></div>
  <div class="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 size-80 rounded-full bg-cyan-400/10 blur-3xl"></div>

  <!-- Editorial glass showcase frame -->
  <section class="relative w-full max-w-2xl rounded-[2rem] border border-white/12 bg-white/[0.04] p-6 sm:p-9 shadow-[0_32px_90px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
    <!-- Top specular rim -->
    <div class="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"></div>

    <!-- Micro header bar -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[11px] font-medium tracking-widest uppercase text-white/80">
        <span class="relative flex size-2">
          <span class="absolute inline-flex size-full animate-ping rounded-full bg-ember opacity-75"></span>
          <span class="relative inline-flex size-2 rounded-full bg-ember"></span>
        </span>
        Atelier · Edition 04
      </div>

      <div class="flex items-center gap-2 font-mono text-[11px] text-white/45">
        <span class="flex items-center -space-x-1">
          <span class="size-3 rounded-full bg-aurora ring-2 ring-ink"></span>
          <span class="size-3 rounded-full bg-ember ring-2 ring-ink"></span>
          <span class="size-3 rounded-full bg-teal-300 ring-2 ring-ink"></span>
        </span>
        <span>OKLCH · v4</span>
      </div>
    </div>

    <!-- Sculptural display headline -->
    <h1 class="mt-6 text-4xl sm:text-5xl font-semibold leading-[1.06] tracking-tight text-balance">
      <span class="bg-gradient-to-b from-white via-white to-white/65 bg-clip-text text-transparent">
        Craft interfaces with
      </span>
      <span class="block font-editorial italic font-normal bg-gradient-to-r from-amber-200 via-rose-200 to-indigo-300 bg-clip-text text-transparent">
        luminous precision.
      </span>
    </h1>

    <p class="mt-4 max-w-lg text-sm sm:text-[15px] leading-relaxed text-white/60">
      Compose responsive art direction with utility classes, custom
      <code class="rounded-md border border-white/10 bg-white/[0.07] px-1.5 py-0.5 font-mono text-xs text-amber-200/90">@theme</code>
      tokens in CSS, and fluid glass layers — compiled live as you type.
    </p>

    <!-- Tactile artistic bento row -->
    <div class="mt-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
      <!-- Swatch harmony tile -->
      <article class="group rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition duration-300 hover:border-white/20 hover:bg-white/[0.07]">
        <div class="flex items-center justify-between text-[11px] text-white/45 font-mono">
          <span>PALETTE</span>
          <span>01</span>
        </div>
        <div class="mt-4 flex items-end gap-1.5 h-12">
          <span class="flex-1 h-full rounded-lg bg-gradient-to-t from-indigo-600 to-violet-400 transition-transform duration-300 group-hover:-translate-y-1"></span>
          <span class="flex-1 h-10 rounded-lg bg-gradient-to-t from-rose-500 to-amber-300 transition-transform duration-300 delay-75 group-hover:-translate-y-1.5"></span>
          <span class="flex-1 h-8 rounded-lg bg-gradient-to-t from-teal-500 to-cyan-200 transition-transform duration-300 delay-100 group-hover:-translate-y-1"></span>
        </div>
        <p class="mt-3 text-xs font-medium text-white/85">Chromatic tokens</p>
      </article>

      <!-- Orbital geometry tile -->
      <article class="group rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition duration-300 hover:border-white/20 hover:bg-white/[0.07]">
        <div class="flex items-center justify-between text-[11px] text-white/45 font-mono">
          <span>MOTION</span>
          <span>02</span>
        </div>
        <div class="mt-3 relative grid place-items-center h-13">
          <span class="absolute size-12 rounded-full border border-dashed border-white/20 animate-spin [animation-duration:18s]"></span>
          <span class="absolute size-8 rounded-full bg-gradient-to-tr from-aurora/60 to-ember/70 blur-[1px] transition-transform duration-500 group-hover:scale-110"></span>
          <span class="relative size-3 rounded-full bg-white shadow-[0_0_16px_rgba(255,255,255,0.9)]"></span>
        </div>
        <p class="mt-3 text-xs font-medium text-white/85">Fluid atmosphere</p>
      </article>

      <!-- Typographic specimen tile -->
      <article class="group rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition duration-300 hover:border-white/20 hover:bg-white/[0.07]">
        <div class="flex items-center justify-between text-[11px] text-white/45 font-mono">
          <span>TYPE</span>
          <span>03</span>
        </div>
        <div class="mt-2 flex items-baseline justify-between h-14">
          <span class="font-editorial italic text-4xl leading-none bg-gradient-to-br from-white to-white/50 bg-clip-text text-transparent transition-transform duration-300 group-hover:scale-105">
            Aa
          </span>
          <span class="font-mono text-[11px] text-white/45">1.06 / -0.03</span>
        </div>
        <p class="mt-3 text-xs font-medium text-white/85">Editorial contrast</p>
      </article>
    </div>

    <!-- Action footer -->
    <div class="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="group inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-xs sm:text-sm font-semibold text-ink shadow-[0_8px_28px_rgba(255,255,255,0.18)] transition hover:bg-amber-100 active:scale-[0.98]">
          Start sculpting
          <span class="transition-transform group-hover:translate-x-0.5">→</span>
        </button>
        <button class="rounded-full border border-white/15 bg-white/[0.05] px-4 py-2.5 text-xs sm:text-sm font-medium text-white/85 transition hover:border-white/30 hover:bg-white/[0.1]">
          Inspect @theme
        </button>
      </div>

      <span class="font-mono text-[11px] text-white/40">1280 × 720 · live</span>
    </div>
  </section>
</main>
`,
      css: `/* Tailwind CSS v4 @theme tokens & studio atmosphere */
@theme {
  --color-ink: oklch(0.14 0.02 265);
  --color-aurora: oklch(0.62 0.24 275);
  --color-ember: oklch(0.75 0.19 42);
  --font-editorial: Georgia, "Times New Roman", serif;
}

.bg-studio-grid {
  background-image: radial-gradient(rgba(255, 255, 255, 0.16) 1px, transparent 1px);
  background-size: 24px 24px;
  mask-image: radial-gradient(ellipse 75% 70% at 50% 45%, black 30%, transparent 100%);
}

@keyframes float-slow {
  0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
  50% { transform: translate3d(18px, -14px, 0) scale(1.06); }
}

.animate-float-slow {
  animation: float-slow 11s ease-in-out infinite;
}

.animate-float-delayed {
  animation: float-slow 13s ease-in-out -4s infinite reverse;
}
`,
    },
  },
  {
    key: "pricing-grid",
    label: "Pricing Grid",
    files: {
      html: `<main class="relative min-h-screen overflow-hidden bg-gallery px-5 py-12 sm:px-8 text-stone-950">
  <!-- Subtle architectural paper grid & warm light wash -->
  <div class="pointer-events-none absolute inset-0 bg-paper-grid opacity-60"></div>
  <div class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-[38rem] rounded-full bg-amber-300/25 blur-3xl"></div>

  <div class="relative mx-auto max-w-5xl">
    <header class="text-center">
      <span class="inline-flex items-center gap-2 rounded-full border border-stone-300/80 bg-white/80 px-3.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-stone-600 backdrop-blur">
        <span class="size-1.5 rounded-full bg-amber-500"></span>
        Membership · 2026
      </span>
      <h1 class="mt-4 text-4xl sm:text-5xl font-semibold tracking-tight text-stone-950">
        Plans sculpted for
        <span class="font-editorial italic font-normal text-stone-600">every stage</span>
      </h1>
      <p class="mx-auto mt-3 max-w-md text-sm text-stone-600">
        Transparent pricing with zero seat surprises. Switch tiers or export your full workspace anytime.
      </p>
    </header>

    <div class="mt-10 grid gap-5 md:grid-cols-3 md:items-stretch">
      <!-- Atelier / Starter -->
      <article class="flex flex-col rounded-[1.75rem] border border-stone-200/90 bg-white/85 p-7 shadow-[0_12px_32px_rgba(28,25,23,0.05)] backdrop-blur transition duration-300 hover:-translate-y-1 hover:shadow-[0_20px_44px_rgba(28,25,23,0.09)]">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-stone-900">Solo</h2>
          <span class="font-mono text-[11px] text-stone-400">01</span>
        </div>
        <p class="mt-1 text-xs text-stone-500">For independent designers and rapid experiments.</p>
        <p class="mt-6 flex items-baseline gap-1.5">
          <span class="text-4xl font-semibold tracking-tight tabular-nums text-stone-950">$0</span>
          <span class="text-xs text-stone-500">forever</span>
        </p>
        <div class="my-6 h-px bg-stone-200/80"></div>
        <ul class="space-y-3 text-sm text-stone-600 flex-1">
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> 5 live sandboxes</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> Curated starter gallery</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> 1-click standalone HTML</li>
        </ul>
        <button class="mt-7 w-full rounded-full border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:border-stone-900 hover:bg-stone-900 hover:text-white">
          Start free
        </button>
      </article>

      <!-- Studio Pro (Elevated Obsidian Centerpiece) -->
      <article class="relative flex flex-col overflow-hidden rounded-[1.75rem] border border-white/15 bg-obsidian p-7 text-white shadow-[0_28px_70px_rgba(12,10,9,0.28)] transition duration-300 hover:-translate-y-1.5">
        <div class="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-gradient-to-br from-amber-300/35 via-rose-400/25 to-indigo-500/35 blur-2xl"></div>
        <div class="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-amber-200/70 to-transparent"></div>

        <div class="relative flex items-center justify-between">
          <h2 class="text-base font-semibold text-white">Studio Pro</h2>
          <span class="rounded-full bg-gradient-to-r from-amber-200 to-rose-200 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-stone-950">
            Popular
          </span>
        </div>
        <p class="relative mt-1 text-xs text-white/60">For product teams crafting shared visual systems.</p>
        <p class="relative mt-6 flex items-baseline gap-1.5">
          <span class="text-4xl font-semibold tracking-tight tabular-nums text-white">$24</span>
          <span class="text-xs text-white/50">/ seat / mo</span>
        </p>
        <div class="relative my-6 h-px bg-white/12"></div>
        <ul class="relative space-y-3 text-sm text-white/80 flex-1">
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-amber-300/20 text-[10px] text-amber-200">✓</span> Unlimited team workspaces</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-amber-300/20 text-[10px] text-amber-200">✓</span> Shared <code class="font-mono text-xs text-amber-200">@theme</code> token kits</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-amber-300/20 text-[10px] text-amber-200">✓</span> Instant shareable preview URLs</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-amber-300/20 text-[10px] text-amber-200">✓</span> Priority support &amp; version history</li>
        </ul>
        <button class="relative mt-7 w-full rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-stone-950 shadow-[0_8px_24px_rgba(255,255,255,0.2)] transition hover:bg-amber-100 active:scale-[0.99]">
          Start 14-day trial →
        </button>
      </article>

      <!-- Enterprise -->
      <article class="flex flex-col rounded-[1.75rem] border border-stone-200/90 bg-white/85 p-7 shadow-[0_12px_32px_rgba(28,25,23,0.05)] backdrop-blur transition duration-300 hover:-translate-y-1 hover:shadow-[0_20px_44px_rgba(28,25,23,0.09)]">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-stone-900">Enterprise</h2>
          <span class="font-mono text-[11px] text-stone-400">03</span>
        </div>
        <p class="mt-1 text-xs text-stone-500">For design orgs requiring custom governance &amp; SLAs.</p>
        <p class="mt-6 flex items-baseline gap-1.5">
          <span class="font-editorial italic text-4xl font-normal tracking-tight text-stone-950">Bespoke</span>
        </p>
        <div class="my-6 h-px bg-stone-200/80"></div>
        <ul class="space-y-3 text-sm text-stone-600 flex-1">
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> SAML SSO &amp; SCIM provisioning</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> Dedicated private edge hosting</li>
          <li class="flex items-center gap-2.5"><span class="grid size-4 place-items-center rounded-full bg-stone-100 text-[10px] text-stone-700">✓</span> Custom design-ops onboarding</li>
        </ul>
        <button class="mt-7 w-full rounded-full border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:border-stone-900 hover:bg-stone-900 hover:text-white">
          Contact studio
        </button>
      </article>
    </div>
  </div>
</main>
`,
      css: `@theme {
  --color-gallery: oklch(0.97 0.008 85);
  --color-obsidian: oklch(0.16 0.015 265);
  --font-editorial: Georgia, "Times New Roman", serif;
}

.bg-paper-grid {
  background-image:
    linear-gradient(to right, rgba(28, 25, 23, 0.05) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(28, 25, 23, 0.05) 1px, transparent 1px);
  background-size: 36px 36px;
}
`,
    },
  },
  {
    key: "dashboard-kpi",
    label: "Dashboard KPI Bar",
    files: {
      html: `<main class="relative min-h-screen overflow-hidden bg-midnight p-5 sm:p-10 text-white">
  <!-- Subtle ambient telemetry glow -->
  <div class="pointer-events-none absolute -top-28 left-1/4 size-96 rounded-full bg-indigo-500/20 blur-3xl"></div>
  <div class="pointer-events-none absolute bottom-0 right-1/5 size-80 rounded-full bg-emerald-400/12 blur-3xl"></div>

  <div class="relative mx-auto max-w-5xl space-y-6">
    <!-- Top command bar -->
    <header class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 backdrop-blur-xl">
      <div>
        <div class="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-indigo-300/80">
          <span>Telemetry</span>
          <span class="text-white/25">/</span>
          <span class="text-white/50">30D Window</span>
        </div>
        <h1 class="mt-1 text-xl sm:text-2xl font-semibold tracking-tight text-white">
          Revenue &amp; Edge Performance
        </h1>
      </div>

      <div class="flex items-center gap-2.5">
        <span class="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">
          <span class="relative flex size-2">
            <span class="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
            <span class="relative inline-flex size-2 rounded-full bg-emerald-400"></span>
          </span>
          99.98% Healthy
        </span>
        <span class="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-white/55">
          6 regions
        </span>
      </div>
    </header>

    <!-- Bento KPI Grid -->
    <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <!-- Featured revenue card with luminous gradient sparkbars -->
      <article class="group relative overflow-hidden rounded-2xl border border-white/12 bg-gradient-to-b from-white/[0.07] to-white/[0.02] p-5 backdrop-blur-xl transition hover:border-indigo-400/40">
        <div class="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-indigo-300/60 to-transparent"></div>
        <div class="flex items-center justify-between">
          <p class="font-mono text-[11px] uppercase tracking-wider text-white/50">Net Revenue</p>
          <span class="rounded-full bg-emerald-400/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">+18.4%</span>
        </div>
        <p class="mt-3 text-3xl font-semibold tracking-tight tabular-nums text-white">$142.8k</p>
        <div class="mt-5 flex items-end gap-1.5 h-10">
          <span class="flex-1 rounded-t-md bg-indigo-400/25 h-4 transition-all group-hover:bg-indigo-400/40"></span>
          <span class="flex-1 rounded-t-md bg-indigo-400/35 h-6 transition-all group-hover:bg-indigo-400/50"></span>
          <span class="flex-1 rounded-t-md bg-indigo-400/50 h-5 transition-all group-hover:bg-indigo-400/65"></span>
          <span class="flex-1 rounded-t-md bg-indigo-400/65 h-7 transition-all group-hover:bg-indigo-400/80"></span>
          <span class="flex-1 rounded-t-md bg-gradient-to-t from-indigo-500 to-cyan-300 h-9 shadow-[0_0_18px_rgba(129,140,248,0.45)]"></span>
          <span class="flex-1 rounded-t-md bg-gradient-to-t from-indigo-400 to-white h-10 shadow-[0_0_22px_rgba(165,180,252,0.55)]"></span>
        </div>
      </article>

      <!-- Active Workspaces -->
      <article class="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.05]">
        <div class="flex items-center justify-between">
          <p class="font-mono text-[11px] uppercase tracking-wider text-white/50">Workspaces</p>
          <span class="rounded-full bg-emerald-400/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">+9.2%</span>
        </div>
        <p class="mt-3 text-3xl font-semibold tracking-tight tabular-nums text-white">12,480</p>
        <div class="mt-5 space-y-1.5">
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div class="h-full w-4/5 rounded-full bg-gradient-to-r from-emerald-400 to-cyan-300"></div>
          </div>
          <p class="font-mono text-[11px] text-white/45">1,042 activated this week</p>
        </div>
      </article>

      <!-- Conversion Rate -->
      <article class="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.05]">
        <div class="flex items-center justify-between">
          <p class="font-mono text-[11px] uppercase tracking-wider text-white/50">Conversion</p>
          <span class="rounded-full bg-amber-300/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200">+0.4%</span>
        </div>
        <p class="mt-3 text-3xl font-semibold tracking-tight tabular-nums text-white">4.82%</p>
        <div class="mt-5 flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 font-mono text-[11px]">
          <span class="text-white/45">Benchmark</span>
          <span class="text-amber-200">4.50% ✓</span>
        </div>
      </article>

      <!-- Edge Latency -->
      <article class="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-xl transition hover:border-white/20 hover:bg-white/[0.05]">
        <div class="flex items-center justify-between">
          <p class="font-mono text-[11px] uppercase tracking-wider text-white/50">P50 Latency</p>
          <span class="rounded-full bg-cyan-400/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-200">-12 ms</span>
        </div>
        <p class="mt-3 text-3xl font-semibold tracking-tight tabular-nums text-white">
          38<span class="ml-1 text-base font-normal text-white/45">ms</span>
        </p>
        <div class="mt-5 flex items-center gap-1.5 font-mono text-[11px] text-white/45">
          <span class="size-1.5 rounded-full bg-cyan-300"></span>
          <span>p99 114 ms · global edge</span>
        </div>
      </article>
    </section>
  </div>
</main>
`,
      css: `@theme {
  --color-midnight: oklch(0.13 0.018 262);
}
`,
    },
  },
  {
    key: "auth-form",
    label: "Auth Form",
    files: {
      html: `<main class="relative min-h-screen overflow-hidden bg-canvas flex items-center justify-center p-5 sm:p-8">
  <!-- Artistic painted mesh backdrop -->
  <div class="pointer-events-none absolute -top-24 -left-20 size-[26rem] rounded-full bg-rose-300/45 blur-3xl"></div>
  <div class="pointer-events-none absolute -bottom-28 -right-16 size-[28rem] rounded-full bg-indigo-300/45 blur-3xl"></div>
  <div class="pointer-events-none absolute top-1/3 right-1/4 size-64 rounded-full bg-amber-200/50 blur-3xl"></div>

  <!-- Split artistic editorial card -->
  <section class="relative grid w-full max-w-3xl overflow-hidden rounded-[2rem] border border-white/70 bg-white/75 shadow-[0_28px_80px_rgba(15,23,42,0.12)] backdrop-blur-2xl md:grid-cols-12">
    <!-- Left visual poster column -->
    <aside class="relative hidden md:flex md:col-span-5 flex-col justify-between overflow-hidden bg-slate-950 p-7 text-white">
      <div class="pointer-events-none absolute -bottom-16 -left-16 size-64 rounded-full bg-gradient-to-tr from-amber-400/50 via-rose-500/40 to-indigo-500/50 blur-2xl"></div>
      <div class="relative flex items-center gap-2.5">
        <span class="grid size-8 place-items-center rounded-xl bg-white text-xs font-bold text-slate-950 shadow-sm">
          AT
        </span>
        <span class="text-sm font-semibold tracking-tight">Atelier</span>
      </div>

      <div class="relative">
        <p class="font-editorial italic text-2xl leading-snug text-white/95">
          “Good tools disappear until the work shines.”
        </p>
        <p class="mt-3 font-mono text-[11px] uppercase tracking-widest text-white/45">
          Design System · v4.2
        </p>
      </div>
    </aside>

    <!-- Right form column -->
    <div class="p-7 sm:p-9 md:col-span-7">
      <div class="mb-6">
        <p class="font-mono text-[11px] uppercase tracking-[0.18em] text-indigo-600">Sign in</p>
        <h1 class="mt-1.5 text-2xl font-semibold tracking-tight text-slate-950">Welcome back</h1>
        <p class="mt-1 text-xs text-slate-500">Enter your studio credentials to continue.</p>
      </div>

      <form class="space-y-4" onsubmit="event.preventDefault()">
        <div>
          <label for="email" class="block text-xs font-medium text-slate-700">Work email</label>
          <input
            id="email"
            type="email"
            placeholder="maya@atelier.studio"
            class="mt-1.5 block w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs transition focus:border-slate-900 focus:outline-none focus:ring-4 focus:ring-slate-900/10"
          />
        </div>

        <div>
          <div class="flex items-center justify-between">
            <label for="password" class="block text-xs font-medium text-slate-700">Password</label>
            <a href="#" class="text-xs font-medium text-indigo-600 hover:underline">Forgot?</a>
          </div>
          <input
            id="password"
            type="password"
            placeholder="••••••••••"
            class="mt-1.5 block w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs transition focus:border-slate-900 focus:outline-none focus:ring-4 focus:ring-slate-900/10"
          />
        </div>

        <button
          type="submit"
          class="w-full rounded-full bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(15,23,42,0.2)] transition hover:bg-slate-800 active:scale-[0.99]"
        >
          Continue to workspace →
        </button>
      </form>

      <div class="my-5 flex items-center gap-3">
        <div class="h-px flex-1 bg-slate-200/80"></div>
        <span class="font-mono text-[10px] uppercase tracking-widest text-slate-400">or</span>
        <div class="h-px flex-1 bg-slate-200/80"></div>
      </div>

      <button
        type="button"
        class="w-full rounded-full border border-slate-200/90 bg-white/80 px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-white"
      >
        Continue with Passkey / SSO
      </button>

      <p class="mt-5 text-center text-xs text-slate-500">
        New to Atelier? <a href="#" class="font-semibold text-slate-950 hover:underline">Request access</a>
      </p>
    </div>
  </section>
</main>
`,
      css: `@theme {
  --color-canvas: oklch(0.97 0.01 80);
  --font-editorial: Georgia, "Times New Roman", serif;
}
`,
    },
  },
];

export const DEFAULT_TAILWIND_FILES: TailwindFiles = TAILWIND_TEMPLATES[0].files;

export function parseTailwindFiles(text: string): TailwindFiles {
  if (!text) return { html: "", css: "" };
  try {
    const parsed = JSON.parse(text) as Partial<Record<keyof TailwindFiles, unknown>>;
    if (parsed && typeof parsed === "object" && (typeof parsed.html === "string" || typeof parsed.css === "string")) {
      return {
        html: typeof parsed.html === "string" ? parsed.html : "",
        css: typeof parsed.css === "string" ? parsed.css : "",
      };
    }
  } catch {
    // Allow pasting plain raw HTML directly as input.
  }
  return { html: text, css: "" };
}

export function stringifyTailwindFiles(files: TailwindFiles): string {
  return JSON.stringify(files);
}

/**
 * Builds a complete standalone HTML5 document with the Tailwind CSS v4 browser runtime
 * and optional custom CSS (`type="text/tailwindcss"` so `@theme` and `@apply` work).
 */
export function buildTailwindDocument({ html, css }: TailwindFiles): string {
  const safeCss = css.replace(/<\/style/gi, "<\\/style").trim();
  const styleBlock = safeCss ? `\n  <style type="text/tailwindcss">\n${safeCss}\n  </style>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tailwind Playground</title>
  <script src="${TAILWIND_BROWSER_CDN}"></script>${styleBlock}
</head>
<body class="antialiased">
${html}
</body>
</html>
`;
}
