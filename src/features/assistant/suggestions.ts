import type { AssistantCitation } from "./history";

/*
 * Questions to click. The server builds them from what the user may see in
 * the open client file (a real supplier, a real invoice number, late tasks)
 * and writes them in the interface language.
 */

export type SuggestionTopic = "FINANCE" | "TEAM" | "DOCUMENTS" | "HELP";

export interface AssistantSuggestion {
  question: string;
  topic: SuggestionTopic;
}

/** Shown in an empty conversation when the file's suggestions are unavailable. */
export const fallbackSuggestions: AssistantSuggestion[] = [
  {
    question: "Comment déposer une facture et la faire lire par l’IA ?",
    topic: "HELP",
  },
  {
    question: "Quel est le total TTC des factures validées ?",
    topic: "DOCUMENTS",
  },
  {
    question: "Quels sont les soldes actuels des fournisseurs ?",
    topic: "FINANCE",
  },
];

/** Keeps only well-formed suggestions from the server's answer. */
export function readSuggestions(value: unknown): AssistantSuggestion[] {
  const items =
    value && typeof value === "object" && "suggestions" in value
      ? (value as { suggestions: unknown }).suggestions
      : null;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is AssistantSuggestion =>
      Boolean(item) &&
      typeof item.question === "string" &&
      item.question.trim() !== "" &&
      ["FINANCE", "TEAM", "DOCUMENTS", "HELP"].includes(item.topic),
  );
}

const TEAM_KINDS = ["TEAM", "TASKS", "TIME"];
const FINANCE_KINDS = [
  "BUSINESS_INVOICE",
  "PAYMENT",
  "FINANCIAL_REPORT",
  "PARTY_BALANCE",
];

/** What an answer was about, from its scope and its sources. */
export function answerTopic(message: {
  scope?: string;
  citations?: Pick<AssistantCitation, "kind">[];
}): SuggestionTopic | null {
  const kinds = (message.citations ?? []).map((item) => item.kind ?? "");
  if (
    message.scope === "TEAM_TASKS" ||
    kinds.some((kind) => TEAM_KINDS.includes(kind))
  )
    return "TEAM";
  if (
    message.scope === "LIVE_FINANCIAL" ||
    kinds.some((kind) => FINANCE_KINDS.includes(kind))
  )
    return "FINANCE";
  if (kinds.includes("PRODUCT_HELP")) return "HELP";
  if (kinds.includes("DOCUMENT")) return "DOCUMENTS";
  return null;
}

/** Same question despite case, accents, spaces or punctuation. */
function questionKey(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The next questions to offer under an answer: not asked yet in this
 * conversation, on the same subject first.
 */
export function followUpSuggestions(
  pool: AssistantSuggestion[],
  askedQuestions: string[],
  topic: SuggestionTopic | null,
  limit = 3,
) {
  const asked = new Set(askedQuestions.map(questionKey));
  const fresh = pool.filter((item) => !asked.has(questionKey(item.question)));
  const related = topic ? fresh.filter((item) => item.topic === topic) : [];
  const others = fresh.filter((item) => !related.includes(item));
  return [...related, ...others].slice(0, limit);
}
