'use client';
import { MDXEditor, headingsPlugin, listsPlugin, quotePlugin, thematicBreakPlugin, linkPlugin, tablePlugin, markdownShortcutPlugin, toolbarPlugin, UndoRedo, BoldItalicUnderlineToggles, BlockTypeSelect, CreateLink, ListsToggle, Separator } from '@mdxeditor/editor';

export default function MdxEditor({ markdown, onChange }: { markdown: string; onChange: (value: string) => void }) {
  const lines = markdown.split(String.fromCharCode(10)); const nl = String.fromCharCode(10); let headLength = 0;
  if (lines[0] === '---') { const end = lines.indexOf('---', 1); if (end > 0) headLength = lines.slice(0, end + 1).join(nl).length + 1; }
  const head = markdown.slice(0, headLength); const body = markdown.slice(headLength);
  return (
    <div>
      <MDXEditor
        className="docs-admin-mdxeditor dark-theme"
        markdown={body}
        onChange={(value) => onChange(head + value)}
        contentEditableClassName="min-h-[420px] max-w-none focus:outline-none"
        plugins={[
          headingsPlugin(), listsPlugin(), quotePlugin(), thematicBreakPlugin(),
          linkPlugin(), tablePlugin(), markdownShortcutPlugin(),
          toolbarPlugin({ toolbarContents: () => (<><UndoRedo /><Separator /><BoldItalicUnderlineToggles /><BlockTypeSelect /><Separator /><ListsToggle /><CreateLink /></>) }),
        ]}
      />
    </div>
  );
}