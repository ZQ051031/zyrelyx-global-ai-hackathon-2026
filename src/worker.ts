import { createPipeline } from './pipeline';
import type { Activity, Briefing, ModelSettings } from './model';

export type WorkerInput = { question: string; model?: ModelSettings };
export type WorkerOutput =
  | { kind: 'activity'; event: Activity }
  | { kind: 'briefing'; briefing: Briefing }
  | { kind: 'error'; message: string };

const send = (output: WorkerOutput) => postMessage(output);
const pipeline = createPipeline();

self.onmessage = async ({ data }: MessageEvent<WorkerInput>) => {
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
