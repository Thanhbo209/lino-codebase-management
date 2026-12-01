import { useId } from "react";

interface LinoLogoProps {
  size?: number;
  showWordmark?: boolean;
}

export function LinoLogo({ size = 28, showWordmark = true }: LinoLogoProps) {
  const gradientId = `lino-gradient-${useId()}`;

  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      <svg
        width={size}
        height={size}
        viewBox="219 351 247 259"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient
            id={gradientId}
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="361"
            x2="0"
            y2="600"
          >
            <stop offset="0" stopColor="#56ff9b" />
            <stop offset="0.55" stopColor="#10f0c0" />
            <stop offset="1" stopColor="#00d6f6" />
          </linearGradient>
        </defs>
        <path
          d="M229 404 L290 362 Q300 358 300 370 V478 Q300 486 294 490 L229 531 Z"
          fill={`url(#${gradientId})`}
        />
        <path
          d="M405 428 L335 474 Q321 482 321 497"
          stroke={`url(#${gradientId})`}
          strokeWidth="17"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M277 526 L322 497 Q330 492 340 497 L450 556 Q460 562 456 570 L410 599 Q404 602 398 599 L295 541 Q290 536 284 531 Z"
          fill={`url(#${gradientId})`}
        />
        <circle cx="414" cy="409" r="25" fill={`url(#${gradientId})`} />
        <circle cx="259" cy="568" r="28" fill={`url(#${gradientId})`} />
      </svg>
      {showWordmark && (
        <span className="group-data-[collapsible=icon]:hidden font-brand text-xl font-semibold tracking-tight text-sidebar-foreground">
          lino
        </span>
      )}
    </span>
  );
}
