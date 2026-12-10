import type { AssistantCitation } from "./history";
import { answerLines, type AnswerSegment } from "./answer-format";
import "./answer-text.css";

function Segments({
  segments,
  names,
}: {
  segments: AnswerSegment[];
  names: Map<string, string>;
}) {
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === "bold") {
          return <strong key={index}>{segment.text}</strong>;
        }
        if (segment.kind === "cite") {
          const name = names.get(segment.label);
          return (
            <sup key={index} className="assistant-cite" title={name}>
              {segment.number}
            </sup>
          );
        }
        return <span key={index}>{segment.text}</span>;
      })}
    </>
  );
}

/**
 * An assistant answer as people read it: bold text, lists, and small numbered
 * marks that match the numbered sources under the answer.
 */
export function AnswerText({
  text,
  citations,
}: {
  text: string;
  citations?: AssistantCitation[];
}) {
  const names = new Map(
    (citations ?? []).map((citation) => [citation.label, citation.sourceName]),
  );
  return (
    // The answer is already written in the reader's language, and task or
    // document names inside it are data: the page translator leaves it alone.
    <div className="assistant-answer" data-i18n-ignore="true">
      {answerLines(text).map((line, index) => {
        if (line.kind === "gap") {
          return (
            <div key={index} className="assistant-answer-gap" aria-hidden />
          );
        }
        if (line.kind === "item") {
          return (
            <div
              key={index}
              className="assistant-answer-item"
              data-depth={line.depth}
            >
              <span className="assistant-answer-marker" aria-hidden>
                {line.marker}
              </span>
              <div>
                <Segments segments={line.segments} names={names} />
              </div>
            </div>
          );
        }
        return (
          <div
            key={index}
            className={
              line.kind === "heading" ? "assistant-answer-heading" : undefined
            }
          >
            <Segments segments={line.segments} names={names} />
          </div>
        );
      })}
    </div>
  );
}
