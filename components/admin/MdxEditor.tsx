'use client';
import { MDXEditor, headingsPlugin, listsPlugin, quotePlugin, thematicBreakPlugin, linkPlugin, tablePlugin, markdownShortcutPlugin, toolbarPlugin, UndoRedo, BoldItalicUnderlineToggles, BlockTypeSelect, CreateLink, ListsToggle, Separator } from '@mdxeditor/editor';

export default function MdxEditor({ markdown, onChange }: { markdown: string; onChange: (value: string) => void }) {
  return (
    <div>
      <MDXEditor
        className="docs-admin-mdxeditor dark-theme"
        markdown={markdown}
        onChange={onChange}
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