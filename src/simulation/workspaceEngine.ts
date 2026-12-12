import type { EngineEvent, EngineRequest } from './contracts';
import type { EngineJob } from './engine';

export function startWorkspaceEngine(
  request: EngineRequest,
  receive: (event: EngineEvent) => void,
): EngineJob {
  const controller = new AbortController();
  let done = false;
  function finish(event: EngineEvent) {
    if (done) return;
    done = true;
    controller.abort();
    receive(event);
  }
  async function run() {
    const response = await fetch(new URL('workspace-api/simulation', document.baseURI), {
      method: 'POST',
      headers: { 'X-TinyCAD-Workspace': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    if (!response.ok || !response.body)
      throw new Error((await response.json()).message || 'Simulation request failed.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Lost connection to the workspace solver.');
      const lines = (pending + chunk.value).split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (done) return;
        const event: EngineEvent = JSON.parse(line);
        if (event.type === 'finished') return finish(event);
        receive(event);
      }
    }
  }
  void run().catch(error => finish({ type: 'finished', state: 'failed', error: String(error) }));
  return {
    stop: () => finish({ type: 'finished', state: 'stopped' }),
    dispose() { done = true; controller.abort(); },
  };
}
