export type InlineSegment =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string; target: PathTarget | null }
  | { type: "path"; text: string; target: PathTarget };

export type ExplanationBlock =
  | { type: "paragraph"; segments: InlineSegment[] }
  | { type: "list"; items: InlineSegment[][] };

export interface PathTarget {
  kind: "file" | "folder";
  path: string;
}

/**
 * Parses explanation text into paragraphs and unordered bullet lists.
 * Permits ONLY inline code, unordered bullets, and bold.
 * Strips headings (#) and any stray unclosed backticks or asterisks.
 */
export function parseExplanationBlocks(
  rawText: string,
  knownFilePaths: ReadonlySet<string>,
  knownFolderPaths: ReadonlySet<string>,
): ExplanationBlock[] {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ExplanationBlock[] = [];
  let paragraphLines: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) {
      return;
    }
    const text = paragraphLines.join(" ").trim();
    if (text) {
      blocks.push({
        type: "paragraph",
        segments: parseInlineSegments(text, knownFilePaths, knownFolderPaths),
      });
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (listItems.length === 0) {
      return;
    }
    blocks.push({
      type: "list",
      items: listItems.map((item) =>
        parseInlineSegments(item, knownFilePaths, knownFolderPaths),
      ),
    });
    listItems = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    // Strip any accidental markdown heading markers (#, ##, etc.).
    const withoutHeading = trimmed.replace(/^#{1,6}\s+/, "");
    const bulletMatch = withoutHeading.match(/^[-*]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
    } else {
      flushList();
      paragraphLines.push(withoutHeading);
    }
  }

  flushParagraph();
  flushList();
  return blocks;
}

function resolvePathTarget(
  candidate: string,
  knownFilePaths: ReadonlySet<string>,
  knownFolderPaths: ReadonlySet<string>,
): PathTarget | null {
  const cleaned = candidate.replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!cleaned) {
    return null;
  }
  if (knownFilePaths.has(cleaned)) {
    return { kind: "file", path: cleaned };
  }
  if (knownFolderPaths.has(cleaned)) {
    return { kind: "folder", path: cleaned };
  }
  return null;
}

function parseInlineSegments(
  input: string,
  knownFilePaths: ReadonlySet<string>,
  knownFolderPaths: ReadonlySet<string>,
): InlineSegment[] {
  const rawSegments: InlineSegment[] = [];
  const tokenPattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenPattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      pushPlainTextWithPaths(
        input.slice(lastIndex, match.index),
        knownFilePaths,
        knownFolderPaths,
        rawSegments,
      );
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const inner = sanitizeStrayMarkers(token.slice(1, -1));
      if (inner) {
        rawSegments.push({
          type: "code",
          text: inner,
          target: resolvePathTarget(inner, knownFilePaths, knownFolderPaths),
        });
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const inner = sanitizeStrayMarkers(token.slice(2, -2));
      if (inner) {
        rawSegments.push({
          type: "bold",
          text: inner,
        });
      }
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < input.length) {
    pushPlainTextWithPaths(
      input.slice(lastIndex),
      knownFilePaths,
      knownFolderPaths,
      rawSegments,
    );
  }

  return rawSegments;
}

function pushPlainTextWithPaths(
  text: string,
  knownFilePaths: ReadonlySet<string>,
  knownFolderPaths: ReadonlySet<string>,
  output: InlineSegment[],
): void {
  const cleaned = sanitizeStrayMarkers(text);
  if (!cleaned) {
    return;
  }

  // Match potential path-like tokens in prose and check if they exist in the repository.
  const wordPattern = /[A-Za-z0-9_.\-[\]/]+/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = wordPattern.exec(cleaned)) !== null) {
    const rawWord = match[0];
    const trimmedWord = rawWord.replace(/^[.,;:!?()'"]+|[.,;:!?()'"]+$/g, "");
    const target = resolvePathTarget(
      trimmedWord,
      knownFilePaths,
      knownFolderPaths,
    );

    if (target) {
      const prefixLen = rawWord.indexOf(trimmedWord);
      const matchStart = match.index + prefixLen;
      const matchEnd = matchStart + trimmedWord.length;

      if (matchStart > lastIndex) {
        output.push({ type: "text", text: cleaned.slice(lastIndex, matchStart) });
      }
      output.push({
        type: "path",
        text: trimmedWord,
        target,
      });
      lastIndex = matchEnd;
    }
  }

  if (lastIndex < cleaned.length) {
    output.push({ type: "text", text: cleaned.slice(lastIndex) });
  }
}

function sanitizeStrayMarkers(text: string): string {
  return text.replace(/[`*#]/g, "");
}
