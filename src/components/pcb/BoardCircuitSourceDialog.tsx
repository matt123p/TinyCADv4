import { drawingFirstEnabled, reviewCircuitChanges } from '../../io/boardDrawingMode';
import { readBoardCircuitSource } from '../../io/boardCircuitSource';
import type { ProjectBoardCircuit } from '../../io/projectBoardWorkspace';
import React, { useEffect, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Select,
} from '@fluentui/react-components';
import { projectPcbKernel } from '../../io/projectPcbKernel';
import type { BoardDocument } from '../../pcb/board';
import { applyCircuitEco, previewCircuitEco } from '../../pcb/circuitEco';
import type { CircuitDeviceSelection, CircuitEco } from '../../pcb/circuitEco';
import { starterReviewedDevices } from '../../io/starterReviewedDevices';
import { applyDeviceReview, previewDeviceReview } from '../../pcb/deviceReview';
import type { DeviceRevision } from '../../pcb/deviceLibrary';
import type { CircuitComponent } from '../../pcb/circuitSnapshot';
import { maxDeviceLibraryBytes, readLibraryDevice } from '../../pcb/deviceLibrary';

function PinMapping({ part, disabled, onChoose, allowFile }: {
  allowFile?: boolean;
  part: CircuitComponent;
  disabled: boolean;
  onChoose(value: CircuitDeviceSelection): void;
}) {
  const [catalogue, setCatalogue] = useState<DeviceRevision[]>();
  const [local, setLocal] = useState<DeviceRevision>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [device, setDevice] = useState<DeviceRevision>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    void starterReviewedDevices().then(items => {
      if (live) setCatalogue(items.filter(d => d.definition.terminals.length === part.signals.length));
    }, () => { if (live) setCatalogue([]); });
    return () => { live = false; };
  }, [part.signals.length]);
  const options = local ? [local, ...(catalogue ?? []).filter(d => d.digest !== local.digest)] : catalogue ?? [];
  async function readDevice(file: File) {
    setLoading(true);
    setError('');
    setMapping({});
    setDevice(undefined);
    try {
      if (file.size > maxDeviceLibraryBytes) throw new Error('Device file exceeds the size limit.');
      const revision = await readLibraryDevice(new Uint8Array(await file.arrayBuffer()));
      if (revision.definition.terminals.length !== part.signals.length)
        throw new Error(`Choose a device with ${part.signals.length} electrical terminals.`);
      setLocal(revision);
      setDevice(revision);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }
  const terminals = device?.definition.terminals ?? [];
  const bindings = terminals.map(t => ({ terminalId: t.id, signalId: mapping[t.id] }));
  return <fieldset disabled={disabled || loading}>
    <legend>Match {part.reference}</legend>
    {allowFile && <label>Reviewed device file
      <input type="file" accept=".tcdevice.json" onChange={event => {
        const file = event.target.files?.[0];
        if (file) void readDevice(file);
      }} />
    </label>}
    {error && <p role="alert">{error}</p>}
    {catalogue && !options.length && <p>No starter package has {part.signals.length} electrical terminals.</p>}
    <label>Package
      <select value={device?.digest ?? ''} onChange={e => {
        setError('');
        setDevice(options.find(d => d.digest === e.target.value));
        setMapping({});
      }}>
        <option value="">Choose a package</option>
        {options.map(d => <option key={d.digest} value={d.digest}>{d.definition.name}</option>)}
      </select>
    </label>
    {terminals.map(t => <label key={t.id}>
      {t.name} · Pad {device.definition.assignments.filter(a => a.kind === 'signal' && a.signalId === t.id)
        .map(a => device.definition.footprint.pads.find(p => p.id === a.padId)?.label).join(', ')}
      <select value={mapping[t.id] ?? ''} onChange={e => setMapping({ ...mapping, [t.id]: e.target.value })}>
        <option value="">Choose a pin</option>
        {part.signals.map(s => <option key={s.id} value={s.id}>{s.number} · {s.name}</option>)}
      </select>
    </label>)}
    {device && <Button size="small" disabled={bindings.some(b => !b.signalId) ||
      new Set(bindings.map(b => b.signalId)).size !== bindings.length}
      onClick={() => onChoose({ revision: device, bindings })}>Use mapping</Button>}
  </fieldset>;
}

