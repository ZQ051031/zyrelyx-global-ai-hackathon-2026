import { createPipeline } from './pipeline';
import type { Activity, Briefing, ModelSettings, Paper } from './model';

export type WorkerInput =
  | { kind: 'run'; question: string; model?: ModelSettings }
  | { kind: 'atom'; papers?: Paper[] };
export type WorkerOutput =
  | { kind: 'activity'; event: Activity }
  | { kind: 'briefing'; briefing: Briefing }
  | { kind: 'parse-atom'; xml: string }
  | { kind: 'error'; message: string };

const send = (output: WorkerOutput) => postMessage(output);
let atomReply: ((papers?: Paper[]) => void) | undefined;
const pipeline = createPipeline(fetch, (xml) => new Promise((resolve, reject) => {
  atomReply = (papers) => papers ? resolve(papers) : reject(new Error('Unexpected Atom response'));
  send({ kind: 'parse-atom', xml });
}));

self.onmessage = async ({ data }: MessageEvent<WorkerInput>) => {
  if (data.kind === 'atom') {
    atomReply?.(data.papers);
    atomReply = undefined;
    return;
  }
  try {
    const briefing = await pipeline({
      ...data, signal: new AbortController().signal,
      emit: (event) => send({ kind: 'activity', event }),
    });
    send({ kind: 'briefing', briefing });
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : 'Briefing failed' });
  }
};
