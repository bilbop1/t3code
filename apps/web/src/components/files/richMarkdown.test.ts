import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vite-plus/test";

import { richMarkdownDocument } from "./richMarkdown";
import { markdownExtensions, PreservedMarkdown } from "./richMarkdownExtensions";

const schema = getSchema([...markdownExtensions, PreservedMarkdown]);
const fixture = [
  "\uFEFF---",
  "title: 'Caf\u00e9 \u{1f319}'",
  "tags: [x, y]",
  "---",
  "",
  "# Notes",
  "",
  "Paragraph one with __bold__ and _italics_.",
  "",
  "Paragraph two.",
  "",
  "| left | right |",
  "| :--- | ---: |",
  "| 1 | 2 |",
  "",
  "```mermaid",
  "graph TD",
  "  A-->B",
  "```",
  "",
  "~~~ts title=demo",
  "const ok = true;  ",
  "~~~",
  "",
  "- [ ] todo",
  "- [X] complete",
  "",
  "> [!NOTE]",
  "> Leave me alone.",
  "",
  "<details open>",
  "<summary>Raw HTML</summary>",
  "</details>",
  "",
  '[link](docs/a.md "Title") and ~~old~~ and `abc`.',
  "",
  "Ref[^1]",
  "",
  "[^1]: A footnote.",
  "",
  "---",
  "",
];

function replace(source: string, needle: string, replacement: string) {
  const { doc, write } = richMarkdownDocument(schema, source, true);
  doc.check();
  expect(write(doc)).toBe(source);
  let pos = -1;
  doc.descendants((node, start) => {
    if (node.isText && node.text!.includes(needle)) pos = start + node.text!.indexOf(needle);
  });
  expect(pos).toBeGreaterThanOrEqual(0);
  const tr = EditorState.create({ doc }).tr.insertText(replacement, pos, pos + needle.length);
  return write(tr.doc);
}

describe("editable Markdown source boundaries", () => {
  it.each(["\n", "\r\n", "\r"])("changes just paragraph two with %j line endings", (eol) => {
    const source = fixture.join(eol);
    expect(replace(source, "two", "three")).toBe(source.replace("two", "three"));
  });
  it.each([
    ["#### Heading ###", "Heading"],
    ["Setext heading\n======", "heading"],
    ['**bold** _em_ ~~strike~~ `code` [link](a.md "A")', "link"],
    ["+ [ ] pending\n+ [X] done", "done"],
    ["* first\n* second", "second"],
    ["3) one\n4) two", "one"],
    ["> A quote", "quote"],
    ["~~~ts title=demo\r\nlet a = 1;\r\n~~~", "let"],
    ["  ---\r\n\nJust text.\r\n\n\nTail  \n", "Just"],
    ["---\ntitle: 'abc'\n...\n\n\u{1f319} hello\n\nhello again", "again"],
  ])("keeps original syntax around %j", (source, needle) => {
    expect(replace(source, needle, "edit")).toBe(source.replace(needle, "edit"));
  });
  it("does not duplicate the header when inserting a block before the first heading", () => {
    const source = "---\ntitle: Notes\n---\n\n# Heading";
    const { doc, write } = richMarkdownDocument(schema, source, true);
    const paragraph = schema.node("paragraph", null, schema.text("Intro"));
    expect(write(EditorState.create({ doc }).tr.insert(0, paragraph).doc)).toBe(
      source.replace("# Heading", "Intro\n\n# Heading"),
    );
  });
  it("allows typing in an empty file and after a header alone", () => {
    for (const source of ["", "---\r\nx: 1\r\n---"]) {
      const { doc, write } = richMarkdownDocument(schema, source, true);
      expect(write(EditorState.create({ doc }).tr.insertText("Text", 1).doc)).toBe(
        source ? source + "\r\nText" : "Text",
      );
    }
  });
  it("protects unsupported syntax as indivisible source", () => {
    const { doc } = richMarkdownDocument(schema, fixture.join("\n"), true);
    const raw: string[] = [];
    doc.forEach((node) => {
      if (node.type.name === "preservedMarkdown") raw.push(node.attrs.source);
    });
    expect(raw).toEqual(
      expect.arrayContaining([
        expect.stringContaining("| left"),
        expect.stringContaining("mermaid"),
        expect.stringContaining("[!NOTE]"),
        expect.stringContaining("<details"),
        expect.stringContaining("[^1]:"),
      ]),
    );
  });
  it("retains backticks typed into inline code", () => {
    expect(replace("See `code`.", "code", "a`b")).toBe("See ``a`b``.");
  });
  it("grows the fence when a pasted line would close it", () => {
    expect(replace("```js\nx\n```", "x", "a\n```\nb")).toBe("````js\na\n```\nb\n````");
  });
  it("keeps frontmatter even when the entire body is replaced", () => {
    const source = "---\r\nx: 1\r\n---\r\n\r\nBody";
    expect(replace(source, "Body", "Changed")).toBe(source.replace("Body", "Changed"));
  });
});
