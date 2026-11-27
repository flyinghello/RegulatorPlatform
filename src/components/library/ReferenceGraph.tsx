import { useCallback, useId, useMemo, useState } from 'react'
import './reference-graph.css'

import { buildReferenceGraph, type GraphReference } from './reference-graph-data'
export type { GraphReference } from './reference-graph-data'

export function ReferenceGraph({ references, onOpen }: {
  references: GraphReference[]
  onOpen: (reference: GraphReference) => void
}) {
  const graph = useMemo(() => buildReferenceGraph(references), [references])
  const [zoom, setZoom] = useState(1)
  const [viewportWidth, setViewportWidth] = useState(272)
  const observeViewport = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setViewportWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const headingId = useId()
  const columns = viewportWidth >= 552 && graph.nodes.length > 1 ? 2 : 1
  const nodeWidth = Math.max(160, Math.min(224, viewportWidth - 48))
  const positions = new Map(graph.nodes.map((node, index) => [node.id, {
    x: 24 + (index % columns) * 280,
    y: 24 + Math.floor(index / columns) * 164,
  }]))
  const width = columns === 1 ? nodeWidth + 48 : 552
  const height = Math.max(180, Math.ceil(graph.nodes.length / columns) * 164)

  return (
    <section className="reference-graph" aria-labelledby={headingId}>
      <div className="reference-graph__header">
        <h4 id={headingId}>本次回答的引用图谱</h4>
        {graph.nodes.length > 0 && (
          <div className="reference-graph__controls" aria-label="图谱缩放">
            <button type="button" aria-label="缩小图谱" disabled={zoom <= 0.75} onClick={() => setZoom((value) => Math.max(0.75, value - 0.25))}>−</button>
            <button type="button" aria-label="重置图谱缩放" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button type="button" aria-label="放大图谱" disabled={zoom >= 2} onClick={() => setZoom((value) => Math.min(2, value + 0.25))}>+</button>
          </div>
        )}
      </div>
      {graph.nodes.length === 0 ? (
        <p className="reference-graph__note">本次回答未返回知识图谱关系。可通过引用列表查看原文。</p>
      ) : (
        <>
          <p className="reference-graph__note">
            {graph.edges.length ? '连线来自知识库的关联信息；点击实线节点查看原文。' : '本次引用没有返回关联连线；点击节点查看原文。'}
            {graph.nodes.some((node) => !node.reference) && ' 虚线节点未能唯一匹配本次引用，暂不能打开。'}
          </p>
          <div ref={observeViewport} className="reference-graph__viewport" tabIndex={0} role="region" aria-label="引用关系画布，可滚动查看">
            <svg width={width * zoom} height={height * zoom} viewBox={`0 0 ${width} ${height}`} aria-label={`${graph.nodes.length} 个节点，${graph.edges.length} 条关联`}>
              {graph.edges.map((edge) => {
                const source = positions.get(edge.source)!
                const target = positions.get(edge.target)!
                return <line key={JSON.stringify(edge)} x1={source.x + nodeWidth / 2} y1={source.y + 60} x2={target.x + nodeWidth / 2} y2={target.y + 60} className="reference-graph__edge" />
              })}
              {graph.nodes.map((node) => {
                const position = positions.get(node.id)!
                const content = <><span className="reference-graph__node-title">{node.title}</span><span className="reference-graph__node-action">{node.reference ? '查看原文 ↗' : '关联条目 · 暂不能打开'}</span></>
                return (
                  <foreignObject key={node.id} x={position.x} y={position.y} width={nodeWidth} height={120}>
                    {node.reference ? (
                      <button type="button" className="reference-graph__node" title={node.title} aria-label={`查看原文：${node.title}`} onClick={() => onOpen(node.reference!)}>{content}</button>
                    ) : (
                      <div className="reference-graph__node reference-graph__node--unresolved" title={node.title}>{content}</div>
                    )}
                  </foreignObject>
                )
              })}
            </svg>
          </div>
        </>
      )}
    </section>
  )
}
