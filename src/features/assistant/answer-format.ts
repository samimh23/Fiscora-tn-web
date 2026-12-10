/**
 * Turns an assistant answer (light Markdown with [S1] source tags) into lines
 * and segments the page can draw: bold text, list items and small numbered
 * source marks instead of raw "**", "*" and "[S1]".
 */
export type AnswerSegment =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "cite"; label: string; number: number };

export type AnswerLine =
  | { kind: "gap" }
  | { kind: "heading"; segments: AnswerSegment[] }
  | { kind: "paragraph"; segments: AnswerSegment[] }
  | {
      kind: "item";
      marker: string;
      depth: number;
      segments: AnswerSegment[];
    };

const INLINE = /(\*\*[^*\n]+\*\*|\[S\d+\])/g;

export function answerSegments(text: string): AnswerSegment[] {
  let content = text.trim();
  // "[S1] Choose the period." reads as a footnote: put the mark at the end.
  const leading = /^((?:\[S\d+\]\s*)+)/.exec(content);
  if (leading) {
    content = `${content.slice(leading[0].length).trim()} ${leading[1].trim()}`;
  }
  // A source mark sits right after the word it supports.
  content = content.replace(/[ \t]+(\[S\d+\])/g, "$1").trim();
  const segments: AnswerSegment[] = [];
  for (const part of content.split(INLINE)) {
    if (!part) continue;
    const bold = /^\*\*([^*\n]+)\*\*$/.exec(part);
    if (bold) {
      segments.push({ kind: "bold", text: bold[1] });
      continue;
    }
    const cite = /^\[S(\d+)\]$/.exec(part);
    if (cite) {
      segments.push({
        kind: "cite",
        label: `S${cite[1]}`,
        number: Number(cite[1]),
      });
      continue;
    }
    segments.push({ kind: "text", text: part });
  }
  return segments;
}

export function answerLines(text: string): AnswerLine[] {
  const lines: AnswerLine[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!raw.trim()) {
      if (lines.length && lines[lines.length - 1].kind !== "gap") {
        lines.push({ kind: "gap" });
      }
      continue;
    }
    const indent = (/^[ \t]*/.exec(raw)?.[0] ?? "").replace(
      /\t/g,
      "    ",
    ).length;
    const depth = Math.min(2, Math.ceil(indent / 4));
    const bullet = /^[ \t]*[*•-][ \t]+(.+)$/.exec(raw);
    if (bullet) {
      lines.push({
        kind: "item",
        marker: depth ? "◦" : "•",
        depth,
        segments: answerSegments(bullet[1]),
      });
      continue;
    }
    const numbered = /^[ \t]*(\d{1,2})[.)][ \t]+(.+)$/.exec(raw);
    if (numbered) {
      lines.push({
        kind: "item",
        marker: `${numbered[1]}.`,
        depth,
        segments: answerSegments(numbered[2]),
      });
      continue;
    }
    const heading = /^[ \t]*#{1,4}[ \t]+(.+)$/.exec(raw);
    if (heading) {
      lines.push({ kind: "heading", segments: answerSegments(heading[1]) });
      continue;
    }
    lines.push({ kind: "paragraph", segments: answerSegments(raw) });
  }
  while (lines.length && lines[lines.length - 1].kind === "gap") lines.pop();
  return lines;
}

/** "S3" → 3, for the small source numbers. */
export function sourceNumber(label: string) {
  return label.replace(/^S/, "");
}
