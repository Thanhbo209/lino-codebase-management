const FRAMEWORK_LABELS: Readonly<Record<string, string>> = {
  fallback: "Generic",
  "Next.js": "Next.js",
  NestJS: "NestJS",
  React: "React",
  Express: "Express",
};

const FRAMEWORK_ROLE_CATEGORIES: Readonly<
  Record<string, readonly string[]>
> = {
  fallback: ["Source files"],
  "Next.js": [
    "Page routes",
    "API endpoints",
    "Server actions",
    "Source files",
  ],
  NestJS: ["Controllers", "Services", "Modules", "Entities", "Source files"],
  React: ["Components", "Hooks", "Contexts", "Providers", "Source files"],
  Express: [
    "Routes",
    "Controllers",
    "Middleware",
    "Models",
    "Services",
    "Source files",
  ],
};

export function getFrameworkLabel(adapter: string): string {
  return FRAMEWORK_LABELS[adapter] ?? "Generic";
}

export function getFrameworkRoleCategories(
  adapter: string,
): readonly string[] {
  return FRAMEWORK_ROLE_CATEGORIES[adapter] ?? FRAMEWORK_ROLE_CATEGORIES.fallback;
}
