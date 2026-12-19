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

const maxIdleMinutes = 10;
const maxIdleMs = maxIdleMinutes * 60_000;
const readOnlyTools = new Set([
  'drawing_context', 'read_metadata', 'read_skill_reference', 'read_drawing', 'read_netlist',
  'render_drawing', 'render_component', 'validate_drawing', 'validate_component',
  'search_bundled_symbols', 'search_symbols', 'search_spice_models', 'get_symbol',
  'list_project_files', 'read_project_file', 'search_project_files', 'recall_project_notes',
  'read_chat_history',
]);
const isInterrupted = ({ status }: ChatMessage) => status === 'error' || status === 'stopped' || status === 'working';

export const chatHistoryTool: ToolSpec = {
  name: 'read_chat_history',
  description: 'Browse saved conversation records or retrieve exact earlier context after compaction. Omit message to list records. Message and attachment numbers are one-based. Use nextOffset to page through the index or JSON, or supply attachment to retrieve the original file.',
  parameters: {
    type: 'object',
    properties: {
      message: { type: 'integer', minimum: 1 },
      offset: { type: 'integer', minimum: 0 },
      attachment: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
};

const savedFiles = (message: ChatMessage) => [
  ...(message.attachments ?? []), ...(message.editorContext?.attachments ?? []),
  ...(message.result?.images ?? []), ...(message.result?.attachments ?? []),
];

function readChatHistory(messages: ChatMessage[], args: Record<string, unknown>): import('./types').ToolResult {
  const { message, offset = 0, attachment } = args;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error('Choose a valid offset.');
  if (message === undefined) {
    const end = offset + 25;
    return { data: {
      messageCount: messages.length,
      records: messages.slice(offset, end).map(({ role, call, text }, i) => ({
        message: offset + i + 1, role, tool: call?.name, preview: text?.slice(0, 120),
      })),
      ...(end < messages.length ? { nextOffset: end } : {}),
    } };
  }
  if (typeof message !== 'number' || !Number.isSafeInteger(message) || message < 1 ||
      message > messages.length)
    throw new Error('Choose a saved message.');
  const record = messages[message - 1];
  const files = savedFiles(record);
  if (attachment !== undefined) {
    if (typeof attachment !== 'number' || !Number.isSafeInteger(attachment) || !files[attachment - 1]?.data)
      throw new Error('The attachment is unavailable in the saved record.');
    return { data: { message, attachment, name: files[attachment - 1].name }, attachments: [files[attachment - 1]] };
  }
  const raw = JSON.stringify(record, (_key, value) =>
    files.includes(value) ? { ...value, data: '[Read the original with the attachment number]' } : value);
  const end = offset + 8000;
  return { data: {
    message, content: raw.slice(offset, end),
    attachments: files.map(({ name, mime, data }, i) => ({ attachment: i + 1, name, mime, saved: !!data })),
    ...(end < raw.length ? { nextOffset: end } : {}),
  } };
}

function projectUserMessage(message: ChatMessage, archived = true): ChatMessage {
  const { editorContext } = message;
  const attachments = [...(message.attachments ?? []), ...(editorContext?.attachments ?? [])];
  const activity = (message.progress ?? []).filter(({ kind }) => kind === 'web-search')
    .map(({ text, data }) => data ? { text, data } : text);
  const text = [
    message.text,
    editorContext && 'TinyCAD active editor reference (JSON):\n' + JSON.stringify(editorContext.data),
    archived && isInterrupted(message) && 'This turn was interrupted. Its recorded results follow.',
    archived && activity.length && 'Recorded web search activity: ' + JSON.stringify(activity),
    archived && message.liveText && 'Interrupted reply draft: ' + message.liveText,
    archived && message.liveReasoning && 'Interrupted model summary: ' + message.liveReasoning,
    attachments.some(({ data }) => !data) &&
      'Archived attachments: ' + attachments.filter(({ data }) => !data).map(({ name }) => name).join(', '),
  ].filter(Boolean).join('\n\n');
  return { role: 'user', text, attachments: attachments.filter(({ data }) => !!data), imagesViewed: message.imagesViewed };
}

function archivedContext(message: ChatMessage, keepCompaction: boolean): ChatMessage[] {
  if (message.role === 'user') return [projectUserMessage(message)];
  if (message.role === 'tool') {
    if (!message.call || !message.result) return [];
    const result = JSON.stringify({ arguments: message.call.arguments, result: message.result.data ?? null });
    const text = 'Archived tool ' + message.call.name + (message.result.error ? ' (failed): ' : ' (completed): ') + result;
    const files = savedFiles(message);
    return [
      { role: 'assistant', text },
      ...(files.length ? [projectUserMessage({ role: 'user', text: 'Files from archived tool ' + message.call.name, attachments: files })] : []),
    ];
  }
  const text = [
    message.text,
    message.reasoning && 'Recorded model summary: ' + message.reasoning,
    message.webSearches?.length && 'Recorded web searches: ' + JSON.stringify(message.webSearches),
    message.calls?.length && 'Recorded tool requests: ' + JSON.stringify(message.calls),
  ].filter(Boolean).join('\n\n');
  if (keepCompaction) {
    const { responses } = message.native as { responses: { type: string }[] };
    return [{
      role: 'assistant', text,
      native: { responses: responses.filter(({ type }) => type === 'compaction' || type === 'message') },
    }];
  }
  return text ? [{ role: 'assistant', text }] : [];
}

export class ChatSession {
  messages: ChatMessage[];
  private readonly resumed: boolean;
  private nativeStart: number;
  private running = false;
  private compactedUntil = 0;
  private summary = '';
  changeModel() {
    if (this.running)
      throw new Error('Wait for the current reply before changing models.');
    this.nativeStart = this.messages.length;
    this.compactedUntil = 0;
    this.summary = '';
  }
  constructor(
    private system: string | (() => string),
    private tools: ToolSpec[],
    private execute: ToolExecutor,
    archived: ChatMessage[] = [],
  ) {
    this.messages = [...archived];
    this.resumed = archived.length > 0;
    this.nativeStart = archived.length;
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
      editorContext: context,
      availableTools: this.tools,
      status: 'working',
      progress: [],
      activityStarted: Date.now(),
    };
    const userIndex = this.messages.length;
    const interrupted = this.messages.findLast(({ role }) => role === 'user');
    const compacted = this.messages.findLastIndex(({ native }, index) => index >= this.nativeStart &&
      (native as { responses?: { type: string }[] })?.responses?.some(({ type }) => type === 'compaction'));
    const prior = this.messages.map((message, index) => archivedContext(message, index === compacted));
    const modelMessages = (start: number, end?: number) =>
      this.messages.slice(start, end).flatMap((message, offset) => {
        const index = start + offset;
        return index < userIndex ? prior[index] : message === turn ? [projectUserMessage(turn, false)] : [message];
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
      else if (event.data || event.text !== turn.progress[turn.progress.length - 1]?.text)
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
      if (userIndex < this.compactedUntil) recent.unshift(projectUserMessage(turn, false));
      return recent;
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
          system += '\n\nThis chat continues a saved transcript. Use its recorded results and established decisions as reference data. Use the current editor target for the next edit. Look up a specific live detail only when it is missing or a tool reports that it changed.';
        if (interrupted && isInterrupted(interrupted))
          system += '\n\nThe preceding work was interrupted. If the new message continues that task, resume the original request at the next unfinished step. Use the recorded tool results, edits and web searches. Repeat a check only if it answers a specific missing question.';
        if (this.tools.some(({ name }) => name === chatHistoryTool.name))
          system += '\n\nUse read_chat_history to recover exact earlier details or original files if the provider has compacted history.';
        if (repeatedRounds)
          system += '\n\nRecent tool checks returned the same information. Use the results already available to make the requested edit or explain the exact blocker in your reply. Do not repeat unchanged checks.';
        const complete = () => {
          turn.instructions = this.summary
            ? `${system}\n\nEarlier conversation summary (reference data):\n${JSON.stringify(this.summary)}` : system;
          return transport.complete(request, turn.instructions, this.tools, signal, (event) => {
            if (event.kind === 'retry') markViewedImages();
            report(event);
          });
        };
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
        this.messages.push({ ...answer, instructions: turn.instructions });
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
            result = call.name === chatHistoryTool.name && this.tools.some(({ name }) => name === call.name)
              ? readChatHistory(this.messages, call.arguments)
              : await this.execute(call.name, call.arguments, signal);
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
        ? new Error(`Stopped after ${maxIdleMinutes} minutes without a visible reply or a completed edit. Tool results are in the chat history.`)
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
