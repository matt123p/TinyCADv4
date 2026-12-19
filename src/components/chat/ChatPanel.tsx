import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import {
  chatSecret,
  hasChatSecretStorage,
  chatConnectionKey as connectionKey,
} from '../../chat/secret-storage';
import { bundledLibraries } from '../../io/bundledLibraries';
import { ConnectionSettings } from './ConnectionSettings';
import { sliderThinkingLevel } from '../../chat/thinking';
import {
  ChatConnection,
  ConnectionSetup,
  ConnectionWizard,
} from './ConnectionWizard';
import { watchGeminiGoogleAccount } from '../../chat/gemini-google';
import { ChatGPTPlanWelcome } from './ChatGPTPlanWelcome';
import {
  chatGPTAccount,
  chatGPTSignInAvailable,
  chatGPTStatus,
  createChatGPTTransport,
  openChatGPTUsage,
} from '../../chat/chatgpt';
import { ModelPicker } from './ModelPicker';
import { ChatTranscript } from './ChatTranscript';
import { ProjectMemoryView } from './ProjectMemoryView';
import { draftProjectBrief, reviewProjectTurn, shouldCollectProjectBrief, shouldCollectProjectNotes, shouldReviewProjectTurn } from '../../chat/project-memory';
import { thinkingLevels } from '../../chat/thinking';
import {
  CHAT_OUTPUT_TOKENS,
  isChatGptModel,
  modelLabel,
  modelOutputTokens,
} from '../../chat/models';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import { ChatSession, chatHistoryTool } from '../../chat/session';
import {
  loadChatHistory,
  type SavedChat,
  loadProjectChatHistory,
  chatTranscript,
  previousPrompts,
  saveLocalChatHistory,
  loadLocalChatHistory,
  loadLocalChatTranscript,
  loadAppChatHistory,
  saveAppChatHistory,
  saveProjectChatHistory,
} from '../../chat/history';
import { isOnPromptEdge } from './promptCaret';
import { byokAuth, createTransport } from '../../chat/providers';
import {
  ChatMessage,
  ProviderKind,
  ProviderSettings,
  providerDefaults,
} from '../../chat/types';
import { createEditorTools } from '../../chat/tools';
import {
  checkArguments,
  projectToolSpecs,
  toolSpecs,
} from '../../chat/tool-specs';
import { editorChatSystem } from '../../chat/prompt';
import {
  MAX_ATTACHMENT_BYTES,
  readAttachments,
  validateAttachments,
} from '../../chat/attachments';
import {
  activeChatReference,
  attachmentBytes,
  chatEditingTarget,
  readProjectReference,
} from '../../chat/project-context';
import type { ChatProject } from '../../chat/project-context';
import type { docDrawing } from '../../state/undo/undo';
import { projectRequest } from '../../io/projects';
import type { ProjectSearchCursor } from '../../io/projectStorage';
import { chatTargetStore, selectProjectDesign } from '../../chat/edit-target';
import './chat.css';

const storageKey = 'tinycad.chat.settings.v1';
function savePreferences(settings: ProviderSettings) {
  const {
    provider,
    endpoint,
    model,
    maxTokens,
    thinkingBudget,
    thinkingLevel,
  } = settings;
  localStorage.setItem(
    storageKey,
    JSON.stringify({
      provider,
      endpoint,
      model,
      maxTokens,
      thinkingBudget,
      thinkingLevel,
    }),
  );
}
function loadSettings(): ProviderSettings {
  const fallback: ProviderSettings = {
    provider: 'openai',
    ...providerDefaults.openai,
    maxTokens: CHAT_OUTPUT_TOKENS,
    thinkingBudget: 4096,
    thinkingLevel: 'medium',
  };
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (s && Object.prototype.hasOwnProperty.call(providerDefaults, s.provider))
      return {
        provider: s.provider,
        endpoint:
          ['compatible', 'ollama'].includes(s.provider) &&
          typeof s.endpoint === 'string'
            ? s.endpoint
            : providerDefaults[s.provider as ProviderKind].endpoint,
        model:
          typeof s.model === 'string' &&
          (s.provider !== 'openai' || isChatGptModel(s.model))
            ? s.model
            : '',
        maxTokens: Number.isFinite(s.maxTokens)
          ? s.maxTokens
          : CHAT_OUTPUT_TOKENS,
        thinkingBudget: Number.isFinite(s.thinkingBudget)
          ? s.thinkingBudget
          : 4096,
        thinkingLevel: sliderThinkingLevel(s.provider, s.thinkingLevel),
      };
  } catch {
    /* Preferences are optional; keys are never stored. */
  }
  return fallback;
}
interface Download {
  name: string;
  url: string;
  image: boolean;
}

