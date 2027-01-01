/**
 * @fileoverview Read the text a CommonMark client receives from tool content.
 * @module tests/helpers/markdown-text
 */
import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: true });

/** Decode inline markup while preserving authored text and hard breaks. */
export function markdownText(source: string): string {
  return markdown
    .parse(source, {})
    .filter((token) => token.type === 'inline')
    .map((token) =>
      (token.children ?? [])
        .map((child) =>
          child.type === 'softbreak' || child.type === 'hardbreak' ? '\n' : child.content,
        )
        .join(''),
    )
    .join('\n');
}
