import { Layers3 } from "lucide-react";

const ROLE_DOT_COLORS: Readonly<Record<string, string>> = {
  // Next.js
  "Page routes": "#6366f1",
  "API endpoints": "#10b981",
  "Server actions": "#f59e0b",
  // NestJS
  Controllers: "#0ea5e9",
  Services: "#06b6d4",
  Modules: "#8b5cf6",
  Entities: "#f59e0b",
  // React
  Components: "#06b6d4",
  Hooks: "#8b5cf6",
  Contexts: "#f59e0b",
  Providers: "#10b981",
  // Express
  Routes: "#10b981",
  Middleware: "#f59e0b",
  Models: "#8b5cf6",
  // Generic
  "Source files": "#71717a",
};

const ROUTE_METHOD_BADGE_CLASSES: Readonly<Record<string, string>> = {
  GET: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  POST: "border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300",
  PUT: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  PATCH: "border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300",
  DELETE: "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300",
  PAGE: "border-indigo-500/30 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
  OPTIONS: "border-zinc-500/30 bg-zinc-500/12 text-zinc-700 dark:text-zinc-300",
  HEAD: "border-zinc-500/30 bg-zinc-500/12 text-zinc-700 dark:text-zinc-300",
  ALL: "border-teal-500/30 bg-teal-500/12 text-teal-700 dark:text-teal-300",
};

export function getRoleDotColor(role: string): string {
  return ROLE_DOT_COLORS[role] ?? "#71717a";
}

export function getRouteMethodBadgeClasses(method: string): string {
  return (
    ROUTE_METHOD_BADGE_CLASSES[method.toUpperCase()] ??
    "border-border bg-muted/60 text-foreground"
  );
}

export function FrameworkIcon({
  framework,
  className = "size-4 shrink-0",
}: {
  framework: string;
  className?: string;
}) {
  switch (framework) {
    case "Next.js":
      return (
        <svg
          aria-hidden="true"
          className={className}
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            cx="12"
            cy="12"
            r="10"
            className="fill-foreground"
          />
          <path
            d="M8.5 16.5V7.8L16.8 18.4"
            className="stroke-background"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
          />
          <path
            d="M15.5 7.5V13.5"
            className="stroke-background"
            strokeLinecap="round"
            strokeWidth="1.8"
          />
        </svg>
      );
    case "React":
      return (
        <svg
          aria-hidden="true"
          className={`${className} text-cyan-500 dark:text-cyan-400`}
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <ellipse
            cx="12"
            cy="12"
            rx="9.5"
            ry="3.8"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.5"
            ry="3.8"
            stroke="currentColor"
            strokeWidth="1.5"
            transform="rotate(60 12 12)"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.5"
            ry="3.8"
            stroke="currentColor"
            strokeWidth="1.5"
            transform="rotate(120 12 12)"
          />
        </svg>
      );
    case "NestJS":
      return (
        <svg
          aria-hidden="true"
          className={`${className} text-rose-600 dark:text-rose-400`}
          fill="none"
          viewBox="0 0 24 24"
        >
          <path
            d="M12 2.75L4.25 6.2V11.8C4.25 16.55 7.55 20.6 12 21.75C16.45 20.6 19.75 16.55 19.75 11.8V6.2L12 2.75Z"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.6"
          />
          <path
            d="M9 15.5V8.5L15 15.5V8.5"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.6"
          />
        </svg>
      );
    case "Express":
      return (
        <svg
          aria-hidden="true"
          className={`${className} text-emerald-600 dark:text-emerald-400`}
          fill="none"
          viewBox="0 0 24 24"
        >
          <rect
            x="2.75"
            y="4.25"
            width="18.5"
            height="15.5"
            rx="3.5"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M6.75 12H11.25M6.75 9.25H11.25M6.75 14.75H11.25M13.5 9.25L17.25 14.75M17.25 9.25L13.5 14.75"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.6"
          />
        </svg>
      );
    default:
      return (
        <Layers3
          aria-hidden="true"
          className={`${className} text-muted-foreground`}
        />
      );
  }
}
