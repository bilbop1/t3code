import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import type { JSONContent } from "@tiptap/core";
import { type Mark, type Node, type Schema } from "@tiptap/pm/model";

type Block = ReturnType<typeof parseMarkdownWithMath>["children"][number];
type Inline = Extract<Block, { type: "paragraph" }>["children"][number];

const delimiters: Record<string, string> = { bold: "**", italic: "*", strike: "~~", code: "`" };

function inlineMarkdown(node: Node) {
  let value = "";
  let active: readonly Mark[] = [];
  const transition = (marks: readonly Mark[]) => {
    let common = 0;
    while (marks[common] && active[common]?.eq(marks[common]!)) common++;
    for (const mark of active.slice(common).reverse()) {
      value += mark.attrs.close ?? delimiters[mark.type.name];
    }
    for (const mark of marks.slice(common)) {
      value += mark.attrs.open ?? delimiters[mark.type.name];
    }
    active = marks;
  };
  node.forEach((child) => {
    const code = child.marks.find((mark) => mark.type.name === "code");
    if (code && child.textContent.includes("`")) {
      transition(child.marks.filter((mark) => mark !== code));
      const runs = child.textContent.match(/`+/g) ?? [];
      const width = runs.reduce(
        (max, run) => Math.max(max, run.length + 1),
        code.attrs.open?.length ?? 1,
      );
      const ticks = "`".repeat(width);
      const padding = /^`|`$/u.test(child.textContent) ? " " : "";
      value += ticks + padding + child.textContent + padding + ticks;
      return;
    }
    transition(child.marks);
    value += child.type.name === "hardBreak" ? "  \n" : child.textContent;
  });
  transition([]);
  return value;
}

function markdown(node: Node): string {
  const children: string[] = [];
  const attrs = node.attrs;
  switch (node.type.name) {
    case "preservedMarkdown":
      return attrs.source;
    case "paragraph":
      return inlineMarkdown(node);
    case "heading":
      return (
        (attrs.prefix ?? "#".repeat(attrs.level) + " ") +
        inlineMarkdown(node) +
        (attrs.suffix ?? "")
      );
    case "horizontalRule":
      return attrs.prefix ?? "---";
    case "codeBlock": {
      const fence = attrs.prefix ?? "```" + (attrs.language ?? "");
      const marker = fence.match(/^`+|^~+/u)![0];
      // An inserted closing fence must stay part of the code.
      const runs = node.textContent.match(
        marker[0] === "~" ? /^ {0,3}~+[ \t]*$/gm : /^ {0,3}`+[ \t]*$/gm,
      );
      const width = (runs ?? []).reduce(
        (n, line) => Math.max(n, line.trim().length + 1),
        marker.length,
      );
      const safe = marker[0]!.repeat(width);
      const close = width === marker.length ? (attrs.suffix ?? marker) : safe;
      return (
        safe +
        fence.slice(marker.length) +
        "\n" +
        node.textContent +
        (node.textContent ? "\n" : "") +
        close
      );
    }
    case "blockquote":
      node.forEach((child) => children.push(markdown(child)));
      return children.join("\n\n").replace(/^/gm, "> ");
    case "bulletList":
    case "orderedList":
    case "taskList":
      node.forEach((item, _, index) => {
        const bullet =
          item.attrs.prefix ??
          (node.type.name === "orderedList" ? attrs.start + index + ". " : "- ");
        const check =
          item.type.name === "taskItem"
            ? item.attrs.checked
              ? item.attrs.upper
                ? "[X] "
                : "[x] "
              : "[ ] "
            : "";
        const body: string[] = [];
        item.forEach((child) => body.push(markdown(child)));
        children.push(
          bullet + check + body.join("\n").replaceAll("\n", "\n" + " ".repeat(bullet.length)),
        );
      });
      return children.join("\n");
    default:
      throw new Error("Unsupported Markdown node " + node.type.name);
  }
}

function parseBlock(block: Block, source: string): JSONContent | null {
  const raw = (node: Block | Inline) =>
    source.slice(node.position!.start.offset!, node.position!.end.offset!);
  const text = raw(block);
  function inline(
    nodes: readonly Inline[],
    marks: NonNullable<JSONContent["marks"]> = [],
  ): JSONContent[] | null {
    const result: JSONContent[] = [];
    for (const node of nodes) {
      if (node.type === "text") {
        result.push({ type: "text", text: raw(node), marks });
      } else if (node.type === "inlineCode") {
        const fence = raw(node).match(/^`+/u)![0];
        result.push({
          type: "text",
          text: node.value,
          marks: [...marks, { type: "code", attrs: { open: fence, close: fence } }],
        });
      } else if (
        node.type === "strong" ||
        node.type === "emphasis" ||
        node.type === "delete" ||
        node.type === "link"
      ) {
        if (!node.children.length) return null;
        const type =
          node.type === "strong"
            ? "bold"
            : node.type === "emphasis"
              ? "italic"
              : node.type === "delete"
                ? "strike"
                : "markdownLink";
        const open = source.slice(
          node.position!.start.offset!,
          node.children[0]!.position!.start.offset!,
        );
        const close = source.slice(
          node.children.at(-1)!.position!.end.offset!,
          node.position!.end.offset!,
        );
        const nested = inline(node.children, [...marks, { type, attrs: { open, close } }]);
        if (!nested) return null;
        result.push(...nested);
      } else return null;
    }
    return result;
  }
  if (block.type === "paragraph" || block.type === "heading") {
    const content = inline(block.children);
    if (!content) return null;
    if (block.type === "paragraph") return { type: "paragraph", content };
    const prefix = text.match(/^#{1,6}[ \t]*/u)?.[0] ?? "";
    const suffix = block.children.length
      ? source.slice(block.children.at(-1)!.position!.end.offset!, block.position!.end.offset!)
      : "";
    return { type: "heading", attrs: { level: block.depth, prefix, suffix }, content };
  }
  if (block.type === "thematicBreak") return { type: "horizontalRule", attrs: { prefix: text } };
  if (block.type === "code" && !/^(mermaid|math)$/i.test(block.lang ?? "")) {
    const prefix = text.match(/^(?:`{3,}|~{3,})[^\r\n]*/u)?.[0];
    const suffix = text.match(/(?:^|\n)( {0,3}(?:`{3,}|~{3,})[ \t]*)$/u)?.[1];
    if (!prefix || !suffix) return null;
    return {
      type: "codeBlock",
      attrs: { prefix, suffix, language: block.lang },
      content: block.value ? [{ type: "text", text: block.value.replace(/\r\n?/g, "\n") }] : [],
    };
  }
  if (block.type === "blockquote" && !/^>\s*\[!/u.test(text)) {
    const content = block.children.map((child) => parseBlock(child, source));
    if (!content.length || !content.every((child) => child !== null)) return null;
    return { type: "blockquote", content };
  }
  if (block.type === "list") {
    const tasks = block.children.every((item) => item.checked != null);
    const content: JSONContent[] = [];
    for (const item of block.children) {
      if ((item.checked != null) !== tasks || item.children[0]?.type !== "paragraph") return null;
      const children = item.children.map((child) => parseBlock(child, source));
      if (!children.every((child) => child !== null)) return null;
      const itemText = raw(item);
      const prefix = itemText.match(/^(?:[-+*]|\d+[.)])[ \t]+/u)?.[0];
      content.push({
        type: tasks ? "taskItem" : "listItem",
        attrs: { prefix, checked: item.checked, upper: itemText.startsWith(prefix + "[X]") },
        content: children,
      });
    }
    return {
      type: tasks ? "taskList" : block.ordered ? "orderedList" : "bulletList",
      attrs: { start: block.start },
      content,
    };
  }
  return null;
}

// Only opt a block into rich editing if the actual schema can write it back byte for byte.
// Everything between blocks (including the masked YAML header) lives outside the editable text.
export function richMarkdownDocument(schema: Schema, source: string, first: boolean) {
  const masked = first ? maskMarkdownFrontmatter(source) : source;
  const input = masked.replace(/^\uFEFF/u, " ");
  const eol = source.match(/\r\n?|\n/u)?.[0] ?? "\n";
  const original: { node: Node; raw: string; gap: string }[] = [];
  let end = 0;
  let firstOffset = source.length;
  for (const block of parseMarkdownWithMath(input).children) {
    const start = block.position!.start.offset!;
    if (!original.length) firstOffset = start;
    const raw = source.slice(start, block.position!.end.offset!);
    const gap = original.length ? source.slice(end, start) : "";
    end = block.position!.end.offset!;
    const id = original.length;
    let node: Node | null = null;
    try {
      const json = parseBlock(block, source);
      node = json && schema.nodeFromJSON({ ...json, attrs: { ...json.attrs, origin: id } });
      node?.check();
    } catch {
      // The source may contain nested marks or containers outside the editor schema.
      node = null;
    }
    if (!node || markdown(node).replace(/\r\n?|\n/g, eol) !== raw) {
      node = schema.node("preservedMarkdown", { source: raw, origin: id });
    }
    original.push({ node, raw, gap });
  }
  const prefix = source.slice(0, firstOffset);
  const nodes = original.map((entry) => entry.node);
  if (!nodes.length || nodes.at(-1)?.isAtom) nodes.push(schema.node("paragraph", { origin: -1 }));
  const doc = schema.node("doc", null, nodes);
  const write = (updated: Node) => {
    if (updated.eq(doc)) return source;
    let output = prefix;
    updated.forEach((node, _, index) => {
      const entry = original[node.attrs.origin];
      const untouched = entry?.node.eq(node);
      if (index && node.attrs.origin === -1 && !node.content.size) return;
      if (index) output += entry?.gap || eol + eol;
      else if (!original.length && source && !/[\r\n]$/u.test(source)) output += eol;
      output += entry && untouched ? entry.raw : markdown(node).replace(/\r\n?|\n/g, eol);
    });
    return output + (original.length ? source.slice(end) : "");
  };
  return { doc, write };
}
