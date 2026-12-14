import { runRegression } from './run-regression.mjs';

await runRegression(`
import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionCreators } from 'redux-undo';
import { decodeDrawing } from './src/io/dsnCodec';
import { updateDrawing } from './src/manipulators/updateDrawing';
import { paintReference } from './src/manipulators/referencePainter';
import { DocStoreWithHistory } from './src/state/undo/undo';
import { DocActionTypes } from './src/state/actions/docActions';
import { actionAnnotate, actionCommand, actionEditorEvent } from './src/state/dispatcher/AppDispatcher';

globalThis.OffscreenCanvas = class {
  getContext() {
    return { measureText: text => ({ width: text.length * 6, actualBoundingBoxDescent: 2 }) };
  }
};

const definition = '<SYMBOLDEF id="1"><NAME type="0">Resistor</NAME><GUID>resistor</GUID>' +
  '<REF type="0">R?</REF><PPP>1</PPP><REF_POINT pos="0,0" power="0" part="1"/>' +
  '<TinyCAD><RECTANGLE a="0,0" b="10,10"/></TinyCAD></SYMBOLDEF>';
const sheet = refs => '<TinyCAD>' + definition + refs.map((ref, i) =>
  '<SYMBOL id="1" pos="' + (20 + i * 30) + ',20" part="0" rotate="0" show_power="0" can_scale="0" scale_x="1" scale_y="1">' +
  '<FIELD pos="0,0" value="' + ref + '" description="Ref" type="0" show="1"/></SYMBOL>'
).join('') + '</TinyCAD>';
const drawing = (...sheets) => decodeDrawing('<TinyCADSheets>' + sheets.map(sheet).join('') + '</TinyCADSheets>');
const ref = item => item.text.find(f => f.description === 'Ref').value;
const refs = doc => doc.sheets.map(s => s.items.map(ref));
const options = { add_references: true, all_sheets: true, which_references: 1, matching: 'r?', start_value: 0 };

test('missing numbers respect existing references, sheet scope and prefix filters', async () => {
  const doc = await drawing(['R1','R?','R?','C8'], ['R7','R?']);
  const run = overrides => new updateDrawing().global_annotate(doc, { ...options, ...overrides }, 0);
  const local = run({ all_sheets: false });
  assert.deepEqual(refs(local), [['R1','R2','R3','C8'], ['R7','R?']]);
  assert.equal(local.sheets[0].items[0], doc.sheets[0].items[0]);
  assert.deepEqual(refs(run({})), [['R1','R8','R9','C8'], ['R7','R10']]);
  assert.deepEqual(refs(run({ which_references: 2, start_value: 20 })),
    [['R20','R21','R22','C8'], ['R23','R24']]);
  assert.deepEqual(refs(run({ which_references: 2, add_references: false })),
    [['R?','R?','R?','C8'], ['R?','R?']]);
});

test('automatic numbering reads each sheet by row without reordering drawing items', async () => {
  const doc = await drawing(['R9','R?','R?','R?'], ['R?','R?']);
  const positions = [[[100,300],[300,100],[300,300],[100,100]], [[200,50],[100,50]]];
  doc.sheets.forEach((s, i) => s.items.forEach((item, j) => { item.point = positions[i][j]; }));
  const ids = drawing => drawing.sheets.map(s => s.items.map(item => item._id));
  const originalIds = ids(doc);
  const run = overrides => new updateDrawing().global_annotate(doc, { ...options, ...overrides }, 0);
  const all = run({ which_references: 0 });
  assert.deepEqual(refs(all), [['R3','R2','R4','R1'], ['R6','R5']]);
  assert.deepEqual(ids(all), originalIds);
  assert.deepEqual(ids(doc), originalIds);
  assert.deepEqual(refs(run({})), [['R9','R11','R12','R10'], ['R14','R13']]);
  assert.deepEqual(refs(run({ which_references: 2, start_value: 21, all_sheets: false })),
    [['R23','R22','R24','R21'], ['R?','R?']]);
});

test('painter assigns in click order, clears on right click and undoes each click', async () => {
  const doc = await drawing(['R1','R?','R?'], ['R80']);
  let history = DocStoreWithHistory(undefined, { type: '@@INIT' });
  const send = action => { history = DocStoreWithHistory(history, action); };
  send({ type: DocActionTypes.SetDocument, doc });
  send(ActionCreators.clearHistory());
  send(actionAnnotate(options));
  assert.deepEqual(refs(history.present.drawing)[0], ['R1','R81','R82']);
  send(ActionCreators.undo());
  const original = history.present.drawing;
  send(actionCommand('reference_painter', 10));
  const click = (x, event = 'lbuttondown') =>
    send(actionEditorEvent(event, [x, 100], [0,0], [0,0], {x:0, y:0}, 0));
  click(900);
  assert.equal(history.present.drawing, original);
  click(400);
  click(250);
  assert.deepEqual(refs(history.present.drawing), [['R1','R11','R10'], ['R80']]);
  click(100, 'rbuttondown');
  click(100, 'rbuttonup');
  assert.deepEqual(refs(history.present.drawing)[0], ['R?','R11','R10']);
  send(ActionCreators.undo());
  assert.deepEqual(refs(history.present.drawing)[0], ['R1','R11','R10']);
  send(ActionCreators.undo());
  assert.deepEqual(refs(history.present.drawing)[0], ['R1','R?','R10']);
  send(ActionCreators.redo());
  assert.deepEqual(refs(history.present.drawing)[0], ['R1','R11','R10']);
  send(actionCommand('escape'));
  assert.equal(history.present.view.menu_command, '');
  assert.equal(history.present.view.cursor, 'auto');
});

test('only interchangeable units of the same device share a package', async () => {
  const items = (await drawing(['R5','R?','R?'])).sheets[0].items;
  const units = items.map(s => ({ ...s, _symbol: { ...s._symbol, parts: 2 } }));
  const b = paintReference(units, units[1], 1, false);
  assert.deepEqual([ref(b), b.part], ['R5',1]);
  const a = paintReference([units[0],b], units[2], 1, false);
  assert.deepEqual([ref(a), a.part], ['R6',0]);
  const other = { ...units[0], _symbol: { ...units[0]._symbol, id: 42 } };
  assert.equal(ref(paintReference([other], units[1], 1, false)), 'R6');
  const cleared = paintReference([], b, 1, true);
  assert.deepEqual([ref(cleared), cleared.part], ['R?',0]);
  const fixed = { ...b, _symbol: { ...b._symbol, heterogeneous: true } };
  assert.equal(paintReference([], fixed, 1, true).part, 1);
});
`, { bundlePackages: ['redux-undo'] });
