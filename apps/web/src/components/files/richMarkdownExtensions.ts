import { Extension, Mark, Node } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Plugin } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";

const sourceAttribute = { default: null, rendered: false, keepOnSplit: false };

const SourceSyntax = Extension.create({
  name: "markdownSyntax",
  addGlobalAttributes() {
    return [
      {
        types: [
          "paragraph",
          "heading",
          "blockquote",
          "bulletList",
          "orderedList",
          "taskList",
          "codeBlock",
          "horizontalRule",
          "preservedMarkdown",
        ],
        attributes: { origin: sourceAttribute },
      },
      {
        types: ["heading", "horizontalRule", "codeBlock", "listItem", "taskItem"],
        attributes: { prefix: sourceAttribute, suffix: sourceAttribute, upper: sourceAttribute },
      },
      {
        types: ["bold", "italic", "strike", "code", "markdownLink"],
        attributes: { open: sourceAttribute, close: sourceAttribute },
      },
    ];
  },
});

export const PreservedMarkdown = Node.create({
  name: "preservedMarkdown",
  group: "block",
  atom: true,
  selectable: false,
  isolating: true,
  addAttributes: () => ({ source: sourceAttribute }),
  renderHTML: ({ node }) => ["pre", {}, node.attrs.source],
  renderText: ({ node }) => node.attrs.source,
  // A cross-block selection, Backspace or drag must never discard opaque source.
  addProseMirrorPlugins() {
    const preserved = (doc: import("@tiptap/pm/model").Node) => {
      const ids: number[] = [];
      doc.descendants((node) => {
        if (node.type.name === this.name) ids.push(node.attrs.origin);
      });
      return ids.join(",");
    };
    return [
      new Plugin({
        filterTransaction(tr, state) {
          return !tr.docChanged || preserved(tr.doc) === preserved(state.doc);
        },
      }),
    ];
  },
});

export const markdownExtensions = [
  StarterKit.configure({
    link: false,
    underline: false,
    trailingNode: false,
    dropcursor: false,
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  SourceSyntax,
  Mark.create({
    name: "markdownLink",
    inclusive: true,
    renderHTML: () => ["span", { class: "text-primary underline underline-offset-2" }, 0],
  }),
];
