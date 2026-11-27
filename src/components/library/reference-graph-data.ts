export type GraphReference = {
  path: string
  title: string
  kind?: string
  relatedTo?: string[]
  outgoingLinks?: string[]
  backlinks?: string[]
}

type GraphNode = { id: string; title: string; reference?: GraphReference }

function normalizedPath(value: string) {
  const path = value.trim().replace(/\\/g, '/').split('#')[0].split('?')[0]
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/').replace(/^wiki\//, '').replace(/\.md$/i, '')
}

export function buildReferenceGraph(references: GraphReference[]) {
  const byTitle = new Map<string, GraphReference[]>()
  const byPath = new Map<string, GraphReference[]>()
  const addIndex = (index: Map<string, GraphReference[]>, key: string, reference: GraphReference) => {
    const matches = index.get(key) ?? []
    if (!matches.some((match) => match.path === reference.path)) matches.push(reference)
    index.set(key, matches)
  }
  for (const reference of references) {
    addIndex(byTitle, reference.title, reference)
    addIndex(byPath, normalizedPath(reference.path), reference)
  }
  const matchLink = (link: string, origin: GraphReference) => {
    if (!link.trim() || /^[a-z][a-z\d+.-]*:\/\//i.test(link)) return undefined
    const clean = link.trim().replace(/\\/g, '/')
    const directory = origin.path.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
    const keys = /^\.\.?\//.test(clean)
      ? [normalizedPath(`${directory}/${clean}`)]
      : [normalizedPath(clean), normalizedPath(`${directory}/${clean}`)]
    const candidates = new Map(keys.flatMap((key) => (byPath.get(key) ?? []).map((ref) => [ref.path, ref] as const)))
    if (candidates.size === 1) return [...candidates.values()][0]
    if (candidates.size > 1) return undefined
    // A bare title is useful only when it uniquely identifies this answer's citation.
    const titles = !clean.includes('/') ? byTitle.get(clean) : undefined
    return titles?.length === 1 ? titles[0] : undefined
  }
  const nodes = new Map<string, GraphNode>()
  const edges = new Map<string, { source: string; target: string }>()
  const addReference = (reference: GraphReference) => {
    const id = `reference:${reference.path}`
    nodes.set(id, { id, title: reference.title, reference })
    return id
  }
  const addEdge = (source: string, target: string) => {
    if (source !== target) edges.set(JSON.stringify([source, target].sort()), { source, target })
  }
  for (const reference of references) {
    if (reference.kind === 'graph') {
      const target = addReference(reference)
      for (const title of reference.relatedTo ?? []) {
        if (!title.trim()) continue
        const matches = byTitle.get(title)
        const match = matches?.length === 1 ? matches[0] : undefined
        const source = match ? addReference(match) : `relation:${title}`
        if (!match) nodes.set(source, { id: source, title })
        addEdge(source, target)
      }
    }
    // Both fields are explicit document relationships, even on ordinary wiki citations.
    // Unmatched links are omitted: an index can have hundreds of unrelated destinations.
    for (const link of [...(reference.outgoingLinks ?? []), ...(reference.backlinks ?? [])]) {
      const match = matchLink(link, reference)
      if (match && match.path !== reference.path) addEdge(addReference(reference), addReference(match))
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}
