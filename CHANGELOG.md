# Changelog

## v4.2.0 — 2026-12-15

TinyCAD now lets you work on a whole project from one window. Open linked schematics in tabs, check connections across drawings, compare revisions in Git and calculate the cost of parts in the bill of materials.

### Added

- Use **Open Project** on desktop to work with drawings, libraries and supporting files in a folder. Switch between Files, Git and Libraries in the sidebar, drop files into the explorer and save open files with **Save All**.
- Browse linked schematics in **Hierarchy**. Preview a child drawing, drag it onto a sheet and follow each instance by reference. Run design rule checks across drawings, including unsaved changes in open sheets.
- Review the Git branch graph, create and merge branches, and resolve conflicts. Compare schematics and simulation results side by side in the history tab or restore an earlier version of a file.
- Choose bill of materials (BOM) columns and record each part's vendor, SKU, unit price and product link. The BOM and CSV export group parts by purchasing details and show line totals and a grand total.
- Use **Add BOM Information** and **Add PCB Information** in the library symbol editor to add missing fields without overwriting existing values. PCB netlists use the `Package` field for footprints.
- Number components in reading order across each sheet or use **Reference painter** to choose the sequence yourself.
- Try the data bus, stereo amplifier and Nibbles processor examples under **Electronics**. Create and edit VHDL files in a project with syntax highlighting.
- Resume a saved conversation with **Continue chat** in the AI assistant. Use the up and down arrow keys to recall earlier prompts or return to your draft.
- Review the shared project brief and local notes in **Project memory**. The brief travels with `.tcproject`. Exclude the local `.tc/` folder when sharing an archive to keep conversation history private.
- Ask the assistant to search project files, inspect PDFs and images, run simulations or update purchasing details and footprints on placed components and library symbols.
- Open projects from Google Drive, OneDrive or Dropbox in the browser. The welcome page and recent menus list projects separately from standalone drawings. [Cloud storage setup](docs/cloud-storage.md)
- Deploy TinyCAD Workspace with Docker Compose or the Coder templates for Docker and Kubernetes. Work in a browser with server-side storage, Git, the AI assistant and native SPICE and XSPICE simulation. [Self-hosting guide](docs/self-hosted-container.md)

### Changed

- At **High** strength, **Auto-layout** can try a fresh arrangement based on circuit connections and keep it if it improves readability.
- **Save As** lets you choose export destinations for bills of materials and netlists. Desktop projects remember the locations for each schematic. VHDL generation now requires an open project and writes to its configured output folder (default `output`).
- Project settings use plain JSON in `.tcproject`. Projects remember custom library selections and use relative links for drawings inside the project folder.
- Source Control warns about unsaved edits before staging or committing. When nothing is staged, you can stage all changes and commit them in one step.
- Edit text files with syntax highlighting, switch between source and preview for Markdown and CSV files, and zoom in on images in project tabs.
- In browsers without direct file access, drop a drawing or library into the **Local File** dialog. **Save** downloads the edited file.
- The AI assistant can split designs across named sheets, check cross-sheet connections and refine generated IC symbols before placing them.

### Fixed

- Refresh linked symbols when opening or revisiting a parent schematic. The Hierarchy panel and design rule checks flag missing files and symbol sheets. The hierarchy tree stops at cycles, and netlist export reports broken links.
- Recover project saves when netlist generation stalls. New schematic names account for both saved files and unsaved tabs.
- Keep Dropbox file operations and disconnects tied to the selected workspace.
- Preserve current probe connections when resolving simulation net names.
- Handle duplicate and unassigned component references during automatic layout.
- Preserve symbol label fonts and the reserved pin font when saving drawings.
- **Select All**, cut and copy now act on the drawing or text that has focus. Paste replaces selected drawing text once, even when the clipboard contains formatted text. Right-click to edit assistant prompts or copy text from replies.

## v4.1.3 — 2026-12-01

This release adds a welcome page with localised help, more control over symbol labels, and easier editing of wire styles.

### Added

