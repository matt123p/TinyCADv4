import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent } from './load-component.mjs';
import update from 'immutability-helper';
import { layoutRuntime } from '../lib/layout-runtime.mjs';

test('simulation panel follows the saved drawing preference and respects Hide / Show', () => {
  const { AltStoreReducer } = loadComponent(
    'src/state/stores/altStoreReducer.ts',
    {
      'immutability-helper': update,
      '../actions/docActions': { DocActionTypes: { SetDocument: 'load' } },
    },
  );
  const blank = AltStoreReducer(undefined, { type: '@@INIT' });
  assert.equal(blank.simulationPanelActivated, false);
  const load = (doc, filename) =>
    AltStoreReducer(blank, { type: 'load', doc, filename });
  for (const filename of ['circuit.DZN', 'legacy.dsn']) {
    assert.equal(load({}, filename).simulationPanelVisible, false);
    for (const visible of [true, false]) {
      const state = load({ settings: { simulationPanelVisible: visible } }, filename);
      assert.equal(state.simulationPanelVisible, visible);
      assert.equal(state.simulationPanelActivated, visible);
      assert.equal(state.file.savedSimulationPanelVisible, visible);
    }
  }
  for (const type of [
    'simulation/add',
    'simulation/duplicate',
    'simulation/insert-control',
  ]) {
    const opened = AltStoreReducer(blank, { type });
    assert.equal(opened.simulationPanelVisible, true, type);
    const hidden = AltStoreReducer(opened, {
      type: 'simulation/panel',
      visible: false,
    });
    assert.equal(hidden.simulationPanelVisible, false);
    assert.equal(
      hidden.simulationPanelActivated,
      true,
      'hiding preserves mounted chart windows',
    );
    assert.equal(
      AltStoreReducer(hidden, { type: 'simulation/panel', visible: true })
        .simulationPanelVisible,
      true,
    );
  }
});

test('DSN and DZN retain the simulation panel setting through a save and reload', async () => {
  const { blank, encodeDrawing, decodeDrawing } = await layoutRuntime();
  for (const format of ['xml', 'zip-v1']) {
    for (const visible of [true, false]) {
      const drawing = blank();
      drawing.settings.simulationPanelVisible = visible;
      const saved = await encodeDrawing(drawing, format);
      const restored = await decodeDrawing(saved);
      assert.equal(restored.settings.simulationPanelVisible, visible, format);
    }
  }
});
