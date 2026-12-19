const menus = {
  Board: [
    'Close board',
    'PCB Size & Shape…', 'Add dimension…',
    'Set measurement datum…', 'Pick overlapping objects', 'Update PCB from Schematic…',
    'Edit PCB references…', 'Update Schematic from PCB…', 'Board connections…',
    'Import schematic or netlist…', 'View board tools',
  ],
  Copper: [
    'Net rules…', 'Inspect board rules…', 'Run design checks…', 'Add placement area',
    'Add routing region', 'Add copper zone', 'Add wire jumper',
  ],
  Fabrication: [
    'Fabrication settings…', 'Manufacturing preview…', 'Inspect in 3D…', 'Manufacturing revisions…',
    'Review KiCad board…', 'Export KiCad board…',
  ],
};

const drawCommands = {
  'Add cutout…': ['Cutout', 'Add cutout…'],
  'Hole or slot…': ['Hole or slot', 'Hole or slot…'],
  'Draw cutout: Rectangle': ['Cutout', 'Rectangle'],
  'Draw cutout: Polygon': ['Cutout', 'Polygon'],
  'Draw cutout: Circle / ellipse': ['Cutout', 'Circle / ellipse'],
  'Draw round hole': ['Hole or slot', 'Round hole'],
  'Draw slot': ['Hole or slot', 'Slot'],
};

export async function pcbMoreCommand(workspace, label) {
  await workspace.getByRole('button', { name: 'More PCB commands', exact: true }).click();
  return workspace.page().getByRole('menuitem', { name: label, exact: true });
}

export async function drawPcbShape(workspace, label, shape) {
  await workspace.getByRole('button', { name: 'Draw', exact: true }).click();
  if (shape) await workspace.page().getByRole('menuitem', { name: label, exact: true }).click();
  await workspace.page().getByRole('menuitem', { name: shape ?? label, exact: true }).click();
}

export async function closeStandaloneBoard(workspace) {
  const file = workspace.getByRole('button', { name: 'File', exact: true });
  if (await file.isVisible()) {
    await file.click();
    await workspace.page().getByRole('menuitem', { name: 'Close board', exact: true }).click();
  } else await clickPcbCommand(workspace, 'Close board');
}

export function pcbMenuName(label) {
  const entry = Object.entries(menus).find(([, actions]) => actions.includes(label));
  if (!entry) throw new Error('Unknown PCB menu action ' + label);
  return entry[0];
}

export async function pcbMenuItem(workspace, label) {
  if (await workspace.getAttribute('data-drawing-first') === 'true') {
    await (await pcbMoreCommand(workspace, pcbMenuName(label))).click();
  } else {
    await workspace.getByRole('button', { name: pcbMenuName(label), exact: true }).click();
  }
  return workspace.page().getByRole('menuitem', { name: label, exact: true });
}

export async function clickPcbCommand(workspace, label) {
  if (drawCommands[label]) return drawPcbShape(workspace, ...drawCommands[label]);
  if (label === 'View components' || label === 'View netlist') {
    const target = label === 'View components' ? 'Components' : 'Netlist';
    const current = target === 'Components' ? 'Netlist' : 'Components';
    const panel = workspace.getByRole('region', { name: 'Board properties' });
    const switcher = panel.getByRole('button', { name: current, exact: true });
    if (!(await switcher.isVisible()) && !(await panel.getByRole('button', { name: target, exact: true }).isVisible()))
      await workspace.getByRole('img', { name: 'Board layout' }).click({ position: { x: 4, y: 4 } });
    if (await switcher.isVisible()) {
      await switcher.click();
      await workspace.page().getByRole('menuitem', { name: target, exact: true }).click();
    }
    return;
  }
  await (await pcbMenuItem(workspace, label)).click();
}

export async function pcbNetRow(workspace, net) {
  const table = workspace.getByRole('grid', { name: 'Board netlist' });
  if (!(await table.isVisible())) {
    await clickPcbCommand(workspace, 'View netlist');
  }
  return typeof net === 'string'
    ? table.locator(`[data-rowid="${net}"]`)
    : table.getByRole('row').filter({ has: workspace.page().getByText(net.label, { exact: true }) });
}

export async function selectPcbNet(workspace, net) {
  await (await pcbNetRow(workspace, net)).click();
}

export async function clickPcbPoint(canvas, x, y) {
  const point = await canvas.evaluate((svg, [x, y]) => {
    const position = new DOMPoint(x * 1e6, -y * 1e6)
      .matrixTransform(svg.querySelector('[data-svg-drawing]').getScreenCTM());
    return [position.x, position.y];
  }, [x, y]);
  await canvas.page().mouse.click(...point);
}

export async function drawPcbOutline(canvas, points) {
  for (const [x, y] of points) await clickPcbPoint(canvas, x, y);
  await canvas.page().keyboard.press('Enter');
}

export async function selectCopperRow(workspace, name) {
  await clickPcbCommand(workspace, 'View components');
  await workspace.getByRole('grid', { name: 'Placed components' })
    .getByRole('button', { name }).click();
}
