# Changelog

## v4.2.0 — Unreleased

### Added

- Deploy TinyCAD Workspace with Docker Compose or the Coder templates for Docker and Kubernetes. Use project Git history, schematic comparisons and native SPICE and XSPICE in the browser. [Deployment guide](docs/self-hosted-container.md)

- Number symbols in reading order across each sheet or use **Reference painter** to choose the sequence yourself.
- Open the **Electronics** examples to follow a bus across a schematic or simulate the Nibbles processor. Generate VHDL from a project drawing into the configured output folder (default `output`).
- Review files within Git history, compare drawing and simulation changes side by side, and restore previous versions.
- Review **Project memory** in the assistant. The project brief travels with `.tcproject`. Exclude the local `.tc/` folder from archives to keep private conversation history out of shared copies.

- Add vendor, SKU, unit price, and product link to symbols. The BOM view and CSV group parts by their purchasing details, ignore price prefixes, and show quantity-based line totals and a grand total.
- Use **Add BOM Information** and **Add PCB Information** in the library symbol editor to add missing fields without clearing existing values. PCB netlists use the `Package` field for the footprint.
- Ask the AI assistant to edit purchasing details or assign a PCB footprint on placed components and reusable library symbols.
- In project mode, ask the AI assistant to browse folders, find files by name, or search saved text for matching lines. The assistant can open project PDFs and images directly as model input.
- Open **Chat history** in the AI assistant to read recent conversations. Press **Up Arrow** in the message box to recall and edit previous prompts, or **Down Arrow** to return to your draft. Text history is stored locally for each project and the standalone editor.
- Run TinyCAD in a browser with a self-hosted workspace. Open, create, and delete top-level workspace folders from **Open Project**, and add local files by dropping them into the project explorer. Download saved drawings from the project file tree. The server keeps files and preferences in the workspace and rejects saves based on stale versions. [Self-hosting guide](docs/self-hosted-container.md)
- Use **Open Project** to open Google Drive projects in the browser editor, with project tabs, linked schematics, custom libraries, and **Save All**. The welcome page and recent menus list projects separately from standalone drawings.
- In browsers without direct file access, open a local drawing or library by dropping it into the **Local File** dialog. **Save** downloads the edited file, and the local editor hides **Save As** in this mode.
- Use **Save As** to choose where to save bills of materials and netlists on desktop and Google Drive. Desktop projects store each schematic's export destinations in the `.tcproject` file. For local browser drawings, these exports download directly. Create VHDL files inside the open project and open `.vhd` and `.vhdl` files in the syntax-highlighted project editor.
- View the Git branch graph, create or switch branches, and merge from the branch dialog. Fetch, Pull, Push and Sync are grouped in a menu next to the branch name.
- Browse linked drawings in the Project mode **Hierarchy** panel. Repeated child instances appear with their references, open drawings contribute unsaved changes, and searchable child designs can be previewed and dragged onto a sheet. The project file caches the bounded scan, which honours `.gitignore`.
- Store custom library selections in the project file on the first edit. Add libraries from the project explorer or use the library picker, which opens at the project root.

### Changed

- The AI assistant now plans named schematic sheets for designs that benefit from separating functional blocks, verifies cross-sheet connections, and refines generated IC symbols before placing or saving them.
- Choose Local File, Google Drive, OneDrive, or Dropbox from **File → Open**. **Open Project** offers all three cloud locations. Google Drive, OneDrive, and Dropbox connect on first use through the TinyCAD.net OAuth service. The self-hosted Workspace build remains separate. [Cloud storage setup](docs/cloud-storage.md)
- Share the renderer build script across the web, Workspace, and Electron targets and keep Electron packaging settings in `electron-builder.json`. Use `start:web` and `build:web` for the merged browser editor. The npm script list groups each target’s start and build commands at the top. Use `start:workspace` and `workspace` for live development with files in `.workspace/`. Use `run:workspace` to serve the production build.
- Save symbol attribute fonts through DSN font tables and preserve the reserved pin font on sheets that use it.
- Switch between Files, Git and Libraries in the shared desktop project sidebar. File tabs start alongside the sidebar, with **Save All** at the far right and the close button inside the selected tab.
- Use a consistent toolbar across editors, including the BOM viewer. Edit syntax-highlighted files directly, switch Markdown and CSV views using bottom tabs, and zoom centred images from a bottom control.
- Source Control warns about unsaved edits before staging or committing. When nothing is staged, you can choose to stage all changes and commit them together.
- The project file menu calls the trash action **Delete**. The context menu closes before the confirmation opens.
- Project hierarchy links use relative paths within the project folder.
- Use the same colour picker for application colours.

### Fixed

- Open the project folder's context menu from the blank space below the file tree.
- Use the next available name for a new schematic, accounting for project files and unsaved tabs.
- Refresh child symbols when opening or revisiting a parent schematic. Missing files and symbol sheets show a placeholder and details in the Hierarchy panel and DRC. The hierarchy tree stops at cycles, and netlist export reports broken links.
- Keep examples and tutorials available in local Electron runs while build output is regenerated.
- Use Ctrl+A, Cmd+A or **Edit → Select All** to select objects on the active drawing sheet. Text fields keep their usual Select All behaviour.
- Copy and cut drawing objects when the canvas has focus. You can copy text from dialogs and other interface elements while drawing objects remain selected.
- Right-click the AI assistant's message field to cut, copy or paste, or right-click selected text in a reply to copy it.
- Cut, copy and paste selected drawing text from the keyboard or right-click menu. Pasting replaces the selection once, even when the clipboard also contains formatted text.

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
