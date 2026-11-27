import { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  BookOpen,
  ChevronLeft,
  FileQuestion,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Library,
  Menu,
  Plus,
  Radio,
  UserCog,
  X,
} from "lucide-react";
import "./admin.css";
import { DateField } from './ui/DatePickerField';
import { formatDateTime } from '../lib/date-ui';
import LiveManager from "./LiveManager";
import AdminOverview from "./AdminOverview";
import MuseumManager from "./MuseumManager";
import QuestionWorkbench from "./QuestionWorkbench";
import LibraryBookManager from "./LibraryBookManager";
import AiConfigurationSettings from "./AiConfigurationSettings";
import { SortableTableHeader } from './ui/SortableTableHeader';
import { sortTableRows, useTableSort } from './ui/table-sort';
import { useNavigationStack } from "../navigation/NavigationStack";
import { AdminRowActions, type AdminRowAction } from './ui/AdminRowActions';
import { AdminEditDialog } from './ui/AdminEditDialog';

type AdminSection =
  | "overview"
  | "live"
  | "regulations"
  | "questions"
  | "scores"
  | "people"
  | "key-settings"
  | "museum";
type Status = "已发布" | "草稿" | "待审核" | "已撤回" | "已替代";
type ContentItem = {
  id: string;
  courseId?: string;
  title: string;
  meta: string;
  status: Status;
  reviewStatus?: string;
  mediaUrl?: string;
  subtitlesUrl?: string | null;
  sourceVersionIds?: string[];
  completionCoverage?: number;
};
const navItems = [
  { id: "overview" as const, icon: LayoutDashboard },
  { id: "live" as const, icon: Radio },
  { id: "museum" as const, icon: Library },
  { id: "regulations" as const, icon: BookOpen },
  { id: "questions" as const, icon: FileQuestion },
  { id: "scores" as const, icon: BarChart3 },
  { id: "people" as const, icon: UserCog },
  { id: "key-settings" as const, icon: KeyRound },
];
const copy: Record<AdminSection, { title: string; description: string }> = {
  overview: { title: "工作概览", description: "查看平台使用和学习情况。" },
  live: {
    title: "临研直播间",
    description: "维护直播场次与往期回放。",
  },
  regulations: {
    title: "法规书架",
    description: "维护法规书架文件、法规正文和发布状态。",
  },
  questions: {
    title: "知识闯关",
    description: "生成、复核并发布知识闯关题目。",
  },
  scores: {
    title: "学习记录",
    description: "查看授权范围内成员的闯关成绩。",
  },
  people: { title: "人员权限管理", description: "设置后台管理员与学员的访问权限。" },
  "key-settings": {
    title: "密钥设置",
    description: "设置 AI 服务连接与访问密钥。",
  },
  museum: { title: "专题讲解", description: "按课程专题维护讲解视频。" },
};
const labels = {
  regulations: ["法规名称", "新建法规"],
  replays: ["回放名称", "上传回放"],
  questions: ["题库名称", "新建题库"],
} as const;
async function api(path: string, init?: RequestInit) {
  const res = await fetch(`/api/v1/admin${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (res.status === 403) throw new Error("FORBIDDEN");
  if (!res.ok)
    throw new Error((await res.json().catch(() => null))?.detail || "请求失败");
  return res.status === 204 ? null : res.json();
}
function contentRows(
  value: unknown,
  section: keyof typeof labels,
): ContentItem[] {
  const data = value as {
    documents?: Array<{
      id: string;
      title: string;
      issuer?: string;
      status?: string;
      review_status?: string;
    }>;
    courseVersions?: Array<{
      id: string;
      course_id: string;
      title: string;
      version?: number;
      status?: string;
      media_url?: string;
      subtitles_url?: string | null;
      source_version_ids_json?: string;
      completion_coverage?: number;
    }>;
  };
  const status = (value?: string): Status =>
    (({ published: "已发布", withdrawn: "已撤回", superseded: "已替代" })[
      value ?? ""
    ] as Status) || "草稿";
  if (section === "regulations")
    return (data.documents ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      meta: item.issuer || "—",
      status:
        item.review_status === "approved" && item.status === "draft"
          ? "待审核"
          : status(item.status),
      reviewStatus: item.review_status,
    }));
  if (section === "replays")
    return (data.courseVersions ?? []).map((item) => ({
      id: item.id,
      courseId: item.course_id,
      title: item.title,
      meta: item.version
        ? `课程 ${item.course_id} · 版本 ${item.version}`
        : "—",
      status: status(item.status),
      mediaUrl: item.media_url,
      subtitlesUrl: item.subtitles_url,
      sourceVersionIds: JSON.parse(item.source_version_ids_json || "[]"),
      completionCoverage: item.completion_coverage,
    }));
  return [];
}
function Notice({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="admin-empty">
      <Inbox />
      <strong>{error === "FORBIDDEN" ? "没有访问权限" : "无法加载数据"}</strong>
      <span>
        {error === "FORBIDDEN"
          ? "请使用培训管理员或系统管理员账号登录。"
          : "请检查网络后重试。"}
      </span>
      {error !== "FORBIDDEN" && <button onClick={retry}>重试</button>}
    </div>
  );
}
function ContentManager({ section }: { section: keyof typeof labels }) {
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const { sort, toggleSort } = useTableSort();
  const [editor, setEditor] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: "",
    topic: "",
    issuer: "",
    documentNo: "",
    sourceUrl: "",
    body: "",
    effectiveAt: "",
    courseId: "",
    mediaUrl: "",
    subtitlesUrl: "",
    sourceVersionIds: "",
    coverage: "90",
  });
  const [editingVersion, setEditingVersion] = useState<ContentItem | null>(
    null,
  );
  const update =
    (key: keyof typeof form) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((value) => ({ ...value, [key]: event.target.value }));
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems(contentRows(await api("/content"), section));
    } catch (e) {
      setError(e instanceof Error ? e.message : "LOAD");
    } finally {
      setLoading(false);
    }
  }, [section]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const filtered = items.filter((item) =>
    item.title.toLowerCase().includes(query.toLowerCase()),
  );
  const visible = sortTableRows(filtered, sort, (item, key) => {
    switch (key) {
      case 'title': return item.title;
      case 'meta': return item.meta;
      case 'status': return item.status;
      default: return null;
    }
  });
  async function create(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (section === "regulations")
        await api("/library/documents", {
          method: "POST",
          body: JSON.stringify({
            title: form.title,
            topic: form.topic,
            issuer: form.issuer,
            document_no: form.documentNo,
            access_scope: "organization",
            source_url: form.sourceUrl,
            body: form.body,
            effective_at: form.effectiveAt || null,
          }),
        });
      else {
        const payload = {
          title: form.title,
          media_url: form.mediaUrl,
          subtitles_url: form.subtitlesUrl || null,
          source_version_ids: form.sourceVersionIds
            .split(/[\n,]/)
            .map((id) => id.trim())
            .filter(Boolean),
          completion_coverage: Number(form.coverage),
        };
        if (editingVersion)
          await api(
            `/course-versions/${encodeURIComponent(editingVersion.id)}`,
            { method: "PATCH", body: JSON.stringify(payload) },
          );
        else {
          const courseId =
            form.courseId.trim() ||
            `${form.title
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")}-${Date.now().toString(36)}`;
          await api("/courses", {
            method: "POST",
            body: JSON.stringify({ id: courseId, title: form.title }),
          });
          await api(`/courses/${encodeURIComponent(courseId)}/versions`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
      }
      setEditor(false);
      setEditingVersion(null);
      setForm({
        title: "",
        topic: "",
        issuer: "",
        documentNo: "",
        sourceUrl: "",
        body: "",
        effectiveAt: "",
        courseId: "",
        mediaUrl: "",
        subtitlesUrl: "",
        sourceVersionIds: "",
        coverage: "90",
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "SAVE");
    } finally {
      setSaving(false);
    }
  }
  async function mutate(
    item: ContentItem,
    action: "review" | "publish" | "withdraw" | "delete",
  ) {
    if (action === "delete" && !window.confirm(`确定删除“${item.title}”吗？`))
      return;
    if (action === "withdraw" && !window.confirm(`确定撤回“${item.title}”吗？`))
      return;
    setSaving(true);
    try {
      if (section === "regulations") {
        const base = `/library/documents/${encodeURIComponent(item.id)}`;
        if (action === "delete") await api(base, { method: "DELETE" });
        else if (action === "review")
          await api(`${base}/review`, {
            method: "POST",
            body: JSON.stringify({ approved: true }),
          });
        else if (action === "publish")
          await api(`${base}/publish`, { method: "POST" });
        else
          await api(`${base}/withdraw`, {
            method: "POST",
            body: JSON.stringify({ reason: "后台撤回" }),
          });
      } else {
        const base = `/course-versions/${encodeURIComponent(item.id)}`;
        if (action === "delete") await api(base, { method: "DELETE" });
        else if (action === "publish")
          await api(`${base}/publish`, { method: "POST" });
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "SAVE");
    } finally {
      setSaving(false);
    }
  }
  function openEdit(item: ContentItem) {
    setEditingVersion(item);
    setForm({
      title: item.title, topic: "", issuer: "", documentNo: "", sourceUrl: "", body: "", effectiveAt: "",
      courseId: item.courseId ?? "", mediaUrl: item.mediaUrl ?? "", subtitlesUrl: item.subtitlesUrl ?? "",
      sourceVersionIds: (item.sourceVersionIds ?? []).join("\n"), coverage: String(item.completionCoverage ?? 90),
    });
    setError("");
    setEditor(true);
  }
  function rowActions(item: ContentItem): AdminRowAction[] {
    const actions: AdminRowAction[] = [];
    if (section === 'regulations' && item.status === '草稿') actions.push({ label: '审核通过', onClick: () => void mutate(item, 'review') });
    if (item.status === '待审核') actions.push({ label: '发布', onClick: () => void mutate(item, 'publish') });
    if (section === 'replays' && item.status === '草稿') {
      actions.push({ label: '编辑', onClick: () => openEdit(item) });
      actions.push({ label: '发布', onClick: () => void mutate(item, 'publish') });
    }
    if (section === 'regulations' && item.status === '已发布') actions.push({ label: '撤回', onClick: () => void mutate(item, 'withdraw') });
    if (item.status === '草稿') actions.push({ label: '删除', danger: true, onClick: () => void mutate(item, 'delete') });
    return actions;
  }
  const [field, action] = labels[section];
  return (
    <>
      <div className="admin-toolbar">
        <label className="admin-search">
          <span className="sr-only">搜索</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`搜索${field}`}
          />
        </label>
        <button
          className="admin-primary"
          disabled={loading || saving || error === "FORBIDDEN"}
          onClick={() => {
            setEditingVersion(null);
            setError("");
            setEditor(true);
          }}
        >
          <Plus />
          {action}
        </button>
      </div>
      {editor && <AdminEditDialog title={editingVersion ? `编辑${field}` : action} wide busy={saving} onClose={() => { setEditor(false); setEditingVersion(null); setError("") }}>
        <form className="admin-editor" onSubmit={create}>
          {error && <p className="admin-dialog-error" role="alert">{error === 'SAVE' ? '保存失败，请重试。' : error}</p>}
          <div>
            <label>名称</label>
            <input
              autoFocus
              value={form.title}
              onChange={update("title")}
              required
            />
          </div>
          {section === "regulations" ? (
            <>
              <div>
                <label>主题</label>
                <input value={form.topic} onChange={update("topic")} required />
              </div>
              <div>
                <label>发布机构</label>
                <input
                  value={form.issuer}
                  onChange={update("issuer")}
                  required
                />
              </div>
              <div>
                <label>文号</label>
                <input
                  value={form.documentNo}
                  onChange={update("documentNo")}
                  required
                />
              </div>
              <div className="admin-editor-wide">
                <label>法规来源 HTTPS 地址</label>
                <input
                  type="url"
                  value={form.sourceUrl}
                  onChange={update("sourceUrl")}
                  required
                />
              </div>
              <div>
                <label id="regulation-effective-date-label">生效日期（可选）</label>
                <DateField
                  labelId="regulation-effective-date-label"
                  value={form.effectiveAt}
                  disabled={saving}
                  onChange={(effectiveAt) => setForm((current) => ({ ...current, effectiveAt }))}
                />
              </div>
              <div className="admin-editor-wide">
                <label>法规正文</label>
                <textarea
                  value={form.body}
                  onChange={update("body")}
                  required
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label>课程 ID（仅新建）</label>
                <input
                  disabled={Boolean(editingVersion)}
                  value={form.courseId}
                  onChange={update("courseId")}
                  pattern="[a-z0-9][a-z0-9-]*"
                />
              </div>
              <div className="admin-editor-wide">
                <label>视频 HTTPS 地址</label>
                <input
                  type="url"
                  value={form.mediaUrl}
                  onChange={update("mediaUrl")}
                  required
                />
              </div>
              <div>
                <label>字幕 HTTPS 地址（可选）</label>
                <input
                  type="url"
                  value={form.subtitlesUrl}
                  onChange={update("subtitlesUrl")}
                />
              </div>
              <div>
                <label>完成覆盖率（%）</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={form.coverage}
                  onChange={update("coverage")}
                  required
                />
              </div>
              <div className="admin-editor-wide">
                <label>已发布法规版本 ID</label>
                <textarea
                  value={form.sourceVersionIds}
                  onChange={update("sourceVersionIds")}
                  placeholder="每行一个版本 ID"
                  required
                />
              </div>
            </>
          )}
          <div className="admin-form-actions">
            <button
              type="button"
              onClick={() => {
                setEditor(false);
                setEditingVersion(null);
                setError("");
              }}
            >
              取消
            </button>
            <button className="admin-primary" disabled={saving}>
              {editingVersion ? "保存修改" : "保存为草稿"}
            </button>
          </div>
        </form>
      </AdminEditDialog>}
      {loading ? (
        <div className="admin-empty" role="status">
          <strong>正在加载…</strong>
        </div>
      ) : error ? (
        <Notice error={error} retry={() => void load()} />
      ) : filtered.length ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <SortableTableHeader label={field} sortKey="title" sort={sort} onSort={toggleSort} />
                <SortableTableHeader label="信息" sortKey="meta" sort={sort} onSort={toggleSort} />
                <SortableTableHeader label="状态" sortKey="status" sort={sort} onSort={toggleSort} />
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id}>
                  <td data-label={field}>
                    <strong>{item.title}</strong>
                  </td>
                  <td data-label="信息">{item.meta}</td>
                  <td data-label="状态">
                    <span
                      className={`admin-status admin-status-${item.status}`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td data-label="操作"><AdminRowActions label={item.title} disabled={saving} actions={rowActions(item)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="admin-empty">
          <strong>{query ? "没有匹配内容" : "暂无内容"}</strong>
          <span>
            {query ? "尝试其他搜索条件。" : "数据发布后将在这里显示。"}
          </span>
        </div>
      )}
    </>
  );
}
function Scores() {
  const [items, setItems] = useState<
    Array<{
      user_id: string;
      display_name: string;
      quest_title: string;
      score: number;
      submitted_at: number;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { sort, toggleSort } = useTableSort();
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems((await api("/score-summary")) as typeof items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "LOAD");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const visible = sortTableRows(items, sort, (row, key) => {
    switch (key) {
      case 'member': return row.display_name;
      case 'quest': return row.quest_title;
      case 'score': return row.score;
      case 'completed': return row.submitted_at;
      default: return null;
    }
  });
  if (loading)
    return (
      <div className="admin-empty" role="status">
        <strong>正在加载成绩…</strong>
      </div>
    );
  if (error) return <Notice error={error} retry={() => void load()} />;
  return items.length ? (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <SortableTableHeader label="成员" sortKey="member" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="关卡" sortKey="quest" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="综合成绩" sortKey="score" sort={sort} onSort={toggleSort} />
            <SortableTableHeader label="最近完成" sortKey="completed" sort={sort} onSort={toggleSort} />
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={`${row.user_id}-${row.quest_title}-${row.submitted_at}`}>
              <td data-label="成员">
                <strong>{row.display_name}</strong>
              </td>
              <td data-label="关卡">{row.quest_title}</td>
              <td data-label="综合成绩">{row.score}</td>
              <td data-label="最近完成"><time className="ui-date" dateTime={new Date(row.submitted_at * 1000).toISOString()}>{formatDateTime(new Date(row.submitted_at * 1000))}</time></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <div className="admin-empty">
      <strong>暂无成员成绩</strong>
      <span>完成闯关后会显示真实记录。</span>
    </div>
  );
}
type ManagedUser = { id: string; display_name: string; avatar_url: string; role: "user" | "training_admin" | "system_admin"; status: "active" | "suspended"; created_at: number }

function PeopleManager() {
  const [items, setItems] = useState<ManagedUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingId, setSavingId] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    let active = true
    void api('/users').then((value) => {
      if (!active) return
      const users = value as ManagedUser[]
      setItems(users); setNames(Object.fromEntries(users.map(user => [user.id, user.display_name])))
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : '加载失败')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  const update = async (item: ManagedUser, changes: Partial<Pick<ManagedUser, 'display_name' | 'role' | 'status'>>) => {
    if (!Object.keys(changes).length) return
    setSavingId(item.id); setError('')
    try {
      const updated = await api(`/users/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify(changes) }) as ManagedUser
      setItems(current => current.map(user => user.id === updated.id ? updated : user))
      setNames(current => ({ ...current, [updated.id]: updated.display_name }))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败') }
    finally { setSavingId('') }
  }
  if (loading) return <div className="admin-empty" role="status"><strong>正在加载人员…</strong></div>
  return <><div className="admin-panel-title"><div><h2>人员名单</h2><p>可修改姓名、暂停账号，或设置为管理员、学员。变更会立即应用到后续访问。</p></div></div>
    {error && <p className="admin-error" role="alert">{error}</p>}
    <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>人员姓名</th><th>账号状态</th><th>设置权限</th></tr></thead><tbody>{items.map(item => <tr key={item.id}><td><input className="people-name-input" value={names[item.id] ?? item.display_name} disabled={savingId === item.id} aria-label={`编辑${item.display_name}的姓名`} onChange={event => setNames(current => ({ ...current, [item.id]: event.target.value }))} onBlur={() => { const display_name = (names[item.id] ?? '').trim(); if (display_name && display_name !== item.display_name) void update(item, { display_name }) }} /></td><td>{item.role === 'system_admin' ? <span>正常（受保护）</span> : <select value={item.status} disabled={savingId === item.id} aria-label={`设置${item.display_name}的账号状态`} onChange={event => void update(item, { status: event.target.value as ManagedUser['status'] })}><option value="active">正常</option><option value="suspended">暂停使用</option></select>}</td><td>{item.role === 'system_admin' ? <span>受保护</span> : <select value={item.role} disabled={savingId === item.id} aria-label={`设置${item.display_name}的权限`} onChange={event => void update(item, { role: event.target.value as ManagedUser['role'] })}><option value="user">学员</option><option value="training_admin">管理员</option></select>}</td></tr>)}</tbody></table></div></>
}

export default function AdminPage({ onExit, canManagePeople }: { onExit: () => void; canManagePeople: boolean }) {
  const navigation = useNavigationStack();
  const routeSection = navigation.route.section;
  // 旧回放地址仍指向直播间中的往期回放页。
  const section: AdminSection = routeSection === "replays" ? "live" : navItems.some(item => item.id === routeSection) ? routeSection as AdminSection : "overview";
  const [open, setOpen] = useState(false);
  const current = copy[section];
  const navigate = (next: AdminSection) => {
    setOpen(false);
    navigation.navigate({ page: "admin", section: next });
  };
  return (
    <main className="admin-app">
      <aside className={`admin-sidebar ${open ? "is-open" : ""}`}>
        <div className="admin-brand">
          <img src="/assets/platform-doctor-avatar.png" alt="" />
          <div>
            <strong>KIKI法规空间</strong>
            <small>法规学习平台</small>
          </div>
          <button
            className="admin-mobile-close"
            onClick={() => setOpen(false)}
            aria-label="关闭导航"
          >
            <X />
          </button>
        </div>
        <nav aria-label="后台管理导航">
          {navItems.filter(item => item.id !== 'people' || canManagePeople).map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "active" : ""}
              onClick={() => navigate(item.id)}
              aria-current={section === item.id ? "page" : undefined}
            >
              <item.icon />
              <span>{copy[item.id].title}</span>
            </button>
          ))}
        </nav>
        <button className="admin-exit" onClick={onExit}>
          <ChevronLeft />
          返回法规学习平台
        </button>
      </aside>
      {open && (
        <button
          className="admin-backdrop"
          onClick={() => setOpen(false)}
          aria-label="关闭导航遮罩"
        />
      )}
      <section className="admin-main">
        <header className="admin-header">
          <button
            className="admin-menu-button"
            onClick={() => setOpen(true)}
            aria-label="打开导航"
          >
            <Menu />
          </button>
          <div>
            <h1>{current.title}</h1>
            <p>{current.description}</p>
          </div>
        </header>
        <div className="admin-content">
          {section === "overview" && <AdminOverview />}
          {section === "live" && (
            <section className="admin-panel">
              <LiveManager initialPage={routeSection === "replays" ? "replays" : "history"} />
            </section>
          )}
          {section === "museum" && (
            <section className="admin-panel">
              <MuseumManager />
            </section>
          )}
          {section === "scores" && (
            <section className="admin-panel">
              <Scores />
            </section>
          )}
          {section === "people" && canManagePeople && <section className="admin-panel"><PeopleManager /></section>}
          {section === "key-settings" && <AiConfigurationSettings />}
          {section === "questions" && <QuestionWorkbench />}
          {section === "regulations" && (
            <>
              <LibraryBookManager />
              <section className="admin-panel">
                <div className="admin-panel-title">
                  <h2>法规正文与知识点</h2>
                </div>
                <ContentManager section={section} />
              </section>
            </>
          )}
        </div>
        <footer className="admin-footer">
          管理数据由服务端保存并按权限范围返回
        </footer>
      </section>
    </main>
  );
}
