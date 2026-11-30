import fs from "fs";
import os from "os";
import path from "path";

import { surfaceBreaks } from "./api-surface";

const BEFORE = `
export type Props = {
  theme?: "light" | "dark";
  radialPalette?: boolean;
  onChange?: (value: number) => void;
};
export declare const Editor: (props: Props) => null;
export declare const VERSION: string;
`;

// The editor as @excalidraw/element reaches it: a function whose argument
// leads through a trail to the editor and its props, three properties down,
// where the props are reachable no other way. The editor has private members,
// so no copy of it is assignable to another.
const DEEP = `
export {};
type Props = {
  className?: string;
  radialPalette?: boolean | { pens?: readonly string[] };
  onMount?: (app: App) => void;
};
declare class Trail {
  app: App;
}
declare class App {
  private hand;
  props: Props;
}
export declare const convert: (pointer: { eraserTrail: Trail }) => void;
`;

// Writes each version's declarations where the packed tarballs put them, so
// the comparison treats them as the packages' own.
const surface = (after: string, before = BEFORE) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-surface-"));
  const write = (label: string, source: string) => {
    const file = path.join(
      dir,
      label,
      "node_modules",
      "@excalidraw",
      "excalidraw",
      "index.d.ts",
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    return file;
  };
  try {
    return surfaceBreaks({
      excalidraw: [write("before", before), write("after", after)],
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

describe("surfaceBreaks", () => {
  it("passes an unchanged surface", () => {
    expect(surface(BEFORE)).toEqual([]);
  });

  it("passes an added export, an added optional prop and a widened prop", () => {
    expect(
      surface(
        BEFORE.replace('"light" | "dark"', '"light" | "dark" | "system"')
          .replace(
            "radialPalette?: boolean;",
            "radialPalette?: boolean;\n  pens?: string[];",
          )
          .concat("export declare const extra: number;\n"),
      ),
    ).toEqual([]);
  });

  it("fails a removed export", () => {
    expect(
      surface(BEFORE.replace("export declare const VERSION: string;", "")),
    ).toEqual(["@excalidraw/excalidraw VERSION was removed"]);
  });

  it("fails a removed prop, on the type and on the component", () => {
    expect(surface(BEFORE.replace("  radialPalette?: boolean;\n", ""))).toEqual(
      [
        "@excalidraw/excalidraw Editor(props).radialPalette was removed",
        "@excalidraw/excalidraw Props.radialPalette was removed",
      ],
    );
  });

  it("fails a prop that became required", () => {
    expect(surface(BEFORE.replace("theme?:", "theme:"))).toContain(
      "@excalidraw/excalidraw Props.theme became required",
    );
  });

  describe("when the props sit deeper than a property is named", () => {
    it("passes an optional member added to one of them", () => {
      expect(
        surface(
          DEEP.replace(
            "{ pens?: readonly string[] }",
            "{ pens?: readonly string[]; slots?: () => readonly string[] }",
          ),
          DEEP,
        ),
      ).toEqual([]);
    });

    it("fails one of them narrowed, naming it", () => {
      expect(
        surface(
          DEEP.replace("className?: string;", "className?: number;"),
          DEEP,
        ),
      ).toContain(
        "@excalidraw/excalidraw convert(pointer).eraserTrail.app.props.className narrowed from string | undefined to number | undefined",
      );
    });
  });

  it("fails a narrowed prop", () => {
    expect(surface(BEFORE.replace('"light" | "dark"', '"light"'))).toContain(
      '@excalidraw/excalidraw Props.theme narrowed from "light" | "dark" | undefined to "light" | undefined',
    );
  });
});
