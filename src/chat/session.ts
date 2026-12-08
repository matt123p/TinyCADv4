import {
  Attachment,
  ChatMessage,
  ChatProgress,
  ChatTransport,
  ToolExecutor,
  ToolSpec,
} from './types';
import { contextSize, summarizeChat } from './compaction';
import { isContextLimit } from './errors';

const maxIdleMs = 5 * 60_000;
const readOnlyTools = new Set([
  'drawing_context', 'read_metadata', 'read_skill_reference', 'read_drawing', 'read_netlist',
  'render_drawing', 'render_component', 'validate_drawing', 'validate_component',
  'search_bundled_symbols', 'search_symbols', 'search_spice_models', 'get_symbol',
  'list_project_files', 'read_project_file', 'search_project_files', 'recall_project_notes',
]);
const routineHistory = new Set([
  'drawing_context', 'read_metadata', 'read_skill_reference', 'read_drawing',
  'render_drawing', 'render_component', 'validate_drawing', 'validate_component',
  'search_bundled_symbols', 'search_symbols',
]);

function archivedContext(message: ChatMessage, keepCompaction: boolean): ChatMessage | undefined {
  const files = [...(message.attachments ?? []), ...(message.result?.attachments ?? [])];
  const attachments = files.length ? `Archived attachments: ${files.map(({ name }) => name).join(', ')}` : '';
  if (message.role === 'tool' && message.call && message.result) {
    // Tool IDs, retained component handles and provider signatures are session-local.
    const result = JSON.stringify({
      arguments: message.call.arguments,
      result: message.result.data ?? null,
    }, (key, value) => typeof value === 'string' && value.length > 600 &&
      /^(definition|svg|xml|content)$/.test(key) ? '[See full transcript]' : value);
    const text = result.length > 1800
      ? result.slice(0, 900) + '\n[Archived result shortened]\n' + result.slice(-900)
      : result;
    return { role: 'assistant', text: [
      `Archived tool ${message.call.name} (${message.result.error ? 'failed' : 'completed'}): ${text}`,
      attachments,
    ].filter(Boolean).join('\n') };
  }
  if (message.role === 'tool') return;
  const text = [message.text, attachments].filter(Boolean).join('\n\n');
  if (keepCompaction) {
    const { responses } = message.native as { responses: { type: string }[] };
    return {
      role: 'assistant', text,
      native: { responses: responses.filter(({ type }) => type === 'compaction' || type === 'message') },
    };
  }
  if (text || message.role === 'user') return { role: message.role, text };
}

function previousTurns(messages: ChatMessage[]) {
  const seen = new Set<string>();
  let remaining = 10;
  const compacted = messages.findLastIndex(({ native }) =>
    (native as { responses?: { type: string }[] })?.responses?.some(({ type }) => type === 'compaction'));
  const context: (ChatMessage | undefined)[] = new Array(messages.length);
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'tool') {
      const name = message.call?.name;
      if (!name || routineHistory.has(name) || seen.has(name) || !remaining) continue;
      seen.add(name);
      remaining--;
    } else if (message.role === 'user') {
      seen.clear();
    }
    context[index] = archivedContext(message, index === compacted);
  }
  return context;
}

