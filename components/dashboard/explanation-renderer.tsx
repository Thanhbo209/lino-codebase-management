"use client";

import { useMemo } from "react";
import {
  parseExplanationBlocks,
  type InlineSegment,
  type PathTarget,
} from "@/lib/ai/explanation-format";

interface ExplanationRendererProps {
  text: string;
  knownFilePaths: ReadonlySet<string>;
  knownFolderPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onFolderSelect?: (path: string) => void;
}

export function ExplanationRenderer({
  text,
  knownFilePaths,
  knownFolderPaths,
  onFileSelect,
  onFolderSelect,
}: ExplanationRendererProps) {
  const blocks = useMemo(
    () => parseExplanationBlocks(text, knownFilePaths, knownFolderPaths),
    [text, knownFilePaths, knownFolderPaths],
  );

  function handleTargetClick(target: PathTarget) {
    if (target.kind === "file") {
      onFileSelect(target.path);
    } else if (onFolderSelect) {
      onFolderSelect(target.path);
    }
  }

  function renderSegments(segments: InlineSegment[]) {
    return segments.map((segment, index) => {
      if (segment.type === "bold") {
        return (
          <strong className="font-semibold text-foreground" key={index}>
            {segment.text}
          </strong>
        );
      }

      if (segment.type === "code") {
        if (segment.target) {
          const target = segment.target;
          return (
            <button
              className="inline rounded bg-primary/10 px-1 py-0.5 font-mono text-[0.9em] text-primary underline-offset-2 hover:bg-primary/20 hover:underline"
              key={index}
              onClick={() => handleTargetClick(target)}
              title={`Jump to ${target.kind} ${target.path}`}
              type="button"
            >
              {segment.text}
            </button>
          );
        }
        return (
          <code
            className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] text-foreground"
            key={index}
          >
            {segment.text}
          </code>
        );
      }

      if (segment.type === "path") {
        const target = segment.target;
        return (
          <button
            className="inline font-mono text-[0.9em] text-primary underline underline-offset-2 hover:text-primary/80"
            key={index}
            onClick={() => handleTargetClick(target)}
            title={`Jump to ${target.kind} ${target.path}`}
            type="button"
          >
            {segment.text}
          </button>
        );
      }

      return <span key={index}>{segment.text}</span>;
    });
  }

  return (
    <div className="space-y-3 text-sm leading-relaxed text-foreground/90">
      {blocks.map((block, index) =>
        block.type === "list" ? (
          <ul className="list-disc space-y-1.5 pl-4" key={index}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{renderSegments(item)}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{renderSegments(block.segments)}</p>
        ),
      )}
    </div>
  );
}