// Resolve one missing package from the applied snapshot, even when the
// original schematic or netlist isn't available on this computer.
export function MatchPartDialog({ board, part, onApply, onClose }: {
  board: BoardDocument;
  part: CircuitComponent;
  onApply(candidate: BoardDocument): void;
  onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose({ revision, bindings }: CircuitDeviceSelection) {
    setBusy(true);
    setError('');
    try {
      const review = await previewDeviceReview(board, board.appliedCircuit, part.id, revision, bindings);
      onApply(applyDeviceReview(board, review));
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={(_, { open }) => { if (!open && !busy) onClose(); }}>
    <DialogSurface className="pcb-dialog pcb-dialog-compact">
      <DialogBody>
        <DialogTitle>Match {part.reference}</DialogTitle>
        <DialogContent>
          <PinMapping part={part} allowFile disabled={busy} onChoose={value => { void choose(value); }} />
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions><Button disabled={busy} onClick={onClose}>Cancel</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}

export default function BoardCircuitSourceDialog({ board, projectCircuit, onApply, onClose }: {
  board: BoardDocument;
  projectCircuit?: ProjectBoardCircuit;
  onApply(board: BoardDocument): void;
  onClose(): void;
}) {
  const previewMode = drawingFirstEnabled();
  const explicitReview = reviewCircuitChanges();
  const linked = projectCircuit?.source(board);
  const [file, setFile] = useState<File>();
  const [paths, setPaths] = useState<string[]>();
  const [path, setPath] = useState(linked ?? '');
  const [circuit, setCircuit] = useState<Awaited<ReturnType<ProjectBoardCircuit['read']>>>();
  const [review, setReview] = useState<CircuitEco>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [devices, setDevices] = useState(new Map<string, CircuitDeviceSelection>());
  const heading = React.useRef<HTMLHeadingElement>(null);
  const previous = board.appliedCircuit;
  const unresolvedMappings = review?.unresolved.some(({ id }) =>
    review.candidate.components?.some((part) => part.logicalId === id && part.deviceId));

  useEffect(() => {
    let active = true;
    void projectCircuit?.choices().then(
      (choices) => { if (active) setPaths(choices); },
      (failure) => { if (active) setError(String(failure)); },
    );
    return () => { active = false; };
  }, [projectCircuit]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }

  function preview(proposed: NonNullable<typeof circuit>, selectedDevices?: Map<string, CircuitDeviceSelection>) {
    return previewCircuitEco(board, previous, proposed.snapshot, {
      loadKernel: projectPcbKernel,
      selectedDevices,
      replaceSource: !!previous && previous.documentId !== proposed.snapshot.documentId,
      allowBackAnnotation: !explicitReview && !!proposed.schematic && previous?.documentId === proposed.snapshot.documentId,
    });
  }

  async function load() {
    const proposed = projectCircuit
      ? await projectCircuit.read(board, path)
      : { path, snapshot: await readBoardCircuitSource(file, previous), files: [] };
    const next = await preview(proposed);
    setDevices(new Map());
    setCircuit(proposed);
    setReview(next);
  }

  async function chooseDevice(id: string, file: File) {
    if (file.size > maxDeviceLibraryBytes) throw new Error('Device file exceeds the size limit.');
    const revision = await readLibraryDevice(new Uint8Array(await file.arrayBuffer()));
    const component = circuit.snapshot.components.find((part) => part.id === id);
    const bindings = revision.definition.terminals.map(({ id: terminalId, name }) => {
      const matches = component.signals.filter((signal) => signal.number === name || signal.name === name);
      if (matches.length !== 1) throw new Error(`Device terminal ${name} must match exactly one schematic pin by number or name.`);
      return { terminalId, signalId: matches[0].id };
    });
    const selectedDevices = new Map(devices).set(id, { revision, bindings });
    setReview(await preview(circuit, selectedDevices));
    setDevices(selectedDevices);
  }

  useEffect(() => { heading.current?.focus(); }, [!!review]);

  return <Dialog open onOpenChange={(_, { open }) => { if (!open && !busy) onClose(); }}>
    <DialogSurface className={review ? 'pcb-dialog' : 'pcb-dialog pcb-dialog-compact'}>
      <DialogBody>
        <DialogTitle ref={heading} tabIndex={-1}>
          {projectCircuit ? 'Link PCB to project circuit' : 'Import schematic or netlist'}
        </DialogTitle>
        <DialogContent>
          {!projectCircuit && <div hidden={!!review}>
            <p>Copy connections from a TinyCAD schematic or Protel netlist. The original file stays separate.</p>
            <label>Circuit source
              <input type="file" accept=".dsn,.dzn,.net" disabled={busy} onChange={event => {
                const next = event.target.files?.[0];
                setFile(next);
                setPath(next?.name ?? '');
                setError('');
              }} />
            </label>
          </div>}
          {projectCircuit && !review && <>
            <p>Choose a schematic (.dsn or .dzn) or Protel netlist (.net) from this project.</p>
            <label>Project circuit source
              <Select value={path} disabled={busy || !paths} onChange={(_, data) => setPath(data.value)}>
                <option value="">Choose a source</option>
                {path && !paths?.includes(path) && <option value={path}>{path}</option>}
                {paths?.map((file) => <option key={file} value={file}>{file}</option>)}
              </Select>
            </label>
            {paths?.length === 0 && <p>This project has no schematics or Protel netlists.</p>}
            {path && <p>{explicitReview ? 'Review the open drawing, including unsaved changes. Apply edits the board. Save writes the file.' : /\.net$/i.test(path)
              ? 'Saved netlist changes update the PCB.'
              : 'Saved schematic changes update the PCB. PCB reference edits update the schematic.'}</p>}
          </>}
          {review && <section aria-label="Circuit review">
            <p className="pcb-review-source">{path}{circuit.files.some(f => f.live?.dirty) && ' · Unsaved drawing'}</p>
            <p>{circuit.snapshot.components.length} components, {circuit.snapshot.nets.length} {circuit.snapshot.nets.length === 1 ? 'net' : 'nets'}</p>
            {review.unchanged && <p>The PCB already has this connectivity.</p>}
            {review.changes.length > 0 && <ul>{review.changes.map(({ id, reference, kind }) =>
              <li key={id}>{reference} · {kind}</li>)}</ul>}
            {review.affectedCopper.length > 0 && <p>{review.affectedCopper.length} copper changes require review.</p>}
            {(review.shorts.length > 0 || review.opens.length > 0) &&
              <p role="alert">Review the resulting copper before continuing. This update can introduce opens or shorts.</p>}
            {review.duplicateReferences.length > 0 && <p role="alert">Duplicate references: {review.duplicateReferences.join(', ')}</p>}
            {review.conflicts.length > 0 && <p role="alert">Resolve conflicting schematic and PCB references before applying.</p>}
            {review.unresolved.length > 0 && <>
              <p>Choose reviewed device files for footprints. Components without devices stay unplaced.</p>
              <ul>{review.unresolved.map(({ id, reference }) => <li key={id}>
                {previewMode && <PinMapping part={circuit.snapshot.components.find(p => p.id === id)} disabled={busy}
                  onChoose={value => { void run(async () => {
                    const selected = new Map(devices).set(id, value);
                    setReview(await preview(circuit, selected));
                    setDevices(selected);
                  }); }} />}
                <label>{reference} device <input type="file" accept=".tcdevice.json" disabled={busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void run(() => chooseDevice(id, file));
                  }} /></label>
              </li>)}</ul>
            </>}
          </section>}
          {busy && <p role="status">Reviewing circuit…</p>}
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions>
          {review && <Button disabled={busy} onClick={() => {
            setError('');
            setReview(undefined);
          }}>Back</Button>}
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          {review ? <Button appearance="primary" disabled={busy ||
            (review.unchanged && (!projectCircuit || board.circuitLink === path) && !devices.size) ||
            !!review.conflicts.length || !!review.duplicateReferences.length || unresolvedMappings}
            onClick={() => { void run(async () => {
              if (projectCircuit && !await projectCircuit.verify(circuit))
                throw new Error('The project source changed. Review it again before applying.');
              const candidate = applyCircuitEco(board, review, { allowUnassigned: true });
              onApply(projectCircuit ? { ...candidate, circuitLink: path } : candidate);
              onClose();
            }); }}>Apply to PCB</Button> : (
            <Button appearance="primary" disabled={!path || busy} onClick={() => { void run(load); }}>Review circuit</Button>
          )}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