- Set the font and size of visible symbol attributes in the **Text Size** tab. Set drawing-wide defaults for Ref, Name and custom attributes, and override either setting for individual symbols or a multi-selection. Font changes preserve label positions and values. [#34](https://github.com/matt123p/TinyCADv4/issues/34)
- Select a wire to edit its connected net's type in the **Wire Properties** panel or open the **Netlist Types** editor to customise wire appearance.
- The new welcome page shows the TinyCAD version and gives you quick access to new drawings, existing files and recent drawings. Use **Show welcome page on startup** to save your startup preference.
- Open the first drawing, simulation and AI Assistant guides from the welcome page in your selected language. Ask for help on Discord or report an issue on GitHub from the welcome page or Help menu.

### Changed

- Choose drawing and netlist colours with the updated colour picker, which supports preset swatches, hex and RGB entry, and hue, saturation and brightness controls.
- The Small office network, Home solar and battery plan, and Two-person podcast studio examples use editable **Netlist Types** to distinguish cable groups by colour and line width. Their previews and explanations show the new styling.
- Browse bundled examples on the welcome page under **Electronics**, **Schematics**, **SPICE tutorial**, and **XSPICE and digital tutorial**.
- The language pickers on the welcome page and toolbar display flags. TinyCAD starts with the first supported language from your operating system or browser preferences, falls back to English, and remembers your selection.
- The About dialog uses **TinyCAD** as its title.

### Fixed

- Wrap bold and italic drawing notes within their text boxes when viewing or editing a drawing. Plain notes preserve their line breaks and spacing.

## v4.1.2 — 2026-11-24

This release improves desktop printing and the display of names on standard library symbols. It also expands the bundled SPICE model catalog and adds support for importing KiCad simulation models.

### Added

- Browse bundled SPICE models offline in the symbol editor and on placed components. The picker shows descriptions, source links and optional model text.
- When asked for SPICE support, the desktop AI assistant can search the bundled catalog offline for exact parts, drop-in candidates and generic models. It can inspect model text and pin mappings, attach a model to a placed component, and set a bundled or Custom definition on a new library symbol. Ordinary symbol and schematic requests preserve existing defaults and skip SPICE setup.
- Import supported SPICE definitions from KiCad symbol libraries, including embedded models and external model files supplied with the import. TinyCAD preserves pin mappings and parameter overrides in editable Custom definitions.
- View and enter page dimensions in millimetres (mm) or inches (in) in Page Size.
- Set and save the printer, paper size, orientation, copies, colour, and duplex options alongside the drawing in desktop Print Preview. Print uses the displayed settings and sends the job directly to the selected printer or system default.
- Open a PDF of the selected sheets for printing with Advanced Print.

### Changed

- All 29 SPICE essentials components start with a compatible bundled model and preset pin mapping. The catalog includes 20 TinyCAD Basic models, and the LM358 and LM324 default to OpenJellyBean package models.
- Library symbols link to shared model definitions. Stock parts in the SPICE and XSPICE tutorials use those links and retain their original simulation results.

### Fixed

- Restore direct printing to the selected printer on Windows.
- Fix Print on Linux when launching TinyCAD from development tools on GNOME Wayland, including the VS Code Snap.
- On Linux, Advanced Print opens the selected sheets as a PDF in TinyCAD and displays the system print dialog. Canceling keeps the PDF open.
- Update printing and SVG export to use React 18 rendering.
- Show the editable Name field by default on newly placed standard library symbols and remove duplicate name captions from their artwork.
- Demonstrate Markdown formatting in the notes on bundled equipment and network drawings.


## v4.1.1 — 2026-11-20

### Fixed

- Bundle the Electron runtime libraries required to launch the Linux Snap and use XWayland on Wayland desktops.

## v4.1.0 — 2026-11-18

### Added

- Desktop AI chat with Markdown, attachments, online search and tools to inspect and edit circuits, drawings and libraries with Undo/Redo. Supports provider API keys, local Ollama and eligible ChatGPT sign-in, with secure credential storage.
- PDF/image references and an IC generator for creating editable circuits and library symbols.
- Image import from files, paste and drag-and-drop, with clipping, fixed aspect ratio and proportion reset saved in TinyCAD XML.
- Local ngspice simulation, desktop XSPICE, configurable sources, probes and virtual bench instruments.
- Circuit Explorer with tuning, sweeps, measurements, requirements, tolerance studies and power/stress reports.
- Compressed .dzn drawings with simulation setups, models, retained results, run history and CSV/PNG exports.
- SPICE/XSPICE courses, runnable examples and expanded standard component libraries.
- Automatic circuit layout and wire tidy-up that preserve connections and fixed anchors.
- About TinyCAD shows the full TinyCAD license and required third-party notices in one picker.

### Fixed

- Apply page background colour with or without rulers, including the touch loupe (#33).
- Fix hidden-pin selection crashes and unnecessary wire detours around transistor pins.

### Maintenance

- Expand translated manuals, tutorials, library generation and regression coverage.

## v4.0.11

### Added

- SVG Markdown text boxes: headings, emphasis, strikethrough, lists, tasks, quotations, rules and code blocks. Tables, links, images and HTML remain literal text.
- Live Markdown source formatting while editing: headings, bold, italic and strikethrough retain their editable markers. Formatting follows the chosen base font and size, with matching caret placement, selection and wrapping.
- One vector renderer for Markdown on the drawing, in SVG exports, browser printing and PDF exports, without rasterizing text boxes.
- Toolbar selector for 90°, 45°, and free wire modes. Selecting a mode activates Wire and preserves the active preview and TinyCAD's 45° constraints.

### Fixed

- Render Markdown task checkboxes without duplicate literal markers, including checked and unchecked boxes without labels.
- Display file-handle library names correctly when no library title is available.
- Stop Google sign-in initialization cleanly when the Google API is unavailable.
- Show the loupe button only after touch input on the drawing canvas, keeping it hidden on touchscreen PCs until touch is used.

### Maintenance

- Generate Microsoft Store “What's new” automatically from the changelog entry matching the application version, preserving other listing languages and submission metadata.
- Fix TypeScript errors, add browser API declarations and provide `npm run typecheck`.

## v4.0.10 — 2026-11-06

This is a small bugfix release that keeps the editor toolbar visible when editing symbols and schematics.

### Fixed

- Keep the editor toolbar visible when library or schematic panels need more vertical space (#31).

## v4.0.9 — 2026-11-04

### Added

- Touch support for schematic editing, including a touch loupe.
- Resizable library panel and sorting of symbol search results.
- Temporary hiding and restoring of selected objects.
- Polish translation and translations for the Replace Symbol dialog.

### Fixed

- Touch loupe usability with a stable larger lens, labeled touch controls, editor hover updates, and reliable gesture and drag handling.
- Grid visibility and snap-to-grid toggles, including keyboard movement when snapping is disabled.
- Bitmap rendering in placed library symbols.
- Escape cancellation of editing actions, including when toolbar controls have focus.
- Application quit remaining pending after cancelling the unsaved-changes dialog.
- Browser zoom compounding canvas pinch zoom.
- Desktop application and macOS About dialog behavior.

### Maintenance

- Removed the Linux ARMv7 package target because Electron 44 provides Linux binaries only for x64 and ARM64.
- Updated dependencies to address npm audit vulnerabilities.
