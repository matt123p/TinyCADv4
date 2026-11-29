import { invalidateSimulationDocument } from './simulation/session';
import { activateResultDocument } from './simulation/resultStore';
import { withSchematicTabs } from './state/schematicTabs';
import type { docDrawing } from './state/undo/undo';
import { DocActionTypes } from './state/actions/docActions';
import { Middleware } from 'redux';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import { Provider } from 'react-redux';
import ReduxThunk from 'redux-thunk';
import { DocStoreWithHistory } from './state/undo/undo';
import MainAppElectronContainer from './state/containers/mainAppElectronContainer';
import MainAppBrowserContainer from './state/containers/mainAppBrowserContainer';
import { AltStoreReducer } from './state/stores/altStoreReducer';
import {
  actionCopyEvent,
  actionCutEvent,
  actionMenuSetRecentFileList,
  actionPasteEvent,
} from './state/dispatcher/AppDispatcher';
import { imageFile } from './io/files';
import i18n from './i18n';
import { loadDrawingFonts } from './util/measureText';

const simulationLifecycle: Middleware<{}, docDrawing> = ({ getState }) => next => action => {
  const previous = getState().docStore.present.drawing.documentId;
  if (action.type === DocActionTypes.SetDocument) {
    invalidateSimulationDocument();
    activateResultDocument(action.doc.documentId);
  }
  const result = next(action);
  const current = getState().docStore.present.drawing.documentId;
  if (action.type === 'schematic-tabs/activate' && current !== previous) {
    invalidateSimulationDocument();
    activateResultDocument(current);
  }
  return result;
};

const editorReducer = combineReducers({ docStore: DocStoreWithHistory, altStore: AltStoreReducer });

export const store = createStore(
  ['electron', 'workspace', 'google'].includes(process.env.TARGET_SYSTEM) ? withSchematicTabs(editorReducer) : editorReducer,
  // window.__REDUX_DEVTOOLS_EXTENSION__ && window.__REDUX_DEVTOOLS_EXTENSION__()
  applyMiddleware(ReduxThunk, simulationLifecycle),
);

const scheduleAfterFirstPaint = (task: () => void | Promise<void>) => {
  const run = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => {
        void task();
      });
      return;
    }

    window.setTimeout(() => {
      void task();
    }, 0);
  };

  window.requestAnimationFrame(run);
};

const initializeGoogleAnalytics = () => {
  const analyticsId = process.env.GOOGLE_ANALYTICS_ID;
  if (!analyticsId || analyticsId.trim() === '' || process.env.TARGET_SYSTEM === 'electron') {
    return;
  }

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${analyticsId}`;
  document.head.appendChild(script);

  (window as any).dataLayer = (window as any).dataLayer || [];
  const gtag = function () {
    (window as any).dataLayer.push(arguments);
  } as (...args: any[]) => void;

  gtag('js', new Date());
  gtag('config', analyticsId);
};

initializeGoogleAnalytics();

const initializeNativeMenuTranslations = () => {
  if (process.env.TARGET_SYSTEM !== 'electron') {
    return;
  }

  let syncRequestId = 0;

  const syncNativeMenu = async () => {
    if (!window.electronAPI?.setMenuTranslations || !i18n.isInitialized) {
      return;
    }

    const { buildNativeMenuTranslations } = await import('./i18n/nativeMenu');

    const requestId = ++syncRequestId;
    const language = i18n.resolvedLanguage || i18n.language;
    if (!language) {
      return;
    }

    await i18n.loadLanguages(language);
    await i18n.loadNamespaces('common');

    if (requestId !== syncRequestId) {
      return;
    }

    const t = i18n.getFixedT(language, 'common');
    window.electronAPI.setMenuTranslations(buildNativeMenuTranslations(t), language);
  };

  const queueNativeMenuSync = () => {
    void syncNativeMenu();
  };

  i18n.on('initialized', queueNativeMenuSync);
  i18n.on('languageChanged', queueNativeMenuSync);
  queueNativeMenuSync();
};

initializeNativeMenuTranslations();

const isEditableClipboardTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (target.isContentEditable) {
    return true;
  }

  const editableElement = target.closest('input, textarea, [contenteditable="true"], [role="textbox"]');
  if (!editableElement) {
    return false;
  }

  if (editableElement instanceof HTMLTextAreaElement) {
    return !editableElement.disabled;
  }

  if (editableElement instanceof HTMLInputElement) {
    if (editableElement.disabled) {
      return false;
    }

    switch (editableElement.type) {
      case 'button':
      case 'checkbox':
      case 'color':
      case 'file':
      case 'hidden':
      case 'image':
      case 'radio':
      case 'range':
      case 'reset':
      case 'submit':
        return false;
      default:
        return true;
    }
  }

  return editableElement instanceof HTMLElement && editableElement.isContentEditable;
};

const shouldUseNativeClipboard = (event: ClipboardEvent) => {
  return (
    isEditableClipboardTarget(event.target) ||
    isEditableClipboardTarget(document.activeElement)
  );
};

document.addEventListener('paste', function (e) {
  if (shouldUseNativeClipboard(e)) {
    return true;
  }

  // cancel paste
  e.preventDefault();

  if (!e.clipboardData) {
    return false;
  }

  // Check the clipboard for data
  for (const item of Array.from(e.clipboardData.items)) {
    if (item.kind == 'string') {
      const text = e.clipboardData.getData('text/plain');
      store.dispatch(actionPasteEvent(text, null));
    } else if (item.kind == 'file') {
      const file = item.getAsFile();
      if (!file) {
        continue;
      }

      switch (file.type) {
        case 'image/png':
          store.dispatch(imageFile(file, null, 'PNG') as any);
          break;
        case 'image/jpeg':
          // We can add this file as an image
          store.dispatch(imageFile(file, null, 'JPEG') as any);
          break;
      }
    }
  }

  return false;
});

document.addEventListener('cut', function (e) {
  if (shouldUseNativeClipboard(e)) {
    return true;
  }

  // cancel paste
  e.preventDefault();
  store.dispatch(actionCutEvent());
  return false;
});

document.addEventListener('copy', function (e) {
  if (shouldUseNativeClipboard(e)) {
    return true;
  }

  // cancel paste
  e.preventDefault();
  store.dispatch(actionCopyEvent());
  return false;
});

void loadDrawingFonts().then(() => {
  const container = document.getElementById('app');
  const root = createRoot(container!);
  root.render(
    <FluentProvider theme={webLightTheme}>
      <Provider store={store}>
        {process.env.TARGET_SYSTEM === 'electron' ? (
          <MainAppElectronContainer />
        ) : (
          <MainAppBrowserContainer />
        )}
      </Provider>
    </FluentProvider>,
  );
  scheduleAfterFirstPaint(async () => {
    const { initializeNetlistSync } = await import('./io/netlists/netlistSync');
    initializeNetlistSync(store as any);
  });
});
