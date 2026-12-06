import { ioXML } from '../../../../src/io/ioXml';
import { netlistContents } from '../../../../src/io/netlists/netlistFiles';
import { XMLBuilder } from '../../../../src/util/xmlbuilder';
import { NetlistWorkerState } from '../../../../src/web-worker/netlistState';

export function readSchematic(source: string) {
  Object.assign(globalThis, {
    document: {
      createElement: () => ({
        getContext: () => ({
          measureText: (text: string) => ({
            width: text.length * 8,
            actualBoundingBoxDescent: 3,
          }),
        }),
      }),
    },
  });
  const xml = new XMLBuilder();
  xml.fromText(source);
  return new ioXML().from_dsn(xml);
}

export function schematicVhdl(name: string, drawing: ReturnType<typeof readSchematic>) {
  return netlistContents(name, 'VHDL', new NetlistWorkerState().init(drawing));
}
