/** An uploaded file and the type the model gave it (type null until it's classified). */
export interface DocumentInfo {
  id?: number | null; // SQLite identity, absent for files copied directly into uploads
  name: string;
  type: string | null;
  subtype: string | null;
  details: Record<string, string>; // e.g. { item: 'Toyota Corolla', bank: '…' }
  suggested: string | null; // for type Other: what the model would call it
  jobs: { id: number; title: string }[]; // the jobs it's linked to
}

/** Each document type and its subtypes, in the order the backend lists them. */
export type DocumentTypes = Record<string, string[]>;

/** A group of jobs, e.g. IT or Finance (made on /admin). */
export interface Category {
  id: number;
  name: string;
  jobs: number; // how many jobs it has
}

/** A job as listed: its category and how many résumés are linked to it. */
export interface Job {
  id: number;
  title: string;
  category_id: number;
  category: string;
  documents: number;
}

/** One job in full: its description and the names of its linked résumés. */
export interface JobDetail {
  id: number;
  title: string;
  description: string;
  category_id: number;
  category: string;
  created_at: string;
  documents: string[];
}

export interface Source {
  number: number;
  name: string;
  page?: number;
  snippet: string;
  passages: string[]; // the chunks the model read for this source, in reading order
  skills?: { term: string; literal: string; passage: number; titleOnly: boolean }[];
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
  comparison?: { terms: string[]; skipped: string[] };
  checked?: string[]; // all résumés checked by local skill lookup, including those without a citation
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
