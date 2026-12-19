// Local reference offsets in mm for the Sensor exercise. The letters on
// the original board are kept in place for the Check and repair exercise.
const offsets = new Map(Object.entries({
  U1: [-11, -6], U2: [0, -3.5], J1: [0, -2.2], J2: [0, -3],
  C1: [0, -1.9], C2: [0, -1.9], C3: [-2.4, 0],
}));

export function positionSensorReferences(board) {
  const names = new Map(board.components.map(c => [c.id, c.reference]));
  return {
    ...board,
    requiredFeatures: [...new Set([...board.requiredFeatures, 'footprint-reference-position'])],
    footprints: board.footprints.map(f => {
      const position = offsets.get(names.get(f.componentId));
      if (!position) return f;
      const [x, y] = position;
      return { ...f, referencePositionNm: { x: Math.round(x * 1e6), y: Math.round(y * 1e6) } };
    }),
  };
}
