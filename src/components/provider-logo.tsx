import { Gemini } from "@/components/ui/svgs/gemini";
import type { ProviderId } from "@/lib/providers/types";
import { cn } from "@/lib/utils";

interface BrandSpec {
  abbr: string;
  bg: string;
  fg: string;
}

const BRAND_SPECS: Record<ProviderId, BrandSpec> = {
  codex: {
    abbr: "OA",
    bg: "bg-emerald-500/15 border-emerald-500/30",
    fg: "text-emerald-600 dark:text-emerald-400",
  },
  openai: {
    abbr: "OA",
    bg: "bg-emerald-500/15 border-emerald-500/30",
    fg: "text-emerald-600 dark:text-emerald-400",
  },
  claude: {
    abbr: "CL",
    bg: "bg-amber-500/15 border-amber-500/30",
    fg: "text-amber-700 dark:text-amber-400",
  },
  anthropic: {
    abbr: "AN",
    bg: "bg-amber-500/15 border-amber-500/30",
    fg: "text-amber-700 dark:text-amber-400",
  },
  antigravity: {
    abbr: "AG",
    bg: "bg-blue-500/15 border-blue-500/30",
    fg: "text-blue-600 dark:text-blue-400",
  },
  cursor: {
    abbr: "CR",
    bg: "bg-zinc-500/15 border-zinc-500/30",
    fg: "text-zinc-800 dark:text-zinc-200",
  },
  opencode: {
    abbr: "OC",
    bg: "bg-indigo-500/15 border-indigo-500/30",
    fg: "text-indigo-600 dark:text-indigo-400",
  },
  "opencode-go": {
    abbr: "OG",
    bg: "bg-violet-500/15 border-violet-500/30",
    fg: "text-violet-600 dark:text-violet-400",
  },
  gemini: {
    abbr: "GM",
    bg: "bg-sky-500/15 border-sky-500/30",
    fg: "text-sky-600 dark:text-sky-400",
  },
  "google-ai-studio": {
    abbr: "GS",
    bg: "bg-sky-500/15 border-sky-500/30",
    fg: "text-sky-600 dark:text-sky-400",
  },
  vertexai: {
    abbr: "VX",
    bg: "bg-blue-600/15 border-blue-600/30",
    fg: "text-blue-600 dark:text-blue-400",
  },
  copilot: {
    abbr: "GH",
    bg: "bg-slate-500/15 border-slate-500/30",
    fg: "text-slate-700 dark:text-slate-300",
  },
  windsurf: {
    abbr: "WS",
    bg: "bg-teal-500/15 border-teal-500/30",
    fg: "text-teal-600 dark:text-teal-400",
  },
  openrouter: {
    abbr: "OR",
    bg: "bg-purple-500/15 border-purple-500/30",
    fg: "text-purple-600 dark:text-purple-400",
  },
  deepseek: {
    abbr: "DS",
    bg: "bg-cyan-500/15 border-cyan-500/30",
    fg: "text-cyan-600 dark:text-cyan-400",
  },
  grok: {
    abbr: "xAI",
    bg: "bg-neutral-500/15 border-neutral-500/30",
    fg: "text-neutral-800 dark:text-neutral-200",
  },
  "grok-bot": {
    abbr: "GB",
    bg: "bg-neutral-500/15 border-neutral-500/30",
    fg: "text-neutral-800 dark:text-neutral-200",
  },
  groq: {
    abbr: "GQ",
    bg: "bg-orange-500/15 border-orange-500/30",
    fg: "text-orange-600 dark:text-orange-400",
  },
  nvidia: {
    abbr: "NV",
    bg: "bg-lime-500/15 border-lime-500/30",
    fg: "text-lime-700 dark:text-lime-400",
  },
  mistral: {
    abbr: "MS",
    bg: "bg-orange-500/15 border-orange-500/30",
    fg: "text-orange-600 dark:text-orange-400",
  },
  moonshot: {
    abbr: "MN",
    bg: "bg-indigo-500/15 border-indigo-500/30",
    fg: "text-indigo-600 dark:text-indigo-400",
  },
  apinex: {
    abbr: "AX",
    bg: "bg-rose-500/15 border-rose-500/30",
    fg: "text-rose-600 dark:text-rose-400",
  },
  ollama: {
    abbr: "OL",
    bg: "bg-zinc-500/15 border-zinc-500/30",
    fg: "text-zinc-700 dark:text-zinc-300",
  },
  elevenlabs: {
    abbr: "11",
    bg: "bg-violet-500/15 border-violet-500/30",
    fg: "text-violet-600 dark:text-violet-400",
  },
  deepinfra: {
    abbr: "DI",
    bg: "bg-cyan-500/15 border-cyan-500/30",
    fg: "text-cyan-700 dark:text-cyan-400",
  },
  fireworks: {
    abbr: "FW",
    bg: "bg-amber-500/15 border-amber-500/30",
    fg: "text-amber-600 dark:text-amber-400",
  },
};

