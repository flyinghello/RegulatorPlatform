import type { LibraryEvidenceFields } from '../components/library/library-evidence'
/** Business API client. Browser code never receives provider tokens or source paths. */
export interface WikiProject { id: string; name: string; path?: string; current?: boolean }
export interface WikiReference { id?: string; version?: string; title: string; path: string; kind: string; snippet?: string; score?: number; issuer?: string; status?: string; locator?: string; sourceUrl?: string; knowledgeContext?: { relatedTo?: string[]; tags?: string[]; outgoingLinks?: string[]; backlinks?: string[]; linkCount: number } }
export interface LibrarySearchResult extends WikiReference { topic?: string }
export interface LibraryDocument { id: string; version: string; title: string; content: string; locator?: string; issuer?: string; status?: string; sourceUrl?: string }
export interface WikiChatResponse { projectId: string; sessionId: string; message: { role: 'assistant'; content: string }; references: WikiReference[] }
export interface WikiChatRequest { message: string; sessionId?: string; history?: { role: 'user' | 'assistant'; content: string }[] }
export type WikiStreamEvent = { type: 'meta'; projectId: string; sessionId: string; runId: string } | { type: 'delta'; text: string } | { type: 'reference'; reference: WikiReference } | { type: 'status'; message: string } | { type: 'done'; response: WikiChatResponse }
export type AiJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
export type AiJob = {
  id: string; kind: string; status: AiJobStatus; bookId?: string; conversationId?: string; createdAt: number; errorCode?: string; input?: Record<string, unknown>
  result?: LibraryEvidenceFields & { content?: string; references?: WikiReference[] }
}
export type BookSummaryBatchItem = { jobId: string; bookId: string; position: number; status: AiJobStatus; errorCode?: string }
export type BookSummaryBatch = { id: string; items: BookSummaryBatchItem[] }
export const isActiveAiJob = (job: { status: string }) => job.status === 'queued' || job.status === 'running'
export class WikiApiError extends Error { readonly status: number; constructor(message: string, status = 0) { super(message); this.name = 'WikiApiError'; this.status = status } }
type JsonObject = Record<string, unknown>
const BASE = '/api/v1'
function object(value: unknown): JsonObject { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WikiApiError('服务返回了无效数据'); return value as JsonObject }
function string(value: unknown): string { return typeof value === 'string' ? value : '' }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function message(status: number, payload: unknown): string { const data = payload && typeof payload === 'object' ? payload as JsonObject : {}; const detail = string(data.message) || string(data.detail) || string(data.error); if (status === 401) return '登录已失效，请重新登录后访问法规图书馆。'; if (status === 403) return '你没有访问这份法规资料的权限。'; if (detail) return detail; if ([404, 501, 503].includes(status)) return '法规图书馆服务尚未配置或暂不可用。'; return `请求失败（${status}）` }
async function fetchResponse(url: string, init: RequestInit = {}): Promise<Response> { let response: Response; try { response = await fetch(url, { ...init, credentials: 'include' }) } catch { if (init.signal?.aborted) throw new DOMException('已停止生成', 'AbortError'); throw new WikiApiError('无法连接法规图书馆服务。') } if (!response.ok) throw new WikiApiError(message(response.status, await response.json().catch(() => null)), response.status); return response }
async function json<T>(url: string, init?: RequestInit): Promise<T> { return object(await (await fetchResponse(url, init)).json()) as T }
export function mapReference(value: unknown): WikiReference { const data = object(value); const id = string(data.document_id) || string(data.documentId) || string(data.id); const version = string(data.version) || string(data.document_version) || string(data.documentVersion); const result: WikiReference = { id: id || undefined, version: version || undefined, title: string(data.title) || '未命名法规资料', path: id || string(data.path) || 'document', kind: string(data.kind) || 'document', snippet: string(data.snippet) || undefined, score: typeof data.score === 'number' ? data.score : undefined, issuer: string(data.issuer) || undefined, status: string(data.status) || undefined, locator: string(data.locator) || undefined, sourceUrl: string(data.source_url) || string(data.sourceUrl) || undefined }; const rawContext = data.knowledge_context ?? data.knowledgeContext; if (rawContext && typeof rawContext === 'object') { const context = object(rawContext); result.knowledgeContext = { linkCount: typeof context.linkCount === 'number' ? context.linkCount : 0 }; for (const key of ['relatedTo', 'tags', 'outgoingLinks', 'backlinks'] as const) if (Array.isArray(context[key])) result.knowledgeContext[key] = context[key].filter((item): item is string => typeof item === 'string') } return result }
function chatResponse(value: unknown, fallback: string): WikiChatResponse { const data = object(value); const content = data.message && typeof data.message === 'object' ? string(object(data.message).content) : string(data.content); return { projectId: string(data.scope_id) || string(data.projectId), sessionId: string(data.conversation_id) || string(data.sessionId) || fallback, message: { role: 'assistant', content }, references: array(data.references ?? data.citations).map(mapReference) } }
function aiJob(value: unknown): AiJob {
  const data = object(value)
  const result = data.result && typeof data.result === 'object' ? object(data.result) : undefined
  return {
    id: string(data.id), kind: string(data.kind), status: string(data.status) as AiJobStatus,
    bookId: string(data.book_id) || undefined, conversationId: string(data.conversation_id) || undefined,
    createdAt: typeof data.created_at === 'number' ? data.created_at : 0, errorCode: string(data.error_code) || undefined, input: data.input && typeof data.input === 'object' ? object(data.input) : undefined,
    result: result ? { ...result as LibraryEvidenceFields, content: string(result.content), references: array(result.references).map(mapReference) } : undefined,
  }
}
function summaryBatch(value: unknown): BookSummaryBatch {
  const data = object(value)
  return { id: string(data.id), items: array(data.items).map(value => {
    const item = object(value)
    return { jobId: string(item.job_id) || string(item.id), bookId: string(item.book_id), position: Number(item.position ?? item.batch_position ?? 0), status: string(item.status) as AiJobStatus, errorCode: string(item.error_code) || undefined }
  }).sort((a, b) => a.position - b.position) }
}
export const wikiApi = {
  cancelJob: async (id: string): Promise<void> => { await json(`${BASE}/ai-jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }) },
  job: async (id: string, signal?: AbortSignal) => aiJob(await json(`${BASE}/ai-jobs/${encodeURIComponent(id)}`, { signal })),
  jobs: async (filter: { bookId?: string; conversationId?: string }, signal?: AbortSignal): Promise<AiJob[]> => {
    const params = new URLSearchParams()
    if (filter.bookId) params.set('book_id', filter.bookId)
    if (filter.conversationId) params.set('conversation_id', filter.conversationId)
    const data = await json<JsonObject>(`${BASE}/ai-jobs?${params}`, { signal })
    return array(data.items).map(aiJob).sort((a, b) => b.createdAt - a.createdAt)
  },
  submitMessageJob: async (conversationId: string, content: string, idempotencyKey: string): Promise<string> => {
    const data = await json<JsonObject>(`${BASE}/conversations/${encodeURIComponent(conversationId)}/message-jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, mode: 'library', idempotency_key: idempotencyKey }) })
    return string(data.job_id)
  },
  submitBookChatJob: async (bookId: string, message: string, relatedBookIds: string[], idempotencyKey: string): Promise<string> => {
    const data = await json<JsonObject>(`${BASE}/library/books/${encodeURIComponent(bookId)}/chat/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, related_book_ids: relatedBookIds, idempotency_key: idempotencyKey }) })
    return string(data.job_id)
  },
  createBookSummary: async (bookId: string, idempotencyKey: string): Promise<string> => {
    const data = await json<JsonObject>(`${BASE}/library/books/${encodeURIComponent(bookId)}/summary-jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotency_key: idempotencyKey }) })
    return string(data.job_id)
  },
  createPrivateBookSummary: async (bookId: string, supplementalInformation: string, idempotencyKey: string): Promise<string> => {
    const data = await json<JsonObject>(`${BASE}/library/books/${encodeURIComponent(bookId)}/summary-jobs/private`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ supplemental_information: supplementalInformation, idempotency_key: idempotencyKey }) })
    return string(data.job_id)
  },
  createBookSummaryBatch: async (bookIds: string[]): Promise<BookSummaryBatch> => summaryBatch(await json(`${BASE}/admin/library/summary-batches`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book_ids: bookIds }) })),
  bookSummaryBatch: async (batchId: string, signal?: AbortSignal): Promise<BookSummaryBatch> => summaryBatch(await json(`${BASE}/admin/library/summary-batches/${encodeURIComponent(batchId)}`, { signal })),

  scopes: async (signal?: AbortSignal): Promise<WikiProject[]> => { const data = await json<JsonObject>(`${BASE}/library/scopes`, { signal }); return array(data.scopes ?? data.items).map((item) => { const scope = object(item); return { id: string(scope.id), name: string(scope.name) || string(scope.title) || '默认资料范围', current: Boolean(scope.current) } }).filter((scope) => scope.id) },
  search: async (input: { query: string; scopeId?: string; topic?: string; issuer?: string; status?: string }, signal?: AbortSignal): Promise<LibrarySearchResult[]> => { const data = await json<JsonObject>(`${BASE}/library/search`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: input.query, scope_id: input.scopeId || undefined, topic: input.topic || undefined, issuer: input.issuer || undefined, status: input.status || undefined }) }); return array(data.results ?? data.items).map((item) => ({ ...mapReference(item), topic: string(object(item).topic) || undefined })) },
  document: async (id: string, version: string, signal?: AbortSignal): Promise<LibraryDocument> => { const data = await json<JsonObject>(`${BASE}/library/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`, { signal }); const doc = data.document && typeof data.document === 'object' ? object(data.document) : data; return { id: string(doc.id) || id, version: string(doc.version) || version, title: string(doc.title) || '法规原文', content: string(doc.content) || string(doc.body), locator: string(doc.locator) || undefined, issuer: string(doc.issuer) || undefined, status: string(doc.status) || undefined, sourceUrl: string(doc.source_url) || undefined } },
  conversations: async (signal?: AbortSignal): Promise<{ id: string; scopeId?: string; title: string }[]> => { const data = await json<JsonObject>(`${BASE}/me/conversations`, { signal }); return array(data.conversations ?? data.items).map((item) => { const row = object(item); return { id: string(row.id), scopeId: string(row.scope_id) || undefined, title: string(row.title) || '未命名对话' } }).filter((item) => item.id) },
  conversation: async (id: string, signal?: AbortSignal): Promise<{ role: 'user' | 'assistant'; content: string; references: WikiReference[] }[]> => { const data = await json<JsonObject>(`${BASE}/conversations/${encodeURIComponent(id)}`, { signal }); return array(data.messages).flatMap((item) => { const row = object(item); const role = string(row.role); const content = string(row.content); return (role === 'user' || role === 'assistant') && content ? [{ role, content, references: array(row.references ?? row.citations).map(mapReference) }] : [] }) },
  createConversation: async (scopeId: string): Promise<string> => { const data = await json<JsonObject>(`${BASE}/conversations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope_id: scopeId, context: 'library' }) }); return string(data.id) || string(data.conversation_id) },
  async sendMessage(conversationId: string, request: WikiChatRequest, onEvent: (event: WikiStreamEvent) => void, signal?: AbortSignal): Promise<WikiChatResponse> { const response = await fetchResponse(`${BASE}/conversations/${encodeURIComponent(conversationId)}/messages`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' }, body: JSON.stringify({ content: request.message, mode: 'library' }) }); if (!response.headers.get('content-type')?.includes('text/event-stream')) { const result = chatResponse(await response.json(), conversationId); onEvent({ type: 'done', response: result }); return result } const reader = response.body?.getReader(); if (!reader) throw new WikiApiError('法规图书馆未返回可读取的回答。'); const decoder = new TextDecoder(); let buffer = ''; let answer = ''; let references: WikiReference[] = []; let complete: WikiChatResponse | undefined; try { while (!complete) { const { value, done } = await reader.read(); buffer += decoder.decode(value, { stream: !done }); const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || ''; for (const frame of frames) { const event = /event:\s*(.+)/.exec(frame)?.[1] || 'message'; const raw = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.replace(/^data:\s?/, '')).join('\n'); if (!raw) continue; let payload: JsonObject; try { payload = object(JSON.parse(raw)) } catch { continue } if (event === 'message.delta' || event === 'delta') { const text = string(payload.text) || string(payload.content); answer += text; onEvent({ type: 'delta', text }) } else if (event === 'citation') { const item = mapReference(payload.citation ?? payload.reference); references = [...references.filter((existing) => existing.path !== item.path), item]; onEvent({ type: 'reference', reference: item }) } else if (event === 'message.completed' || event === 'done') { complete = chatResponse(payload, conversationId); onEvent({ type: 'done', response: complete }) } else if (event === 'message.error' || event === 'error') throw new WikiApiError(string(payload.message) || '回答生成失败') } if (done) break } } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() } if (complete) return complete; if (answer) return { projectId: '', sessionId: conversationId, message: { role: 'assistant', content: answer }, references }; throw new WikiApiError('回答连接提前断开，请重试。') },
  cancelChat: (conversationId: string) => json<JsonObject>(`${BASE}/conversations/${encodeURIComponent(conversationId)}/cancel`, { method: 'POST' }),
}
