import { useState } from "react";
import { formatDateTime } from '../lib/date-ui';
import { SelectField } from './ui/SelectField';
import { SortableTableHeader } from './ui/SortableTableHeader';
import { sortTableRows, useTableSort } from './ui/table-sort';
import "./quest-catalog.css";

export type ManagedQuest = {
  id: string; title: string; description: string; status: string;
  passing_score: number; question_count: number; draft_question_count: number;
  published_question_count: number; source_book_id: string | null;
};
export type QuestEvent = {
  id: string; quest_id: string; quest_title: string; action: "generated" | "published";
  batch_id: string | null; question_id: string | null; count: number; created_at: number;
};

export function QuestCatalog({ quests, loading, disabled, selectedId, onSelect, onView, onRefresh }: {
  quests: ManagedQuest[]; loading: boolean; disabled: boolean; selectedId: string;
  onSelect: (quest: ManagedQuest) => void; onView: (quest: ManagedQuest) => void; onRefresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const { sort, toggleSort } = useTableSort();
  const filtered = quests.filter(q => q.title.toLowerCase().includes(query.trim().toLowerCase()) && (status === "all" || q.status === status));
  const visible = sortTableRows(filtered, sort, (quest, key) => {
    switch (key) {
      case 'title': return quest.title;
      case 'status': return quest.status;
      case 'passing': return quest.passing_score;
      case 'total': return quest.question_count;
      case 'drafts': return quest.draft_question_count;
      case 'published': return quest.published_question_count;
      default: return null;
    }
  });
  return <section className="quest-catalog" aria-labelledby="quest-catalog-title" aria-busy={loading}>
    <header><div><h3 id="quest-catalog-title">关卡列表</h3><p>共 {quests.length} 个关卡 · 草稿 {quests.filter(q => q.status === "draft").length} 个 · 已发布 {quests.filter(q => q.status === "published").length} 个</p></div><button type="button" disabled={disabled || loading} onClick={onRefresh}>刷新列表与记录</button></header>
    <div className="quest-catalog__filters"><label>搜索关卡<input value={query} onChange={e => setQuery(e.target.value)} placeholder="输入书名或关卡名称" /></label><label>关卡状态<SelectField ariaLabel="关卡状态" value={status} onChange={setStatus} options={[{ value: 'all', label: '全部状态' }, { value: 'draft', label: '草稿' }, { value: 'published', label: '已发布' }]} /></label></div>
    {loading ? <p role="status">正在加载关卡…</p> : visible.length === 0 ? <p>{quests.length ? "没有匹配关卡，请调整搜索或状态筛选。" : "暂无关卡，请先创建关卡后再出题。"}</p> : <div className="admin-table-wrap admin-table-wrap--scroll quest-catalog__table"><table className="admin-table"><thead><tr><SortableTableHeader label="关卡名称" sortKey="title" sort={sort} onSort={toggleSort} /><SortableTableHeader label="状态" sortKey="status" sort={sort} onSort={toggleSort} /><SortableTableHeader label="及格线" sortKey="passing" sort={sort} onSort={toggleSort} /><SortableTableHeader label="题目总数" sortKey="total" sort={sort} onSort={toggleSort} /><SortableTableHeader label="待审核" sortKey="drafts" sort={sort} onSort={toggleSort} /><SortableTableHeader label="已发布题目" sortKey="published" sort={sort} onSort={toggleSort} /><th scope="col">操作</th></tr></thead><tbody>{visible.map(q => <tr key={q.id} className={q.id === selectedId ? "is-selected" : undefined}><th scope="row">{q.title}</th><td><span className={`admin-status${q.status === 'published' ? ' admin-status-已发布' : q.status === 'draft' ? ' admin-status-草稿' : ''}`}>{q.status === "draft" ? "草稿" : q.status === "published" ? "已发布" : q.status}</span></td><td>{q.passing_score} 分</td><td>{q.question_count}</td><td>{q.draft_question_count}</td><td>{q.published_question_count}</td><td><button type="button" disabled={disabled} onClick={() => onSelect(q)} aria-label={`选择关卡：${q.title}`}>{q.id === selectedId ? "已选择" : "选择出题"}</button> <button type="button" disabled={disabled || !q.question_count} onClick={() => onView(q)}>查看题目</button></td></tr>)}</tbody></table></div>}
  </section>;
}

export function QuestHistory({ events, loading, disabled, onOpen }: {
  events: QuestEvent[]; loading: boolean; disabled: boolean; onOpen: (event: QuestEvent) => void;
}) {
  const [filter, setFilter] = useState("all");
  const { sort, toggleSort } = useTableSort();
  const filtered = events.filter(e => filter === "all" || e.action === filter);
  const visible = sortTableRows(filtered, sort, (event, key) => {
    switch (key) {
      case 'time': return event.created_at;
      case 'quest': return event.quest_title;
      case 'action': return event.action === 'generated' ? '生成完成' : '发布完成';
      case 'count': return event.count;
      default: return null;
    }
  });
  return <section className="quest-catalog" aria-labelledby="quest-history-title" aria-busy={loading}>
    <header><div><h3 id="quest-history-title">生成与发布记录</h3><p>每次完成后保留一条记录，刷新页面后仍可查看。</p></div><label>记录类型<SelectField ariaLabel="记录类型" value={filter} onChange={setFilter} options={[{ value: 'all', label: '全部记录' }, { value: 'generated', label: '生成完成' }, { value: 'published', label: '发布完成' }]} /></label></header>
    {loading ? <p role="status">正在加载记录…</p> : !visible.length ? <p>暂无{filter === "generated" ? "生成" : filter === "published" ? "发布" : "生成或发布"}记录。完成出题或发布后将在这里展示。</p> : <div className="admin-table-wrap admin-table-wrap--scroll quest-catalog__table"><table className="admin-table"><thead><tr><SortableTableHeader label="完成时间" sortKey="time" sort={sort} onSort={toggleSort} /><SortableTableHeader label="关卡" sortKey="quest" sort={sort} onSort={toggleSort} /><SortableTableHeader label="记录类型" sortKey="action" sort={sort} onSort={toggleSort} /><SortableTableHeader label="题目数" sortKey="count" sort={sort} onSort={toggleSort} /><th scope="col">记录详情</th></tr></thead><tbody>{visible.map(e => <tr key={e.id}><td><time className="ui-date" dateTime={new Date(e.created_at * 1000).toISOString()}>{formatDateTime(new Date(e.created_at * 1000))}</time></td><th scope="row">{e.quest_title}</th><td>{e.action === "generated" ? "生成完成" : "发布完成"}</td><td>{e.count} 道</td><td><button type="button" disabled={disabled} onClick={() => onOpen(e)}>查看题目</button></td></tr>)}</tbody></table></div>}
  </section>;
}
