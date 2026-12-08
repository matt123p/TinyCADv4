import { ToolSpec } from './types';
import { SYMBOL_INFORMATION_NAMES } from '../model/symbolInformation';
import { MAX_PROJECT_BRIEF_CHARS } from '../../shared/projectFiles';
import { placementZones } from './placement-zones';
const str = (description = '', maxLength = 1048576) => ({
  type: 'string',
  description,
  maxLength,
});
const int = (minimum: number, maximum: number) => ({
  type: 'integer',
  minimum,
  maximum,
});
const choice = (...values: string[]) => ({ type: 'string', enum: values });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const array = (items: unknown, maxItems = 256, minItems = 0) => ({
  type: 'array',
  items,
  maxItems,
  minItems,
});
const definition = str(
  'Complete native TinyCAD XML. Omit only for tools documenting current-editor support.',
);
const preview = { format: choice('png', 'svg', 'both'), pixels: int(64, 1024) };
const sheet = int(1, 16);
const baseRevision = str(
  'Revision from drawing_context, opening the target, or the last successful edit.',
  64,
);
const symbolInformation = array(obj({
  name: choice(...SYMBOL_INFORMATION_NAMES),
  value: str('Attribute value. Use an empty string only to request a blank field.', 1024),
}, ['name', 'value']), SYMBOL_INFORMATION_NAMES.length, 1);
const placedSymbol = { sheet, reference: str('Exact placed reference or ID-based alias from read_drawing. Omit to use the one selected component.', 100) };
const spiceCatalogId = {
  modelId: str('Exact model ID from search_spice_models', 80),
  packId: str('Exact catalog pack ID', 64),
  revision: str('Exact pack revision from search_spice_models', 80),
};
const spiceModel = obj({
  ...spiceCatalogId,
  pins: array(str('Physical pin numbers in model-terminal order', 32), 64, 1),
  parameters: array(obj({ name: str('Exact parameter name', 30), value: str('SPICE quantity', 64) }, ['name', 'value']), 32),
  replaceExisting: { type: 'boolean', description: 'Legacy option. The requested model replaces the existing definition.' },
}, ['modelId', 'packId', 'revision']);
const customSpice = obj({
  template: str('TinyCAD instance template, with pin macros and a unique device name', 65536),
  prologue: str('Self-contained SPICE model cards or subcircuits, including dependencies', 262144),
  epilogue: str('Optional SPICE text after circuit instances', 65536),
  replaceExisting: { type: 'boolean', description: 'Legacy option. The supplied template replaces the existing definition.' },
}, ['template']);
const spec = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolSpec => ({ name, description, parameters: obj(properties, required) });
const placement = {
  componentId: str('Component ID returned by a library search or symbol creation.', 128),
  sheet,
  name: str('Optional displayed Name field for this instance.', 128),
  value: str('Optional instance Value field used by SPICE templates such as $(Value), e.g. 430 or 100n.', 128),
  reference: str('Optional reference such as R1. Otherwise allocated.', 32),
  x: int(-10000, 10000), y: int(-10000, 10000), rotate: int(0, 7),
  customSpice,
  attributes: array(obj({ name: str('', 128), value: str('', 1024) }, ['name', 'value']), 64),
};
const endpoint = obj({
  reference: str('Part reference or ID-based alias from read_drawing, e.g. R1 or R_ID12.', 100), pin: str('Physical pin number, e.g. 2.', 32),
  x: { type: 'number', minimum: -10000, maximum: 10000 },
  y: { type: 'number', minimum: -10000, maximum: 10000 },
});
const analysis = obj({
  kind: choice('op', 'tran', 'ac', 'dc', 'noise', 'tf', 'pz'),
  ...Object.fromEntries(['duration', 'maxStep', 'startFrequency', 'stopFrequency', 'source',
    'sweepStart', 'sweepStop', 'sweepStep', 'input', 'output', 'reference', 'temperature'].map(
    (field) => [field, str('SPICE quantity or circuit identifier, as appropriate.', 128)],
  )),
  pointsPerDecade: int(1, 1000),
  initialConditions: { type: 'boolean' },
});
export const projectToolSpecs = [
  spec('open_project_design', 'Open an existing schematic as the AI editing target. The path starts at the project root. Reuses unsaved edits when the design is already open.', { path: str('Project-relative .dsn or .dzn path.', 4096) }, ['path']),
  spec('create_project_design', 'Create a blank schematic and make it the AI editing target. Choose a new project-relative .dsn or .dzn filename in an existing folder.', { path: str('Project-relative .dsn or .dzn path.', 4096) }, ['path']),
  spec('save_project_brief', 'Write the shared project brief to the root .tcproject file when the project purpose, concept, goal, or stable design approach becomes known or changes. Preserve relevant facts from the current brief and replace it with one short paragraph. Omit secrets and task history.', {
    brief: str('Complete updated project brief.', MAX_PROJECT_BRIEF_CHARS),
  }, ['brief']),
  spec('remember_project_note', 'Save one durable project fact as soon as you establish it, even without a user request. Include the relevant circuit or design identifier and record confirmed choices, constraints, or findings. Do not store credentials or transient information.', {
    note: str('A concise, self-contained project note.', 2000),
  }, ['note']),
  spec('recall_project_notes', 'Search saved project memory by keyword. Omit the query to see recent notes.', {
    query: str('Keywords relevant to the current task.', 256),
  }),
  spec('forget_project_note', 'Remove a saved project note by ID when the user asks to forget it or to correct a superseded note.', {
    id: int(1, Number.MAX_SAFE_INTEGER),
  }, ['id']),
  spec('list_project_files', 'List the files and subfolders inside one project folder. Start at the root to browse the hierarchy. Pass nextOffset as offset to continue the listing.', {
    path: str('Project-relative folder using forward slashes. Omit to list the project root.', 4096),
    offset: int(0, 1000000),
  }),
  spec('search_project_files', 'Recursively search the current project. Content mode finds literal text in saved text files and returns exact relative paths, line numbers and excerpts. Path mode finds files and folders by name or relative path, including PDFs and images. Pass nextCursor unchanged as cursor to continue, even when a page has no matches.', {
    query: str('Literal, single-line text or path fragment. Case-insensitive by default. In path mode, an empty string lists the full folder tree.', 256),
    path: str('Optional project-relative folder to search. Omit to search the whole project.', 4096),
    mode: choice('content', 'path'),
    caseSensitive: { type: 'boolean' },
    cursor: obj({ path: str('Path from nextCursor.', 4096), line: int(1, 33554432) }, ['path', 'line']),
  }, ['query']),
  spec('read_project_file', 'Read or inspect a project file. Supports text, TinyCAD drawings and libraries, images as vision input, and PDF text, page images or full PDF attachments. Use nextOffset to read more text.', {
    path: str('Exact project-relative file path from the project listing or search, using forward slashes.', 4096),
    offset: int(0, 100000000),
    page: int(1, 100000),
    image: { type: 'boolean', description: 'Include a page image for a PDF.' },
    attach: { type: 'boolean', description: 'For a PDF, send it to the model like an uploaded attachment. Use page and image instead to inspect one specific page.' },
    pages: str('Optional page numbers or ranges when attaching a PDF with Ollama or a compatible provider, for example 1-4,12.', 200),
  }, ['path']),
];
export const toolSpecs: ToolSpec[] = [
  spec('drawing_context', 'Look up missing target, sheet, revision or pin information. Reuse the active editor reference and edit receipts when they already answer the question. Use reference for one component’s pin locations, or parts=true only for an inventory.', {
    sheet, parts: { type: 'boolean' }, reference: str('Exact part reference or ID-based alias from read_drawing.', 100),
  }),
  spec('place_from_library', 'Place one or more searched or generated components in one undoable edit. Pass componentIds directly from search, create_ic_symbol or store_component. Use the current sheet and omit baseRevision if it is unknown. Returns applied, revision, references and pin hotspots for wiring.', {
    baseRevision, components: array(obj(placement, ['componentId']), 64, 1),
  }, ['components']),
  spec('build_circuit', 'Place, auto-wire, and run Maximum auto-layout in one undoable edit. Use componentIds from library search, create_ic_symbol, or store_component. Assign each component an explicit reference and a compass position relative to the group. List each net as reference/pin terminals. Supply power for a named supply or SPICE ground (0). The tool spaces symbols using their actual size and preserves existing parts.', {
    baseRevision, sheet,
    components: array(obj({
      componentId: placement.componentId, name: placement.name, value: placement.value, reference: placement.reference,
      rotate: placement.rotate, customSpice: placement.customSpice,
      position: choice(...placementZones),
    }, ['componentId', 'reference', 'position']), 64, 1),
    nets: array(obj({
      pins: array(obj({ reference: placement.reference, pin: str('Physical pin number.', 32) }, ['reference', 'pin']), 64, 1),
      power: str('Name of the native power marker, e.g. 0 or VCC.', 64),
    }, ['pins']), 64),
  }, ['components', 'nets']),
  spec('wire_connections', 'Auto-route a batch of connections on a schematic sheet. The native router leaves pins outward and avoids symbol bodies. Prefer references and physical pin numbers over coordinates or XML wires. Use power:"0" instead of to for a native SPICE ground marker. Returns one undoable edit and the new revision.', {
    baseRevision, sheet, connections: array(obj({
      from: endpoint, to: endpoint, power: str('Supply net name for a native POWER marker.', 64),
    }, ['from']), 64, 1),
  }, ['connections']),
  spec('set_component_values', 'Change the Value fields on existing schematic parts in one undoable batch. Prefer this tool for resistor, capacitor and other component values. Identify parts by exact reference or ID-based alias, with sheet when needed. Set name only to change the displayed Name as well. Reuse the latest revision or omit baseRevision for known targets. A receipt with applied:false means the requested values were already set.', {
    baseRevision, parts: array(obj({
      reference: endpoint.properties.reference, sheet, value: placement.value, name: placement.name,
    }, ['reference', 'value']), 64, 1),
  }, ['parts']),
  spec('place_spice_control', 'Place a built-in, editable voltage/current source or probe. Prefer this tool for simulation sources and probes. Uses XML coordinates and returns the assigned reference and pins.', {
    baseRevision, sheet, x: placement.x, y: placement.y, rotate: placement.rotate, reference: placement.reference,
    control: choice('voltage', 'current', 'voltage-probe', 'current-probe', 'differential-probe'),
    source: obj({
      waveform: choice('dc', 'sine', 'pulse', 'triangle', 'pwl', 'exponential', 'fm'),
      ...Object.fromEntries(['dc', 'acMagnitude', 'acPhase', 'offset', 'amplitude', 'frequency', 'phase', 'delay',
        'damping', 'low', 'high', 'rise', 'fall', 'width', 'period', 'riseDelay', 'fallDelay', 'riseTau', 'fallTau',
        'modulationFrequency', 'modulationIndex'].map((key) => [key, str('Quantity, e.g. 5V or 1ms.', 64)])),
      points: str('PWL time/value pairs in increasing time order.', 16000),
    }),
  }, ['control', 'x', 'y']),
  spec('configure_simulation', 'Create or update a Simulation sheet in the current design. Omit sheet to use the first Simulation sheet or create one. Supply analysis parameters and optional saved signal names.', {
    baseRevision, sheet, analysis, signals: array(str('SPICE vector such as v(out) or i(v1).', 128), 24),
  }),
  spec('run_simulation', 'Run the current schematic in ngspice and return measured vector summaries and solver diagnostics. Supports analogue SPICE and desktop XSPICE. Use a Simulation sheet or supply temporary analysis overrides and named signals.', {
    sheet, analysis, signals: array(str('SPICE vector such as v(out) or i(v1).', 128), 24),
  }),
  spec('search_spice_models', 'Search all locally bundled SPICE catalogs by part number, alias or family when the user requests SPICE support. Works in drawing and library mode. Search exact parts, known drop-in replacements and generic models. Returns descriptions, exact IDs, sources and terminal order.', {
    query: str('Part number, alias or device family', 200), ...placedSymbol,
    selected: { type: 'boolean', description: 'Restrict the search to the selected placed symbol.' },
    componentId: str('Restrict the search to a retained component from symbol search or creation.', 128),
    limit: int(1, 20),
  }),
  spec('inspect_spice_model', 'Read a bundled SPICE model’s exact definition, dependencies and source. Use the exact model ID, pack ID and revision from search_spice_models.', {
    ...spiceCatalogId,
  }, ['modelId', 'packId', 'revision']),
  spec('inspect_spice_target', 'Inspect a placed symbol or retained componentId and optionally preview its mapping to a catalog model. Returns physical pins, current template or attachment, revision, and any preverified or suggested mapping.', {
    ...placedSymbol, ...spiceCatalogId, componentId: str('Retained component instead of a placed reference or selection.', 128),
  }),
  spec('attach_spice_model', 'Attach or replace a bundled SPICE model in one undoable edit. Bundled symbols use verified mappings. For other symbols, supply the verified pin numbers in model-terminal order.', {
    ...placedSymbol, ...spiceCatalogId, baseRevision,
    pins: array(str('Placed symbol pin number in model terminal order', 32), 64, 1),
    parameters: array(obj({ name: str('Exact model parameter name', 30), value: str('SPICE quantity', 64) }, ['name', 'value']), 32),
    replaceExisting: { type: 'boolean', description: 'Legacy option. The requested model replaces the existing definition.' },
  }, ['reference', 'sheet', 'modelId', 'packId', 'revision', 'baseRevision']),
  spec(
    'update_part_attributes',
    'Write verified purchasing details or PCB netlist footprints directly to one or more placed parts in the open schematic. Use this when asked to update parts with web-researched supplier or BOM information. Identify each part by exact reference and one-based sheet from read_metadata. Supply only fields to change and use an empty string to clear a field. Applies the batch as one undoable edit and returns the new revision.',
    {
      baseRevision,
      parts: array(obj({
        reference: str('Exact placed component reference, such as R12 or U3.', 64),
        sheet,
        vendor: str('Supplier name for the BOM Vendor field.', 1024),
        sku: str('Supplier catalogue SKU for this exact part.', 1024),
        unitPrice: str('Verified unit price as a decimal with a point, in the currency used by this BOM.', 1024),
        productUrl: str('Direct supplier product page URL for the BOM Web Link field.', 1024),
        package: str('Exact PCB library footprint identifier for the Package field used in netlist exports.', 1024),
      }, ['reference', 'sheet']), 64, 1),
    },
    ['baseRevision', 'parts'],
  ),
  spec(
    'set_symbol_information',
    'Add or update attributes on the currently open library symbol. Omit reference and sheet for library changes. Prefer update_part_attributes for purchasing or PCB netlist fields on placed parts. This tool also accepts a placed reference and sheet or one selected symbol. Undoable.',
    { baseRevision, ...placedSymbol, information: symbolInformation },
    ['baseRevision', 'information'],
  ),
  spec(
    'search_bundled_symbols',
    'Search bundled libraries before online search or custom artwork. Pass several queries together to scan the catalog once. Returns reusable componentIds for direct batch placement with original SPICE attributes.',
    {
      query: str(
        'Part name, family or generic kind; all words must match',
        200,
      ),
      queries: array(str('One part name, family or generic kind per entry.', 200), 8, 1),
      libraryId: str(
        'Exact ID from the runtime bundled library catalog; omit to search all',
        128,
      ),
      page: int(1, 100),
      pageSize: int(1, 10),
    },
  ),
  spec(
    'search_symbols',
    'Search the public TinyCAD library by exact part, family, generic kind, #label or @owner. Use search_bundled_symbols first, then search here if no suitable bundled part exists. Returns actual symbolId/nameId pairs and a componentId ready for direct placement; no XML needs copying.',
    {
      query: str('Search terms', 200),
      page: int(1, 100),
      pageSize: int(1, 10),
    },
    ['query'],
  ),
  spec(
    'get_symbol',
    'Inspect the pin mapping or package of a library candidate. Returns a reusable componentId, metadata and validation. Request format for a preview or includeDefinition=true to edit the artwork. Place a suitable search result directly when inspection is unnecessary.',
    {
      componentId: str(
        'Handle returned by bundled/online search or a creation tool',
        128,
      ),
      includeDefinition: { type: 'boolean' },
      symbolId: int(1, 2147483647),
      nameId: int(1, 2147483647),
      ...preview,
    },
    [],
  ),
  spec(
    'create_ic_symbol',
    'Create, validate and retain a compact IC using verified package pins. On success, use the returned componentId immediately with place_from_library or add_library_components. Request includeDefinition only to modify artwork or format only for a preview.',
    {
      includeDefinition: { type: 'boolean' },
      reference: str('Reference prefix, e.g. U?', 32),
      name: str('Displayed component name', 128),
      pins: array(
        obj(
          {
            name: str('Verified pin function', 128),
            number: str('Physical pin number', 32),
            side: choice('north', 'south', 'east', 'west'),
            order: int(1, 256),
            electricalType: int(0, 11),
          },
          ['name', 'number', 'side', 'order'],
        ),
        256,
        1,
      ),
      ...preview,
    },
    ['name', 'pins'],
  ),
  spec(
    'validate_component',
    'Validate standalone TinyCAD symbol XML: schema/resources, duplicate physical pins, visible names, grid and geometry. Returns actionable errors; no document mutation.',
    { definition },
    ['definition'],
  ),
  spec(
    'render_component',
    'Validate and render standalone symbol XML as SVG and/or PNG. PNG images are delivered to your vision input and displayed to the user.',
    { definition, ...preview },
    ['definition'],
  ),
  spec(
    'validate_drawing',
    'Validate complete drawing XML and run native electrical DRC plus layout analysis. Omit definition to check the current circuit. Item IDs refer to this exact XML.',
    { definition },
  ),
  spec(
    'render_drawing',
    'Render a drawing sheet as SVG/PNG. Omit definition to see the current editor diagram. Page or content view; returns actual PNG vision input. No document mutation.',
    { definition, sheet, view: choice('page', 'content'), ...preview },
  ),
  spec(
    'auto_tidy_drawing',
    'For external XML only: run native layout and return updated XML without applying it. Prefer auto_layout on the current drawing to avoid copying XML.',
    {
      definition,
      sheet,
      disturbance: choice('low', 'medium', 'high'),
      phases: array(
        choice(
          'symbol-text',
          'net-labels',
          'routing',
          'placement',
          'compaction',
          'junctions',
        ),
        6,
      ),
      selectedIds: array(int(1, 2147483647)),
      lockedIds: array(int(1, 2147483647)),
      maxPasses: int(1, 8),
      maxEvaluations: int(1, 10000),
      seed: int(0, 1000000),
    },
  ),
  spec(
    'store_component',
    'Validate and retain standalone XML artwork that you authored or changed. Generated and library componentIds are already retained. Place or add the returned componentId next.',
    {
      name: str('Component name', 128),
      definition,
      reference: str('Reference prefix, e.g. D?', 32),
      description: str('', 1024),
    },
    ['name', 'definition'],
  ),
  spec(
    'place_component',
    'Place one retained library or generated component in the current schematic and return its reference, revision and pins. Omit baseRevision if unknown. Omit x/y to use an unused position. Use place_from_library to place a batch.',
    {
      componentId: str(
        'Exact componentId returned by search/get/create/store',
        128,
      ),
      baseRevision,
      sheet,
      name: placement.name,
      value: placement.value,
      reference: str(
        'Assigned reference, e.g. R1 (optional; otherwise allocated)',
        32,
      ),
      x: int(-10000, 10000),
      y: int(-10000, 10000),
      rotate: int(0, 7),
      customSpice,
      attributes: array(
        obj({ name: str('', 128), value: str('', 1024) }, ['name', 'value']),
        64,
      ),
    },
    ['componentId'],
  ),
  spec(
    'auto_layout',
    'With no arguments, tidy the components placed during this chat and their attached routes in Maximum mode, then clear the pending placement list. Use scope:"sheet" for a whole schematic or selectedIds for explicit items. Returns connectivity checks and the new revision.',
    {
      baseRevision,
      sheet,
      scope: choice('placed', 'sheet'),
      disturbance: choice('low', 'medium', 'high'),
      phases: array(
        choice(
          'symbol-text',
          'net-labels',
          'routing',
          'placement',
          'compaction',
          'junctions',
        ),
        6,
      ),
      selectedIds: array(int(1, 2147483647)),
      lockedIds: array(int(1, 2147483647)),
      maxPasses: int(1, 8),
      maxEvaluations: int(1, 10000),
      seed: int(0, 1000000),
    },
    [],
  ),
  spec(
    'read_library',
    'Read the current library name, component IDs, names, metadata and revision without copying artwork. Includes the currently edited symbol and unsaved edits.',
    {},
  ),
  spec(
    'add_library_components',
    'Add one or many generated/fetched componentIds to the current library. Validates the entire batch before one undoable commit, preserves unsaved artwork, opens the last new component and keeps file identity. Use repeatedly for large libraries; no download.',
    {
      baseRevision,
      components: array(
        obj(
          {
            componentId: str('', 128),
            name: str('', 128),
            reference: str('', 32),
            description: str('', 1024),
            spiceModel,
            customSpice,
            information: symbolInformation,
          },
          ['componentId'],
        ),
        64,
        1,
      ),
    },
    ['baseRevision', 'components'],
  ),
  spec(
    'read_drawing',
    'Inspect a schematic as compact tables of components, positions and net connections. Narrow compact results by sheet, area, exact reference (also returns pins), or net name/ID. Use nextOffset only when needed. Format:"xml" returns the full document for exact XML patching. A library symbol returns XML.',
    {
      format: choice('summary', 'xml'),
      sheet: int(1, 10000),
      area: obj(Object.fromEntries(['left', 'top', 'right', 'bottom'].map((key) =>
        [key, { type: 'number', minimum: -1_000_000, maximum: 1_000_000 }])), ['left', 'top', 'right', 'bottom']),
      reference: str('Exact part reference or ID-based alias on the chosen sheet.', 100),
      net: str('Exact case-sensitive net name or numeric net ID from a previous summary. Names take precedence.', 100),
      limit: { ...int(1, 128), description: 'Rows per table, defaults to 64.' },
      partOffset: { ...int(0, 1_000_000), description: 'Next offset from the components table.' },
      connectionOffset: { ...int(0, 1_000_000), description: 'Next offset from the connectivity table.' },
      pinOffset: { ...int(0, 1_000_000), description: 'Next offset from the focused pins table.' },
    },
  ),
  spec(
    'read_netlist',
    'Generate circuit connectivity with sheets, references or ID-based aliases, physical pins, labels and electrical types. Omit definition to read the live editor and get its item IDs.',
    { definition },
  ),
  spec(
    'read_metadata',
    'Read detailed sheet metadata and item IDs for inspection or ID-based editing. Use drawing_context for just the revision, sheet, part references or pins.',
    {},
  ),
  spec(
    'insert_symbol',
    'Place a created or fetched standalone single-unit symbol into the current circuit. Pass create_ic_symbol/get_symbol definition as componentDefinition. Automatically embeds artwork and remaps resource IDs, keeps existing content, assigns the unique reference, and returns actual transformed pin hotspots in XML units for wiring. Atomic and undoable.',
    {
      baseRevision,
      sheet,
      componentDefinition: definition,
      componentId: str(
        'Prefer this retained component handle instead of copying XML',
        128,
      ),
      name: str('Component name', 128),
      reference: str('Unique assigned reference, e.g. U1', 32),
      x: int(-10000, 10000),
      y: int(-10000, 10000),
      rotate: int(0, 7),
      description: str('', 1024),
      attributes: array(
        obj({ name: str('', 128), value: str('', 1024) }, ['name', 'value']),
        64,
      ),
    },
    ['baseRevision', 'sheet', 'reference', 'x', 'y'],
  ),
  spec(
    'set_drawing',
    'Atomically create/replace the current drawing or current symbol artwork with complete native XML, preserving file identity and undo. Requires the read revision; rejects stale changes and structurally invalid XML. Circuit DRC errors are reported without being hidden.',
    { definition, baseRevision },
    ['definition', 'baseRevision'],
  ),
  spec(
    'edit_drawing',
    'Atomically patch current XML for edits without a direct editor tool. For component values use set_component_values and for wires use wire_connections. Each find must occur exactly once in the current document; all edits validate before committing. Undo restores the previous document.',
    {
      baseRevision,
      edits: array(
        obj({ find: str(), replace: str() }, ['find', 'replace']),
        128,
        1,
      ),
    },
    ['baseRevision', 'edits'],
  ),
  spec(
    'add_to_drawing',
    'Add native XML objects/resources to an existing sheet. Supply required SYMBOLDEF/FONT/STYLE/FILL resources with collision-free IDs, correct physical pins, wires to hotspots, and native POWER for rails. Preserves all existing circuit content, supports undo.',
    {
      baseRevision,
      sheet,
      fragment: str(
        'XML fragment containing complete native objects/resources',
      ),
    },
    ['baseRevision', 'sheet', 'fragment'],
  ),
  spec(
    'read_skill_reference',
    'Look up a specific built-in reference when a missing detail blocks the next action. Read file-format only when authoring or patching raw XML. Direct placement and wiring tools do not require XML or a reference read.',
    {
      path: choice(
        'SKILL.md',
        'references/file-format.md',
        'references/hidden-pins.md',
        'references/mcp.md',
        'references/editor-common.md',
        'references/editor-drawing.md',
        'references/editor-library.md',
        'references/spice-models.md',
        'references/simulation.md',
        'references/symbol-information.md',
        'assets/symbol.xml',
        'assets/drawing.dsn',
        'assets/ic-555.json',
        'assets/ic-555-visible.xml',
        'assets/ic-555-hidden-power.xml',
        'assets/diode-hidden-labels.xml',
        'assets/diode-hidden-pins.xml',
      ),
    },
    ['path'],
  ),
  spec(
    'export_file',
    'Create a downloadable native drawing, component XML or SQLite .TCLib when explicitly requested or when the user asks to create a symbol and there is no open editing target. Does not overwrite any file.',
    {
      kind: choice('drawing', 'component', 'library'),
      filename: str('Download filename', 128),
      definition,
      componentId: str('Retained component ID for component or library export', 128),
      name: str('Library component name', 128),
      reference: str('Reference prefix, e.g. U?', 32),
      description: str('Function and verified package', 1024),
      attributes: array(
        obj({ name: str('', 128), value: str('', 1024) }, ['name', 'value']),
        64,
      ),
    },
    ['kind', 'filename'],
  ),
];

