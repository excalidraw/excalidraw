import { MIME_TYPES } from "@excalidraw/common";

import type { TextStyles } from "@excalidraw/element/types";

import {
  getRichTextClipboardData,
  getRichTextFromClipboard,
  parseHTMLToRichText,
  parseRichClipboardJSON,
  richTextToHTML,
  serializeRichClipboardText,
} from "../../richTextClipboard";

const parse = (html: string) => parseHTMLToRichText(html);

describe("parseHTMLToRichText", () => {
  it("reads tags and inline styles into ranges (§15)", () => {
    expect(parse('<b>a</b>c<span style="color:red">d</span>')).toEqual({
      text: "acd",
      textStyles: [
        { start: 0, end: 1, bold: true },
        { start: 2, end: 3, color: "red" },
      ],
    });
  });

  it("reads every style", () => {
    expect(
      parse(
        [
          "<strong>b</strong>",
          "<em>i</em>",
          "<u>u</u>",
          "<del>s</del>",
          "<strike>s</strike>",
          '<a href="https://example.com/x">l</a>',
          '<span style="font-weight: 600">b</span>',
          '<span style="font-weight: 500">n</span>',
          '<span style="font-style: italic">i</span>',
          '<span style="text-decoration: underline line-through">x</span>',
          '<span style="color: rgb(255, 0, 0)">c</span>',
          '<span style="background-color: #ffec99">h</span>',
          '<span style="font-size: 2em">L</span>',
        ].join(""),
      ),
    ).toEqual({
      text: "biusslbnixchL",
      textStyles: [
        { start: 0, end: 1, bold: true },
        { start: 1, end: 2, italic: true },
        { start: 2, end: 3, underline: true },
        { start: 3, end: 5, strikethrough: true },
        { start: 5, end: 6, link: "https://example.com/x" },
        { start: 6, end: 7, bold: true },
        { start: 8, end: 9, italic: true },
        { start: 9, end: 10, underline: true, strikethrough: true },
        { start: 10, end: 11, color: "#ff0000" },
        { start: 11, end: 12, highlight: "#ffec99" },
        { start: 12, end: 13, fontScale: 2 },
      ],
    });
  });

  it("lets inline styles override a tag's look", () => {
    expect(
      parse(
        '<b style="font-weight: normal">a<i style="font-style:normal">b</i></b>',
      ),
    ).toEqual({ text: "ab", textStyles: null });
  });

  it("doesn't keep black text, white or transparent highlights", () => {
    expect(
      parse(
        '<span style="color:#000000;background-color:transparent">a</span>' +
          '<span style="color:black;background:#fff">b</span>' +
          '<span style="background-color: rgba(0, 0, 0, 0)">c</span>' +
          '<span style="color: #e03131">d</span>',
      ),
    ).toEqual({
      text: "abcd",
      textStyles: [{ start: 3, end: 4, color: "#e03131" }],
    });
  });

  it("doesn't keep one gray all of the text is in, but keeps one color", () => {
    expect(
      parse('<p style="color: rgb(55, 53, 47)">Notion <b>text</b></p>'),
    ).toEqual({
      text: "Notion text",
      textStyles: [{ start: 7, end: 11, bold: true }],
    });
    expect(parse('<span style="color: #c2255c">pink</span>')).toEqual({
      text: "pink",
      textStyles: [{ start: 0, end: 4, color: "#c2255c" }],
    });
  });

  it("doesn't keep the page's gray beside a link or black text", () => {
    // (GitHub, MDN: a sentence with a link in it)
    expect(
      parse(
        '<p style="color: rgb(31, 35, 40)">See <a href="https://x.com" style="color: rgb(9,105,218)">this</a> page</p>',
      ),
    ).toEqual({
      text: "See this page",
      textStyles: [{ start: 4, end: 8, link: "https://x.com" }],
    });
    // (Wikipedia: a black heading over gray text)
    expect(
      parse(
        '<h2 style="color: rgb(0,0,0)">Title</h2><p style="color: rgb(32,33,34)">Body text</p>',
      ),
    ).toEqual({
      text: "Title\nBody text",
      textStyles: [{ start: 0, end: 5, bold: true, fontScale: 1.5 }],
    });
    // (a real color beside it is kept)
    expect(
      parse(
        '<p style="color: rgb(55, 53, 47)">Notion text with <span style="color: rgb(224, 62, 62)">red</span></p>',
      ),
    ).toEqual({
      text: "Notion text with red",
      textStyles: [{ start: 17, end: 20, color: "#e03e3e" }],
    });
    // (a gray word in black text is a color the text was given)
    expect(
      parse(
        '<p>Black body text and <span style="color: #868e96">gray</span></p>',
      ),
    ).toEqual({
      text: "Black body text and gray",
      textStyles: [{ start: 20, end: 24, color: "#868e96" }],
    });
  });

  it("doesn't keep a dark theme's text color and background", () => {
    const span = (style: string, text: string) =>
      `<span style="color: rgb(240, 246, 252); background-color: rgb(13, 17, 23); ${style}">${text}</span>`;
    expect(
      parse(
        `<p>${span("", "Some ")}${span("font-weight: 600", "bold")}${span(
          "",
          " text",
        )}</p>`,
      ),
    ).toEqual({
      text: "Some bold text",
      textStyles: [{ start: 5, end: 9, bold: true }],
    });
    expect(
      parse(
        `<p>${span(
          "",
          "Some ",
        )}<a href="https://x.com" style="color: rgb(68,147,248); background-color: rgb(13,17,23)">link</a>${span(
          "",
          " text",
        )}</p>`,
      ),
    ).toEqual({
      text: "Some link text",
      textStyles: [{ start: 5, end: 9, link: "https://x.com" }],
    });
    // (code from a dark editor theme: its syntax colors are light, for its
    // dark background, so none is kept; VS Code Dark+ as it copies)
    const vsCode = (lines: string[][]) =>
      `<meta charset='utf-8'><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo, Monaco, 'Courier New', monospace;font-weight: normal;font-size: 12px;line-height: 18px;white-space: pre;">${lines
        .map(
          (line) =>
            `<div>${line
              .map((piece) => {
                const [color, text] = piece.split("|");
                return `<span style="color: ${color};">${text}</span>`;
              })
              .join("")}</div>`,
        )
        .join("")}</div>`;
    expect(
      parse(
        vsCode([
          [
            "#569cd6|function",
            "#d4d4d4| ",
            "#dcdcaa|greet",
            "#d4d4d4|(",
            "#9cdcfe|name",
            "#d4d4d4|) {",
          ],
          [
            "#d4d4d4|  ",
            "#c586c0|return",
            "#d4d4d4| ",
            "#ce9178|'Hello '",
            "#d4d4d4| + ",
            "#9cdcfe|name",
            "#d4d4d4|;",
          ],
          ["#d4d4d4|}"],
        ]),
      ),
    ).toEqual({
      text: "function greet(name) {\n  return 'Hello ' + name;\n}",
      textStyles: null,
    });
    // (GitHub dark, with a highlighted word: nothing kept but the bold)
    const dark = (style: string, text: string) =>
      `<span style="color: rgb(230, 237, 243); background-color: rgb(13, 17, 23); ${style}">${text}</span>`;
    expect(
      parse(
        `<pre>${dark("color: rgb(255, 123, 114)", "const")}${dark(
          "",
          " x = ",
        )}${dark("color: rgb(121, 192, 255); font-weight: 600", "1")}${dark(
          "background-color: rgb(56, 139, 253)",
          "; // marked",
        )}</pre>`,
      ),
    ).toEqual({
      text: "const x = 1; // marked",
      textStyles: [{ start: 10, end: 11, bold: true }],
    });
    // (a highlight on some of the text is kept, a gray one too)
    expect(
      parse(
        'Plain text and <span style="background-color: #e9ecef">marked</span>',
      ),
    ).toEqual({
      text: "Plain text and marked",
      textStyles: [{ start: 15, end: 21, highlight: "#e9ecef" }],
    });
  });

  it("reads sizes against the size most of the text is in", () => {
    expect(
      parse(
        '<span style="font-size:11pt">body text </span>' +
          '<span style="font-size:22pt">big</span>' +
          '<span style="font-size:11pt"> more body</span>',
      ),
    ).toEqual({
      text: "body text big more body",
      textStyles: [{ start: 10, end: 13, fontScale: 2 }],
    });
  });

  it("clamps sizes to the bounds", () => {
    expect(
      parse(
        'a<span style="font-size: 50em">b</span><span style="font-size:1%">c</span>',
      )?.textStyles,
    ).toEqual([
      { start: 1, end: 2, fontScale: 4 },
      { start: 2, end: 3, fontScale: 0.25 },
    ]);
  });

  it("breaks lines at br and blocks, never into doubled blank lines", () => {
    expect(parse("<p>a</p><p>b</p>")).toEqual({
      text: "a\nb",
      textStyles: null,
    });
    expect(parse("<p><b>a</b></p><p>b</p>")?.text).toBe("a\nb");
    expect(
      parse("<div><b>a</b></div><div><div><p>b</p></div></div>")?.text,
    ).toBe("a\nb");
    expect(parse("<p><b>a</b></p><p><br></p><p>b</p>")?.text).toBe("a\n\nb");
    expect(parse("<b>a<br>b<br><br>c</b>")?.text).toBe("a\nb\n\nc");
    // (a br that ends a block makes no line of its own)
    expect(parse("<p><b>a</b><br></p><p>b</p>")?.text).toBe("a\nb");
    expect(parse("<h1>Title</h1><p>text</p>")?.text).toBe("Title\ntext");
  });

  it("keeps the spaces a fragment copied from inside a line starts and ends with", () => {
    expect(parse('<span style="color: rgb(255,0,0)"> world</span>')).toEqual({
      text: " world",
      textStyles: [{ start: 0, end: 6, color: "#ff0000" }],
    });
    expect(parse("<span> is </span><b>very</b><span> good </span>")).toEqual({
      text: " is very good ",
      textStyles: [{ start: 4, end: 8, bold: true }],
    });
    // (once, however many)
    expect(parse("<span>  \n </span><b>a</b> \n ")?.text).toBe(" a ");
    // a block's own edges aren't the fragment's
    expect(parse("\n<p> <b>a</b> </p>\n")?.text).toBe("a");
    expect(parse("<div> <b>a</b></div> <p>b </p> ")?.text).toBe("a\nb");
    // the plain text, when there is one, says whether they're there
    expect(
      parseHTMLToRichText(
        "<span> is </span><b>very</b><span> good </span>",
        "is very good",
      )?.text,
    ).toBe("is very good");
    expect(
      parseHTMLToRichText(
        "<span> is </span><b>very</b><span> good </span>",
        " is very good\n",
      )?.text,
    ).toBe(" is very good");
  });

  it("spaces paragraphs apart as the plain text does", () => {
    // (a browser's text/plain for <p>s, which an unstyled paste gives)
    expect(parseHTMLToRichText("<p>a</p><p><b>b</b></p>", "a\n\nb")).toEqual({
      text: "a\n\nb",
      textStyles: [{ start: 3, end: 4, bold: true }],
    });
    expect(
      parseHTMLToRichText(
        "<h2>Title</h2><p>Some <i>text</i></p><ul><li>one</li><li>two</li></ul>",
        "Title\n\nSome text\n\none\ntwo\n",
      ),
    ).toEqual({
      text: "Title\n\nSome text\n\n- one\n- two",
      textStyles: [
        { start: 0, end: 5, bold: true, fontScale: 1.5 },
        { start: 12, end: 16, italic: true },
      ],
    });
    // no blank lines in the plain text (Google Docs, Word): none added
    expect(
      parseHTMLToRichText("<p>a</p><p><b>b</b></p>", "a\r\nb\r\n")?.text,
    ).toBe("a\nb");
    // never fewer than the HTML has
    expect(
      parseHTMLToRichText("<p>a</p><p><br></p><p><b>b</b></p>", "a\nb")?.text,
    ).toBe("a\n\nb");
    // lines that don't match: left as read
    expect(parseHTMLToRichText("<p>a</p><p><b>b</b></p>", "x\n\ny")?.text).toBe(
      "a\nb",
    );
    expect(
      parseHTMLToRichText("<p>a</p><p><b>b</b></p>", "a\n\nb\n\nc")?.text,
    ).toBe("a\nb");
    // without a plain text: single breaks, as before
    expect(parse("<p>a</p><p><b>b</b></p>")?.text).toBe("a\nb");
  });

  it("collapses whitespace as HTML does", () => {
    expect(
      parse("<p>\n  <b>a</b>   b\n\t c  </p>\n\n  <p>  d  </p>  ")?.text,
    ).toBe("a b c\nd");
    expect(parse("<b>a</b> <i>b</i>")?.text).toBe("a b");
    expect(parse("<b>a&nbsp;&nbsp;b</b>")?.text).toBe("a  b");
    expect(
      parse('<span style="white-space: pre-wrap"><b>a  b\n c</b></span>')?.text,
    ).toBe("a  b\n c");
    expect(parse("<pre><b>a  b\n  c</b></pre>")?.text).toBe("a  b\n  c");
  });

  it("gives list items markers", () => {
    expect(
      parse(
        "<ul><li><b>one</b></li><li>two<ul><li>nested</li></ul></li></ul>" +
          "<ol><li>first</li><li><p>second</p></li></ol>" +
          '<ol start="5"><li>fifth</li></ol>',
      )?.text,
    ).toBe("- one\n- two\n    - nested\n1. first\n2. second\n5. fifth");
  });

  it("caps how deep a list item is indented, whatever the HTML says", () => {
    // (an aria-level the page doesn't show, or Word's levelN, could ask for
    // a text of gigabytes)
    const deepest = `${"    ".repeat(8)}- `;
    for (const html of [
      '<ul><li aria-level="10000000"><b>x</b></li></ul>',
      '<ul><li aria-level="1000000000"><b>x</b></li></ul>',
      '<p style="mso-list:l0 level1000000000 lfo1"><span style="mso-list:Ignore">·</span><b>x</b></p>',
      `${"<ul><li>".repeat(40)}<b>x</b>${"</li></ul>".repeat(40)}`,
    ]) {
      expect(parse(html)?.text.split("\n").pop()).toBe(`${deepest}x`);
    }
  });

  it("reads headings as bold and bigger", () => {
    expect(parse("<h1>Big</h1><p>text</p>")).toEqual({
      text: "Big\ntext",
      textStyles: [{ start: 0, end: 3, bold: true, fontScale: 2 }],
    });
  });

  it("puts table cells a space apart, rows on lines", () => {
    expect(
      parse(
        "<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>",
      ),
    ).toEqual({
      text: "a b\nc d",
      textStyles: [{ start: 0, end: 3, bold: true }],
    });
  });

  it("keeps only http(s) and mailto links, absolute", () => {
    const linkOf = (href: string) =>
      parse(`<a href="${href}">x</a>`)?.textStyles?.[0]?.link;
    expect(linkOf("https://example.com")).toBe("https://example.com");
    expect(linkOf("mailto:a@example.com")).toBe("mailto:a@example.com");
    // eslint-disable-next-line no-script-url
    expect(linkOf("javascript:alert(1)")).toBe(undefined);
    expect(linkOf(" JaVaScRiPt:alert(1)")).toBe(undefined);
    expect(linkOf("&#106;avascript:alert(1)")).toBe(undefined);
    expect(linkOf("java\tscript:alert(1)")).toBe(undefined);
    expect(linkOf("data:text/html,<script>alert(1)</script>")).toBe(undefined);
    expect(linkOf("vbscript:msgbox(1)")).toBe(undefined);
    expect(linkOf("/relative")).toBe(undefined);
    expect(linkOf("file:///etc/passwd")).toBe(undefined);
  });

  it("draws a link as a link: its own color and underline aren't kept", () => {
    // (Google Docs' links)
    expect(
      parse(
        '<a href="https://example.com" style="text-decoration:none"><span style="color:#1155cc;text-decoration:underline">link</span></a> after',
      ),
    ).toEqual({
      text: "link after",
      textStyles: [{ start: 0, end: 4, link: "https://example.com" }],
    });
  });

  describe("never runs or keeps what isn't text", () => {
    afterEach(() => {
      delete (window as any).__xss;
    });

    it("skips scripts, styles and handlers, runs nothing", async () => {
      const result = parse(
        [
          "<style>b { color: red } </style>",
          "<script>window.__xss = 1</script>",
          '<img src="x" onerror="window.__xss = 2">',
          "<svg><script>window.__xss = 3</script></svg>",
          '<b onmouseover="window.__xss = 4">a</b>',
          '<iframe src="javascript:window.__xss = 5"></iframe>',
          '<a href="javascript:window.__xss = 6">b</a>',
          '<span style="background:url(javascript:window.__xss=7)">c</span>',
          '<span style="color: red; background: expression(alert(1))">d</span>',
        ].join(""),
      );
      // (an image's error handler would run on a task)
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect((window as any).__xss).toBe(undefined);
      expect(result).toEqual({
        text: "abcd",
        textStyles: [
          { start: 0, end: 1, bold: true },
          { start: 3, end: 4, color: "red" },
        ],
      });
    });

    it("puts nothing into the page", () => {
      const before = document.body.innerHTML;
      parse('<b id="pasted-probe">a</b><img src="x">');
      expect(document.getElementById("pasted-probe")).toBe(null);
      expect(document.body.innerHTML).toBe(before);
    });

    it("never writes a style value that could break out of the attribute", () => {
      const html = richTextToHTML("ab", [
        { start: 0, end: 1, color: 'red" onmouseover="alert(1)' },
        { start: 1, end: 2, highlight: "red;background:url(x)" },
      ]);
      expect(html).not.toContain("onmouseover");
      expect(html).not.toContain("url(");
      expect(parse(html)).toEqual({ text: "ab", textStyles: null });
    });
  });

  describe("other apps' clipboards", () => {
    it("Google Docs: its outer bold-normal wrapper doesn't make it bold", () => {
      const span = (style: string, text: string) =>
        `<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;${style}">${text}</span>`;
      const html =
        `${
          '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c4d-7fff-1234-5678-9abcdef01234">' +
          '<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">'
        }${span("", "Hello ")}${span("font-weight:700;", "bold")}${span(
          "",
          " and ",
        )}${span("font-style:italic;", "italic")}${span("", " and ")}${span(
          "color:#ff0000;",
          "red",
        )}</p><br>` +
        `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">${span(
          "font-size:20pt;",
          "Heading",
        )}</p>` +
        `<ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">` +
        `<li dir="ltr" style="list-style-type:disc;font-size:11pt;font-family:Arial,sans-serif;color:#000000;" aria-level="1"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation">${span(
          "",
          "item",
        )}</p></li>` +
        `<li dir="ltr" style="list-style-type:circle;" aria-level="2"><p dir="ltr" role="presentation">${span(
          "text-decoration:underline;-webkit-text-decoration-skip:none;text-decoration-skip-ink:none;",
          "nested",
        )}</p></li></ul>` +
        `<p dir="ltr"><a href="https://www.google.com/" style="text-decoration:none;">${span(
          "color:#1155cc;text-decoration:underline;",
          "a link",
        )}</a></p></b>` +
        `<br class="Apple-interchange-newline">`;
      expect(parse(html)).toEqual({
        text: "Hello bold and italic and red\n\nHeading\n- item\n    - nested\na link",
        textStyles: [
          { start: 6, end: 10, bold: true },
          { start: 15, end: 21, italic: true },
          { start: 26, end: 29, color: "#ff0000" },
          { start: 31, end: 38, fontScale: 1.818 },
          { start: 52, end: 58, underline: true },
          { start: 59, end: 65, link: "https://www.google.com/" },
        ],
      });
    });

    it("Word: its lists, empty paragraphs and markup give sensible text", () => {
      const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=Generator content="Microsoft Word 15">
<style>
<!--
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal
	{margin:0in;
	font-size:12.0pt;
	font-family:"Calibri",sans-serif;}
-->
</style>
<!--[if gte mso 9]><xml>
 <o:shapedefaults v:ext="edit" spidmax="1026"/>
</xml><![endif]-->
</head>
<body lang=EN-US style='tab-interval:.5in;word-wrap:break-word'>
<!--StartFragment-->
<p class=MsoNormal>Hello <b>bold</b> and <i>italic</i><span
style='mso-spacerun:yes'>&nbsp; </span>text and <span style='color:#C00000'>red</span><o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span
style='font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:
Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
</span></span></span><![endif]>First item<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='margin-left:1.0in;mso-add-space:auto;
text-indent:-.25in;mso-list:l0 level2 lfo1'><![if !supportLists]><span
style='font-family:"Courier New";mso-fareast-font-family:"Courier New"'><span
style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;
</span></span></span><![endif]>Nested item<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l1 level1 lfo2'><![if !supportLists]><span
style='mso-bidi-font-family:Calibri'><span style='mso-list:Ignore'>1.<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Numbered<o:p></o:p></p>
<!--EndFragment-->
</body>
</html>`;
      expect(parse(html)).toEqual({
        text: "Hello bold and italic  text and red\n\n- First item\n    - Nested item\n1. Numbered",
        textStyles: [
          { start: 6, end: 10, bold: true },
          { start: 15, end: 21, italic: true },
          { start: 32, end: 35, color: "#c00000" },
        ],
      });
    });

    it("Pages and TextEdit: class styles aren't read, tags are", () => {
      const html = `<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">
<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<style type="text/css">
p.p1 {margin: 0.0px 0.0px 0.0px 0.0px; font: 12.0px Helvetica}
span.s1 {font-kerning: none}
</style>
</head>
<body>
<p class="p1"><span class="s1">Plain <b>bold</b><span class="Apple-converted-space">&nbsp; </span>end</span></p>
<p class="p1"><span class="s1"><i>Second</i><span class="Apple-tab-span" style="white-space:pre">	</span>line</span></p>
</body>
</html>`;
      expect(parse(html)).toEqual({
        // (a tab is 8 spaces, as typed in the editor)
        text: "Plain bold  end\nSecond        line",
        textStyles: [
          { start: 6, end: 10, bold: true },
          { start: 16, end: 22, italic: true },
        ],
      });
    });

    it("Notion", () => {
      const html =
        '<meta charset="utf-8"><h2>Heading</h2><p>Some <strong>bold</strong> and <code>code</code>.</p><ul><li>One</li><li>Two</li></ul><ol><li>A</li></ol>';
      expect(parse(html)).toEqual({
        text: "Heading\nSome bold and code.\n- One\n- Two\n1. A",
        textStyles: [
          { start: 0, end: 7, bold: true, fontScale: 1.5 },
          { start: 13, end: 17, bold: true },
        ],
      });
    });
  });

  it("reads a very large paste", () => {
    const paragraphs = 5000;
    const html = Array.from(
      { length: paragraphs },
      (_, i) =>
        `<p><b>bold ${i}</b> plain <span style="color:#e03131">red</span></p>`,
    ).join("");
    const start = performance.now();
    const result = parse(html)!;
    expect(performance.now() - start).toBeLessThan(5000);
    expect(result.text.split("\n")).toHaveLength(paragraphs);
    expect(result.textStyles).toHaveLength(paragraphs * 2);
    expect(result.text.startsWith("bold 0 plain red\nbold 1 plain red")).toBe(
      true,
    );
  }, 30_000);

  it("reads deeply nested HTML", () => {
    const depth = 2000;
    const html = `${"<span>".repeat(depth)}<b>deep</b>${"</span>".repeat(
      depth,
    )}`;
    expect(parse(html)?.text).toBe("deep");
  }, 30_000);

  it("gives null for no text", () => {
    expect(parse("")).toBe(null);
    expect(parse("<p> </p><br><img src=x>")).toBe(null);
  });
});

describe("copying rich text", () => {
  const styles: TextStyles = [
    { start: 0, end: 2, bold: true },
    { start: 3, end: 5, italic: true, underline: true, strikethrough: true },
    { start: 6, end: 8, color: "#e03131", highlight: "#ffec99" },
    { start: 9, end: 11, fontScale: 1.5 },
    { start: 12, end: 14, link: "https://example.com/?a=1&b=<2>" },
  ];
  const text = "ab cd ef gh ij\n<k> & 'l'  m";

  it("writes HTML from the ranges, escaped", () => {
    expect(richTextToHTML(text, styles)).toBe(
      '<meta charset="utf-8"><div style="white-space: pre-wrap;">' +
        "<b>ab</b> <i><u><s>cd</s></u></i> " +
        '<span style="color: #e03131; background-color: #ffec99">ef</span> ' +
        '<span style="font-size: 1.5em">gh</span> ' +
        '<a href="https://example.com/?a=1&amp;b=&lt;2&gt;">ij</a>' +
        "<br>&lt;k&gt; &amp; &#39;l&#39;  m</div>",
    );
  });

  it("writes only safe links", () => {
    expect(
      // eslint-disable-next-line no-script-url
      richTextToHTML("ab", [{ start: 0, end: 2, link: "javascript:alert(1)" }]),
    ).not.toContain("<a");
  });

  it("reads its own HTML back as it was", () => {
    expect(parse(richTextToHTML(text, styles))).toEqual({
      text,
      textStyles: styles,
    });
  });

  it("writes all three formats for styled text, plain text otherwise", () => {
    const data = getRichTextClipboardData(text, styles, 1, 4);
    expect(data[MIME_TYPES.text]).toBe("b c");
    expect(JSON.parse(data[MIME_TYPES.excalidrawRichText])).toEqual({
      text: "b c",
      textStyles: [
        { start: 0, end: 1, bold: true },
        {
          start: 2,
          end: 3,
          italic: true,
          underline: true,
          strikethrough: true,
        },
      ],
    });
    expect(data[MIME_TYPES.html]).toContain("<b>b</b>");
    expect(getRichTextClipboardData(text, styles, 2, 3)).toEqual({
      [MIME_TYPES.text]: " ",
    });
  });

  it("reads our own MIME type, sanitized", () => {
    expect(
      parseRichClipboardJSON(
        JSON.stringify({
          text: "ab\tc",
          textStyles: [
            // eslint-disable-next-line no-script-url
            { start: 0, end: 1, bold: true, link: "javascript:alert(1)" },
            { start: 1, end: 99, fontScale: 100 },
            { start: "x", end: 2, italic: true },
            "garbage",
          ],
        }),
      ),
    ).toEqual({
      text: "ab        c",
      textStyles: [
        { start: 0, end: 1, bold: true },
        { start: 1, end: 11, fontScale: 4 },
      ],
    });
    expect(parseRichClipboardJSON("not json")).toBe(null);
    expect(parseRichClipboardJSON('{"text": 1}')).toBe(null);
  });

  it("prefers our own MIME type, then HTML, and only when styled", () => {
    const types: Record<string, string> = {
      [MIME_TYPES.excalidrawRichText]: serializeRichClipboardText("own", [
        { start: 0, end: 3, italic: true },
      ]),
      [MIME_TYPES.html]: "<b>html</b>",
      [MIME_TYPES.text]: "plain",
    };
    const read = () => getRichTextFromClipboard((type) => types[type]);
    expect(read()?.text).toBe("own");
    delete types[MIME_TYPES.excalidrawRichText];
    expect(read()?.text).toBe("html");
    types[MIME_TYPES.html] = "<p>unstyled</p>";
    expect(read()).toBe(null);
    types[MIME_TYPES.excalidrawRichText] = serializeRichClipboardText(
      "own",
      null,
    );
    types[MIME_TYPES.html] = "<b>html</b>";
    // (our own, unstyled: it pastes as plain text)
    expect(read()).toBe(null);
  });

  it("gives null, for a plain paste, when reading the HTML fails", () => {
    const spy = vi
      .spyOn(DOMParser.prototype, "parseFromString")
      .mockImplementation(() => {
        // (a document whose walk throws)
        return {
          body: {
            get firstChild(): Node {
              throw new RangeError("Invalid string length");
            },
          },
        } as unknown as Document;
      });
    try {
      expect(
        getRichTextFromClipboard(
          (type) =>
            ({
              [MIME_TYPES.html]: "<b>html</b>",
              [MIME_TYPES.text]: "html",
            }[type]),
        ),
      ).toBe(null);
    } finally {
      spy.mockRestore();
    }
  });
});
