import { readFileSync } from "node:fs";
import { join } from "node:path";

import { deflateRaw } from "pako";

import {
  applyDrawioBindings,
  convertDrawioPage,
  DrawioImportError,
  drawioXmlFromClipboard,
  drawioXmlFromFile,
  readDrawioPages,
} from "../src";
import { lucideIconFor } from "../src/icons";
import { mapColor } from "../src/style";
import { fitText, labelToText } from "../src/text";

import type { DrawioSkeleton } from "../src";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));
const parseXml = (xml: string) =>
  new DOMParser().parseFromString(xml, "text/xml");
// a fixed-width font: every character is 0.6 em
const measure = (line: string, fontSize: number) =>
  line.length * fontSize * 0.6;

const pagesOf = (name: string) =>
  readDrawioPages(drawioXmlFromFile(fixture(name))!, parseXml);
const convert = (name: string, page = 0) =>
  convertDrawioPage(pagesOf(name)[page]!.model, measure, 0);
const byId = (elements: DrawioSkeleton[], id: string) =>
  elements.find((element) => element.id === id);

describe("reading draw.io data", () => {
  it("reads plain and compressed pages, with their names", () => {
    expect(pagesOf("features.drawio").map((page) => page.name)).toEqual([
      "Shapes",
      "Architecture",
    ]);
    // 2019 files compress each page: base64 → raw deflate → URI-encoded XML
    const page = encodeURIComponent("<mxGraphModel><root/></mxGraphModel>");
    const compressed = readDrawioPages(
      `<mxfile>${compressedPage("A", page)}${compressedPage(
        "B",
        page,
      )}</mxfile>`,
      parseXml,
    );
    expect(compressed.map((page) => [page.name, page.model.nodeName])).toEqual([
      ["A", "mxGraphModel"],
      ["B", "mxGraphModel"],
    ]);
  });

  it("reads the diagram an SVG export carries", () => {
    const xml = new TextDecoder().decode(fixture("features.drawio"));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${xml
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}"><g/></svg>`;
    expect(
      readDrawioPages(
        drawioXmlFromFile(new TextEncoder().encode(svg))!,
        parseXml,
      ),
    ).toHaveLength(2);
  });

  it("reads the diagram a PNG export carries in its mxfile text chunk", () => {
    const xml = new TextDecoder().decode(fixture("features.drawio"));
    expect(
      drawioXmlFromFile(pngWithText("mxfile", encodeURIComponent(xml))),
    ).toContain("<mxfile");
    expect(drawioXmlFromFile(pngWithText("Software", "draw.io"))).toBeNull();
  });

  it("reads what draw.io's copy puts on the clipboard", () => {
    const model = '<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';
    expect(drawioXmlFromClipboard(encodeURIComponent(model), undefined)).toBe(
      model,
    );
    expect(drawioXmlFromClipboard(model, undefined)).toBe(model);
    expect(
      drawioXmlFromClipboard(
        "",
        `<meta charset="utf-8"><div>${encodeURIComponent(model)}</div>`,
      ),
    ).toBe(model);
    expect(drawioXmlFromClipboard("just some text", "<b>hi</b>")).toBeNull();
    // text that only mentions a model stays an ordinary paste
    expect(
      drawioXmlFromClipboard(`Our docs say: ${model}`, undefined),
    ).toBeNull();
    expect(
      drawioXmlFromClipboard("const xml = '<mxfile>';", undefined),
    ).toBeNull();
    // a broken percent-escape must not throw out of the paste handler
    expect(
      drawioXmlFromClipboard("%3CmxGraphModel%E0%A4%A", undefined),
    ).toBeNull();
  });

  it("converts a real copy from app.diagrams.net (Edit → Copy writes raw XML)", () => {
    const copied = new TextDecoder().decode(fixture("clipboard-copy.txt"));
    const [page] = readDrawioPages(
      drawioXmlFromClipboard(copied, undefined)!,
      parseXml,
    );
    const { report, skeleton } = convertDrawioPage(page!.model, measure, 0);
    expect(report).toMatchObject({
      arrows: 3,
      shapes: 7,
      texts: 1,
      outlines: 1,
    });
    expect(byId(skeleton, "14")!.link).toBeNull();
  });

  it("refuses a page that inflates past the size cap", () => {
    const huge = deflateRaw(
      `<mxGraphModel>${" ".repeat(21 * 1024 * 1024)}</mxGraphModel>`,
    );
    const xml = `<mxfile><diagram name="Bomb">${btoa(
      String.fromCharCode(...huge),
    )}</diagram></mxfile>`;
    expect(() => readDrawioPages(xml, parseXml)).toThrow(DrawioImportError);
  });

  const compressedPage = (name: string, model: string) =>
    `<diagram name="${name}">${btoa(
      String.fromCharCode(...deflateRaw(model)),
    )}</diagram>`;

  it("refuses pages that together inflate past the size cap", () => {
    const page = `<mxGraphModel>${" ".repeat(11 * 1024 * 1024)}</mxGraphModel>`;
    const xml = `<mxfile>${compressedPage("A", page)}${compressedPage(
      "B",
      page,
    )}</mxfile>`;
    expect(() => readDrawioPages(xml, parseXml)).toThrow(DrawioImportError);
  });

  it("refuses a compressed page the browser could only partly parse", () => {
    const xml = `<mxfile>${compressedPage(
      "Cut",
      "<mxGraphModel><root/><parsererror/></mxGraphModel>",
    )}</mxfile>`;
    expect(() => readDrawioPages(xml, parseXml)).toThrow(DrawioImportError);
  });

  it("rejects XML that isn't a draw.io diagram", () => {
    expect(() => readDrawioPages("<svg/>", parseXml)).toThrow(
      DrawioImportError,
    );
  });
});

