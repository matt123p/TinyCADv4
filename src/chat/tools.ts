import { bundledLibraries } from '../io/bundledLibraries';
import { searchBundledSymbols, searchBundledSymbolQueries } from './bundled-search';
import { bundledLibraryInstructions } from './prompt';
import { onlineLibraryUrl } from '../io/apiServer';
import { fetchOnlineLibrary } from '../io/onlineLibrary';
import { Store } from 'redux';
import { ioXML } from '../io/ioXml';
import { XMLBuilder } from '../util/xmlbuilder';
import { docDrawing } from '../state/undo/undo';
import { DocActionTypes } from '../state/actions/docActions';
import { SymbolActionTypes } from '../state/actions/symbolActions';
import { updateSymbol } from '../manipulators/updateSymbol';
import { matchesSymbolInformation, setLibrarySymbolInformation, SymbolInformation } from '../model/symbolInformation';
import { DocItemTypes, type dsnSymbol } from '../model/dsnItem';
import { BUNDLED_SPICE_SYMBOL, MODEL_BINDING, SPICE_ALTERNATE, bundledSpiceIdentity, hasCustomSpiceTemplate, modelBinding, nativeSpiceTemplate, symbolField } from '../simulation/catalogBindings';
import { bindSpiceModel, catalogModelPack, changeSpiceModel, inspectSpiceModel, searchSpiceModels, spiceSymbolPins } from '../simulation/spiceModelCatalog';
import { spiceDefinitionText } from '../simulation/spiceModelDefinitions';
import { validateSpiceText } from '../simulation/deck';
import { buildCircuit, layoutSelection, wireConnections, placedPins, placeSpiceControl } from './circuit-tools';
import { readSchematicNetlist, summarizeSchematic } from './schematic-summary';
import { drawingPlacements, drawingReference, matchPlacedReference, placedReferences } from './placed-references';
import { toolSpecs, checkArguments } from './tool-specs';
import { ToolExecutor, ToolResult } from './types';
import { nativeCall } from './native-client';
import { rasterizeSvg } from './preview';
import resources from './skill/resources.json';
import { children } from './validation';
import {
  StoredComponent,
  librarySummary,
  prepareLibraryAddition,
} from './library-edit';

export interface ChatArtifact {
  name: string;
  blob: Blob;
}
type ComponentAttributes = StoredComponent['attributes'];
const partAttributeNames = [
  ['vendor', 'Vendor'],
  ['sku', 'SKU'],
  ['unitPrice', 'Price'],
  ['productUrl', 'Web Link'],
  ['package', 'Package'],
] as const;
type PartAttributeUpdate = { reference: string; sheet: number } &
  Partial<Record<(typeof partAttributeNames)[number][0], string>>;

function withCustomSpice(attributes: ComponentAttributes = [], custom: {
  template: string;
  prologue?: string;
  epilogue?: string;
  replaceExisting?: boolean;
}): ComponentAttributes {
  if (!custom.template.trim()) throw new Error('Supply a SPICE instance template.');
  const fields = [
    { name: '$$SPICE', value: custom.template },
    { name: '$$SPICE_PROLOG', value: custom.prologue },
    { name: '$$SPICE_EPILOG', value: custom.epilogue },
  ];
  const replaced = new Set([...fields.map(({ name }) => name), MODEL_BINDING, SPICE_ALTERNATE]);
  for (const { value } of fields) {
    if (!value) continue;
    if (/^\s*\.(?:op|tran|ac|dc|noise|tf|pz|end)\b/im.test(value))
      throw new Error('Put simulation commands in the Simulation sheet.');
    validateSpiceText(value, {});
  }
  return [...attributes.filter(({ name }) => !replaced.has(name)), ...fields.filter(({ value }) => value)];
}

