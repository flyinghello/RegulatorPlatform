import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { libraryCoverageLabel, libraryOriginalFileUrl, librarySourceUrl, remarkLibrarySources } from './library-evidence.ts'

function render(content, sourceIds = ['D1C3', 'D2C0']) {
  return renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [[remarkLibrarySources, { sourceIds }]],
  }, content))
}

test('links only known source IDs while retaining adjacent Chinese text and duplicate citations', () => {
  const html = render('执行要求[D1C3]，另一文件[D2C0]；再次[D1C3]。未知[D9C9]。')
  assert.equal((html.match(/href="#library-source=D1C3"/g) || []).length, 2)
  assert.match(html, /href="#library-source=D2C0"/)
  assert.match(html, /未知\[D9C9\]/)
  assert.match(html, /执行要求/)
})

test('leaves code, link labels and existing wiki references alone', () => {
  const html = render('`[D1C3]`\n\n```text\n[D1C3]\n```\n\n[[D1C3]](https://example.com)\n\n[法规](#wiki-reference=法规)')
  assert.doesNotMatch(html, /href="#library-source=/)
  assert.match(html, /href="#wiki-reference=/)
})

test('preserves old answers when no sources were stored', () => {
  assert.equal(render('旧回答 [D1C3]', []), '<p>旧回答 [D1C3]</p>')
})

test('does not label extraction gaps or partial coverage as a complete document review', () => {
  const full = { mode: 'full', total_chunks: 8, used_chunks: 8, warnings: [] }
  assert.equal(libraryCoverageLabel(full), '全文分析')
  assert.equal(libraryCoverageLabel({ ...full, mode: 'retrieval' }), '相关段落检索（非全文审阅）')
  assert.equal(libraryCoverageLabel({ ...full, warnings: ['第 4 页为扫描页'] }), '已解析文本分析（非完整原文）')
  assert.equal(libraryCoverageLabel({ ...full, used_chunks: 6 }), '已解析文本分析（非完整原文）')
})

test('binds source lookups to the recorded version and opens the matching PDF page', () => {
  const source = { book_id: '法规/1', version: 'a'.repeat(64), ordinal: 3, content_type: 'application/pdf', page_start: 9 }
  assert.equal(librarySourceUrl(source), `/api/v1/library/books/${encodeURIComponent(source.book_id)}/sources/3?version=${source.version}`)
  assert.equal(libraryOriginalFileUrl(source), `/api/v1/library/books/${encodeURIComponent(source.book_id)}/view#page=9`)
  assert.equal(libraryOriginalFileUrl({ ...source, content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', page_start: null }), `/api/v1/library/books/${encodeURIComponent(source.book_id)}/file`)
})