export function checkArguments(
  value: unknown,
  schema: any,
  path = 'arguments',
): void {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`${path} must be an object.`);
    for (const key of schema.required || [])
      if (!(key in value)) throw new Error(`${path}.${key} is required.`);
    for (const [key, val] of Object.entries(value)) {
      if (!Object.prototype.hasOwnProperty.call(schema.properties, key))
        throw new Error(`Unknown ${path}.${key}.`);
      checkArguments(val, schema.properties[key], `${path}.${key}`);
    }
  } else if (schema.type === 'array') {
    if (
      !Array.isArray(value) ||
      value.length < (schema.minItems ?? 0) ||
      value.length > schema.maxItems
    )
      throw new Error(`${path} has invalid array size.`);
    value.forEach((v, i) => checkArguments(v, schema.items, `${path}[${i}]`));
  } else if (schema.type === 'integer') {
    if (
      !Number.isInteger(value) ||
      (value as number) < schema.minimum ||
      (value as number) > schema.maximum
    )
      throw new Error(
        `${path} must be an integer ${schema.minimum}–${schema.maximum}.`,
      );
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(`${path} must be a boolean.`);
  } else if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < schema.minimum || value > schema.maximum)
      throw new Error(`${path} must be a number from ${schema.minimum} to ${schema.maximum}.`);
  } else if (schema.type === 'string') {
    if (
      typeof value !== 'string' ||
      value.length > (schema.maxLength ?? Infinity) ||
      (schema.enum && !schema.enum.includes(value))
    )
      throw new Error(`${path} has an invalid string value.`);
  }
}