export function ProviderLogo({
  provider,
  size = "md",
}: {
  provider: ProviderId;
  size?: "sm" | "md";
}) {
  const spec = BRAND_SPECS[provider];
  const boxClass = size === "sm" ? "size-7 text-[10px]" : "size-8 text-[11px]";

  if (
    provider === "gemini" ||
    provider === "google-ai-studio" ||
    provider === "vertexai"
  ) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-lg border",
          spec.bg,
          boxClass,
        )}
        aria-hidden="true"
      >
        <Gemini className={size === "sm" ? "size-4" : "size-4.5"} />
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg border font-semibold tracking-tight",
        spec.bg,
        spec.fg,
        boxClass,
      )}
      aria-hidden="true"
    >
      {provider === "codex" || provider === "openai" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-current">
          <path d="M22.28 9.82a5.98 5.98 0 0 0-.51-4.91 6.05 6.05 0 0 0-6.51-2.9A6.06 6.06 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9 5.98 5.98 0 0 0 4.5 2.01 6.06 6.06 0 0 0 5.78-4.21 5.99 5.99 0 0 0 4-2.9 6.05 6.05 0 0 0-.74-7.07Zm-9.02 12.6a4.47 4.47 0 0 1-2.87-1.04l.14-.08 4.77-2.75a.79.79 0 0 0 .4-.68v-6.72l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.5 4.47Zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.14.08 4.78 2.75a.77.77 0 0 0 .79 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06L9.74 19.9a4.5 4.5 0 0 1-6.14-1.61ZM2.34 7.9a4.48 4.48 0 0 1 2.36-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.86-5.82-3.38 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.5 4.5 0 0 1-.69 8.1v-5.67a.77.77 0 0 0-.41-.68Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.69ZM8.31 12.86 6.29 11.7a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.45a.79.79 0 0 0-.39.68v6.73Zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" />
        </svg>
      ) : provider === "claude" || provider === "anthropic" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-current">
          <path d="M13.83 3h-3.66L4.5 21h3.4l1.15-3.9h5.9L16.1 21h3.4L13.83 3Zm-4 11.1L12 6.8l2.17 7.3H9.83Z" />
        </svg>
      ) : provider === "copilot" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-current">
          <path d="M12 2C6.48 2 2 6.59 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.89-.01-1.74-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.86.09-.67.35-1.12.64-1.38-2.22-.26-4.55-1.14-4.55-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.72 0 0 .84-.27 2.75 1.05A9.3 9.3 0 0 1 12 6.97c.85 0 1.71.12 2.5.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.46.1 2.72.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.81 0 .27.18.59.69.49A10.26 10.26 0 0 0 22 12.25C22 6.59 17.52 2 12 2Z" />
        </svg>
      ) : provider === "cursor" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-current">
          <path d="M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 2.3 6.7 3.7L12 11.7 5.3 8 12 4.3ZM5 9.8l6 3.3v6.5l-6-3.3V9.8Zm8 9.8v-6.5l6-3.3v6.5l-6 3.3Z" />
        </svg>
      ) : provider === "grok" || provider === "grok-bot" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-current">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      ) : provider === "antigravity" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 4 20l8-4 8 4-8-17Z" />
        </svg>
      ) : provider === "ollama" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="13" r="6" />
          <path d="M9 8V5a1.5 1.5 0 0 1 3 0v2M15 8V5a1.5 1.5 0 0 0-3 0" />
          <circle cx="10" cy="12" r="0.8" fill="currentColor" />
          <circle cx="14" cy="12" r="0.8" fill="currentColor" />
        </svg>
      ) : provider === "openrouter" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="5" cy="12" r="2.2" />
          <circle cx="19" cy="6.5" r="2.2" />
          <circle cx="19" cy="17.5" r="2.2" />
          <path d="M7.2 11.2 16.8 7.3M7.2 12.8l9.6 3.9" />
        </svg>
      ) : provider === "deepseek" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 14c2.5-5 7-7 12-6 2.5.5 4.5 2 6 4-2 4-6 6-11 6-3 0-5.5-1.5-7-4Z" />
          <circle cx="15.5" cy="11.5" r="1" fill="currentColor" />
        </svg>
      ) : provider === "groq" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4a8 8 0 1 0 8 8h-5" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" />
        </svg>
      ) : provider === "windsurf" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 17c4-1 7-5 8-12 2 5 5 8 8 9-4 2-8 3-16 3Z" />
        </svg>
      ) : provider === "opencode" || provider === "opencode-go" ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="4" />
          <path d="m10 9-3 3 3 3M14 9l3 3-3 3" />
        </svg>
      ) : (
        spec.abbr
      )}
    </span>
  );
}
