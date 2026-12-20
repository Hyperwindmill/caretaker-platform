import { Image } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  FileCode,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  SquareCode,
  Strikethrough,
  Table,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A WYSIWYG editor that reads and writes markdown: task text and comments are
 * stored as markdown, so agents and executors see what people typed. The
 * editing surface uses the `.markdown` styles, so a text looks the same while
 * written and once saved. "Markdown" switches to the source for what the
 * editor cannot show.
 */
export default function RichEditor(props: {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Ctrl/Cmd+Enter. */
  onSubmit?: () => void;
  /** Smaller surface, for comments. */
  compact?: boolean;
  /** Changes when the value is replaced from outside (a sent comment, a reset). */
  resetKey?: unknown;
}) {
  const [source, setSource] = useState(false);
  const onChange = useRef(props.onChange);
  const onSubmit = useRef(props.onSubmit);
  onChange.current = props.onChange;
  onSubmit.current = props.onSubmit;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        underline: false, // not markdown
        heading: { levels: [1, 2, 3, 4] },
        link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'] },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Image,
      Placeholder.configure({ placeholder: props.placeholder ?? '' }),
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
    ],
    content: props.value,
    contentType: 'markdown',
    autofocus: props.autoFocus ? 'end' : false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: 'markdown md-editor__surface' },
      handleKeyDown: (_view, e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onSubmit.current) {
          onSubmit.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => onChange.current(editor.getMarkdown().trimEnd()),
  });

  // A value replaced from outside: load it into the editor.
  useEffect(() => {
    if (editor && props.resetKey !== undefined && editor.getMarkdown() !== props.value) {
      editor.commands.setContent(props.value, { contentType: 'markdown', emitUpdate: false });
    }
    // Only on reset: the editor itself is the source of the value otherwise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, props.resetKey]);

  const toggleSource = () => {
    if (!editor) return;
    if (source) editor.commands.setContent(props.value, { contentType: 'markdown', emitUpdate: false });
    setSource(!source);
  };

  return (
    <div className={`md-editor ${props.compact ? 'md-editor--compact' : ''}`}>
      <div className="md-editor__toolbar">
        {editor && !source && <Toolbar editor={editor} />}
        <button
          type="button"
          className={`md-editor__btn md-editor__source ${source ? 'md-editor__btn--on' : ''}`}
          onClick={toggleSource}
          title={source ? 'Back to the editor' : 'Edit the markdown source'}
        >
          <FileCode size={14} /> Markdown
        </button>
      </div>
      {source ? (
        <textarea
          className="md-editor__source-text"
          value={props.value}
          autoFocus
          placeholder={props.placeholder}
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && props.onSubmit) {
              e.preventDefault();
              props.onSubmit();
            }
          }}
        />
      ) : (
        <EditorContent editor={editor} />
      )}
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      table: e.isActive('table'),
    }),
  });
  const c = () => editor.chain().focus();
  const link = () => {
    const prev = editor.getAttributes('link').href as string | undefined;
    const href = window.prompt('Link address (empty to remove)', prev ?? 'https://');
    if (href === null) return;
    if (!href.trim()) c().extendMarkRange('link').unsetLink().run();
    else c().extendMarkRange('link').setLink({ href: href.trim() }).run();
  };
  return (
    <>
      <Btn on={s.bold} title="Bold (Ctrl+B)" onClick={() => c().toggleBold().run()}>
        <Bold size={14} />
      </Btn>
      <Btn on={s.italic} title="Italic (Ctrl+I)" onClick={() => c().toggleItalic().run()}>
        <Italic size={14} />
      </Btn>
      <Btn on={s.strike} title="Strikethrough" onClick={() => c().toggleStrike().run()}>
        <Strikethrough size={14} />
      </Btn>
      <Btn on={s.code} title="Inline code" onClick={() => c().toggleCode().run()}>
        <Code size={14} />
      </Btn>
      <Btn on={s.link} title="Link" onClick={link}>
        <Link2 size={14} />
      </Btn>
      <span className="md-editor__sep" />
      <Btn on={s.h2} title="Heading" onClick={() => c().toggleHeading({ level: 2 }).run()}>
        <Heading2 size={14} />
      </Btn>
      <Btn on={s.h3} title="Subheading" onClick={() => c().toggleHeading({ level: 3 }).run()}>
        <Heading3 size={14} />
      </Btn>
      <span className="md-editor__sep" />
      <Btn on={s.bullet} title="Bulleted list" onClick={() => c().toggleBulletList().run()}>
        <List size={14} />
      </Btn>
      <Btn on={s.ordered} title="Numbered list" onClick={() => c().toggleOrderedList().run()}>
        <ListOrdered size={14} />
      </Btn>
      <Btn on={s.task} title="Checklist" onClick={() => c().toggleTaskList().run()}>
        <ListChecks size={14} />
      </Btn>
      <span className="md-editor__sep" />
      <Btn on={s.quote} title="Quote" onClick={() => c().toggleBlockquote().run()}>
        <Quote size={14} />
      </Btn>
      <Btn on={s.codeBlock} title="Code block" onClick={() => c().toggleCodeBlock().run()}>
        <SquareCode size={14} />
      </Btn>
      <Btn
        on={s.table}
        title={s.table ? 'Delete table' : 'Table'}
        onClick={() =>
          s.table ? c().deleteTable().run() : c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
      >
        <Table size={14} />
      </Btn>
      <Btn title="Divider" onClick={() => c().setHorizontalRule().run()}>
        <Minus size={14} />
      </Btn>
    </>
  );
}

function Btn(props: { on?: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`md-editor__btn ${props.on ? 'md-editor__btn--on' : ''}`}
      title={props.title}
      aria-label={props.title}
      aria-pressed={props.on}
      // Keep the selection in the editor.
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}
