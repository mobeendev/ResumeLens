/** An uploaded file and the type the model gave it (type null until it's classified). */
export interface DocumentInfo {
  name: string;
  type: string | null;
  subtype: string | null;
  details: Record<string, string>; // e.g. { item: 'Toyota Corolla', bank: '…' }
  suggested: string | null; // for type Other: what the model would call it
}

/** Each document type and its subtypes, in the order the backend lists them. */
export type DocumentTypes = Record<string, string[]>;

export interface Source {
  number: number;
  name: string;
  page?: number;
  snippet: string;
  passages: string[]; // the chunks the model read for this source, in reading order
}

/** One of the chunks the search found, and what the reranker made of it. */
export interface Candidate {
  rank: number; // its place in the search results (1 = best)
  name: string;
  page?: number | null;
  search_score: number; // the hybrid search's fused score
  rerank_score: number; // the reranker's score: higher = more relevant, often below 0
  source: number | null; // the source number it was sent as, or null if it was left out
  snippet: string;
}

/** What the search did for one question: shown in the "Why this answer" panel. */
export interface Debug {
  question: string;
  searched: string | null; // the follow-up rewritten into a complete question
  candidates: Candidate[]; // best reranker score first
}

/** Time per step in seconds, tokens and approximate cost in US$ of one answer. */
export interface Stats {
  seconds: Partial<Record<'rewrite' | 'search' | 'rerank' | 'first_token' | 'answer' | 'followups' | 'total', number>>;
  tokens: { input: number; cached_input: number; output: number };
  cost: number;
}

/** One line of the streamed /api/ask reply, in this order: sources, debug, text…, followups, stats. */
export type AskEvent =
  | { sources: Source[] }
  | { debug: Debug }
  | { text: string }
  | { followups: string[] }
  | { stats: Stats }
  | { error: string };

/** A finished question and answer, sent back with the next question as chat history. */
export interface Exchange {
  question: string;
  answer: string;
}
