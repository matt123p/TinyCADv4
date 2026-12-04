import assert from 'node:assert/strict';
import test from 'node:test';
import { loadComponent } from './load-component.mjs';

test('feature events use the existing Google tag queue only in configured web builds', () => {
  const original = {
    target: process.env.TARGET_SYSTEM,
    id: process.env.GOOGLE_ANALYTICS_ID,
    window: globalThis.window,
    document: globalThis.document,
  };
  try {
    for (const [target, id] of [
      ['web', 'G-TEST'],
      ['web', ' '],
      ['workspace', 'G-TEST'],
      ['electron', 'G-TEST'],
    ]) {
      process.env.TARGET_SYSTEM = target;
      process.env.GOOGLE_ANALYTICS_ID = id;
      const scripts = [];
      globalThis.document = {
        createElement: () => ({}),
        head: { appendChild: (script) => scripts.push(script) },
      };
      globalThis.window = {
        location: new URL('https://example.test/editor?library=private#file'),
        dataLayer: [],
      };
      const { initializeGoogleAnalytics, trackFeature } = loadComponent(
        'src/io/analytics.ts',
        {},
      );
      trackFeature('project_mode_entered');
      assert.deepEqual(window.dataLayer, []);
      initializeGoogleAnalytics();
      initializeGoogleAnalytics();
      trackFeature('project_mode_entered');
      trackFeature('bundled_example_opened', {
        example_group: 'electronics',
        example_id: 'amp',
      });
      const commands = window.dataLayer.map((args) => Array.from(args));
      if (target === 'electron' || !id.trim()) {
        assert.deepEqual(commands, []);
        assert.deepEqual(scripts, []);
        continue;
      }
      assert.equal(scripts.length, 1);
      assert.match(scripts[0].src, /[?]id=G-TEST$/);
      assert.equal(commands[0][0], 'js');
      assert.deepEqual(commands[1], ['config', id]);
      assert.deepEqual(commands.slice(2), target === 'web' ? [
        ['event', 'project_mode_entered', { page_location: 'https://example.test/editor' }],
        ['event', 'bundled_example_opened', {
          example_group: 'electronics',
          example_id: 'amp',
          page_location: 'https://example.test/editor',
        }],
      ] : []);
    }
  } finally {
    if (original.target === undefined) delete process.env.TARGET_SYSTEM;
    else process.env.TARGET_SYSTEM = original.target;
    if (original.id === undefined) delete process.env.GOOGLE_ANALYTICS_ID;
    else process.env.GOOGLE_ANALYTICS_ID = original.id;
    globalThis.window = original.window;
    globalThis.document = original.document;
  }
});

test('drawing activity waits for an edit and records it only once per editor load', () => {
  const target = process.env.TARGET_SYSTEM;
  process.env.TARGET_SYSTEM = 'web';
  try {
    const { MenuActionTypes: menu } = loadComponent('src/state/actions/menuActions.ts', {});
    const { DocActionTypes: doc } = loadComponent('src/state/actions/docActions.ts', {});
    const { LibraryActionTypes: library } = loadComponent('src/state/actions/libraryActions.ts', {});
    const { TextActionTypes } = loadComponent('src/state/actions/menuText.ts', {});
    const { SymbolActionTypes: symbol } = loadComponent('src/state/actions/symbolActions.ts', {});

    function editor() {
      const events = [];
      let present = { sheet: { items: [] }, view: {} };
      const { drawingAnalytics } = loadComponent('src/state/drawingAnalytics.ts', {
        '../io/analytics': { trackFeature: (...event) => events.push(event) },
        '../model/dsnItem': { DocItemTypes: { Wire: 'wire' } },
        './actions/docActions': { DocActionTypes: doc },
        './actions/libraryActions': { LibraryActionTypes: library },
        './actions/menuActions': { MenuActionTypes: menu },
        './actions/menuText': { TextActionTypes },
        './actions/symbolActions': { SymbolActionTypes: symbol },
        './stores/docStoreReducer': { activeSheet: (state) => state.sheet },
      });
      const dispatch = drawingAnalytics({ getState: () => ({ docStore: { present } }) })(
        (action) => {
          present = action.state;
          return action;
        },
      );
      return {
        events,
        update(action, items, view = {}) {
          dispatch({ ...action, state: { sheet: { items }, view } });
        },
      };
    }

    const wire = { NodeName: 'wire', d_points: [[0, 0], [10, 0]] };
    const pending = { add: wire, wireMode: '45' };
    const item = { NodeName: 'symbol' };
    const pointer = (event_name) => ({ type: menu.MenuEditor, event_name });
    const wiring = editor();
    wiring.update({ type: doc.SetDocument }, [item, wire]);
    wiring.update({ type: 'schematic-tabs/activate' }, [wire]);
    wiring.update({ type: doc.UpdateNetlistHints }, [{ ...wire }]);
    wiring.update({ type: menu.MenuCommand, hierarchicalRefresh: true }, [item]);
    wiring.update(pointer('lbuttondown'), [item]);
    wiring.update({ type: menu.MenuCommand, command: 'add_wire' }, [item], pending);
    wiring.update(pointer('mousemove'), [item], pending);
    wiring.update(pointer('lbuttondown'), [item, wire], pending);
    wiring.update(pointer('rbuttondown'), [item]);
    assert.deepEqual(wiring.events, []);

    wiring.update({ type: menu.MenuCommand, command: 'add_wire' }, [item], pending);
    wiring.update(pointer('dragend'), [item, wire], pending);
    wiring.update(pointer('dragend'), [item, wire, { ...wire }], pending);
    assert.deepEqual(wiring.events, [['drawing_started']]);

    const local = editor();
    local.update({ type: library.SelectLibrarySymbol, beginPlacement: true }, [], { add: item });
    assert.deepEqual(local.events, []);
    local.update(pointer('lbuttondown'), [item]);
    assert.deepEqual(local.events, [['drawing_started']]);

    const online = editor();
    online.update({ type: menu.MenuPaste }, [item]);
    assert.deepEqual(online.events, [['drawing_started']]);

    const editing = editor();
    editing.update({ type: doc.SetDocument }, [item]);
    editing.update({ type: symbol.SetSymbolValue }, [{ ...item, text: '10k' }]);
    assert.deepEqual(editing.events, [['drawing_started']]);
  } finally {
    if (target === undefined) delete process.env.TARGET_SYSTEM;
    else process.env.TARGET_SYSTEM = target;
  }
});
