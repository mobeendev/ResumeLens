export interface Source {
  number: number;
  name: string;
  page?: number;
  snippet: string;
  text: string; // everything the model read for this source
}

/** One line of the streamed /api/ask reply: the sources first, then the answer in pieces. */
export type AskEvent = { sources: Source[] } | { text: string } | { error: string };

/** A finished question and answer, sent back with the next question as chat history. */
export interface Exchange {
  question: string;
  answer: string;
}
