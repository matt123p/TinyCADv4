import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './load-component.mjs';
const { default: english } = loadComponent('src/i18n/locales/en/common.ts', {});
const t = (key, values = {}) => key.split('.').reduce((entry, part) => entry[part], english)
  .replace(/{{(\w+)}}/g, (_, name) => values[name]);
const wrapper = ({ children }) => React.createElement('div', null, children);
const button = ({ children, disabled }) => React.createElement('button', { disabled }, children);
const controls = Object.fromEntries(['Dialog','DialogActions','DialogBody','DialogContent','DialogSurface','DialogTitle','Menu','MenuList','MenuPopover','MenuTrigger','Field','Input','Spinner'].map(name => [name, wrapper]));
controls.Button = button;
controls.MenuItem = button;
controls.makeStyles = () => () => ({});
controls.tokens = {};
controls.shorthands = { borderColor: () => ({}) };

test('connection dialogs explain limited access, transient file handling, and encrypted authorization', () => {
  const previous = process.env.TARGET_SYSTEM;
  process.env.TARGET_SYSTEM = 'web';
  try {
    const { ConnectDialog } = loadComponent('src/io/cloud/cloudSession.tsx', {
      '@fluentui/react-components': controls,
      'react-i18next': { useTranslation: () => ({ t }) },
      '../../i18n': { t },
    });
    for (const provider of ['google','onedrive','dropbox']) {
      const html = renderToStaticMarkup(React.createElement(ConnectDialog, { provider, finish() {} }));
      assert.ok(html.includes('href="https://www.tinycad.net/Privacy"'), provider);
      assert.ok(html.includes('never sees or stores your password'), provider);
      assert.ok(html.includes('encrypted, HttpOnly browser cookie'), provider);
      assert.ok(html.includes('Our servers do not keep cloud-file copies'), provider);
      assert.ok(html.includes(provider === 'google' ? 'files you explicitly open with TinyCAD' : 'cannot access files outside that special folder'), provider);
    }
  } finally {
    if (previous === undefined) delete process.env.TARGET_SYSTEM; else process.env.TARGET_SYSTEM = previous;
  }
});

test('project connectivity is required only in the web build', () => {
  const previous = process.env.TARGET_SYSTEM;
  let connected;
  const { cloudConnectionAvailable } = loadComponent('src/io/cloud/useCloudConnection.ts', {
    '../google/driveConnection': { connectedDrive: () => connected === 'google' },
    './storageProvider': { connectedStorage: provider => connected === provider },
  });
  try {
    for (const target of ['web','electron','workspace']) {
      process.env.TARGET_SYSTEM = target;
      connected = undefined;
      assert.equal(cloudConnectionAvailable(), target !== 'web');
      for (connected of ['google','onedrive','dropbox']) assert.equal(cloudConnectionAvailable(), true);
    }
  } finally {
    if (previous === undefined) delete process.env.TARGET_SYSTEM; else process.env.TARGET_SYSTEM = previous;
  }
});

test('New project is disabled while disconnected on web and enabled for filesystem builds', () => {
  const previous = process.env.TARGET_SYSTEM;
  try {
    for (const target of ['web','electron','workspace']) {
      process.env.TARGET_SYSTEM = target;
      const ui = {
        '@fluentui/react-components': controls,
        'react-i18next': { useTranslation: () => ({ t }) },
      };
      const cloud = { providerName: () => 'Google Drive', remoteProviders: ['google'] };
      const providerPicker = loadComponent('src/components/cloud/CloudProviderPicker.tsx', {
        ...ui,
        '../../io/cloud/cloudSession': cloud,
      });
      const { ProjectPicker } = loadComponent('src/io/workspace/projectPicker.tsx', {
        ...ui,
        '../cloud/cloudSession': cloud,
        '../cloud/cloudPreferences': { lastCloudProvider: () => 'google' },
        '../../components/cloud/CloudProviderPicker': providerPicker,
      });
      const html = renderToStaticMarkup(React.createElement(ProjectPicker, { finish() {} }));
      assert.ok(html.includes('New project'));
      assert.equal(html.includes('Connect to Google Drive'), target === 'web');
      // Loading also disables native buttons until the initial filesystem listing completes;
      // only the web build additionally marks its disconnected project panel unavailable.
      assert.equal(html.includes('aria-disabled="true"'), target === 'web');
    }
  } finally {
    if (previous === undefined) delete process.env.TARGET_SYSTEM; else process.env.TARGET_SYSTEM = previous;
  }
});