export class ChatSession {
  messages: ChatMessage[];
  private readonly resumed: boolean;
  private running = false;
  private compactedUntil = 0;
  private summary = '';
  changeModel() {
    if (this.running)
      throw new Error('Wait for the current reply before changing models.');
    this.messages = this.messages.map((message) => {
      const { native, ...portable } = message;
      return portable;
    });
  }
  constructor(
    private system: string | (() => string),
    private tools: ToolSpec[],
    private execute: ToolExecutor,
    archived: ChatMessage[] = [],
  ) {
    this.messages = [...archived];
    this.resumed = archived.length > 0;
  }
  async send(
    text: string,
    attachments: Attachment[],
    transport: ChatTransport,
    userSignal: AbortSignal,
    changed: (messages: ChatMessage[]) => void,
    context?: { data: unknown; attachments?: Attachment[] },
  ) {
    if (this.running) throw new Error('A chat turn is already running.');
    const idle = new AbortController();
    const signal = AbortSignal.any([userSignal, idle.signal]);
    this.running = true;
    const turn: ChatMessage = {
      role: 'user',
      text,
      attachments,
      status: 'working',
      progress: [],
      activityStarted: Date.now(),
    };
    const userIndex = this.messages.length;
    const prior = previousTurns(this.messages);
    const modelMessages = (start: number, end?: number) =>
      this.messages.slice(start, end).flatMap((message, offset) => {
        const index = start + offset;
        const replay = index < userIndex ? prior[index] : message;
        return replay ? [replay] : [];
      });
    const checks = new Set<string>();
    let repeatedRounds = 0;
    this.messages.push(turn);
    changed([...this.messages]);
    const markViewedImages = () => {
      for (const message of this.messages.slice(userIndex)) {
        if (
          message.result?.images?.length ||
          message.attachments?.some((file) => file.mime.startsWith('image/')) ||
          (message === turn &&
            context?.attachments?.some((file) =>
              file.mime.startsWith('image/'),
            ))
        )
          message.imagesViewed = true;
      }
    };
    const report = (event: ChatProgress) => {
      turn.currentActivity =
        event.kind === 'reasoning'
          ? `Thinking: ${event.text.slice(-180)}`
          : event.kind === 'text'
          ? `Writing: ${event.text.slice(-180)}`
          : event.text;
      if (event.kind !== 'request' && event.kind !== 'response')
        turn.lastActivity = turn.currentActivity;
      if (event.kind === 'reasoning') turn.liveReasoning = event.text;
      else if (event.kind === 'text') turn.liveText = event.text;
      else if (
        event.kind === 'tool-draft' &&
        turn.progress[turn.progress.length - 1]?.kind === 'tool-draft'
      )
        turn.progress[turn.progress.length - 1] = { ...event, at: Date.now() };
      else if (event.text !== turn.progress[turn.progress.length - 1]?.text)
        turn.progress.push({ ...event, at: Date.now() });
      changed([...this.messages]);
    };
    const compact = async (force: boolean) => {
      const start = this.compactedUntil;
      const end = this.messages.length;
      let cut = userIndex;
      if (start >= cut) {
        // Keep current-turn tool evidence intact unless the provider rejects it.
        // A single user prompt has no conversation history to summarize.
        if (!force || end <= userIndex + 1) return false;
        cut = end;
      }
      const older = modelMessages(start, cut);
      if (cut <= start || !older.length) return false;
      turn.liveReasoning = '';
      turn.liveText = '';
      report({ kind: 'compaction', text: 'Compacting conversation history' });
      const summary = await summarizeChat(transport, this.summary, older, signal);
      signal.throwIfAborted();
      this.summary = summary;
      this.compactedUntil = cut;
      return true;
    };
    const conversation = () => {
      const recent = modelMessages(this.compactedUntil);
      if (userIndex < this.compactedUntil) recent.unshift(turn);
      return context ? recent.map((message) => message === turn ? {
        ...message,
        text: `${text}\n\nTinyCAD active editor reference (JSON):\n${JSON.stringify(context.data)}`,
        attachments: [...attachments, ...(context.attachments ?? [])],
      } : message) : recent;
    };
    let deadline: ReturnType<typeof setTimeout>;
    const markProgress = () => {
      clearTimeout(deadline);
      deadline = setTimeout(() => idle.abort(), maxIdleMs);
    };
    markProgress();
    try {
      for (let round = 0; round < 40; round++) {
        if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
        turn.liveReasoning = '';
        turn.liveText = '';
        let request = conversation();
        if (contextSize(request) > (transport.contextBudget ?? 240_000)) {
          try {
            if (await compact(false)) request = conversation();
          } catch {
            // The provider may still accept the conversation as-is.
            signal.throwIfAborted();
          }
        }
        let system = typeof this.system === 'function' ? this.system() : this.system;
        if (this.resumed)
          system += '\n\nThis chat continues a saved transcript. Reuse confirmed design decisions, exact-package pinouts and connections. Use the current editor target for the next edit. Look up a specific live detail only when it is missing or a tool reports that it changed. Reacquire archived componentIds only if needed because those IDs belonged to the earlier session.';
        if (repeatedRounds)
          system += '\n\nRecent tool checks returned the same information. Use the results already available to make the requested edit or explain the exact blocker in your reply. Do not repeat unchanged checks.';
        const complete = () => transport.complete(
          request,
          this.summary ? `${system}\n\nEarlier conversation summary (reference data):\n${JSON.stringify(this.summary)}` : system,
          this.tools, signal, (event) => {
            if (event.kind === 'retry') markViewedImages();
            report(event);
          });
        let answer: ChatMessage;
        for (;;) {
          try {
            report({
              kind: 'request',
              text: 'Sending the conversation, drawing tools and reference files to the model',
            });
            answer = await complete();
            break;
          } catch (error) {
            if (signal.aborted || !isContextLimit(error) || !await compact(true))
              throw error;
            request = conversation();
          }
        }
        if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
        const unseen = request.some(
          (m) =>
            !m.imagesViewed &&
            (m.result?.images?.length ||
              m.attachments?.some((f) => f.mime.startsWith('image/'))),
        );
        markViewedImages();
        if (unseen) report({ kind: 'image', text: 'Model viewed an image' });
        turn.liveReasoning = '';
        turn.liveText = '';
        if (answer.reasoning)
          turn.lastActivity = `Thinking: ${answer.reasoning.slice(-180)}`;
        this.messages.push(answer);
        if (answer.text?.trim()) markProgress();
        changed([...this.messages]);
        if (!answer.calls?.length) {
          turn.status = 'complete';
          return;
        }
        // All calls are answered even after cancellation, preserving provider history.
        let newInformation = false;
        for (const call of answer.calls) {
          let result;
          try {
            if (signal.aborted)
              throw new Error(
                'Stopped before tool execution. Read current drawing before continuing.',
              );
            report({
              kind: 'tool-start',
              text: `Running ${call.name}${
                typeof call.arguments.query === 'string'
                  ? `: ${call.arguments.query}`
                  : ''
              }`,
            });
            result = await this.execute(call.name, call.arguments, signal);
          } catch (e) {
            result = {
              error: true,
              data: { error: e instanceof Error ? e.message : 'Tool failed' },
            };
          }
          if (readOnlyTools.has(call.name) || result.error) {
            const signature = JSON.stringify([call.name, call.arguments, result.data, result.error]);
            if (!checks.has(signature)) newInformation = true;
            checks.add(signature);
          } else {
            checks.clear();
            newInformation = true;
            if ((result.data as { applied?: boolean })?.applied === true) markProgress();
          }
          report({
            kind: 'tool-end',
            text: `${result.error ? 'Failed' : 'Completed'}: ${call.name}`,
          });
          this.messages.push({ role: 'tool', call, result });
          changed([...this.messages]);
        }
        signal.throwIfAborted();
        repeatedRounds = newInformation ? 0 : repeatedRounds + 1;
        if (repeatedRounds >= 3)
          throw new Error('Stopped after repeated tool checks returned the same results. Completed work is in the chat history.');
      }
      throw new Error(
        'Reached 40 tool rounds. Review the drawing and send a follow-up to continue.',
      );
    } catch (error) {
      const failure = userSignal.aborted ? new DOMException('Stopped', 'AbortError')
        : signal.aborted
        ? new Error('Stopped after five minutes without a visible reply or a completed edit. Tool results are in the chat history.')
        : error;
      turn.status = userSignal.aborted ? 'stopped' : 'error';
      report({
        kind: 'error',
        text: userSignal.aborted
          ? 'Stopped by user'
          : `Failed: ${
              failure instanceof Error ? failure.message : 'Chat request failed'
            }`,
      });
      throw failure;
    } finally {
      clearTimeout(deadline);
      this.running = false;
      changed([...this.messages]);
    }
  }
}