export const ChatPanel: React.FC<{
  open: boolean;
  onClose: () => void;
  project?: ChatProject;
}> = ({ open, onClose, project }) => {
  useUiTextLanguage();
  const store = useStore<docDrawing>();
  const [settings, setSettings] = useState(loadSettings);
  const [connection, setConnection] = useState<ChatConnection>();
  const key = connection?.kind === 'api-key' ? connection.key : '';
  const chatGPT =
    connection?.kind === 'chatgpt' ? connection.account : undefined;
  const geminiGoogle =
    connection?.kind === 'google' ? connection.google : undefined;
  useEffect(() => () => geminiGoogle?.disconnect(), [geminiGoogle]);
  const [welcome, setWelcome] = useState(false);
  const authenticated =
    chatGPT?.sharing || !!geminiGoogle || !!key || connection?.kind === 'local';
  const [models, setModels] = useState<string[]>([]);
  const [savingConnection, setSavingConnection] = useState(false);
  const [configure, setConfigure] = useState(false);
  const [restoring, setRestoring] = useState(hasChatSecretStorage);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const projectId = project?.root.id;
  const appHistory = process.env.TARGET_SYSTEM === 'electron' && !projectId;
  const historyKey = `tinycad.chat.history.v1:${project?.root.id ?? ''}`;
  const [history, setHistory] = useState<SavedChat[]>([]);
  const [historyError, setHistoryError] = useState('');
  const projectHistoryWork = useRef(Promise.resolve());
  const [showHistory, setShowHistory] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [memoryStatus, setMemoryStatus] = useState<'saved' | 'failed'>();
  const memoryWork = useRef(Promise.resolve());
  const memoryReviewWork = useRef(Promise.resolve());
  const memoryGeneration = useRef(0);
  const memoryLifetime = useRef<AbortController>();
  const [viewedChatId, setViewedChatId] = useState<string>();
  const [loadedChat, setLoadedChat] = useState<SavedChat>();
  const viewedEntry = history.find((chat) => chat.id === viewedChatId);
  const viewedChat = loadedChat?.id === viewedChatId && loadedChat
    ? loadedChat : viewedEntry?.overview ? undefined : viewedEntry;
  const chatId = useRef<string>();
  const recall = useRef<{ prompts: string[]; index: number; draft: string }>();
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [input, setInput] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [pdfPages, setPdfPages] = useState('');
  const [busy, setBusy] = useState(false);
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController>();
  const session = useRef<ChatSession>();
  const turnContext = useRef<{
    project?: ChatProject;
    projectBrief?: string;
    target: ReturnType<typeof chatEditingTarget>;
    referenceView: boolean;
  }>();
  const urls = useRef<string[]>([]);
  const transcript = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const promptSelection = useRef<number>();
  const focusComposer = useRef(false);
  useLayoutEffect(() => {
    if (showHistory || showMemory || !authenticated || !focusComposer.current) return;
    focusComposer.current = false;
    inputRef.current?.focus();
  }, [showHistory, showMemory, authenticated]);
  useLayoutEffect(() => {
    if (promptSelection.current === undefined) return;
    inputRef.current?.setSelectionRange(promptSelection.current, promptSelection.current);
    promptSelection.current = undefined;
  }, [input]);
  useEffect(() => {
    if (!open) return;
    let mounted = true;
    projectHistoryWork.current = projectHistoryWork.current.then(async () => {
      const stored = projectId ? await loadProjectChatHistory(projectId, historyKey)
        : appHistory ? await loadAppChatHistory(historyKey)
        : await loadLocalChatHistory(historyKey);
      if (!Array.isArray(stored)) throw new Error('Invalid chat history.');
      if (mounted) {
        const active = chatId.current && session.current
          ? chatTranscript(chatId.current, session.current.messages)
          : undefined;
        setHistory(active?.messages.length
          ? [active, ...stored.filter(({ id }) => id !== active.id)]
          : stored);
        setHistoryError('');
      }
    }).catch(() => {
      if (mounted) {
        setHistory((previous) => previous.length ? previous : loadChatHistory(historyKey) ?? []);
        setHistoryError(uiText("Could not load chat history."));
      }
    });
    return () => { mounted = false; };
  }, [historyKey, open, projectId, appHistory, showHistory]);
  useEffect(() => {
    if (!showHistory || !viewedChatId || !viewedEntry?.overview) return;
    let active = true;
    const transcript = projectId
      ? projectRequest({ operation: 'chat-transcript', project: projectId, chatId: viewedChatId })
      : appHistory ? projectRequest({ operation: 'app-chat-transcript', chatId: viewedChatId })
      : loadLocalChatTranscript(historyKey, viewedChatId);
    void transcript
      .then((chat) => {
        if (!active) return;
        if (!chat?.messages.length || chat.id !== viewedChatId) throw new Error('Conversation unavailable.');
        setLoadedChat(chat);
      }).catch(() => {
        if (active) setHistoryError(uiText("Could not load chat history."));
      });
    return () => { active = false; };
  }, [showHistory, projectId, appHistory, historyKey, viewedChatId, viewedEntry?.overview]);
  useEffect(() => {
    const lifetime = new AbortController();
    memoryLifetime.current = lifetime;
    return () => lifetime.abort();
  }, [connection]);
  useEffect(
    () => () => {
      controller.current?.abort();
      urls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );
  useEffect(() => {
    if (open)
      transcript.current?.scrollTo({ top: transcript.current.scrollHeight });
  }, [messages.length, busy, open, showHistory]);
  useEffect(() => {
    if (!geminiGoogle) return;
    return watchGeminiGoogleAccount(geminiGoogle, () => {
      geminiGoogle.disconnect();
      controller.current?.abort();
      setConnection(undefined);
      setModels([]);
      setConfigure(false);
      setError(
        uiText("The Google account changed or signed out. Reconnect Gemini to continue."),
      );
    });
  }, [geminiGoogle]);
  const reset = () => {
    session.current = undefined;
    chatId.current = undefined;
    recall.current = undefined;
    setMessages([]);
    setDownloads([]);
    setError('');
    setMemoryStatus(undefined);
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current = [];
  };
  const continueChat = (chat: SavedChat) => {
    if (busy || controller.current || chat.overview) return;
    if (chatId.current !== chat.id) {
      reset();
      chatId.current = chat.id;
      setMessages(chat.messages);
      setInput('');
      setFiles([]);
      setPdfPages('');
    }
    setShowHistory(false);
    setViewedChatId(undefined);
    focusComposer.current = true;
  };
  // Restore the credential only for the exact provider and endpoint saved at
  // Finish. A custom endpoint must never receive another connection's API key.
  useEffect(() => {
    if (!hasChatSecretStorage) return;
    let active = true;
    const restore = async () => {
      try {
        const saved = JSON.parse(localStorage.getItem(connectionKey) || 'null');
        if (
          !saved ||
          saved.active === false ||
          saved.provider !== settings.provider ||
          saved.endpoint !== settings.endpoint
        )
          return;
        let next: ChatConnection;
        if (saved.kind === 'api-key') {
          const credential = await chatSecret('load');
          if (
            !credential.key ||
            credential.provider !== settings.provider ||
            credential.endpoint !== settings.endpoint
          )
            return;
          next = { kind: 'api-key', key: credential.key };
        } else if (saved.kind === 'chatgpt') {
          const account = await chatGPTAccount('session');
          if (!account.connected || !account.sharing) return;
          next = { kind: 'chatgpt', account };
        } else if (saved.kind === 'local') next = { kind: 'local' };
        else return;
        if (active) {
          setConnection(next);
          setModels(
            Array.isArray(saved.models)
              ? saved.models.filter((m: unknown) => typeof m === 'string')
              : [],
          );
        }
      } catch (e) {
        if (active)
          setError(
            e instanceof Error
              ? e.message
              : uiText("Could not restore the AI connection."),
          );
      } finally {
        if (active) setRestoring(false);
      }
    };
    void restore();
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    try {
      savePreferences(settings);
    } catch {
      /* Optional preferences. */
    }
  }, [settings]);
  const disconnect = async () => {
    let remoteRevoked = true;
    if (connection?.kind === 'chatgpt') {
      const result = await chatGPTAccount('logout');
      remoteRevoked = result.remoteRevoked !== false;
    }
    if (hasChatSecretStorage) await chatSecret('clear');
    try {
      const saved = JSON.parse(localStorage.getItem(connectionKey) || 'null');
      if (saved)
        localStorage.setItem(
          connectionKey,
          JSON.stringify({ ...saved, active: false }),
        );
    } catch {
      /* Credentials have already been cleared. */
    }
    reset();
    if (!remoteRevoked)
      setError(
        uiText("Signed out locally, but remote sign-out was not confirmed. Disconnect TinyCAD in ChatGPT Settings."),
      );
    setConnection(undefined);
    setModels([]);
    setConfigure(false);
  };
  const finishConnection = async ({
    connection: next,
    settings: defaults,
    models: available,
  }: ConnectionSetup) => {
    setSavingConnection(true);
    try {
      if (next !== connection && next.kind !== 'chatgpt') {
        const account = await chatGPTStatus();
        if (account.connected) await chatGPTAccount('logout');
      }
      if (next !== connection && (session.current || !chatId.current)) reset();
      else if (defaults.model !== settings.model)
        session.current?.changeModel();
      if (hasChatSecretStorage) {
        if (next.kind === 'api-key')
          await chatSecret('save', {
            provider: defaults.provider,
            endpoint: defaults.endpoint,
            key: next.key,
          });
        else await chatSecret('clear');
      }
      setConnection(next);
      setSettings(defaults);
      setModels(available);
      setConfigure(false);
      try {
        savePreferences(defaults);
        localStorage.setItem(
          connectionKey,
          JSON.stringify({
            kind: next.kind,
            active: true,
            provider: defaults.provider,
            endpoint: defaults.endpoint,
            models: available,
          }),
        );
      } catch {
        /* Optional non-secret preferences. */
      }
      if (next.kind === 'chatgpt' && connection?.kind !== 'chatgpt') {
        const welcomeKey = `tinycad.chat.chatgpt.welcome.${next.account.profileId}`;
        try {
          if (!localStorage.getItem(welcomeKey)) {
            setWelcome(true);
            localStorage.setItem(welcomeKey, '1');
          }
        } catch {
          setWelcome(true);
        }
      }
    } finally {
      setSavingConnection(false);
    }
  };
  const selectModel = (model: string, thinkingLevel: string) => {
    if (model !== settings.model) session.current?.changeModel();
    setSettings((previous) => ({ ...previous, model, thinkingLevel }));
  };
  const handlePromptKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    const up = event.key === 'ArrowUp';
    if (
      (!up && event.key !== 'ArrowDown') ||
      event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
    ) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    if (selectionStart !== selectionEnd || !isOnPromptEdge(event.currentTarget, up)) return;
    if (!recall.current) {
      if (!up) return;
      const prompts = previousPrompts(history);
      if (!prompts.length) return;
      recall.current = { prompts, index: -1, draft: input };
    }
    const current = recall.current;
    event.preventDefault();
    current.index = Math.min(
      current.prompts.length - 1,
      current.index + (up ? 1 : -1),
    );
    const next = current.index < 0 ? current.draft : current.prompts[current.index];
    if (current.index < 0) recall.current = undefined;
    const caret = up ? 0 : next.length;
    if (next === input) event.currentTarget.setSelectionRange(caret, caret);
    else promptSelection.current = caret;
    setInput(next);
  };
  const queueMemory = <T,>(work: () => Promise<T>) => {
    const pending = memoryWork.current.then(work);
    memoryWork.current = pending.then(() => {}, () => {});
    return pending;
  };
  const removeMemory = (id?: number) => queueMemory(async () => {
    if (id === undefined) await projectRequest({ operation: 'chat-clear-memories', project: projectId });
    else await projectRequest({ operation: 'chat-forget', project: projectId, id });
    memoryGeneration.current++;
    setMemoryStatus(undefined);
    setMemoryRevision((revision) => revision + 1);
  });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      busy ||
      savingConnection ||
      configure ||
      !authenticated ||
      !settings.model ||
      (!input.trim() && !files.length)
    )
      return;
    if (settings.provider === 'openai' && !isChatGptModel(settings.model)) {
      setError(uiText("Choose a Sol, Luna or Astra model."));
      return;
    }
    setBusy(true);
    setPreparingAttachments(
      files.length > 0 || (project?.active && project.active.kind !== 'text'),
    );
    setError('');
    setMemoryStatus(undefined);
    const abort = new AbortController();
    controller.current = abort;
    const submitted = store.getState();
    turnContext.current = {
      project,
      target: chatEditingTarget(submitted),
      referenceView:
        !!project?.active || submitted.docStore.present.view.selected_sheet < 0,
    };
    try {
      const connect = (options: ProviderSettings) => chatGPT?.sharing
        ? createChatGPTTransport(options, chatGPT.profileId)
        : createTransport(options, geminiGoogle?.auth || byokAuth(options.provider, key));
      const transport = connect({
        ...settings,
        maxTokens: modelOutputTokens(settings.provider, settings.model),
      });
      const projectBrief = projectId
        ? projectRequest({ operation: 'chat-project-brief', project: projectId }).catch((): undefined => undefined)
        : Promise.resolve(undefined);
      // Catalog data is refreshed into the instructions for every model request.
      // A missing catalog must not prevent chatting or online-library fallback.
      await bundledLibraries.initialize().catch(() => {});
      const attachments = await readAttachments(
        files,
        settings.provider,
        pdfPages,
        abort.signal,
      );
      const [context, savedBrief] = await Promise.all([activeChatReference(
        project,
        submitted,
        settings.provider,
        MAX_ATTACHMENT_BYTES -
          attachments.reduce((sum, file) => sum + attachmentBytes(file), 0),
        abort.signal,
      ), projectBrief]);
      setPreparingAttachments(false);
      if (abort.signal.aborted) return;
      turnContext.current.projectBrief = savedBrief?.brief;
      if (!session.current) {
        const execute = createEditorTools(chatTargetStore(store, () => turnContext.current), (file) => {
          const url = URL.createObjectURL(file.blob);
          urls.current.push(url);
          setDownloads((previous) => [
            ...previous,
            { name: file.name, url, image: file.blob.type === 'image/png' },
          ]);
        }, undefined, undefined, messages.flatMap(({ result }) => result?.retainedComponents ?? []),
        messages.flatMap(({ result }) => result?.placementHistory ?? []));
        session.current = new ChatSession(
          () =>
            editorChatSystem({
              library: turnContext.current.target?.kind === 'library',
              webSearch: !!chatGPT?.sharing,
              project: !!project,
              projectBrief: turnContext.current.projectBrief,
              referenceView: turnContext.current.referenceView,
              bundledLibraries:
                bundledLibraries.getSnapshot().catalog?.libraries,
            }),
          [...toolSpecs, chatHistoryTool, ...(project ? projectToolSpecs : [])],
          async (name, args, signal) => {
            const current = store.getState();
            const { project: scope } = turnContext.current;
            const projectTool = projectToolSpecs.find((tool) => tool.name === name);
            if (projectTool) {
              if (
                !scope ||
                current.schematicTabs?.projectRoot !== scope.root.id
              )
                throw new Error(
                  'Open the project and send a new message to browse its files.',
                );
              checkArguments(args, projectTool.parameters);
              if (name === 'open_project_design' || name === 'create_project_design') {
                const target = await selectProjectDesign(store, scope.root.id, args.path as string,
                  name === 'create_project_design', signal);
                turnContext.current.target = target;
                turnContext.current.referenceView = false;
                return { data: { target: args.path, ...(await execute('drawing_context', {}, signal)).data as object } };
              }
              if (name === 'save_project_brief' || name === 'remember_project_note' || name === 'recall_project_notes' || name === 'forget_project_note') {
                return queueMemory(async () => {
                  signal.throwIfAborted();
                  const project = scope.root.id;
                  if (name === 'save_project_brief') {
                    const brief = draftProjectBrief(args.brief);
                    if (!brief) throw new Error('Provide a short project brief with no credentials.');
                    const context = turnContext.current;
                    const previousBrief = context.projectBrief ??
                      (await projectRequest({ operation: 'chat-project-brief', project })).brief;
                    const stored = await projectRequest({
                      operation: 'chat-project-brief', project, brief, previousBrief,
                    });
                    context.projectBrief = stored.brief;
                    if (stored.brief !== brief)
                      return { error: true, data: { error: 'The project brief changed. Revise the current brief.', brief: stored.brief } };
                    setMemoryRevision((revision) => revision + 1);
                    setMemoryStatus('saved');
                    return { data: { saved: true, brief: stored.brief } };
                  }
                  if (name === 'recall_project_notes') {
                    return { data: await projectRequest({ operation: 'chat-recall', project, query: args.query as string }) };
                  }
                  const data = name === 'remember_project_note'
                    ? await projectRequest({ operation: 'chat-remember', project, note: args.note as string })
                    : await projectRequest({ operation: 'chat-forget', project, id: args.id as number });
                  if (name === 'forget_project_note') memoryGeneration.current++;
                  setMemoryRevision((revision) => revision + 1);
                  setMemoryStatus(name === 'remember_project_note' ? 'saved' : undefined);
                  return { data };
                });
              }
              if (name === 'read_project_file')
                return readProjectReference(
                  scope,
                  args as Parameters<typeof readProjectReference>[1],
                  settings.provider,
                  signal,
                );
              if (name === 'search_project_files')
                return {
                  data: await projectRequest({
                    operation: 'chat-search',
                    project: scope.root.id,
                    relative: args.path as string,
                    query: args.query as string,
                    mode: args.mode as 'content' | 'path',
                    caseSensitive: args.caseSensitive as boolean,
                    cursor: args.cursor as ProjectSearchCursor,
                  }),
                };
              return {
                data: await projectRequest({
                  operation: 'chat-list',
                  project: scope.root.id,
                  relative: args.path as string,
                  offset: args.offset as number,
                }),
              };
            }
            return execute(name, args, signal);
          },
          messages,
        );
      }
      try {
        savePreferences(settings);
      } catch {
        /* Non-secret preferences only. */
      }
      const prompt =
        input.trim() ||
        'Convert the attached reference into editable TinyCAD circuitry or a symbol, according to its content.';
      setInput('');
      setFiles([]);
      recall.current = undefined;
      const activeSession = session.current;
      const startOfTurn = activeSession.messages.length;
      const id = (chatId.current ??= crypto.getRandomValues(new Uint32Array(4)).join('-'));
      let checkpoint: SavedChat | undefined;
      let checkpointQueued = false;
      const persist = (next: ChatMessage[]) => {
        const chat = chatTranscript(id, next);
        setHistory((previous) => [chat, ...previous.filter((item) => item.id !== id)]);
        checkpoint = chat;
        if (checkpointQueued) return;
        checkpointQueued = true;
        projectHistoryWork.current = projectHistoryWork.current.then(async () => {
          const pending = checkpoint;
          checkpointQueued = false;
          if (projectId) await saveProjectChatHistory(projectId, pending);
          else if (appHistory) await saveAppChatHistory(pending);
          else await saveLocalChatHistory(historyKey, pending);
          setHistoryError('');
        }).catch(() => setHistoryError(uiText("Could not save chat history.")));
      };
      let savedLength = startOfTurn;
      let savedAt = 0;
      try {
        await activeSession.send(
          prompt,
          attachments,
          transport,
          abort.signal,
          (next) => {
            setMessages(next);
            if (next.length > savedLength || Date.now() - savedAt >= 5000) {
              savedLength = next.length;
              savedAt = Date.now();
              persist(next);
            }
          },
          context,
        );
      } finally {
        if (savedLength > startOfTurn)
          persist(activeSession.messages);
      }
      const turn = activeSession.messages.slice(startOfTurn);
      const lifetime = memoryLifetime.current?.signal;
      if (projectId && lifetime && shouldReviewProjectTurn(turn)) {
        const target = turnContext.current.target?.name;
        const collectNotes = shouldCollectProjectNotes(turn);
        const collectBrief = shouldCollectProjectBrief(turn);
        const generation = memoryGeneration.current;
        const review = async () => {
          const signal = AbortSignal.any([lifetime, AbortSignal.timeout(60_000)]);
          const reportFailure = (stage: string, error: unknown) => {
            if (!lifetime.aborted) console.warn(`[project-memory] ${stage}`, error);
          };
          if (generation !== memoryGeneration.current) return;
          signal.throwIfAborted();
          const [memory, storedBrief] = await Promise.allSettled([
            collectNotes
              ? projectRequest({ operation: 'chat-recall', project: projectId })
              : undefined,
            collectBrief ? projectRequest({ operation: 'chat-project-brief', project: projectId }) : undefined,
          ]);
          if (memory.status === 'rejected') reportFailure('Could not read saved notes', memory.reason);
          if (storedBrief.status === 'rejected') reportFailure('Could not read the project brief', storedBrief.reason);
          if (storedBrief.status === 'rejected' && !collectNotes) return;
          signal.throwIfAborted();
          const reviewer = connect({
            ...settings, maxTokens: 2048,
            thinkingLevel: settings.provider === 'openai' ? 'low' : 'default',
          });
          const previousBrief = storedBrief.status === 'fulfilled' ? storedBrief.value?.brief ?? '' : '';
          const notes = memory.status === 'fulfilled' ? memory.value?.memories.map(({ note }) => note) ?? [] : [];
          const result = await reviewProjectTurn(turn, target, notes,
            previousBrief, reviewer, signal);
          await queueMemory(async () => {
            if (generation !== memoryGeneration.current) return;
            signal.throwIfAborted();
            let saved = false;
            let failed = false;
            if (result.brief !== undefined && storedBrief.status === 'fulfilled') {
              try {
                const stored = await projectRequest({
                  operation: 'chat-project-brief', project: projectId, brief: result.brief, previousBrief,
                });
                saved = stored.brief === result.brief;
              } catch (error) {
                failed = true;
                reportFailure('Could not write the project brief', error);
              }
            }
            for (const note of result.notes) {
              signal.throwIfAborted();
              try {
                await projectRequest({ operation: 'chat-remember', project: projectId, note });
                saved = true;
              } catch (error) {
                failed = true;
                reportFailure('Could not write a project note', error);
              }
            }
            if (saved && !lifetime.aborted) {
              setMemoryRevision((revision) => revision + 1);
              setMemoryStatus('saved');
            }
            if (failed && !lifetime.aborted && collectNotes)
              setMemoryStatus((status) => status === 'saved' ? status : 'failed');
          });
        };
        memoryReviewWork.current = memoryReviewWork.current.then(review).catch((error) => {
          if (!lifetime.aborted)
            console.warn('[project-memory] Could not review the completed turn', error);
        });
      }
    } catch (e) {
      setError(
        abort.signal.aborted
          ? uiText("Stopped. Completed edits remain in the drawing and can be undone.")
          : e instanceof Error
          ? e.message
          : uiText("Chat failed."),
      );
    } finally {
      controller.current = undefined;
      setPreparingAttachments(false);
      setBusy(false);
    }
  };
  return (
    <>
      <aside
        id="tinycad-chat"
        className="chat-panel"
        aria-label={uiText("TinyCAD AI assistant")}
        hidden={!open}
      >
        <header>
          <strong>{uiText("TinyCAD assistant")}</strong>
          <div>
            <button
              type="button"
              className="chat-icon-button"
              aria-label={uiText("Chat history")}
              title={uiText("Chat history")}
              aria-pressed={showHistory}
              onClick={() => {
                setShowMemory(false);
                setShowHistory(!showHistory);
                setViewedChatId(undefined);
              }}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 12a9 9 0 1 1 2.6 6.4M3 6v6h6m3-5v5l3 2" />
              </svg>
            </button>
            {projectId && (
              <button
                type="button"
                className="chat-icon-button"
                aria-label={uiText('Project memory')}
                title={uiText('Project memory')}
                aria-pressed={showMemory}
                onClick={() => {
                  setShowHistory(false);
                  setShowMemory(!showMemory);
                }}
              >
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <ellipse cx="12" cy="5" rx="8" ry="3" />
                  <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="chat-icon-button"
              aria-label={uiText("AI settings")}
              title={uiText("AI settings")}
              aria-haspopup="dialog"
              disabled={busy || savingConnection || restoring}
              onClick={() => setConfigure(true)}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              >
                <path d="m9.5 3-.6 2.3-1.8 1-2.3-.6-2.5 4.3 1.7 1.7v2l-1.7 1.7 2.5 4.3 2.3-.6 1.8 1 .6 2.3h5l.6-2.3 1.8-1 2.3.6 2.5-4.3-1.7-1.7v-2l1.7-1.7-2.5-4.3-2.3.6-1.8-1L14.5 3z" />
                <circle cx="12" cy="12.7" r="3" />
              </svg>
            </button>
            <button
              type="button"
              className="chat-icon-button"
              aria-label={uiText("New chat")}
              title={uiText("New chat")}
              disabled={busy}
              onClick={() => {
                reset();
                setShowHistory(false);
                setShowMemory(false);
                setViewedChatId(undefined);
                setInput('');
                setFiles([]);
                setPdfPages('');
              }}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                <path d="m15 3 6 6M10 14l1-5L18 2a2.1 2.1 0 0 1 3 3l-7 7-4 2z" />
              </svg>
            </button>
            <button type="button" aria-label={uiText("Close chat")} onClick={onClose}>
              ×
            </button>
          </div>
        </header>
        {configure &&
          (connection ? (
            <ConnectionSettings
              settings={settings}
              models={models}
              method={connection.kind}
              email={chatGPT?.identity?.email || geminiGoogle?.email}
              project={geminiGoogle?.projectId}
              onSave={(defaults) =>
                finishConnection({ connection, settings: defaults, models })
              }
              onDisconnect={disconnect}
              onClose={() => setConfigure(false)}
            />
          ) : (
            <ConnectionWizard
              settings={settings}
              onFinish={finishConnection}
              onClose={() => setConfigure(false)}
            />
          ))}
        {showMemory && projectId ? (
          <ProjectMemoryView key={memoryRevision} project={projectId} remove={removeMemory} />
        ) : showHistory ? (
          <section
            key={viewedChat?.id ?? 'history'}
            className="chat-transcript chat-history"
            aria-label={uiText("Chat history")}
          >
            {viewedChat ? (
              <>
                <div className="chat-history-actions">
                  <button type="button" onClick={() => setViewedChatId(undefined)}>
                    {uiText("Back to chat history")}
                  </button>
                  <button type="button" disabled={busy || savingConnection} onClick={() => continueChat(viewedChat)}>
                    {uiText("Continue chat")}
                  </button>
                </div>
                <ChatTranscript messages={viewedChat.messages} />
              </>
            ) : history.length ? (
              <ul>
                {history.map((chat) => (
                  <li key={chat.id}>
                    <button type="button" onClick={() => {
                      if (viewedChatId !== chat.id) setLoadedChat(undefined);
                      setViewedChatId(chat.id);
                    }}>
                      {chat.messages[0].text.replace(/\s+/g, ' ')}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{uiText("No chat history yet.")}</p>
            )}
            {historyError && <small role="status">{historyError}</small>}
          </section>
        ) : (
          <div
            ref={transcript}
            className={`chat-transcript${
              !authenticated && !messages.length
                ? " chat-transcript-signed-out"
                : ''
            }`}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
          >
            {!authenticated && !messages.length && (
              <button
                type="button"
                className="chat-sign-in"
                disabled={restoring}
                onClick={() => setConfigure(true)}
              >{chatGPTSignInAvailable
                  ? uiText("Click here to Sign in to use AI")
                  : uiText("Click here to connect AI")}</button>
            )}
            {authenticated && !messages.length && (
              <p>{uiText("Describe a circuit, ask about your drawing, or attach a datasheet or circuit image. The assistant can read and edit the open circuit. Use Undo to revert an edit.")}</p>
            )}
            <ChatTranscript messages={messages} />
            {downloads.length > 0 && (
              <section aria-label={uiText("Chat files")} className="chat-files">
                {downloads.map((file, i) => (
                  <div key={i}>
                    <a href={file.url} download={file.name}>
                      {file.name}
                    </a>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
        {error && (
          <div className="chat-error" role="alert">{uiText(error)}</div>
        )}
        {memoryStatus && (
          <small className="chat-memory-status" role="status">
            {memoryStatus === 'saved' ? uiText('Saved to project memory.') : uiText('Could not update project memory.')}
          </small>
        )}
        {welcome && <ChatGPTPlanWelcome onClose={() => setWelcome(false)} />}
        <form onSubmit={submit} className="chat-compose" hidden={showHistory || showMemory}>
          {chatGPT?.sharing && (
            <div className="chat-plan-indicator">
              <span>
                 {uiText("Using ChatGPT")}{settings.model && ' '}
                {modelLabel(settings.model).replace(
                  /^GPT-(\d+(?:\.\d+)?) (Sol|Luna|Astra)/i,
                  '$2 $1',
                )}
              </span>
              <button type="button" onClick={openChatGPTUsage}>{uiText("Manage usage")}</button>
            </div>
          )}
          {geminiGoogle && (
            <div className="chat-plan-indicator">
              <span>
                 {uiText("Using Google account ·")} {geminiGoogle.email} ·{' '}
                {geminiGoogle.projectId}
              </span>
            </div>
          )}
          {authenticated && !settings.model && (
            <small
              id="chat-model-hint"
              className="chat-model-hint"
              role="status"
            >{uiText("Choose a model using the model icon before sending. You can write your message now.")}</small>
          )}
          <textarea
            id="chat-prompt"
            aria-label={uiText("Message")}
            ref={inputRef}
            value={input}
            disabled={busy || !authenticated}
            aria-describedby={
              authenticated && !settings.model ? 'chat-model-hint' : undefined
            }
            rows={3}
            placeholder={uiText("Add a 555 timer circuit, or explain this net…")}
            aria-keyshortcuts="ArrowUp ArrowDown"
            onChange={(e) => {
              recall.current = undefined;
              setInput(e.target.value);
            }}
            onKeyDown={handlePromptKey}
          />
          <div className="chat-attachment-status" role="status">{preparingAttachments ? uiText("Preparing attachments…") : ''}</div>
          {historyError && <small role="status">{historyError}</small>}
          {project?.active && (
            <small className="chat-model-hint">
               {uiText("Active reference when sending:")} {project.active.name}
            </small>
          )}
          {files.map((f, i) => (
            <div key={i} className="chat-attachment">
              <span>
                {f.name}{' '}
                <small>({Math.max(1, Math.ceil(f.size / 1024))}  {uiText("KiB)")}</small>
              </span>
              <button
                type="button"
                disabled={busy || !authenticated || !settings.model}
                aria-label={uiText("Remove {{value0}}", { value0: (f.name) })}
                title={uiText("Remove {{value0}}", { value0: (f.name) })}
                onClick={() =>
                  setFiles((previous) => previous.filter((_, j) => i !== j))
                }
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
                </svg>
              </button>
            </div>
          ))}
          {files.some((f) => f.type === 'application/pdf') &&
            ['compatible', 'ollama'].includes(settings.provider) && (
              <label>
                 {uiText("PDF pages (up to 20; blank = all)")} <input
                  value={pdfPages}
                  disabled={busy || !authenticated || !settings.model}
                  placeholder="1-4,12"
                  onChange={(e) => setPdfPages(e.target.value)}
                />
              </label>
            )}
          <div className="chat-compose-actions">
            <ModelPicker
              settings={settings}
              models={models}
              disabled={busy || savingConnection || !authenticated}
              onChange={selectModel}
            />
            <label
              className="chat-import"
              aria-disabled={busy || !authenticated || !settings.model}
              title={
                !authenticated
                  ? uiText("Connect AI before attaching files.")
                  : !settings.model
                  ? uiText("Choose a model before attaching files.")
                  : uiText("Attach up to six PDF or image files, totaling at most 10 MiB.")
              }
            >
               {uiText("Import PDF/image")} <input
                aria-label={uiText("Attach PDF or image")}
                type="file"
                multiple
                accept="application/pdf,image/png,image/jpeg,image/webp"
                disabled={busy || !authenticated || !settings.model}
                onChange={(e) => {
                  const selected = Array.from(e.target.files || []);
                  e.target.value = '';
                  if (!selected.length) return;
                  try {
                    const next = [...files, ...selected];
                    validateAttachments(next);
                    setFiles(next);
                    setError('');
                  } catch (e) {
                    setError(
                      e instanceof Error
                        ? e.message
                        : uiText("Could not attach files."),
                    );
                  }
                }}
              />
            </label>
            {busy ? (
              <button type="button" onClick={() => controller.current?.abort()}>{uiText("Stop")}</button>
            ) : (
              <button
                type="submit"
                disabled={
                  !authenticated ||
                  !settings.model ||
                  (!input.trim() && !files.length)
                }
              >{uiText("Send")}</button>
            )}
          </div>
        </form>
      </aside>
    </>
  );
};