describe("converting a page", () => {
  it("keeps draw.io's layout, moved to the origin", () => {
    const { skeleton } = convert("features.drawio");
    const start = byId(skeleton, "start")!;
    const decide = byId(skeleton, "decide")!;
    expect([start.type, decide.type, byId(skeleton, "end")!.type]).toEqual([
      "rectangle",
      "diamond",
      "ellipse",
    ]);
    expect([start.width, start.height]).toEqual([120, 60]);
    // the drawing starts at the origin, everything keeps its distance
    expect(decide.x - start.x).toBe(180);
    expect(decide.y - start.y).toBe(-10);
    expect(start.roundness).toEqual({ type: 3 });
  });

  it("uses Excalidraw's look: palette colours, Excalifont, hand-drawn strokes", () => {
    const start = byId(convert("features.drawio").skeleton, "start")!;
    expect(start.backgroundColor).toBe("#a5d8ff");
    expect(start.strokeColor).toBe("#1971c2");
    expect(start.roughness).toBe(1);
    expect(start.label).toMatchObject({ text: "Start here", fontFamily: 5 });
  });

  it("draws a software diagram (UML, ER) with straight strokes and the code font", () => {
    const fonts = new Set<string | undefined>();
    const { skeleton } = convertDrawioPage(
      pagesOf("uml-class.drawio")[0]!.model,
      (line, fontSize, fontFamily) => {
        fonts.add(fontFamily);
        return measure(line, fontSize);
      },
      0,
    );
    expect(fonts).toEqual(new Set(["Comic Shanns"]));
    expect(
      skeleton.filter((element) => element.type === "text").length,
    ).toBeGreaterThan(0);
    for (const element of skeleton) {
      if (element.type === "text") {
        expect(element.fontFamily).toBe(8);
      } else if ("roughness" in element) {
        expect(element.roughness).toBe(0);
      }
    }
    // a "- item" bullet in a note isn't a class member
    const note =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="n" value="- buy milk&#xa;- call Anna" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="120" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(
      byId(convertDrawioPage(note, measure, 0).skeleton, "n"),
    ).toMatchObject({
      roughness: 1,
    });
  });

  it("binds arrows at draw.io's connection points and routes elbow edges", () => {
    const { skeleton, report } = convert("features.drawio");
    const elbow = byId(skeleton, "e-start-decide")!;
    expect(elbow).toMatchObject({
      type: "arrow",
      elbowed: true,
      start: { id: "start" },
      end: { id: "decide" },
    });
    // exitX=1 exitY=0.25 on the start box: its right side, a quarter down
    const start = byId(skeleton, "start")!;
    expect([elbow.x, elbow.y]).toEqual([start.x + 120, start.y + 15]);
    expect(elbow.label).toMatchObject({ text: "flow", labelPosition: 0.25 });
    expect(report.droppedWaypoints).toBe(1);

    const straight = byId(skeleton, "e-decide-end")!;
    expect(straight).toMatchObject({
      elbowed: false,
      endArrowhead: "triangle_outline",
      strokeStyle: "dashed",
    });
    expect(straight.label).toMatchObject({ text: "yes" });
  });

  it("draws outline shapes as polygons and leaves arrows to them unattached", () => {
    const { skeleton, report } = convert("features.drawio");
    const triangle = byId(skeleton, "tri")!;
    expect(triangle).toMatchObject({ type: "line", polygon: true });
    // direction=south points the triangle down: its tip is at the bottom middle
    expect(triangle.points).toContainEqual([30, 60]);
    expect(byId(skeleton, "e-end-tri")!.end).toBeUndefined();
    expect(report.unboundEnds).toBe(1);
  });

  it("groups what draw.io grouped and skips hidden layers", () => {
    const { skeleton, report } = convert("features.drawio");
    expect(byId(skeleton, "g-a")!.groupIds).toEqual(["g-grp"]);
    expect(byId(skeleton, "g-b")!.groupIds).toEqual(["g-grp"]);
    expect(byId(skeleton, "grp")).toBeUndefined();
    expect(byId(skeleton, "hidden-box")).toBeUndefined();
    expect(report.skipped).toBe(1);
  });

  it("keeps web links only, and fills UserObject placeholders", () => {
    const { skeleton } = convert("features.drawio");
    expect(byId(skeleton, "bad-link")!.link).toBeNull();
    expect(byId(skeleton, "good-link")).toMatchObject({
      link: "https://example.com/docs",
      label: { text: "Ada's box" },
    });
  });

  it("turns a swimlane into a header and a body, children placed inside it", () => {
    const { skeleton } = convert("features.drawio", 1);
    const header = byId(skeleton, "vpc-header")!;
    const body = byId(skeleton, "vpc")!;
    expect(header).toMatchObject({
      type: "rectangle",
      height: 30,
      label: { text: "VPC" },
    });
    expect([body.y - header.y, body.height]).toEqual([30, 190]);
    expect(header.groupIds).toEqual(body.groupIds);
  });

  it("shows vendor icons as Lucide icons, or as a labelled box when none fits", () => {
    const { skeleton, files, bindings, report } = convert("features.drawio", 1);
    const lambda = byId(skeleton, "lambda")!;
    expect(lambda).toMatchObject({ type: "image", width: 48, height: 48 });
    expect(files[lambda.fileId as string]?.dataURL).toMatch(
      /^data:image\/svg\+xml;base64,/,
    );
    expect(byId(skeleton, "lambda-label")).toMatchObject({ text: "Handler" });
    expect(byId(skeleton, "cosmos")).toMatchObject({ type: "image" });
    expect(byId(skeleton, "station")).toMatchObject({
      type: "rectangle",
      strokeStyle: "dashed",
      label: { text: "Ground Station" },
    });
    expect(report).toMatchObject({ icons: 2, placeholders: 1, images: 1 });
    // the skeleton pass can't bind to images, so those ends are bound after it
    expect(byId(skeleton, "e-lambda-station")).toMatchObject({
      end: { id: "station" },
    });
    expect(bindings).toEqual([
      expect.objectContaining({
        arrowId: "e-lambda-station",
        end: "start",
        elementId: "lambda",
      }),
      expect.objectContaining({
        arrowId: "e-station-cosmos",
        end: "end",
        elementId: "cosmos",
      }),
    ]);
  });

  it("attaches edges that end on a class's rows or separators to the class", () => {
    const { skeleton } = convert("uml-class.drawio");
    // User's separator line → a row of Coach: the arrow joins the two classes
    expect(byId(skeleton, "user-coach")).toMatchObject({
      start: { id: "user" },
      end: { id: "coach" },
    });
    // exitY=0 leaves User at its top, which is the class's header
    expect(
      (byId(skeleton, "user-is-person")!.start as { id: string }).id,
    ).toMatch(/-header$/);
  });

  it("starts an orthogonal edge level with its first bend, as draw.io does", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="100" height="200" as="geometry"/></mxCell>
      <mxCell id="b" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="300" width="100" height="200" as="geometry"/></mxCell>
      <mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="200" y="40"/></Array></mxGeometry></mxCell>
      </root></mxGraphModel>`).documentElement;
    const arrow = byId(convertDrawioPage(model, measure, 0).skeleton, "e")!;
    expect(arrow).toMatchObject({ x: 100, y: 40 });
    expect((arrow.points as number[][]).at(-1)).toEqual([200, 0]);
  });

  it("runs an edge without bends straight across the middle of where its boxes overlap", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="100" height="100" as="geometry"/></mxCell>
      <mxCell id="b" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="300" y="50" width="100" height="100" as="geometry"/></mxCell>
      <mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const arrow = byId(convertDrawioPage(model, measure, 0).skeleton, "e")!;
    expect(arrow).toMatchObject({ x: 100, y: 75 });
    expect((arrow.points as number[][]).at(-1)).toEqual([200, 0]);
  });

  it("draws a shape on an edge (a BPMN message) at its point along the edge plus its offset", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="b" style="rounded=0;" vertex="1" parent="1"><mxGeometry y="300" width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;dashed=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="m" value="Order" style="shape=message;html=1;verticalLabelPosition=bottom;verticalAlign=top;" vertex="1" parent="e"><mxGeometry width="40" height="26" relative="1" as="geometry"><mxPoint x="-20" y="50" as="offset"/></mxGeometry></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    // the edge runs from (50, 40) to (50, 300): its middle is (50, 170); the
    // 26px envelope icon is centred in the 40px box
    expect(byId(skeleton, "m")).toMatchObject({ type: "image", x: 37, y: 220 });
    const label = skeleton.find(
      (element) => element.type === "text" && element.text === "Order",
    )!;
    expect(Number(label.y)).toBeGreaterThanOrEqual(246);
  });

  it("keeps a label draw.io sets above its edge (a sequence message's) off the line", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="b" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="300" width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="e" value="dispatch" style="html=1;verticalAlign=bottom;endArrow=block;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="r" value="routed" style="edgeStyle=orthogonalEdgeStyle;html=1;verticalAlign=bottom;" edge="1" parent="1" source="b" target="a"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    const arrow = byId(skeleton, "e")!;
    expect(arrow.label).toBeUndefined();
    const label = byId(skeleton, "e-label")!;
    expect(label.text).toBe("dispatch");
    expect(Number(label.y) + Number(label.height)).toBeLessThanOrEqual(
      Number(arrow.y),
    );
    // Excalidraw routes an elbow arrow itself, so its label stays on it
    expect(byId(skeleton, "r")!.label).toMatchObject({ text: "routed" });
    // the free label moves with its arrow
    expect(label.groupIds).toEqual(["g-e"]);
    expect(arrow.groupIds).toEqual(["g-e"]);
  });

  it("keeps a class together with its rows, in one size, and an end label with its shape", () => {
    const { skeleton } = convert("uml-class.drawio");
    const user = skeleton.find(
      (element) =>
        (element.label as { text?: string } | undefined)?.text === "User",
    )!;
    const classGroup = (user.groupIds as string[])[0]!;
    const rows = skeleton.filter(
      (element) =>
        element.type === "text" &&
        (element.groupIds as string[])[0] === classGroup,
    );
    expect(rows.map((row) => row.text).join("\n")).toMatch(
      /habitCount[\s\S]*listHabits/,
    );
    expect(new Set(rows.map((row) => row.fontSize)).size).toBe(1);
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" value="Order" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="b" value="Item" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="300" width="100" height="40" as="geometry"/></mxCell>
      <mxCell id="e" style="endArrow=none;html=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="m" value="0..*" style="edgeLabel;html=1;align=right;verticalAlign=bottom;" vertex="1" connectable="0" parent="e"><mxGeometry x="1" relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const ends = convertDrawioPage(model, measure, 0).skeleton;
    expect(byId(ends, "m")!.groupIds).toEqual(["g-b"]);
    expect(byId(ends, "b")!.groupIds).toEqual(["g-b"]);
  });

  it("groups exactly: by id, never a pool's lanes, sizes rows without vertical ones", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="db" value="db" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="80" height="40" as="geometry"/></mxCell>
      <mxCell id="db-replica" value="replica" style="rounded=0;" vertex="1" parent="1"><mxGeometry y="100" width="80" height="40" as="geometry"/></mxCell>
      <mxCell id="app" value="app" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="300" width="80" height="40" as="geometry"/></mxCell>
      <mxCell id="e" style="endArrow=block;html=1;" edge="1" parent="1" source="app" target="db"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="n" value="reads" style="edgeLabel;html=1;verticalAlign=bottom;" vertex="1" connectable="0" parent="e"><mxGeometry x="0.8" relative="1" as="geometry"/></mxCell>
      <mxCell id="P" value="Pool" style="swimlane;childLayout=stackLayout;horizontal=0;startSize=20;html=1;" vertex="1" parent="1"><mxGeometry y="300" width="400" height="100" as="geometry"/></mxCell>
      <mxCell id="L" value="Lane" style="shape=swimlane;horizontal=0;startSize=20;html=1;" vertex="1" parent="P"><mxGeometry x="20" width="380" height="100" as="geometry"/></mxCell>
      <mxCell id="T" value="Task" style="rounded=1;" vertex="1" parent="L"><mxGeometry x="60" y="30" width="80" height="40" as="geometry"/></mxCell>
      <mxCell id="C" value="Class" style="swimlane;childLayout=stackLayout;startSize=26;html=1;" vertex="1" parent="1"><mxGeometry x="600" width="170" height="160" as="geometry"/></mxCell>
      <mxCell id="V" value="Vertical title" style="text;horizontal=0;fontSize=16;" vertex="1" parent="C"><mxGeometry y="26" width="30" height="100" as="geometry"/></mxCell>
      <mxCell id="R" value="Normal row" style="text;fontSize=16;" vertex="1" parent="C"><mxGeometry y="126" width="170" height="30" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "db")!.groupIds).toEqual(["g-db"]);
    expect(byId(skeleton, "db-replica")!.groupIds).toEqual([]);
    expect(byId(skeleton, "T")!.groupIds).toEqual([]);
    expect(byId(skeleton, "R")!.fontSize).toBe(16);
  });

  it("draws a page like code only when enough of it is UML or ER, and tags what it drew", () => {
    const look = (model: Element) =>
      convertDrawioPage(model, measure, 0).skeleton.find(
        (element) => "roughness" in element,
      )?.roughness;
    const flowchart = pagesOf("features.drawio")[0]!.model;
    flowchart
      .getElementsByTagName("root")[0]!
      .appendChild(
        parseXml(
          `<mxCell id="seq" value="ping" style="html=1;endArrow=block;edgeStyle=sequenceEdgeStyle;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="0" y="0" as="sourcePoint"/><mxPoint x="80" y="0" as="targetPoint"/></mxGeometry></mxCell>`,
        ).documentElement as unknown as Node,
      );
    expect(look(flowchart)).toBe(1);
    const packageAlone =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="p" value="package" style="shape=folder;tabWidth=40;tabHeight=14;tabPosition=left;html=1;" vertex="1" parent="1"><mxGeometry width="70" height="50" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(look(packageAlone)).toBe(0);
    const { skeleton } = convertDrawioPage(packageAlone, measure, 0);
    expect(
      skeleton.every(
        (element) =>
          (element.customData as { drawio?: string } | undefined)?.drawio ===
          "code",
      ),
    ).toBe(true);
  });

  it("reads draw.io's text style defaults, table cells and double diamonds", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="t" value="Item 1" style="text;html=1;spacingLeft=4;" vertex="1" parent="1"><mxGeometry width="200" height="40" as="geometry"/></mxCell>
      <mxCell id="r" value="Relationship" style="shape=rhombus;double=1;" vertex="1" parent="1"><mxGeometry y="100" width="120" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    const text = skeleton.find((element) => element.text === "Item 1")!;
    expect(text).toMatchObject({ textAlign: "left" });
    expect(Number(text.y)).toBeLessThan(10);
    expect(byId(skeleton, "r-inner")).toMatchObject({ type: "diamond" });
    expect(
      labelToText("<table><tr><td>PK</td><td>uniqueId</td></tr></table>", true),
    ).toBe("PK uniqueId");
  });

  it("doesn't count a label as too long when only the padding around it is short", () => {
    // a BPMN choreography task's bands: 20px tall, labels 12.5px at the smallest size
    const band =
      "html=1;shape=mxgraph.basic.rect;size=10;rectStyle=rounded;part=1;";
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="c" value="" style="rounded=1;whiteSpace=wrap;html=1;container=1;childLayout=stackLayout;horizontal=1;horizontalStack=0;resizeParent=1;" vertex="1" parent="1"><mxGeometry width="120" height="100" as="geometry"/></mxCell>
      <mxCell id="top" value="Purchasing" style="${band}" vertex="1" parent="c"><mxGeometry width="120" height="20" as="geometry"/></mxCell>
      <mxCell id="task" value="Restock the items" style="shape=mxgraph.bpmn.task;arcSize=0;taskMarker=abstract;part=1;" vertex="1" parent="c"><mxGeometry y="20" width="120" height="60" as="geometry"/></mxCell>
      <mxCell id="bottom" value="Suppliers" style="${band}fillColor=#C0C0C0;" vertex="1" parent="c"><mxGeometry y="80" width="120" height="20" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(convertDrawioPage(model, measure, 0).report.overflowingText).toBe(0);
  });

  it("draws every shape of draw.io's General, Misc, Advanced, Basic, Arrows, Flowchart, Entity Relation and UML palettes", () => {
    // each shape as draw.io's own copy put it on the clipboard, one grid per palette
    const reports = pagesOf("palette-shapes.drawio").map((page) => {
      const { report } = convertDrawioPage(page.model, measure, 0);
      return [page.name, report.placeholders, report.approximated];
    });
    // only Misc's text along a curve is drawn as plain text
    expect(reports).toEqual([
      ["General", 0, 0],
      ["Misc", 0, 1],
      ["Advanced", 0, 0],
      ["Basic", 0, 0],
      ["Arrows 2", 0, 0],
      ["Flowchart", 0, 0],
      ["Entity Relation", 0, 0],
      ["UML", 0, 0],
    ]);
  });

  it("turns a rotated outline's lines with it, about the shape's centre", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="n" style="shape=note;size=30;rotation=180;" vertex="1" parent="1"><mxGeometry width="100" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "n")).toMatchObject({ angle: 0 });
    // the fold (20px: a third of the height), top right before turning, ends up bottom left
    const fold = (byId(skeleton, "n-line0")!.points as number[][]).map(
      ([x, y]) => [Math.round(x!), Math.round(y!)],
    );
    expect(fold).toEqual([
      [20, 60],
      [20, 40],
      [0, 40],
    ]);
  });

  it("keeps every cell that has no id", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell value="A" vertex="1" parent="1"><mxGeometry width="80" height="40" as="geometry"/></mxCell>
      <mxCell value="B" vertex="1" parent="1"><mxGeometry x="200" width="80" height="40" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(new Set(skeleton.map((element) => element.id)).size).toBe(
      skeleton.length,
    );
    expect(
      skeleton.filter((element) => element.type === "rectangle"),
    ).toHaveLength(2);
  });

  it("survives broken files: parent cycles and style names that are object members", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" style="shape=constructor;" vertex="1" parent="b"><mxGeometry width="40" height="40" as="geometry"/></mxCell>
      <mxCell id="b" style="rounded=0;" vertex="1" parent="a"><mxGeometry width="40" height="40" as="geometry"/></mxCell>
      <mxCell id="c" style="rounded=0;fillColor=constructor;" vertex="1" parent="c"><mxGeometry width="40" height="40" as="geometry"/></mxCell>
      <mxCell id="e" style="endArrow=toString;" edge="1" parent="1" source="b" target="c"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(() => convertDrawioPage(model, measure, 0)).not.toThrow();
  });

  it("keeps an edge that ends on another edge, its end loose, and leaves out hidden edge labels", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a" vertex="1" parent="1"><mxGeometry width="40" height="40" as="geometry"/></mxCell>
      <mxCell id="b" vertex="1" parent="1"><mxGeometry x="200" width="40" height="40" as="geometry"/></mxCell>
      <mxCell id="e1" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="e2" style="shape=mxgraph.aws3d.arrowlessEdge;" edge="1" parent="1" source="a" target="e1"><mxGeometry relative="1" as="geometry"><mxPoint x="120" y="20" as="targetPoint"/></mxGeometry></mxCell>
      <mxCell id="h" value="secret" style="edgeLabel;html=1;" vertex="1" visible="0" connectable="0" parent="e1"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton, report } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "e2")).toBeDefined();
    expect(report.unboundEnds).toBe(1);
    expect(
      skeleton.some((element) => JSON.stringify(element).includes("secret")),
    ).toBe(false);
  });

  it("places shapes pinned to a parent's edge, and ends edges where draw.io draws them", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="task" style="rounded=1;" vertex="1" parent="1"><mxGeometry width="120" height="60" as="geometry"/></mxCell>
      <mxCell id="event" style="ellipse;" vertex="1" parent="task"><mxGeometry x="1" y="1" width="30" height="30" relative="1" as="geometry"><mxPoint x="-15" y="-15" as="offset"/></mxGeometry></mxCell>
      <mxCell id="group" style="rounded=0;" vertex="1" collapsed="1" parent="1"><mxGeometry x="300" width="80" height="40" as="geometry"/></mxCell>
      <mxCell id="inner" vertex="1" parent="group"><mxGeometry width="20" height="20" as="geometry"/></mxCell>
      <mxCell id="gone" vertex="1" visible="0" parent="1"><mxGeometry x="300" y="200" width="20" height="20" as="geometry"/></mxCell>
      <mxCell id="toInner" edge="1" parent="1" source="task" target="inner"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="toGone" edge="1" parent="1" source="task" target="gone"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="toDot" edge="1" parent="1" source="task" target="dot"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="carrier" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="0" y="300" as="sourcePoint"/><mxPoint x="200" y="300" as="targetPoint"/></mxGeometry></mxCell>
      <mxCell id="dot" style="ellipse;" vertex="1" parent="carrier"><mxGeometry width="20" height="20" relative="1" as="geometry"><mxPoint x="-10" y="-10" as="offset"/></mxGeometry></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    // centred on the task's bottom right corner
    expect(byId(skeleton, "event")).toMatchObject({ x: 105, y: 45 });
    // an end inside a collapsed group attaches to the group; one on a hidden shape hides the edge
    expect(byId(skeleton, "toInner")).toMatchObject({ end: { id: "group" } });
    expect(byId(skeleton, "toGone")).toBeUndefined();
    // an edge listed before the edge its target sits on still finds it
    expect(byId(skeleton, "toDot")).toMatchObject({ end: { id: "dot" } });
  });

  it("keeps placeholder values as text, base64s URL-encoded SVG images, and survives a lifeline of lifelines", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <UserObject label="%owner%" placeholders="1" owner="A &lt;B&gt;" id="u"><mxCell style="text;html=1;" vertex="1" parent="1"><mxGeometry width="80" height="20" as="geometry"/></mxCell></UserObject>
      <mxCell id="img" style="shape=image;image=data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E;" vertex="1" parent="1"><mxGeometry y="40" width="20" height="20" as="geometry"/></mxCell>
      <mxCell id="life" value="x" style="shape=umlLifeline;participant=umlLifeline;" vertex="1" parent="1"><mxGeometry y="80" width="100" height="200" as="geometry"/></mxCell>
      <mxCell id="bars" style="shape=process;fixedSize=1;size=20;" vertex="1" parent="1"><mxGeometry x="200" width="120" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton, files } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "u")!.text).toBe("A <B>");
    const [file] = Object.values(files);
    expect(atob(file!.dataURL.split(",")[1]!)).toBe(
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
    );
    expect(byId(skeleton, "life-line")).toBeDefined();
    // the process shape's bars, 20px in from each side
    expect(byId(skeleton, "bars-bar0")).toMatchObject({ x: 220 });
  });

  it("reads a fixed-size slant as draw.io's 20px when the style gives no size", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="p" style="shape=parallelogram;fixedSize=1;" vertex="1" parent="1"><mxGeometry width="120" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(
      byId(convertDrawioPage(model, measure, 0).skeleton, "p")!.points,
    ).toEqual([
      [20, 0],
      [120, 0],
      [100, 60],
      [0, 60],
      [20, 0],
    ]);
  });

  it("fills a UserObject's placeholders and numbers an ordered list", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <UserObject label="%name% Text" placeholders="1" name="Variable" id="v"><mxCell style="text;html=1;" vertex="1" parent="1"><mxGeometry width="80" height="20" as="geometry"/></mxCell></UserObject>
      <mxCell id="o" value="&lt;ol&gt;&lt;li&gt;One&lt;/li&gt;&lt;li&gt;Two&lt;/li&gt;&lt;/ol&gt;" style="text;html=1;" vertex="1" parent="1"><mxGeometry y="40" width="80" height="40" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "v")!.text).toBe("Variable Text");
    expect(byId(skeleton, "o")!.text).toBe("1. One\n2. Two");
  });

  it("fills %date{…}% with today in draw.io's format tokens", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 14, 7, 9));
    try {
      const model =
        parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <UserObject label="%date{dddd d mmmm yyyy, hh:MM:ss TT}% (%date{dd/mm/yy H:M}%)" placeholders="1" id="d"><mxCell style="text;" vertex="1" parent="1"><mxGeometry width="400" height="20" as="geometry"/></mxCell></UserObject>
      </root></mxGraphModel>`).documentElement;
      expect(
        byId(convertDrawioPage(model, measure, 0).skeleton, "d")!.text,
      ).toBe("Monday 5 January 2026, 02:07:09 PM (05/01/26 14:7)");
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws a table's grid only where draw.io does", () => {
    const table = (style: string) =>
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="t" style="shape=table;startSize=0;container=1;childLayout=tableLayout;${style}" vertex="1" parent="1"><mxGeometry width="120" height="60" as="geometry"/></mxCell>
      ${[0, 1]
        .map(
          (
            r,
          ) => `<mxCell id="r${r}" style="shape=tableRow;horizontal=0;startSize=0;strokeColor=inherit;" vertex="1" parent="t"><mxGeometry y="${
            r * 30
          }" width="120" height="30" as="geometry"/></mxCell>
      ${[0, 1]
        .map(
          (c) =>
            `<mxCell id="c${r}${c}" value="x" style="shape=partialRectangle;strokeColor=inherit;" vertex="1" parent="r${r}"><mxGeometry x="${
              c * 60
            }" width="60" height="30" as="geometry"/></mxCell>`,
        )
        .join("")}`,
        )
        .join("")}
      </root></mxGraphModel>`).documentElement;
    const lines = (style: string) =>
      convertDrawioPage(table(style), measure, 0)
        .skeleton.filter((element) =>
          /-(columnline|rowline|top|right|bottom|left)$/.test(element.id),
        )
        .map((element) => element.id)
        .sort();
    expect(lines("")).toEqual([
      "c01-columnline",
      "c11-columnline",
      "r1-rowline",
    ]);
    expect(lines("columnLines=0;rowLines=0;")).toEqual([]);
    expect(lines("strokeColor=none;")).toEqual([]);
  });

  it("puts a label with an image in a box, its icon left of the text", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="l" value="Label" style="label;whiteSpace=wrap;html=1;image=img/clipart/Gear_128x128.png" vertex="1" parent="1"><mxGeometry width="140" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton, report } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "l")).toMatchObject({
      type: "rectangle",
      roundness: { type: 3 },
    });
    expect(byId(skeleton, "l-icon")).toMatchObject({ type: "image" });
    expect(Number(byId(skeleton, "l-label")!.x)).toBeGreaterThan(
      Number(byId(skeleton, "l-icon")!.x),
    );
    expect(report.placeholders).toBe(0);
  });

  it("draws a link without arrowheads and an edge's end labels beside its ends", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="k" style="shape=link;html=1;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="0" y="0" as="sourcePoint"/><mxPoint x="100" y="0" as="targetPoint"/></mxGeometry></mxCell>
      <mxCell id="e" style="endArrow=classic;html=1;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="0" y="100" as="sourcePoint"/><mxPoint x="160" y="100" as="targetPoint"/></mxGeometry></mxCell>
      <mxCell id="s" value="Source" style="edgeLabel;html=1;align=left;verticalAlign=bottom;" vertex="1" connectable="0" parent="e"><mxGeometry x="-1" relative="1" as="geometry"/></mxCell>
      <mxCell id="m" value="Mid" style="edgeLabel;html=1;" vertex="1" connectable="0" parent="e"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "k")).toMatchObject({
      startArrowhead: null,
      endArrowhead: null,
    });
    const source = byId(skeleton, "s")!;
    // right of the start, above the line
    expect(Number(source.x)).toBeGreaterThanOrEqual(0);
    expect(Number(source.y) + Number(source.height)).toBeLessThanOrEqual(100);
  });

  it("reads an outline's size in pixels when draw.io fixes it", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="p" value="" style="shape=parallelogram;fixedSize=1;size=110;" vertex="1" parent="1"><mxGeometry width="440" height="140" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const parallelogram = byId(
      convertDrawioPage(model, measure, 0).skeleton,
      "p",
    )!;
    expect(parallelogram.points).toEqual([
      [110, 0],
      [440, 0],
      [330, 140],
      [0, 140],
      [110, 0],
    ]);
  });

  it("keeps a label beside a narrow shape on one line, and gives a narrow placeholder no broken title", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="msg" value="Answers" style="shape=message;html=1;whiteSpace=wrap;labelPosition=right;align=left;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="20" height="14" as="geometry"/></mxCell>
      <mxCell id="rg" value="" style="image;html=1;image=img/lib/azure2/general/Unknown_Thing.svg;" vertex="1" parent="1"><mxGeometry x="100" y="0" width="20" height="50" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "msg-label")).toMatchObject({ text: "Answers" });
    expect(byId(skeleton, "rg")).toMatchObject({ type: "rectangle" });
    expect(byId(skeleton, "rg")!.label).toBeUndefined();
  });

  it("draws an icon with a pale fill in its stroke colour, never invisible", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="db" value="" style="shape=mxgraph.aws3d.dynamoDb;fillColor=#ECECEC;strokeColor=#5E5E5E;" vertex="1" parent="1"><mxGeometry width="60" height="60" as="geometry"/></mxCell>
      <mxCell id="fn" value="" style="shape=mxgraph.aws3d.lambda;fillColor=#ECECEC;strokeColor=#ffffff;" vertex="1" parent="1"><mxGeometry x="100" width="60" height="60" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const { skeleton } = convertDrawioPage(model, measure, 0);
    expect(byId(skeleton, "db")!.fileId).toBe("lucide-database-1e1e1e");
    expect(byId(skeleton, "fn")!.fileId).toBe("lucide-square-function-1e1e1e");
  });

  it("takes a label's size from its HTML when it sets one", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="t" value="&lt;font style=&quot;font-size: 28px;&quot;&gt;From Ochre Lines&lt;/font&gt;" style="text;html=1;" vertex="1" parent="1"><mxGeometry width="600" height="40" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    expect(
      byId(convertDrawioPage(model, measure, 0).skeleton, "t"),
    ).toMatchObject({
      text: "From Ochre Lines",
      fontSize: 28,
    });
  });

  it("turns horizontal=0 text a quarter left instead of stacking its letters", () => {
    const model =
      parseXml(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="v" value="Pictures &amp; spatial" style="text;html=1;horizontal=0;whiteSpace=wrap;" vertex="1" parent="1"><mxGeometry width="20" height="200" as="geometry"/></mxCell>
      <mxCell id="box" style="rounded=0;" vertex="1" parent="1"><mxGeometry width="20" height="200" as="geometry"/></mxCell>
      </root></mxGraphModel>`).documentElement;
    const text = byId(convertDrawioPage(model, measure, 0).skeleton, "v")!;
    expect(text).toMatchObject({
      text: "Pictures & spatial",
      angle: (3 * Math.PI) / 2,
    });
    // turned about its own centre, it lands on the centre of its box (the 20×200 one at 0, 0)
    expect(Number(text.y) + Number(text.height) / 2).toBeCloseTo(100);
  });

  it("keeps embedded images as files", () => {
    const { skeleton, files } = convert("features.drawio", 1);
    const pixel = byId(skeleton, "pixel")!;
    expect(files[pixel.fileId as string]).toMatchObject({
      mimeType: "image/png",
      dataURL: expect.stringMatching(/^data:image\/png;base64,iVBOR/),
    });
  });

  it.each(["features.drawio", "palette-shapes.drawio", "uml-class.drawio"])(
    "converts %s without losing an edge",
    (name) => {
      for (const page of pagesOf(name)) {
        const edges = [...page.model.getElementsByTagName("mxCell")].filter(
          (cell) => cell.getAttribute("edge") === "1",
        ).length;
        const { report, skeleton } = convertDrawioPage(page.model, measure, 0);
        expect(report.arrows + report.skipped).toBeGreaterThanOrEqual(edges);
        // nothing lands far outside the drawing (a misread size once threw outlines 60 000 px away)
        const extent = Math.max(
          ...skeleton.flatMap((element) => [
            element.x,
            element.y,
            ...((element.points as number[][] | undefined) ?? [])
              .flat()
              .map(Math.abs),
          ]),
        );
        expect(extent).toBeLessThan(5000);
      }
    },
  );
});

describe("applyDrawioBindings", () => {
  it("attaches the deferred ends both ways", () => {
    const elements = [
      { id: "a", type: "arrow", boundElements: null },
      { id: "icon", type: "image", boundElements: null },
    ];
    const [arrow, icon] = applyDrawioBindings(elements, [
      { arrowId: "a", end: "start", elementId: "icon", fixedPoint: [1, 0.5] },
    ]);
    expect(arrow).toMatchObject({
      startBinding: { elementId: "icon", fixedPoint: [1, 0.5], mode: "orbit" },
    });
    expect(icon!.boundElements).toEqual([{ id: "a", type: "arrow" }]);
    expect(elements[1]!.boundElements).toBeNull();
  });
});

describe("helpers", () => {
  it("moves draw.io colours into Excalidraw's palette", () => {
    expect(mapColor("#dae8fc", "fill")).toBe("#a5d8ff");
    expect(mapColor("#6c8ebf", "stroke")).toBe("#1971c2");
    expect(mapColor("#000000", "stroke")).toBe("#1e1e1e");
    // yellow-green has no lime to go to: it reads as green, not yellow
    expect(mapColor("#9acd32", "fill")).toBe("#40c057");
    expect(mapColor("#ffffff", "fill")).toBe("#ffffff");
    // a near-white cream stays near-white instead of becoming a full tint
    expect(mapColor("#FAF8F3", "fill")).toBe("#fff9db");
    expect(mapColor("#ffffff", "text")).toBe("#ffffff");
    expect(mapColor("none", "stroke")).toBe("transparent");
    expect(mapColor("light-dark(#f8cecc, #4d1f1d)", "fill")).toBe("#ffc9c9");
    expect(mapColor("#ff0000", "fill")).toBe("#fa5252");
    // AWS's near-black navy is text colour, not a blue
    expect(mapColor("#232F3E", "text")).toBe("#1e1e1e");
    expect(mapColor(undefined, "fill")).toBe("transparent");
  });

  it("turns HTML labels into plain text without a DOM", () => {
    expect(
      labelToText(
        "<div>One</div><div>Two&nbsp;&amp; three<br>four</div>",
        true,
      ),
    ).toBe("One\nTwo & three\nfour");
    expect(
      labelToText(
        '<img src=x onerror="alert(1)">Safe<script>alert(1)</script>',
        true,
      ),
    ).toBe("Safe");
    expect(labelToText("<b>kept</b>", false)).toBe("<b>kept</b>");
  });

  it("shrinks text until it fits its box", () => {
    const fit = fitText(
      "A rather long label",
      { width: 60, height: 40 },
      20,
      true,
      measure,
    );
    expect(fit.shrunk).toBe(true);
    expect(fit.height).toBeLessThanOrEqual(40);
    expect(fit.width).toBeLessThanOrEqual(60);
    expect(
      fitText("Short", { width: 200, height: 40 }, 12, true, measure),
    ).toMatchObject({
      fontSize: 12,
      shrunk: false,
    });
    // a smaller size before a word is broken across lines
    expect(
      fitText(
        "Confluence page?",
        { width: 60, height: 100 },
        14,
        true,
        measure,
      ),
    ).toMatchObject({
      fontSize: 10,
      lines: ["Confluence", "page?"],
    });
    // a word too long at the smallest size keeps the largest size that fits
    expect(
      fitText(
        "Confluence page?",
        { width: 40, height: 100 },
        14,
        true,
        measure,
      ),
    ).toMatchObject({ fontSize: 14 });
  });

  it("maps vendor icon names to Lucide icons by keyword", () => {
    expect(lucideIconFor("dynamodb")).toBe("database");
    expect(lucideIconFor("Function_Apps")).toBe("square-function");
    expect(lucideIconFor("elasticLoadBalancing")).toBe("split");
    expect(lucideIconFor("ground_station")).toBeNull();
  });
});

/** A 1×1 PNG with one text chunk, the way draw.io's PNG export stores its diagram. */
function pngWithText(keyword: string, text: string) {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out;
  };
  const latin1 = (value: string) =>
    Uint8Array.from(value, (c) => c.charCodeAt(0));
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", new Uint8Array(13)),
    chunk("tEXt", latin1(`${keyword}\0${text}`)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}
