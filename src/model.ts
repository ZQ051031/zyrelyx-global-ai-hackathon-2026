export type Provider = 'OpenAlex' | 'arXiv' | 'Semantic Scholar';
export type Agent = 'Planner' | 'Searcher' | 'Screener' | 'Synthesizer' | 'Critic';
export type Activity = {
  agent: Agent;
  status: 'working' | 'done' | 'warning';
  message: string;
  provider?: Provider;
};

export type Facet = { question: string; query: string };
export type Paper = {
  title: string;
  authors: string[];
  year?: number;
  url: string;
  doi?: string;
  abstract: string;
  providers: Provider[];
};

export type Citation = Paper & { id: number; relevance: number };
export type DraftClaim = { text: string; citationIds: number[] };
export type Claim = DraftClaim & {
  verdict: 'Quoted' | 'Related' | 'Unsupported';
  note: string;
  evidence?: { citationId: number; excerpt: string };
};
export type Briefing = {
  question: string;
  facets: Facet[];
  citations: Citation[];
  findings: Claim[];
  disagreements: string[];
  openQuestions: string[];
  mode: 'extractive' | 'model';
  providers: { provider: Provider; status: 'available' | 'partial' | 'unavailable'; retrieved: number }[];
};

export type ModelSettings = { baseUrl: string; key: string; model: string };
export type Request = typeof fetch;
