import { lazy, Suspense, type ComponentProps } from 'react';

// The editor is the largest part of the bundle: load it when a page needs it.
const RichEditor = lazy(() => import('./RichEditor'));

export function MarkdownEditor(props: ComponentProps<typeof RichEditor>) {
  return (
    <Suspense
      fallback={<div className={`md-editor md-editor--loading ${props.compact ? 'md-editor--compact' : ''}`} />}
    >
      <RichEditor {...props} />
    </Suspense>
  );
}