export function createEditorTools(
  store: Pick<Store, 'getState' | 'dispatch'>,
  artifact: (file: ChatArtifact) => void,
  native = nativeCall,
  send = fetchOnlineLibrary,
  restored: StoredComponent[] = [],
  restoredLayout: NonNullable<ToolResult['placementHistory']> = [],
): ToolExecutor {
  const revisions = new WeakMap<
    object,
    { library: object; symbol: object; value: string }[]
  >();
  const components = new Map(restored.map((component) => [component.componentId, { ...component }]));
  const pendingLayout = new Map<string, Map<string, Set<string>>>();
  let layoutUpdates: NonNullable<ToolResult['placementHistory']> = [];
  const updatePending = ({ documentId, sheetId, reference }: NonNullable<ToolResult['placementHistory']>[number]) => {
    const pending = pendingLayout.get(documentId) ?? new Map<string, Set<string>>();
    if (reference === undefined) pending.delete(sheetId);
    else {
      const refs = pending.get(sheetId) ?? new Set<string>();
      refs.add(reference.toLowerCase());
      pending.set(sheetId, refs);
    }
    if (pending.size) pendingLayout.set(documentId, pending);
    else pendingLayout.delete(documentId);
  };
  restoredLayout.forEach(updatePending);
  const updatedComponents = new Set<string>();
  const retain = (
    component: Omit<StoredComponent, 'componentId'>,
  ): StoredComponent => {
    if (components.size >= 2048)
      throw new Error('Component session is full. Start a new chat.');
    const saved = { ...component, componentId: crypto.randomUUID() };
    components.set(saved.componentId, saved);
    updatedComponents.add(saved.componentId);
    return saved;
  };
  let nextRevision = 1;
  const found = new Map<number, any>();
  const bundledFound = new Map<string, string>();
  const present = () => (store.getState() as docDrawing).docStore.present;
  function placedSymbolTarget(reference?: string, sheetNumber?: number) {
    const state = present();
    if (state.editLibrary || state.editSymbol) throw new Error('Open a circuit drawing to find a placed symbol.');
    const references = placedReferences(drawingPlacements(state.drawing));
    const candidates = state.drawing.sheets.flatMap((sheet, index) => {
      if (sheet.kind === 'simulation' || (sheetNumber !== undefined && index !== sheetNumber - 1)) return [];
      if (!reference && index !== state.view.selected_sheet) return [];
      return sheet.items.filter((item): item is dsnSymbol => item.NodeName === DocItemTypes.Symbol)
        .map((symbol) => ({ sheet, sheetNumber: index + 1, symbol, reference: references.get(symbol._id) }));
    });
    const named = reference && new Set(matchPlacedReference(candidates.map(({ symbol }) => symbol), reference, references));
    const matches = candidates.filter(({ symbol }) => named ? named.has(symbol) : state.view._selected_array.includes(symbol._id));
    if (matches.length !== 1) throw new Error(matches.length || reference?.includes('?')
      ? 'Specify one unambiguous placed symbol. Use its ID-based alias from read_drawing.'
      : 'No matching placed symbol was found.');
    return matches[0];
  }
  const revision = () => {
    const { drawing, editLibrary: library, editSymbol: symbol } = present();
    const entries = revisions.get(drawing) || [];
    let entry = entries.find(
      (item) => item.library === library && item.symbol === symbol,
    );
    if (!entry) {
      entry = { library, symbol, value: String(nextRevision++) };
      entries.push(entry);
      revisions.set(drawing, entries);
    }
    return entry.value;
  };
  function editPlacedSymbols<T extends { reference?: string; sheet?: number }>(
    updates: T[], change: (symbol: dsnSymbol, update: T) => dsnSymbol, signal: AbortSignal,
  ) {
    const before = present();
    const replacements = new Map<dsnSymbol, dsnSymbol>();
    const changedSheets = new Set<number>();
    const parts = updates.map((update) => {
      const { reference, sheet } = update;
      const target = placedSymbolTarget(reference, sheet);
      const { symbol, sheetNumber } = target;
      if (symbol.hierarchicalFile !== undefined)
        throw new Error('Open the linked schematic to edit its components.');
      if (replacements.has(symbol))
        throw new Error('Supply each placed part once.');
      const replacement = change(symbol, update);
      replacements.set(symbol, replacement);
      if (replacement !== symbol) changedSheets.add(sheetNumber);
      return { ...update, reference: target.reference, sheet: sheetNumber };
    });
    const source = before.drawing;
    const sheets = source.sheets.map((sheet, index) => changedSheets.has(index + 1)
      ? { ...sheet, items: sheet.items.map((item) =>
        item.NodeName === DocItemTypes.Symbol ? replacements.get(item) ?? item : item) }
      : sheet);
    const applied = changedSheets.size > 0;
    return { applied, revision: commitDrawing(before, applied ? { ...source, sheets } : source, signal), parts };
  }
  const currentXml = () => {
    const state = present(),
      xml = new ioXML().to_dsn(state.drawing, !state.editSymbol, true);
    if (state.editSymbol && state.drawing.sheets.length === 1) {
      // Symbol validators/tools use a standalone TinyCAD container.
      const sheet = children(xml.xmlDoc.documentElement).find(
        (n) => n.nodeName === 'TinyCAD',
      );
      const out = new XMLBuilder();
      out.createDoc('TinyCAD');
      for (const n of children(sheet))
        out.insert.appendChild(out.xmlDoc.importNode(n, true));
      return out.tostring();
    }
    return xml.tostring();
  };
  const current = () => {
    const state = present(),
      sheet = state.view.selected_sheet;
    return {
      definition: currentXml(),
      revision: revision(),
      mode: state.editLibrary ? 'library' : 'circuit',
      library: state.editLibrary ? librarySummary(state) : undefined,
      activeSheet: sheet + 1,
      // IDs are native to the exact serialized XML, not the live editor's IDs.
      selectedIndexes: (state.drawing.sheets[sheet]?.items || []).flatMap(
        (item, i) => (state.view._selected_array.includes(item._id) ? [i] : []),
      ),
      symbol: state.editSymbol,
    };
  };
  const checkRevision = (base?: string) => {
    if (base !== undefined && base !== revision())
      throw new Error('The drawing was edited. Use drawing_context to refresh its revision.');
  };
  const commitDrawing = (before: ReturnType<typeof present>, drawing: typeof before.drawing, signal: AbortSignal) => {
    signal.throwIfAborted();
    const latest = present();
    if (latest.drawing !== before.drawing || latest.editSymbol !== before.editSymbol || latest.editLibrary !== before.editLibrary)
      throw new Error('The drawing was edited while the tool was working. Use drawing_context to refresh its revision.');
    if (drawing === before.drawing) return revision();
    store.dispatch({ type: DocActionTypes.ApplyChatEdit, source: before.drawing, sourceSymbol: before.editSymbol, drawing });
    if (present().drawing !== drawing) throw new Error('The editor could not apply this edit.');
    return revision();
  };
  const sheetKey = (drawing: ReturnType<typeof present>['drawing'], sheet: number) =>
    drawing.sheets[sheet - 1]?.id ?? String(sheet);
  const trackPlacement = (drawing: ReturnType<typeof present>['drawing'], sheet: number, reference: string) => {
    const entry = { documentId: drawing.documentId, sheetId: sheetKey(drawing, sheet), reference };
    updatePending(entry);
    layoutUpdates.push(entry);
  };
  const parseDrawing = (definition: string) => {
    const xml = new XMLBuilder();
    xml.fromText(definition);
    return new ioXML().from_dsn(xml);
  };
  const maximumLayout = { disturbance: 'high', maxPasses: 8, maxEvaluations: 10000 };
  const tidyDrawing = async (drawing: ReturnType<typeof present>['drawing'], sheet: number,
    options: Record<string, unknown>, signal: AbortSignal) => {
    const result = await native('auto_tidy_drawing', {
      ...options, sheet, definition: new ioXML().to_dsn(drawing, true, true).tostring(),
    }, signal);
    if (!result.connectivityPreserved || !result.serializationConnectivityPreserved)
      throw new Error('Layout did not preserve connectivity. No edit was applied.');
    const { definition, ...layout } = result;
    const next = parseDrawing(definition);
    return {
      drawing: { ...drawing, sheets: drawing.sheets.map((entry, index) =>
        index === sheet - 1 ? next.sheets[index] : entry) },
      layout,
    };
  };
  const emit = (name: string, content: string, mime: string) =>
    artifact({ name, blob: new Blob([content], { type: mime }) });
  const renderResult = async (
    data: any,
    args: any,
    signal: AbortSignal,
  ): Promise<ToolResult> => {
    if (!data.svg) return { data };
    const { svg, ...rest } = data;
    const format = args.format ?? 'both';
    const images =
      format !== 'svg'
        ? [await rasterizeSvg(svg, args.pixels ?? 512, signal)]
        : [];
    return {
      data: {
        ...rest,
        ...(format !== 'png' ? { svg } : {}),
        preview: 'Preview is available in the tool activity.',
      },
      images,
    };
  };
  const resolveComponent = async (componentId: string, signal: AbortSignal) => {
    const asset = components.get(componentId);
    if (!asset)
      throw new Error(
        'Unknown componentId. Use search_bundled_symbols, search_symbols, create_ic_symbol or store_component first.',
      );
    if (asset.definition) return asset;
    const source = asset.source;
    const response = await send(
      onlineLibraryUrl(`/api/search/copy?${new URLSearchParams({
        id: String(source.symbolId),
        name: source.name,
      })}`),
      { signal, credentials: 'omit' },
    );
    if (!response.ok) throw new Error(`Library fetch HTTP ${response.status}.`);
    const clipboardDefinition = await response.text();
    const xml = new XMLBuilder();
    xml.fromText(clipboardDefinition);
    const root = xml.xmlDoc.documentElement;
    const def = children(root).find((n) => n.nodeName === 'SYMBOLDEF');
    const artwork = children(def).find((n) => n.nodeName === 'TinyCAD');
    if (!artwork)
      throw new Error('Library response has no standalone symbol artwork.');
    const output = new XMLBuilder();
    output.createDoc('TinyCAD');
    for (const n of [
      ...children(root).filter((n) =>
        ['FONT', 'STYLE', 'FILL'].includes(n.nodeName),
      ),
      ...children(artwork),
    ])
      output.insert.appendChild(output.xmlDoc.importNode(n, true));
    const definition = output.tostring();
    const ppp = Number(
      children(def).find((n) => n.nodeName === 'PPP')?.textContent || 1,
    );
    if (ppp !== 1)
      throw new Error(
        'This library part has multiple units. Choose a supported single-unit symbol.',
      );
    const fields = children(
      children(root).find((n) => n.nodeName === 'SYMBOL'),
    );
    asset.definition = definition;
    updatedComponents.add(asset.componentId);
    asset.reference =
      fields
        .find((n) => n.getAttribute('description') === 'Ref')
        ?.getAttribute('value') ||
      children(def).find((n) => n.nodeName === 'REF')?.textContent ||
      'U?';
    asset.attributes = fields
      .filter(
        (n) =>
          n.getAttribute('description') &&
          !['Name', 'Ref'].includes(n.getAttribute('description')),
      )
      .map((n) => ({
        name: n.getAttribute('description'),
        value: n.getAttribute('value') || '',
      }));
    return asset;
  };
  const compact = (asset: StoredComponent) => {
    const xml = new XMLBuilder();
    xml.fromText(asset.definition);
    const pins = Array.from<Element>(
      xml.xmlDoc.getElementsByTagName('PIN'),
    ).map((pin) => ({
      number: pin.getAttribute('number'),
      name: pin.textContent,
      electricalType: pin.getAttribute('elec'),
      part: pin.getAttribute('part'),
      position: pin.getAttribute('pos'),
    }));
    return {
      componentId: asset.componentId,
      ...(asset.source
        ? {
            symbolId: asset.source.symbolId,
            nameId: asset.source.nameId,
            ...(asset.source.libraryId
              ? {
                  libraryId: asset.source.libraryId,
                  libraryName: asset.source.libraryName,
                }
              : {}),
          }
        : {}),
      name: asset.name,
      reference: asset.reference,
      description: asset.description,
      attributes: asset.attributes,
      pins,
    };
  };
  const componentTarget = (asset: StoredComponent) => ({
    pins: compact(asset).pins,
    text: (asset.attributes ?? []).map(({ name, value }) => ({
      description: name, value, display: 2, show: false, position: [0, 0] as [number, number],
    })),
  });
  const modelKey = (args: { modelId: string; packId: string; revision: string }) => ({
    id: args.modelId, packId: args.packId, revision: args.revision,
  });
  const readSpiceTarget = async (args: any, signal: AbortSignal) => {
    if (!args.componentId) return placedSymbolTarget(args.reference, args.sheet);
    if (args.reference || args.sheet !== undefined || args.selected)
      throw new Error('Choose a retained component or a placed symbol.');
    const asset = await resolveComponent(args.componentId, signal);
    return { symbol: componentTarget(asset), componentId: asset.componentId };
  };
  const execute: ToolExecutor = async (name, input, signal) => {
    const spec = toolSpecs.find((t) => t.name === name);
    if (!spec) throw new Error(`Unknown tool ${name}.`);
    checkArguments(input, spec.parameters);
    const args: any = { ...input };
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
    if (name === 'drawing_context') {
      const editor = store.getState() as docDrawing;
      const state = editor.docStore.present;
      const { drawing, view } = state;
      const activeSheet = view.selected_sheet >= 0 ? view.selected_sheet + 1 : undefined;
      const sheet = args.sheet ?? activeSheet;
      const items = drawing.sheets[sheet - 1]?.items ?? [];
      const symbols = items.filter((item): item is dsnSymbol => item.NodeName === DocItemTypes.Symbol);
      const references = args.parts ? placedReferences(drawingPlacements(drawing)) : undefined;
      return { data: {
        revision: revision(), mode: state.editLibrary ? 'library' : 'circuit', activeSheet,
        name: state.editLibrary?.name ?? editor.altStore.file.name,
        sheets: drawing.sheets.map((item, index) => ({ sheet: index + 1, name: item.name, kind: item.kind ?? 'schematic' })),
        ...(references ? { parts: symbols.slice(0, 100).map((item) => ({ reference: references.get(item._id), itemId: item._id, name: symbolField(item, 'Name') })),
          partCount: symbols.length } : {}),
        ...(args.reference ? { reference: args.reference, pins: placedPins(placedSymbolTarget(args.reference, sheet).symbol) } : {}),
      } };
    }
    if (name === 'wire_connections' || name === 'place_spice_control' || name === 'configure_simulation' || name === 'run_simulation') {
      const before = present();
      if (before.editLibrary) throw new Error('Select a circuit schematic first.');
      const source = before.drawing;
      const sheet = args.sheet ?? (source.sheets[before.view.selected_sheet]?.kind !== 'simulation' && before.view.selected_sheet >= 0
        ? before.view.selected_sheet + 1 : source.sheets.findIndex((entry) => entry.kind !== 'simulation') + 1);
      if (name === 'configure_simulation' || name === 'run_simulation') {
        const { configureSimulation, simulateDrawing } = await import('./simulation-tools');
        if (name === 'run_simulation') return simulateDrawing(source, args, signal);
        checkRevision(args.baseRevision);
        const configured = configureSimulation(source, args);
        return { data: { applied: true, sheet: configured.sheet, revision: commitDrawing(before, configured.drawing, signal) } };
      }
      checkRevision(args.baseRevision);
      const result = name === 'wire_connections' ? wireConnections(source, sheet, args.connections) :
        placeSpiceControl(source, sheet, args);
      const appliedRevision = commitDrawing(before, result.drawing, signal);
      if (name === 'place_spice_control' && 'reference' in result.receipt)
        trackPlacement(result.drawing, sheet, result.receipt.reference);
      return { data: { ...result.receipt, applied: true, sheet, revision: appliedRevision } };
    }
    if (name === 'auto_layout') {
      const before = present();
      const source = before.drawing;
      if (before.editLibrary || before.editSymbol) throw new Error('Open a circuit schematic first.');
      const { scope, sheet, baseRevision, ...options } = args;
      if (scope === 'placed' && options.selectedIds) throw new Error('Choose placed components or explicit item IDs.');
      checkRevision(baseRevision);
      const pending = pendingLayout.get(source.documentId);
      const scoped = scope === 'placed' || (!scope && !options.selectedIds &&
        (pending?.size || Object.keys(input).length === 0));
      const sheetNumbers = sheet !== undefined ? [sheet] : scoped
        ? source.sheets.flatMap((entry, index) => pending?.has(entry.id ?? String(index + 1)) ? [index + 1] : [])
        : [source.sheets[before.view.selected_sheet]?.kind === 'schematic' ||
          (before.view.selected_sheet >= 0 && !source.sheets[before.view.selected_sheet]?.kind)
          ? before.view.selected_sheet + 1 : source.sheets.findIndex((entry) => entry.kind !== 'simulation') + 1];
      let drawing = source;
      const layouts = [];
      for (const number of sheetNumbers) {
        const target = drawing.sheets[number - 1];
        if (!target || target.kind === 'simulation') throw new Error('Choose a schematic sheet.');
        const selected = scoped ? layoutSelection(target, pending?.get(sheetKey(drawing, number)) ?? new Set()) : undefined;
        if (selected?.length === 0) continue;
        const result = await tidyDrawing(drawing, number,
          scoped ? { ...maximumLayout, ...options, selectedIndexes: selected } : options, signal);
        drawing = result.drawing;
        layouts.push(result.layout);
      }
      const appliedRevision = commitDrawing(before, drawing, signal);
      if (!options.selectedIds) for (const number of sheetNumbers) {
        const sheetId = sheetKey(source, number);
        if (pending?.has(sheetId)) {
          const entry = { documentId: source.documentId, sheetId };
          updatePending(entry);
          layoutUpdates.push(entry);
        }
      }
      return { data: {
        applied: layouts.length > 0, revision: appliedRevision,
        ...(layouts.length === 1 ? { layout: layouts[0] } : layouts.length ? { layouts } :
          { message: 'No components placed during this chat are awaiting layout on the chosen sheets.' }),
      } };
    }
    if (name === 'search_spice_models') {
      const target = args.componentId || args.reference || args.selected || args.sheet !== undefined
        ? await readSpiceTarget(args, signal)
        : undefined;
      const models = searchSpiceModels(args.query || '', target?.symbol);
      return { data: { total: models.length, models: models.slice(0, args.limit ?? 10) } };
    }
    if (name === 'inspect_spice_model') {
      const pack = catalogModelPack(modelKey(args));
      const model = searchSpiceModels(args.modelId).find((entry) =>
        entry.id === args.modelId && entry.packId === args.packId && entry.revision === args.revision,
      );
      return { data: {
        ...model,
        license: pack.license,
        template: nativeSpiceTemplate(pack, args.modelId)?.instance,
        definition: spiceDefinitionText(pack, args.modelId),
      } };
    }
    if (name === 'inspect_spice_target') {
      const target = await readSpiceTarget(args, signal);
      const { symbol } = target;
      const binding = modelBinding(symbol);
      const customTemplate = hasCustomSpiceTemplate(symbol);
      return { data: {
        ...('componentId' in target ? { componentId: target.componentId } :
          { reference: target.reference, sheet: target.sheetNumber }),
        revision: revision(), pins: 'pins' in symbol ? symbol.pins : spiceSymbolPins(symbol),
        template: symbolField(symbol, '$$SPICE'), customTemplate,
        ...(customTemplate ? { prologue: symbolField(symbol, '$$SPICE_PROLOG'),
          epilogue: symbolField(symbol, '$$SPICE_EPILOG') } : {}),
        attachment: binding && { modelId: binding.modelId, packId: binding.packId, revision: binding.revision,
          source: binding.source, pins: binding.pins, parameters: binding.parameters },
        ...(args.modelId || args.packId || args.revision ? { mapping: inspectSpiceModel(symbol, modelKey(args)) } : {}),
      } };
    }
    if (name === 'attach_spice_model') {
      const target = placedSymbolTarget(args.reference, args.sheet);
      const { symbol, sheet, sheetNumber, reference } = target;
      const source = present().drawing;
      if (args.baseRevision !== revision()) throw new Error('The drawing changed. Inspect the target again before attaching the model.');
      const drawing = changeSpiceModel(source, sheet.id, symbol._id, {
        modelId: args.modelId, packId: args.packId, revision: args.revision, pins: args.pins,
        parameters: Object.fromEntries((args.parameters ?? []).map(({ name, value }: { name: string; value: string }) => [name, value])),
        replaceExisting: true,
      });
      store.dispatch({ type: 'simulation/catalog-model', source, drawing });
      if (present().drawing !== drawing) throw new Error('The drawing changed during model attachment.');
      const binding = modelBinding(placedSymbolTarget(reference, sheetNumber).symbol);
      return { data: { reference, sheet: sheetNumber, revision: revision(), modelId: binding.modelId, source: binding.source, pins: binding.pins, parameters: binding.parameters } };
    }
    if (name === 'set_component_values') {
      checkRevision(args.baseRevision);
      const parts: { reference: string; sheet?: number; value: string; name?: string }[] = args.parts;
      if (parts.some(({ reference }) => !reference.trim()))
        throw new Error('Supply the exact reference or ID-based alias of each placed part.');
      return { data: editPlacedSymbols(parts, (symbol, part) =>
        new updateSymbol(symbol).setComponentValue(part.value, part.name), signal) };
    }
    if (name === 'update_part_attributes') {
      if (args.baseRevision !== revision())
        throw new Error('The editor changed. Read metadata again before editing.');
      const updates = (args.parts as PartAttributeUpdate[]).map((part) => {
        if (!part.reference.trim())
          throw new Error('Supply the exact reference of each placed part.');
        const information = partAttributeNames.flatMap(([key, name]) => {
          const value = part[key];
          return value === undefined ? [] : [{ name, value }];
        });
        if (!information.length)
          throw new Error(`Supply at least one attribute for ${part.reference} on sheet ${part.sheet}.`);
        return { reference: part.reference, sheet: part.sheet, information };
      });
      return { data: editPlacedSymbols(updates, (symbol, part) => new updateSymbol(symbol).setInformation(part.information), signal) };
    }
    if (name === 'set_symbol_information') {
      const before = present();
      if (args.baseRevision !== revision())
        throw new Error('The editor changed. Read metadata again before editing.');
      const information: SymbolInformation[] = args.information;
      if (new Set(information.map(({ name }) => name)).size !== information.length)
        throw new Error('Supply each attribute name once.');

      if (before.editLibrary) {
        if (!before.editSymbol || before.editLibrary.readOnly)
          throw new Error('Open an editable library symbol first.');
        if (args.reference !== undefined || args.sheet !== undefined)
          throw new Error('Library edits target the open symbol. Omit reference and sheet.');
        const Attributes = setLibrarySymbolInformation(before.editSymbol.Attributes, information);
        store.dispatch({
          type: SymbolActionTypes.SymbolEditSymbol,
          editSymbol: { ...before.editSymbol, Attributes },
        });
        if (present().editSymbol?.Attributes !== Attributes)
          throw new Error('The editor did not apply the library symbol edit.');
        return { data: { applied: true, revision: revision(), name: before.editSymbol.Name, information } };
      }

      const { parts: [part], ...result } = editPlacedSymbols([
        { reference: args.reference, sheet: args.sheet, information },
      ], (symbol, part) => new updateSymbol(symbol).setInformation(part.information), signal);
      return { data: { ...result, ...part } };
    }
    if (name === 'read_skill_reference') {
      let library = false;
      if (args.path === 'SKILL.md') {
        await bundledLibraries.initialize();
        try { library = !!present().editLibrary; } catch { /* Guidance also works before a target is open. */ }
      }
      return {
        data: {
          path: args.path,
          content:
            args.path === 'SKILL.md'
              ? bundledLibraryInstructions(
                  bundledLibraries.getSnapshot().catalog?.libraries,
                ) +
                '\n' +
                resources['references/editor-common.md'] +
                '\n' +
                resources[
                  library
                    ? 'references/editor-library.md'
                    : 'references/editor-drawing.md'
                ]
              : (resources as Record<string, string>)[args.path],
        },
      };
    }
    if (name === 'read_netlist' && args.definition === undefined && !present().editLibrary && !present().editSymbol)
      return { data: readSchematicNetlist(present().drawing) };
    if (name === 'read_drawing' && args.format !== 'xml' && !present().editLibrary && !present().editSymbol) {
      const state = present();
      return { data: {
        revision: revision(), mode: 'circuit', activeSheet: state.view.selected_sheet + 1,
        ...summarizeSchematic(state.drawing, state.view.selected_sheet + 1, args),
      } };
    }
    if (name === 'read_drawing' || name === 'read_metadata') {
      const snapshot = current();
      const info = await native(
        'inspect_drawing',
        { definition: snapshot.definition },
        signal,
      );
      const { selectedIndexes, ...context } = snapshot;
      const selectedIds = selectedIndexes
        .map((i) => info.metadata[snapshot.activeSheet - 1]?.items[i]?.id)
        .filter(Number.isInteger);
      return {
        data:
          name === 'read_drawing'
            ? { ...context, ...info, selectedIds }
            : {
                ...info,
                revision: snapshot.revision,
                mode: snapshot.mode,
                library: snapshot.library,
                activeSheet: snapshot.activeSheet,
                selectedIds,
              },
      };
    }
    if (name === 'search_bundled_symbols') {
      const format = ({ matches, ...result }: Awaited<ReturnType<typeof searchBundledSymbols>>) => {
        const symbols = matches.map(({ library, entry, definition }) => {
          const key = JSON.stringify([library.id, entry.NameID]);
          let componentId = bundledFound.get(key);
          if (!componentId) {
            componentId = retain({
              name: entry.Name,
              reference: entry.Reference,
              description: entry.Description,
              definition,
              attributes: entry.Attributes.map((attribute) => ({
                name: attribute.AttName,
                value: attribute.AttValue,
              })),
              source: {
                libraryId: library.id,
                libraryName: library.name,
                symbolId: entry.SymbolID,
                nameId: entry.NameID,
              },
            }).componentId;
            bundledFound.set(key, componentId);
          }
          return {
            componentId,
            libraryId: library.id,
            libraryName: library.name,
            symbolId: entry.SymbolID,
            nameId: entry.NameID,
            name: entry.Name,
            description: entry.Description,
            reference: entry.Reference,
            partsPerPackage: entry.ppp,
          };
        });
        return { ...result, symbols };
      };
      if (args.queries && args.query !== undefined) throw new Error('Supply query or queries.');
      if (!args.queries && typeof args.query !== 'string') throw new Error('Supply query or queries.');
      const data = args.queries
        ? { results: (await searchBundledSymbolQueries(bundledLibraries, args, signal)).map(format) }
        : format(await searchBundledSymbols(bundledLibraries, args, signal));
      return { data };
    }
    if (name === 'search_symbols') {
      if (!args.query.trim())
        throw new Error('Enter a nonempty library query.');
      const page = args.page ?? 1,
        pageSize = args.pageSize ?? 5;
      // Existing library REST search has fixed 25-result pages. Re-page locally.
      const offset = (page - 1) * pageSize,
        first = Math.floor(offset / 25) + 1;
      const query = async (p: number) => {
        const response = await send(
          onlineLibraryUrl(`/api/search/search?${new URLSearchParams({
            key: args.query,
            page: String(p),
            orderBy: 'd',
          })}`),
          { signal, credentials: 'omit' },
        );
        if (!response.ok)
          throw new Error(`Library search HTTP ${response.status}.`);
        return response.json();
      };
      const data = await query(first);
      const list = [...(data.symbols || [])];
      if ((offset % 25) + pageSize > 25 && data.total > first * 25)
        list.push(...((await query(first + 1)).symbols || []));
      const symbols = list
        .slice(offset % 25, (offset % 25) + pageSize)
        .map((s) => {
          const previous = found.get(s.nameID);
          const componentId =
            previous?.componentId ||
            retain({
              name: s.name,
              description: s.description,
              source: { ...s, symbolId: s.symbolID, nameId: s.nameID },
            }).componentId;
          const symbol = {
            ...s,
            symbolId: s.symbolID,
            nameId: s.nameID,
            componentId,
          };
          found.set(symbol.nameId, symbol);
          return symbol;
        });
      return {
        data: {
          page,
          pageSize,
          hasMore: offset + symbols.length < data.total,
          symbols,
        },
      };
    }
    if (name === 'get_symbol') {
      const source = args.nameId
        ? found.get(args.nameId)
        : Array.from(found.values()).find(
            (item) => item.symbolId === args.symbolId,
          );
      const id =
        args.componentId ||
        (source && (!args.symbolId || source.symbolId === args.symbolId)
          ? source.componentId
          : undefined);
      const asset = await resolveComponent(id, signal);
      const validation = await native(
        'validate_component',
        {
          definition: asset.definition,
          librarySymbol: !!asset.source?.libraryId,
        },
        signal,
      );
      return renderResult(
        {
          ...compact(asset),
          validation,
          ...(args.includeDefinition ? { definition: asset.definition } : {}),
          ...(validation.valid && (args.format !== undefined || args.pixels !== undefined)
            ? await native(
                'render_component',
                {
                  definition: asset.definition,
                  librarySymbol: !!asset.source?.libraryId,
                },
                signal,
              )
            : !validation.valid ? {
                guidance:
                  'Request includeDefinition=true and repair this legacy artwork before placing it.',
              } : {}),
        },
        args,
        signal,
      );
    }
    if (name === 'create_ic_symbol' || name === 'store_component') {
      const data =
        name === 'create_ic_symbol'
          ? await native(name, { ...args, preview: args.format !== undefined || args.pixels !== undefined }, signal)
          : { definition: args.definition };
      const validation = data.validation ?? await native(
        'validate_component',
        { definition: data.definition },
        signal,
      );
      if (!validation.valid) return { error: true, data: validation };
      const asset = retain({
        name: args.name,
        reference: args.reference || 'U?',
        description: args.description,
        definition: data.definition,
      });
      const { definition, validation: _validation, ...rest } = data;
      return renderResult(
        {
          ...rest,
          ...compact(asset),
          validation,
          ...(args.includeDefinition ? { definition } : {}),
        },
        args,
        signal,
      );
    }
    if (name === 'read_library')
      return {
        data: {
          revision: revision(),
          mode: present().editLibrary ? 'library' : 'circuit',
          ...librarySummary(present()),
        },
      };
    if (name === 'add_library_components') {
      const before = present();
      if (args.baseRevision !== revision())
        throw new Error(
          'The editor changed. Read metadata again before editing.',
        );
      if (!before.editLibrary)
        throw new Error('Open a library before adding reusable components.');
      const additions: StoredComponent[] = [];
      for (const item of args.components) {
        const asset = await resolveComponent(item.componentId, signal);
        const component = { ...asset, name: item.name || asset.name,
          reference: item.reference || asset.reference, description: item.description ?? asset.description };
        if (item.information) {
          const information: SymbolInformation[] = item.information;
          if (new Set(information.map(({ name }) => name)).size !== information.length)
            throw new Error('Supply each attribute name once.');
          component.attributes = [
            ...(component.attributes ?? []).filter((attribute) =>
              !information.some(({ name }) => matchesSymbolInformation(attribute.name, name)),
            ),
            ...information,
          ];
        }
        if (item.spiceModel && item.customSpice)
          throw new Error('Choose one SPICE definition per component.');
        if (item.spiceModel) {
          const { symbol } = bindSpiceModel(componentTarget(component), {
            ...item.spiceModel,
            replaceExisting: true,
            parameters: Object.fromEntries((item.spiceModel.parameters ?? []).map(
              ({ name, value }: { name: string; value: string }) => [name, value],
            )),
          });
          component.attributes = symbol.text.map(({ description, value }) => ({ name: description, value }));
        }
        if (item.customSpice)
          component.attributes = withCustomSpice(component.attributes, item.customSpice);
        const validation = await native(
          'validate_component',
          {
            definition: component.definition,
            librarySymbol: !!component.source?.libraryId,
          },
          signal,
        );
        if (!validation.valid) return { error: true, data: validation };
        additions.push(component);
      }
      const staged = prepareLibraryAddition(before, additions);
      signal.throwIfAborted();
      if (
        present().drawing !== before.drawing ||
        present().editLibrary !== before.editLibrary ||
        present().editSymbol !== before.editSymbol
      )
        throw new Error(
          'The library changed during validation. No edit was applied.',
        );
      store.dispatch({
        type: DocActionTypes.ApplyChatLibrary,
        source: before.drawing,
        sourceLibrary: before.editLibrary,
        sourceSymbol: before.editSymbol,
        ...staged,
      });
      if (present().editLibrary !== staged.library)
        throw new Error('The editor rejected a stale library edit.');
      return {
        data: {
          applied: true,
          revision: revision(),
          added: staged.added.map((item) => ({
            nameId: item.NameID,
            symbolId: item.SymbolID,
            name: item.Name,
          })),
          undo: 'Undo restores the previous library and active symbol.',
        },
      };
    }
    if (
      [
        'set_drawing',
        'edit_drawing',
        'add_to_drawing',
        'insert_symbol',
        'place_component',
        'place_from_library',
        'build_circuit',
      ].includes(name)
    ) {
      const before = present(),
        source = before.drawing;
      checkRevision(args.baseRevision);
      if (before.editLibrary && !before.editSymbol)
        throw new Error('Open a circuit or library symbol before editing.');
      if (
        ['insert_symbol', 'place_component', 'place_from_library', 'build_circuit'].includes(name) &&
        before.editLibrary
      )
        throw new Error(
          'Open a circuit drawing to insert a component instance.',
        );
      const batch = name === 'place_from_library' || name === 'build_circuit';
      const positions = batch ? args.components.map((item: Record<string, unknown>) =>
        name === 'build_circuit' ? { ...item, sheet: args.sheet, x: 0, y: 0 } : { ...item }) :
        ['insert_symbol', 'place_component'].includes(name) ? [args] : [];
      const refs = new Set(source.sheets.flatMap((sheet) => sheet.items.flatMap((item) =>
        item.NodeName === DocItemTypes.Symbol ? [symbolField(item, 'Ref')?.toLowerCase()] : [])));
      for (const [index, args] of positions.entries()) {
        if (args.componentId) {
          const asset = await resolveComponent(args.componentId, signal);
          args.componentDefinition = asset.definition;
          args.librarySymbol = !!asset.source?.libraryId;
          args.name ||= asset.name;
          args.description ||= asset.description;
          args.attributes ||= asset.attributes;
          if (asset.source?.libraryId === 'spice' || args.customSpice) {
            const attributes = new Map((asset.attributes ?? []).map((field) => [field.name, field]));
            const protectedFields = new Set([BUNDLED_SPICE_SYMBOL, MODEL_BINDING,
              SPICE_ALTERNATE, '$$SPICE', '$$SPICE_PROLOG', '$$SPICE_EPILOG']);
            for (const field of args.attributes ?? [])
              if (!protectedFields.has(field.name)) attributes.set(field.name, field);
            if (asset.source?.libraryId === 'spice')
              attributes.set(BUNDLED_SPICE_SYMBOL, {
                name: BUNDLED_SPICE_SYMBOL,
                value: bundledSpiceIdentity(asset.source.nameId, asset.source.symbolId,
                  (field) => attributes.get(field)?.value),
              });
            args.attributes = [...attributes.values()];
          }
          if (args.customSpice)
            args.attributes = withCustomSpice(args.attributes, args.customSpice);
          if (!args.reference) {
            const prefix =
              (asset.reference || 'U?').replace(/[?*\d]+$/g, '') || 'U';
            let number = 1;
            while (refs.has(`${prefix}${number}`.toLowerCase())) number++;
            args.reference = `${prefix}${number}`;
          }
        }
        if (args.value !== undefined)
          args.attributes = [...(args.attributes ?? []).filter(({ name }: { name: string }) => name !== 'Value'),
            { name: 'Value', value: args.value }];
        if (!args.componentDefinition || !args.name)
          throw new Error(
            'Provide a componentId or componentDefinition and name.',
          );
        refs.add(args.reference?.toLowerCase());
        args.sheet ??= source.sheets[before.view.selected_sheet]?.kind === 'simulation' || before.view.selected_sheet < 0
          ? source.sheets.findIndex((entry) => entry.kind !== 'simulation') + 1 : before.view.selected_sheet + 1;
        const items = before.drawing.sheets[args.sheet - 1]?.items || [];
        args.x ??=
          Math.ceil(
            Math.max(
              100,
              ...items.map((item: any) => Number(item.point?.[0] || 0)),
            ) / 10,
          ) *
            2 +
          20 + index * 28;
        args.y ??= 40;
      }
      let placement: any = {};
      let definition = args.definition;
      if (name !== 'set_drawing') {
        placement = await native(
          name === 'place_component'
            ? 'insert_symbol'
            : batch
            ? 'insert_symbols'
            : name,
          {
            ...args,
            ...(batch ? { components: positions } : {}),
            sheet: args.sheet ?? before.view.selected_sheet + 1,
            definition: currentXml(),
            component: !!before.editSymbol,
          },
          signal,
        );
        definition = placement.definition;
      }
      if (batch) {
        const drawing = parseDrawing(definition);
        drawing.documentId = before.drawing.documentId;
        const changedSheets = new Set(placement.placements.map(({ sheet }: { sheet: number }) => sheet));
        drawing.sheets = before.drawing.sheets.map((entry, index) =>
          changedSheets.has(index + 1) ? drawing.sheets[index] : entry);
        if (name === 'build_circuit') {
          const number = positions[0].sheet;
          const refs = new Set<string>(positions.map((item: { reference: string }) => item.reference.toLowerCase()));
          const built = buildCircuit(drawing, number, positions, args.nets);
          const selectedIndexes = layoutSelection(built.drawing.sheets[number - 1], refs);
          const tidy = await tidyDrawing(built.drawing, number, { ...maximumLayout, selectedIndexes }, signal);
          const components = drawingPlacements(tidy.drawing).filter((item) =>
            refs.has(drawingReference(item)?.toLowerCase()));
          return { data: {
            applied: true, sheet: number, revision: commitDrawing(before, tidy.drawing, signal),
            placements: components.map((item) => ({ reference: drawingReference(item), pins: placedPins(item) })),
            nets: args.nets.length, routedSegments: built.receipt.segments, layout: tidy.layout,
          } };
        }
        const appliedRevision = commitDrawing(before, drawing, signal);
        for (const item of placement.placements) trackPlacement(drawing, item.sheet, item.reference);
        return { data: { applied: true, placements: placement.placements,
          revision: appliedRevision } };
      }
      const validation = await native(
        before.editSymbol ? 'validate_component' : 'validate_drawing',
        { definition },
        signal,
      );
      if (
        !(before.editSymbol ? validation.valid : validation.structurallyValid)
      )
        return { error: true, data: validation };
      const drawing = parseDrawing(definition);
      drawing.documentId = before.drawing.documentId;
      const appliedRevision = commitDrawing(before, drawing, signal);
      if (['insert_symbol', 'place_component'].includes(name))
        trackPlacement(drawing, placement.sheet, placement.reference);
      return {
        data: {
          applied: true,
          ...(['insert_symbol', 'place_component'].includes(name)
            ? { reference: placement.reference, pins: placement.pins }
            : {}),
          revision: appliedRevision,
          validation,
          undo: 'Use Edit → Undo to restore the previous drawing.',
        },
      };
    }
    if (name === 'export_file') {
      const component = args.kind !== 'drawing';
      const asset = component && args.componentId
        ? await resolveComponent(args.componentId, signal) : undefined;
      const definition = args.definition ?? asset?.definition ?? currentXml();
      const validation = await native(
        component ? 'validate_component' : 'validate_drawing',
        { definition },
        signal,
      );
      if (!(component ? validation.valid : validation.structurallyValid))
        return { data: validation, error: true };
      const safe =
        args.filename
          .replace(/[\\/\x00-\x1f]/g, '_')
          .replace(/\.(dsn|xml|tclib)$/i, '') || 'TinyCAD';
      if (args.kind === 'library') {
        const name = args.name ?? asset?.name;
        if (!name?.trim())
          throw new Error('Library export requires the component name.');
        const { saveTcLibrary } = await import('../io/tclib');
        const bytes = await saveTcLibrary({
          name,
          fileId: null,
          modified: '',
          symbols: [{ SymbolId: 1, Data: definition }],
          names: [
            {
              NameID: 1,
              SymbolID: 1,
              Name: name,
              Reference: args.reference ?? asset?.reference ?? 'U?',
              ppp: 1,
              Description: args.description ?? asset?.description ?? '',
              ShowName: 0,
              ShowRef: 0,
              Attributes: (args.attributes ?? asset?.attributes ?? []).map(
                (a: { name: string; value: string }) => ({
                  AttName: a.name,
                  AttValue: a.value,
                  ShowAtt: 1,
                }),
              ),
            },
          ],
        });
        if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
        artifact({
          name: `${safe}.TCLib`,
          blob: new Blob([bytes], { type: 'application/octet-stream' }),
        });
      } else
        emit(
          `${safe}.${component ? 'xml' : 'dsn'}`,
          definition,
          'application/xml',
        );
      return {
        data: {
          exported: true,
          filename: `${safe}.${
            args.kind === 'library' ? 'TCLib' : component ? 'xml' : 'dsn'
          }`,
          validation,
        },
      };
    }
    if (
      [
        'validate_drawing',
        'render_drawing',
        'auto_tidy_drawing',
        'read_netlist',
      ].includes(name)
    )
      args.definition ??= currentXml();
    return renderResult(await native(name, args, signal), args, signal);
  };
  return async (name, input, signal) => {
    let result;
    try {
      result = await execute(name, input, signal);
    } catch (error) {
      if (!updatedComponents.size && !layoutUpdates.length) throw error;
      result = { error: true, data: { error: error instanceof Error ? error.message : 'Tool failed' } };
    }
    if (!updatedComponents.size && !layoutUpdates.length) return result;
    const retainedComponents = [...updatedComponents].map((id) => ({ ...components.get(id)! }));
    updatedComponents.clear();
    const placementHistory = layoutUpdates;
    layoutUpdates = [];
    return { ...result, ...(retainedComponents.length ? { retainedComponents } : {}),
      ...(placementHistory.length ? { placementHistory } : {}) };
  };
}
