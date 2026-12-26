import { getSchema } from "@tiptap/core";
import { AllSelection } from "@tiptap/pm/state";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type NodeViewProps,
} from "@tiptap/react";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { useGT } from "gt-react";
import ChatMarkdown from "~/components/ChatMarkdown";
import { FileMarkdownPreview, fileMarkdownBaseDir } from "./FileMarkdownPreview";
import { richMarkdownDocument } from "./richMarkdown";
import { markdownExtensions, PreservedMarkdown } from "./richMarkdownExtensions";

type Preview = ComponentProps<typeof FileMarkdownPreview>;
const PreviewContext = createContext<Preview | null>(null);

function PreservedBlock({ node }: NodeViewProps) {
  const preview = useContext(PreviewContext)!;
  return (
    <NodeViewWrapper contentEditable={false}>
      <ChatMarkdown
        text={node.attrs.source}
        cwd={preview.cwd}
        imageBaseDir={fileMarkdownBaseDir(preview.cwd, preview.relativePath)}
        threadRef={preview.threadRef}
        workspaceMutationId={preview.workspaceMutationId}
        className="my-2"
      />
    </NodeViewWrapper>
  );
}

const extensions = [
  ...markdownExtensions,
  PreservedMarkdown.extend({
    addNodeView: () => ReactNodeViewRenderer(PreservedBlock),
  }),
];
const schema = getSchema(extensions);

type EditProps = {
  preview: Preview;
  source: string;
  start: number;
  wholeFile: string;
  onEdit: (start: number, previous: string, next: string) => boolean;
};
type Click = { x: number; y: number; text?: string; offset?: number; occurrence?: number };

// Switching from ChatMarkdown to ProseMirror can reflow content above the click.
// Resolve the original text and character before replacing the DOM.
function clickPosition(event: MouseEvent<HTMLDivElement>, target: Element): Click {
  const point = { x: event.clientX, y: event.clientY };
  const selector = "p,h1,h2,h3,h4,h5,h6,li,pre";
  const block = target.closest(selector);
  if (!block) return point;
  const doc = event.currentTarget.ownerDocument;
  const caret = doc.caretPositionFromPoint(point.x, point.y);
  if (!caret || !block.contains(caret.offsetNode)) return point;
  const range = doc.createRange();
  range.selectNodeContents(block);
  range.setEnd(caret.offsetNode, caret.offset);
  const text = block.textContent.trim();
  const offset =
    range.toString().length - (block.textContent.length - block.textContent.trimStart().length);
  let occurrence = 0;
  for (const previous of event.currentTarget.querySelectorAll(selector)) {
    if (previous === block) break;
    if (previous.textContent.trim() === text && !previous.contains(block)) occurrence++;
  }
  return { ...point, text, occurrence, offset: Math.max(0, offset) };
}

export function EditableMarkdownChunk(props: EditProps) {
  const [click, setClick] = useState<Click | null>(null);
  const previous = useRef(props.source);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard the editor and undo history when a different file revision arrives
  useLayoutEffect(() => {
    if (previous.current !== props.source) {
      previous.current = props.source;
      setClick(null);
    }
  }, [props.source]);
  const activate = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.detail > 1
    )
      return;
    const target = event.target;
    if (
      !(target instanceof Element) ||
      target.closest("button,input,textarea,select,a,summary,table,svg,img,video,[role=button]")
    )
      return;
    if (event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return;
    setClick(clickPosition(event, target));
  };
  if (!click)
    return (
      <div className="min-h-8 cursor-text" onClick={activate}>
        <FileMarkdownPreview {...props.preview} />
      </div>
    );
  return (
    <ActiveChunk
      {...props}
      click={click}
      close={() => setClick(null)}
      onEdit={(start, before, next) => {
        previous.current = next;
        const applied = props.onEdit(start, before, next);
        if (!applied) setClick(null);
        return applied;
      }}
    />
  );
}

function ActiveChunk({
  preview,
  source,
  start,
  click,
  onEdit,
  close,
  wholeFile,
}: EditProps & { click: Click; close: () => void }) {
  const gt = useGT();
  const [model] = useState(() => richMarkdownDocument(schema, source, start === 0));
  const last = useRef(source);
  const editor = useEditor({
    extensions,
    content: model.doc.toJSON(),
    enablePasteRules: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": gt`File contents`,
        "aria-multiline": "true",
        class:
          "chat-markdown file-markdown-editor min-h-8 cursor-text text-sm leading-relaxed text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)] outline-none [overflow-wrap:anywhere]",
      },
      handleKeyDown(view, event) {
        if (event.key === "Escape" && !view.composing) {
          close();
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        copy(view, event) {
          const { selection, doc } = view.state;
          const native = view.dom.ownerDocument.getSelection();
          const entire =
            selection instanceof AllSelection ||
            (doc.childCount > 1 &&
              native &&
              native.rangeCount === 1 &&
              native.getRangeAt(0).toString() === view.dom.textContent);
          if (!entire || !event.clipboardData) return false;
          event.preventDefault();
          event.clipboardData.setData("text/plain", wholeFile);
          return true;
        },
      },
      // Never import arbitrary HTML, remote image nodes, or another document's source attributes.
      handlePaste(view, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (text)
          view.dispatch(view.state.tr.insertText(text.replace(/\r\n?/g, "\n")).scrollIntoView());
        return true;
      },
      handleDrop: () => true,
    },
    onUpdate: ({ editor: changed }) => {
      const next = model.write(changed.state.doc);
      if (next === last.current) return;
      const before = last.current;
      if (onEdit(start, before, next)) last.current = next;
    },
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- map the first click after ProseMirror has mounted and laid out its DOM
  useLayoutEffect(() => {
    if (!editor) return;
    const matches: number[] = [];
    if (click.text)
      editor.state.doc.descendants((node, at) => {
        if (node.isTextblock && node.textContent.trim() === click.text) {
          matches.push(at + 1 + Math.min(node.content.size, click.offset ?? 0));
        }
      });
    const pos =
      matches[click.occurrence ?? -1] ??
      editor.view.posAtCoords({ left: click.x, top: click.y })?.pos ??
      editor.state.doc.content.size - 1;
    editor.commands.setTextSelection(pos);
    editor.view.focus();
  }, [editor, click]);
  return (
    <PreviewContext.Provider value={preview}>
      <EditorContent editor={editor} className="mx-auto max-w-4xl px-6" />
    </PreviewContext.Provider>
  );
}
