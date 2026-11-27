import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReferenceGraph } from './reference-graph-data.ts'

test('matches real outgoing and backlink paths, deduplicating bidirectional edges', () => {
  const graph = buildReferenceGraph([
    { path: 'wiki/index.md', title: '索引', kind: 'wiki', outgoingLinks: ['concepts/医疗知情同意签署规则', 'concepts/不在回答中'] },
    { path: 'wiki/concepts/医疗知情同意签署规则.md', title: '签署规则', kind: 'graph', backlinks: ['wiki/index.md'] },
  ])
  assert.equal(graph.nodes.length, 2)
  assert.equal(graph.edges.length, 1)
  assert.ok(graph.nodes.every((node) => node.reference))
})

test('resolves relative paths, extensions and fragments', () => {
  const graph = buildReferenceGraph([
    { path: 'wiki/concepts/a.md', title: 'A', outgoingLinks: ['../sources/b.md#章节', './c.md', '../concepts/a.md'] },
    { path: 'wiki/sources/b.md', title: 'B' },
    { path: 'wiki/concepts/c.md', title: 'C' },
  ])
  assert.equal(graph.edges.length, 2)
  assert.equal(graph.nodes.length, 3)
})

test('only opens unique title matches and retains relatedTo placeholders', () => {
  const graph = buildReferenceGraph([
    { path: 'wiki/a.md', title: 'A', kind: 'graph', relatedTo: ['重复', '缺失', '唯一'], outgoingLinks: ['重复', '唯一'] },
    { path: 'wiki/b.md', title: '重复' },
    { path: 'wiki/c.md', title: '重复' },
    { path: 'wiki/d.md', title: '唯一' },
  ])
  assert.equal(graph.edges.length, 3)
  assert.equal(graph.nodes.filter((node) => !node.reference).length, 2)
  assert.equal(graph.nodes.filter((node) => node.reference).length, 2)
})

test('does not fabricate edges or expand unmatched outgoing links', () => {
  const graph = buildReferenceGraph([
    { path: 'wiki/a.md', title: 'A', kind: 'graph', outgoingLinks: Array.from({ length: 201 }, (_, i) => `missing/${i}`) },
    { path: 'wiki/b.md', title: 'B' },
  ])
  assert.equal(graph.nodes.length, 1)
  assert.equal(graph.edges.length, 0)
})

test('ambiguous root and relative matches do not create a guessed edge', () => {
  const graph = buildReferenceGraph([
    { path: 'wiki/concepts/a.md', title: 'A', outgoingLinks: ['b.md'] },
    { path: 'wiki/b.md', title: 'B root' },
    { path: 'wiki/concepts/b.md', title: 'B local' },
  ])
  assert.equal(graph.edges.length, 0)
})
