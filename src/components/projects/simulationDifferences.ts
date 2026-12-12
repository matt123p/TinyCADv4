import type { dsnDrawing, dsnSheet } from '../../model/dsnDrawing';

// A simulation can be inserted anywhere in a drawing. Never pair an empty
// simulation sheet with the schematic that happened to occupy that index.
export function reviewSheets(before?: dsnDrawing, after?: dsnDrawing) {
  const remaining = new Set(before?.sheets ?? []);
  const sheets = after?.sheets ?? [];
  const pairs: { left?: dsnSheet; right?: dsnSheet }[] = sheets.map(
    (right) => ({ right }),
  );
  function match(same: (a: dsnSheet, b: dsnSheet) => boolean) {
    for (const pair of pairs) {
      if (pair.left) continue;
      const left = [...remaining].find(
        (s) =>
          (s.kind === 'simulation') === (pair.right.kind === 'simulation') &&
          same(s, pair.right),
      );
      if (left) {
        pair.left = left;
        remaining.delete(left);
      }
    }
  }
  match((a, b) => !!a.id && a.id === b.id);
  match((a, b) => a.name === b.name);
  match((a) => a.kind !== 'simulation');
  for (const left of remaining) pairs.push({ left });
  return pairs;
}

export type Setting = {
  id: string;
  group: string;
  field: string;
  before?: string;
  after?: string;
  result: boolean;
};
const names: Record<string, string> = {
  kind: 'Analysis type',
  maxStep: 'Maximum step',
  startFrequency: 'Start frequency',
  stopFrequency: 'Stop frequency',
  initialConditions: 'Use initial conditions',
  retainResults: 'Retain results',
  parameters: 'Parameters',
  models: 'SPICE models',
  signals: 'Signals and probes',
  traces: 'Derived traces',
  bindings: 'Parameter bindings',
  testCases: 'Test cases',
  runs: 'Saved runs',
  sweeps: 'Saved sweeps',
  studyRuns: 'Saved studies',
  sweep: 'Sweep',
  studies: 'Studies',
};
function label(key: string) {
  return Object.prototype.hasOwnProperty.call(names, key)
    ? names[key]
    : key.charAt(0).toUpperCase() +
        key.slice(1).replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase());
}
function valueOf(v: unknown) {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return v === '' ? '(empty)' : String(v);
}
type Entry = { group: string; field: string; value: string; result: boolean };
function settings(sheet: dsnSheet, drawing: dsnDrawing) {
  const fields = new Map<string, Entry>();
  if (!sheet?.simulation) return fields;
  const data = sheet.simulation;
  function add(
    group: string,
    path: string[],
    field: string,
    value: unknown,
    result = false,
  ) {
    fields.set(JSON.stringify([group, ...path]), {
      group,
      field,
      value: valueOf(value),
      result,
    });
  }
  // Pair named objects by identity so sorting tests or probes produces no changes.
  function walk(
    group: string,
    path: string[],
    title: string[],
    value: unknown,
    dictionary = false,
  ) {
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        const identity =
          item?.id ??
          item?.name ??
          (typeof item === 'string' ? item : String(i));
        const display = item?.name ?? item?.reference ?? String(i + 1);
        walk(group, [...path, identity], [...title, display], item);
      });
    } else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        if (!dictionary && key === 'id') continue;
        walk(
          group,
          [...path, key],
          [
            ...title,
            dictionary
              ? key
              : key === 'kind' && group !== 'Analysis'
              ? 'Type'
              : label(key),
          ],
          v,
          ['models', 'parameters', 'overrides'].includes(key),
        );
      }
    } else add(group, path, title.join(' · '), value);
  }
  add('Setup', ['name'], 'Sheet name', sheet.name);
  add('Setup', ['instructions'], 'Instructions', data.instructions);
  add('Setup', ['retainResults'], 'Retain results', data.retainResults);
  for (const key of [
    'analysis',
    'parameters',
    'models',
    'bindings',
    'signals',
    'traces',
    'measurements',
    'requirements',
    'sweep',
    'studies',
    'testCases',
  ] as const) {
    if (key === 'signals') {
      for (const signal of data.signals)
        add(label(key), [signal], signal, 'Selected');
    } else if (data[key] != null)
      walk(
        label(key),
        [],
        [],
        data[key],
        key === 'models' || key === 'parameters',
      );
  }
  for (const pack of drawing?.spiceModelPacks ?? []) {
    add(
      'Embedded SPICE models',
      [pack.id],
      pack.filename,
      pack.revision + ' · ' + pack.sha256,
    );
  }
  // Summarise saved runs without enumerating result vectors or sweep samples.
  for (const key of ['runs', 'sweeps', 'studyRuns'] as const) {
    for (const run of data[key] ?? []) {
      const summary = [
        run.state,
        'samples' in run
          ? run.samples + ' samples · ' + run.backend + ' · ' + run.dataState
          : run.points.length + ' points',
      ];
      if ('analysis' in run) {
        summary.push(run.analysis.kind);
        if (run.pinned) summary.push('Pinned');
      }
      if ('error' in run && run.error) summary.push(run.error);
      add(
        label(key),
        [run.id],
        run.created + ' · ' + run.id.slice(0, 8),
        summary.join(' · '),
        true,
      );
    }
  }
  return fields;
}
export function simulationRows(
  left?: dsnSheet,
  right?: dsnSheet,
  a?: dsnDrawing,
  b?: dsnDrawing,
): Setting[] {
  const before = settings(left, a),
    after = settings(right, b);
  return [...new Set([...before.keys(), ...after.keys()])].map((id) => {
    const old = before.get(id),
      next = after.get(id);
    const { group, field, result } = next ?? old;
    return { id, group, field, result, before: old?.value, after: next?.value };
  });
}
