export interface Source {
  number: number;
  name: string;
  page?: number;
  snippet: string;
}

export interface AskResponse {
  answer: string;
  sources: Source[];
}
