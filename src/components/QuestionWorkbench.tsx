import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, FilePenLine, FileText, Plus, Sparkles, XCircle } from "lucide-react";
import type { ManagedQuest, QuestEvent } from "./QuestCatalog";
import "./quest-catalog.css";
import { visibleQuestionBanks } from "./quest-visibility";
import { useStackPanel } from "../navigation/NavigationStack";
import { SelectField } from './ui/SelectField';
import { AdminEditDialog } from './ui/AdminEditDialog';
import { QuestionSourcePicker, type QuestionSourceBook, type QuestionSourcePage } from './QuestionSourcePicker';

const API = "/api/v1/admin/questions";
type Type = "single" | "multiple" | "judgement";
type Status = "draft" | "approved" | "rejected" | "published" | "withdrawn";
type Option = { id: string; text: string };
type Question = {
  id: string;
  quest_id: string;
  stem: string;
  type: Type;
  options: Option[];
  answer: string[];
  explanation: string;
  hints: string[];
  source_title: string;
  source_locator: string;
  position: number;
  status: Status;
  generation_batch_id?: string;
};
type QuestionBatch = { batchId: string; title: string; questions: Question[]; event?: QuestEvent; published: boolean; canReturnToDraft: boolean };
type Draft = Omit<Question, "id" | "status" | "generation_batch_id"> & { editingQuestionId?: string };
type Quest = ManagedQuest;

const blank = (): Draft => ({
  quest_id: "consent-basics",
  stem: "",
  type: "single",
  options: [
    { id: "a", text: "" },
    { id: "b", text: "" },
  ],
  answer: [],
  explanation: "",
  hints: ["", "", ""],
  source_title: "",
  source_locator: "",
  position: 1,
});
const typeName: Record<Type, string> = {
  single: "单选题",
  multiple: "多选题",
  judgement: "判断题",
};
const statusName: Record<Status, string> = {
  draft: "待审核",
  approved: "审核通过",
  rejected: "需修改",
  published: "已发布",
  withdrawn: "已撤回",
};
const statusClass: Record<Status, string> = {
  draft: "review",
  approved: "review",
  rejected: "revision",
  published: "published",
  withdrawn: "revision",
};

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (response.status === 403) throw new Error("没有题库管理权限。");
  if (!response.ok)
    throw new Error(
      (await response.json().catch(() => null))?.detail ||
        "请求失败，请稍后重试。",
    );
  return response.json();
}
const api = (path = "", init?: RequestInit) => request(`${API}${path}`, init);
function answerLabel(question: Question) {
  return question.answer.map((answer) => {
    const option = question.options.find((item) => item.id === answer);
    return option ? `${option.id.toUpperCase()}. ${option.text}` : answer;
  }).join("；");
}
function draftOf(question: Question): Draft {
  return {
    editingQuestionId: question.id,
    quest_id: question.quest_id, stem: question.stem, type: question.type,
    explanation: question.explanation, source_title: question.source_title,
    source_locator: question.source_locator, position: question.position,
    options: question.options.map((option) => ({ ...option })),
    answer: [...question.answer],
    hints: [...question.hints],
  };
}

export default function QuestionWorkbench() {
  const [items, setItems] = useState<Question[]>([]);
  const [selectedBook, setSelectedBook] = useState<QuestionSourceBook | null>(null);
  const [quests, setQuests] = useState<Quest[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useStackPanel<Draft | null>("question-editor", null);
  const [questId, setQuestId] = useState("");
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [events, setEvents] = useState<QuestEvent[]>([]);
  const [openedEvent, setOpenedEvent] = useStackPanel<QuestEvent | null>("question-record", null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const historyItems = openedEvent ? items.filter(item => openedEvent.question_id ? item.id === openedEvent.question_id : openedEvent.batch_id ? item.generation_batch_id === openedEvent.batch_id : item.quest_id === openedEvent.quest_id) : [];
  const selected = draft?.editingQuestionId ? items.find(item => item.id === draft.editingQuestionId) ?? null : openedEvent ? historyItems.find(item => item.id === selectedId) ?? historyItems[0] ?? null : items.find((item) => item.id === selectedId) ?? null;
  const bookId = selectedBook?.id ?? "";
  const selectedBatchId = openedEvent ? openedEvent.batch_id : activeBatchId;
  const activeBatch = selectedBatchId
    ? items.filter((item) => item.generation_batch_id === selectedBatchId)
    : [];
  const refreshRecords = async () => {
    try {
      const [questRows, eventRows, questionRows] = await Promise.all([
        request("/api/v1/admin/quests") as Promise<Quest[]>,
        request("/api/v1/admin/quest-events") as Promise<QuestEvent[]>,
        api() as Promise<Question[]>,
      ]);
      setQuests(visibleQuestionBanks(questRows));
      setEvents(eventRows);
      setItems(questionRows);
    } catch {
      setError("操作已完成，但列表和记录刷新失败，请点击重新加载。");
    }
  };
  const load = useCallback(async () => {
    try {
      const [questionRows, bookRows, questRows, eventRows] = await Promise.all([
        api() as Promise<Question[]>,
        request("/api/v1/admin/question-source-books?page_size=1") as Promise<QuestionSourcePage>,
        request("/api/v1/admin/quests") as Promise<Quest[]>,
        request("/api/v1/admin/quest-events") as Promise<QuestEvent[]>,
      ]);
      setItems(questionRows);
      setError("");
      setSelectedBook(bookRows.items[0] ?? null);
      const questionBanks = visibleQuestionBanks(questRows);
      setQuests(questionBanks);
      setEvents(eventRows);
      setQuestId((id) =>
        questionBanks.some((quest) => quest.id === id)
          ? id
          : (questionBanks[0]?.id ?? ""),
      );
      setSelectedId((id) =>
        questionRows.some((item) => item.id === id)
          ? id
          : (questionRows[0]?.id ?? null),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法加载题库。");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    // load updates state after remote requests finish, not synchronously in this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : null));
  async function generate(event: React.FormEvent) {
    event.preventDefault();
    if (!bookId || !questId || saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = (await request("/api/v1/admin/question-jobs", {
        method: "POST",
        body: JSON.stringify({ book_id: bookId, quest_id: questId, count: 10 }),
      })) as { batch_id: string; questions: Question[] };
      setItems((current) => [...result.questions, ...current]);
      setActiveBatchId(result.batch_id);
      setOpenedEvent(null);
      setSelectedId(result.questions[0]?.id ?? null);
      setDraft(null);
      setGeneratorOpen(false);
      setMessage(
        "已基于所选文件生成 10 道单选题草稿。请逐题复核后，可一次审核并发布本批题目。",
      );
      await refreshRecords();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "创建 AI 出题任务失败。",
      );
    } finally {
      setSaving(false);
    }
  }
  async function action(
    name: "review" | "publish" | "withdraw",
    body?: object,
  ) {
    if (!selected || saving) return;
    setSaving(true);
    setError("");
    try {
      const result = (await api(`/${selected.id}/${name}`, {
        method: "POST",
        body: body ? JSON.stringify(body) : undefined,
      })) as Question;
      setItems((current) =>
        current.map((item) => (item.id === result.id ? result : item)),
      );
      setMessage(
        name === "publish"
          ? "题目已发布到学习端。"
          : name === "withdraw"
            ? "题目已撤回。"
            : body && "approved" in body && body.approved
              ? "审核通过，可以发布。"
              : "题目已退回修改。",
      );
      await refreshRecords();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作失败。");
    } finally {
      setSaving(false);
    }
  }
  async function approveAndPublishBatch(batchId = selectedBatchId) {
    if (
      !batchId ||
      saving ||
      !window.confirm("确认已逐题复核本批 10 道题目，并直接发布到学习端？")
    )
      return;
    setSaving(true);
    setError("");
    try {
      const result = (await api("/batch/approve-and-publish", {
        method: "POST",
        body: JSON.stringify({ batch_id: batchId }),
      })) as { questions: Question[] };
      const changed = new Map(result.questions.map((item) => [item.id, item]));
      setItems((current) =>
        current.map((item) => changed.get(item.id) ?? item),
      );
      setActiveBatchId(null);
      setMessage("本批 10 道题目已审核并发布到学习端。");
      await refreshRecords();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "批量发布失败。");
    } finally {
      setSaving(false);
    }
  }
  async function returnBatchToDraft(batchId: string) {
    if (saving || !window.confirm("将创建一份可编辑的修订草稿。已发布题目会继续供学习端使用，修订批发布后才会替换原题。")) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const result = await api("/batch/to-draft", { method: "POST", body: JSON.stringify({ batch_id: batchId }) }) as { batch_id: string; questions: Question[] };
      setItems(current => [...current.filter(item => !result.questions.some(question => question.id === item.id)), ...result.questions]);
      setActiveBatchId(result.batch_id);
      setOpenedEvent({ id: result.batch_id, quest_id: result.questions[0]?.quest_id ?? "", quest_title: "修订草稿", action: "generated", batch_id: result.batch_id, question_id: null, count: result.questions.length, created_at: 0 });
      setSelectedId(result.questions[0]?.id ?? null);
      setDraft(null);
      setMessage("已创建本批题目的修订草稿，可查看和编辑详情；修订批发布后会替换原题。");
      await refreshRecords();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "无法转为草稿。"); }
    finally { setSaving(false); }
  }
  function validate(value: Draft) {
    if (
      !value.quest_id.trim() ||
      !value.stem.trim() ||
      !value.explanation.trim() ||
      !value.source_title.trim() ||
      !value.source_locator.trim()
    )
      return "请完整填写关卡、题干、来源和解析。";
    if (
      value.options.length < 2 ||
      value.options.some((option) => !option.id.trim() || !option.text.trim())
    )
      return "请至少填写两个带编号的选项。";
    if (!value.answer.length) return "请至少选择一个正确答案。";
    if (value.type === "single" && value.answer.length !== 1)
      return "单选题只能选择一个答案。";
    if (value.hints.length !== 3 || value.hints.some((hint) => !hint.trim()))
      return "请填写三条提示。";
    return "";
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    const issue = validate(draft);
    if (issue) {
      setError(issue);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const { editingQuestionId, ...fields } = draft;
      const payload = {
        ...fields,
        options: draft.options.map((option) => ({
          id: option.id.trim(),
          text: option.text.trim(),
        })),
        hints: draft.hints.map((hint) => hint.trim()),
      };
      const result = (await api(editingQuestionId ? `/${editingQuestionId}/draft` : "", {
        method: editingQuestionId ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      })) as Question;
      setItems((current) =>
        editingQuestionId
          ? current.map((item) => (item.id === result.id ? result : item))
          : [result, ...current],
      );
      setSelectedId(result.id);
      setDraft(null);
      setMessage("草稿已保存，尚未发布到学习端。");
      await refreshRecords();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }
  async function editQuestion(question: Question) {
    if (saving) return;
    setSelectedId(question.id);
    if (["draft", "rejected"].includes(question.status)) {
      setDraft(draftOf(question));
    } else if (question.status === "published") {
      setSaving(true);
      setError("");
      try {
        const revision = await api(`/${question.id}/revision`, { method: "POST" }) as Question;
        setItems(current => [...current.filter(q => q.id !== revision.id), revision]);
        setSelectedId(revision.id);
        setDraft(["draft", "rejected"].includes(revision.status) ? draftOf(revision) : null);
        if (revision.status === "approved") setOpenedEvent({ id: revision.id, quest_id: revision.quest_id, quest_title: revision.source_title, action: "generated", batch_id: null, question_id: revision.id, count: 1, created_at: 0 });
        setMessage(revision.status === "approved" ? "已有审核通过的修订稿，请在题目详情中发布。" : "已打开修订草稿。原题保持发布，修订版审核发布后替代原题。");
        await refreshRecords();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "无法创建修订草稿。");
      } finally { setSaving(false); }
    }
  }
  const reviewItems = items.filter(item => !["published", "withdrawn"].includes(item.status));
  const batches = [...new Set(items.map(item => item.generation_batch_id).filter((id): id is string => Boolean(id)))].map((batchId) => {
    const questions = items.filter(item => item.generation_batch_id === batchId);
    const event = events.find(item => item.batch_id === batchId);
    const quest = quests.find(item => item.id === questions[0]?.quest_id);
    const title = [
      ...questions.map(question => question.source_title),
      quest?.title,
      event?.quest_title,
    ].map(value => value?.trim()).find(value => value && value !== questions[0]?.quest_id && !value.startsWith("library-book-")) ?? "来源文档名称缺失";
    const published = questions.length === 10 && questions.every(item => item.status === "published" || item.status === "withdrawn");
    return { batchId, title, questions, event, published, canReturnToDraft: questions.length === 10 && questions.every(item => item.status === "published") };
  }).sort((left, right) => (right.event?.created_at ?? 0) - (left.event?.created_at ?? 0));
  return (
    <section className="question-workbench">
      <header className="question-workbench__header">
        <h2>AI 出题工作台</h2>
        <div className="question-workbench__actions">
          <button type="button" className="admin-secondary" disabled={saving} onClick={() => { setSelectedId(null); setDraft(blank()); setError(""); setMessage(""); }}><Plus />新建人工草稿</button>
          <button type="button" className="admin-primary" disabled={saving || loading} onClick={() => { setError(""); setMessage(""); setGeneratorOpen(true); }}><Sparkles />AI 生成题目</button>
        </div>
      </header>
      <div className="question-workbench__guidance">
        <aside className="question-task-summary">
          <h3>审核与发布</h3>
          <p>
            请在右侧逐题核对题干、答案、解析与来源定位；确认无误后可批量发布。
          </p>
          {activeBatch.length === 10 &&
            activeBatch.every((item) => item.status === "draft") && (
              <button
                type="button"
                className="admin-primary"
                disabled={saving}
                onClick={() => void approveAndPublishBatch()}
              >
                <CheckCircle2 />
                审核并发布本批 10 题
              </button>
            )}
        </aside>
      </div>
      {!draft && !generatorOpen && error && (
        <p className="question-notice question-notice--error" role="alert">
          {error}{" "}
          <button type="button" onClick={() => void load()}>
            重新加载
          </button>
        </p>
      )}
      {message && (
        <p className="question-notice" role="status">
          {message}
        </p>
      )}
      <QuestionBatchBlocks batches={batches} saving={saving} onOpen={(batch) => {
        setDraft(null);
        setOpenedEvent(batch.event ? { ...batch.event, quest_title: batch.title } : { id: batch.batchId, quest_id: batch.questions[0]?.quest_id ?? "", quest_title: batch.title, action: batch.published ? "published" : "generated", batch_id: batch.batchId, question_id: null, count: batch.questions.length, created_at: 0 });
        setSelectedId(batch.questions[0]?.id ?? null);
        setActiveBatchId(batch.batchId);
      }} onEdit={(batch) => {
        setActiveBatchId(batch.batchId);
        setOpenedEvent(batch.event ? { ...batch.event, quest_title: batch.title } : { id: batch.batchId, quest_id: batch.questions[0]?.quest_id ?? "", quest_title: batch.title, action: "generated", batch_id: batch.batchId, question_id: null, count: batch.questions.length, created_at: 0 });
        setSelectedId(batch.questions[0]?.id ?? null);
        setDraft(batch.questions[0] ? draftOf(batch.questions[0]) : null);
      }} onPublish={(batchId) => void approveAndPublishBatch(batchId)} onReturnToDraft={(batchId) => void returnBatchToDraft(batchId)} />
      {openedEvent && <AdminEditDialog title={`批次详情 · ${openedEvent.quest_title}`} className="admin-edit-dialog--side" busy={saving} onClose={() => { setOpenedEvent(null); setActiveBatchId(null); setDraft(null); }}>
        {historyItems.length ? <QuestionBatchCards questions={historyItems} saving={saving} onEdit={q => void editQuestion(q)} /> : <p>该批次的题目当前不可用。</p>}
      </AdminEditDialog>}
      {!openedEvent && (loading || reviewItems.length > 0 || draft) && <QuestionList
        items={reviewItems}
        selected={selected}
        loading={loading}
        saving={saving}
        setSelectedId={setSelectedId}
        setDraft={setDraft}
        action={action}
      />}
      {generatorOpen && <AdminEditDialog title="AI 生成题目" busy={saving} onClose={() => setGeneratorOpen(false)}>
        <form className="admin-editor" onSubmit={generate}>
          <div className="admin-editor-wide"><label>出题资料</label><QuestionSourcePicker value={selectedBook} disabled={loading || saving} onChange={setSelectedBook} />
            {selectedBook && <small className="question-field-help"><FileText />{selectedBook.content_type === "application/pdf" ? "PDF 将提取前 50 页的可检索正文。" : "DOCX 将读取正文内容。"}</small>}
          </div>
          <div><label>目标关卡</label><SelectField ariaLabel="目标关卡" value={questId} required disabled={loading || saving} onChange={setQuestId} placeholder="选择关卡" options={quests.map((quest) => ({ value: quest.id, label: `${quest.title} · ${quest.status === 'draft' ? '草稿' : '已发布'} · ${quest.passing_score} 分及格` }))} /></div>
          <div><label htmlFor="question-generation-count">生成数量</label><input id="question-generation-count" value="10 道单选题" readOnly /></div>
          {error && <p className="admin-dialog-error" role="alert">{error}</p>}
          <div className="admin-form-actions"><button type="button" disabled={saving} onClick={() => setGeneratorOpen(false)}>取消</button><button type="submit" className="admin-primary" disabled={saving || loading || !bookId || !questId}><Sparkles />{saving ? "处理中…" : "生成 10 道题"}</button></div>
        </form>
      </AdminEditDialog>}
      {draft && <AdminEditDialog title={draft.editingQuestionId ? '编辑题目草稿' : '新建题目草稿'} wide busy={saving} onClose={() => setDraft(null)}>
        {error && <p className="admin-dialog-error" role="alert">{error}</p>}
        <Editor draft={draft} update={update} saving={saving} onSave={save} onCancel={() => setDraft(null)} />
      </AdminEditDialog>}
    </section>
  );
}

function QuestionBatchBlocks({ batches, saving, onOpen, onEdit, onPublish, onReturnToDraft }: { batches: QuestionBatch[]; saving: boolean; onOpen: (batch: QuestionBatch) => void; onEdit: (batch: QuestionBatch) => void; onPublish: (batchId: string) => void; onReturnToDraft: (batchId: string) => void }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <section className="question-batch-blocks" aria-labelledby="question-batches-title"><header><h3 id="question-batches-title">出题批次</h3></header>{batches.length ? batches.map((batch) => {
    const expandedNow = expanded === batch.batchId;
    const title = batch.title;
    return <article className={`question-batch-block ${batch.published ? "is-published" : "is-draft"}`} key={batch.batchId}><button type="button" className="question-batch-block__summary" aria-expanded={expandedNow} onClick={() => setExpanded(expandedNow ? null : batch.batchId)}><span className="question-batch-block__mark">{batch.published ? <CheckCircle2 /> : <FilePenLine />}</span><span><small>{batch.published ? "已发布 · 10 题" : "草稿 · 10 题"}</small><strong>{title}</strong><em>{batch.published ? "已发布到学习端" : "可查看、编辑并发布"}</em></span><ChevronDown /></button>{expandedNow && <div className="question-batch-block__actions"><button type="button" disabled={saving} onClick={() => onOpen(batch)}>查看详情</button>{batch.published ? batch.canReturnToDraft && <button type="button" disabled={saving} onClick={() => onReturnToDraft(batch.batchId)}>转为草稿</button> : <><button type="button" disabled={saving} onClick={() => onEdit(batch)}>编辑详情</button><button type="button" className="question-publish" disabled={saving || batch.questions.some(question => question.status !== "draft")} onClick={() => onPublish(batch.batchId)}>发布本批题目</button></>}</div>}</article>;
  }) : <p className="question-empty">尚未生成题目。点击“AI 生成题目”，新的草稿会显示在这里。</p>}</section>;
}

function QuestionBatchCards({ questions, saving, onEdit }: { questions: Question[]; saving?: boolean; onEdit?: (question: Question) => void }) {
  return <div className="question-batch-preview__cards">
    {[...questions].sort((left, right) => left.position - right.position).map((question, index) => <article className="question-batch-card" key={question.id}>
        <header><span>第 {index + 1} 题 · {statusName[question.status]}</span><small>{typeName[question.type]} · {question.source_title}</small></header>
        <h4>{question.stem}</h4>
        <ol className="question-batch-options" aria-label={`第 ${index + 1} 题选项`}>{question.options.map((option) => <li key={option.id} className={question.answer.includes(option.id) ? "is-correct" : ""}><b>{option.id.toUpperCase()}</b><span>{option.text}</span>{question.answer.includes(option.id) && <em>正确答案</em>}</li>)}</ol>
        <div className="question-batch-answer"><strong>正确答案</strong><span>{answerLabel(question)}</span></div>
        <div className="question-batch-explanation"><strong>解析</strong><p>{question.explanation}</p></div>
        <div className="question-batch-explanation"><strong>三级提示</strong><p>{question.hints.join(" / ")}</p></div>
        <footer><small>依据：{question.source_locator}</small>{onEdit && ["draft", "rejected", "published"].includes(question.status) && <button type="button" disabled={saving} onClick={() => onEdit(question)}>{question.status === "published" ? "创建修订草稿" : "编辑本题"}</button>}</footer>
      </article>)}
  </div>
}

function QuestionList({
  items,
  selected,
  loading,
  saving,
  setSelectedId,
  setDraft,
  action,
}: {
  items: Question[];
  selected: Question | null;
  loading: boolean;
  saving: boolean;
  setSelectedId: (id: string | null) => void;
  setDraft: (draft: Draft | null) => void;
  action: (name: "review" | "publish" | "withdraw", body?: object) => void;
}) {
  return (
    <section className="question-drafts">
      <header className="question-drafts__header">
        <div>
          <h3>题目详情与审核</h3>
          <p>AI 生成的题目进入草稿，发布前仍可逐题编辑与复核。</p>
        </div>
        <span>
          {items.filter((item) => item.status === "draft").length} 项待审核
        </span>
      </header>
      <div className="question-drafts__body">
        <div className="question-draft-list">
          {loading ? (
            <p className="question-empty">正在加载题库…</p>
          ) : items.length ? (
            items.map((item) => (
              <button
                type="button"
                key={item.id}
                className={`question-draft-row ${selected?.id === item.id ? "is-selected" : ""}`}
                onClick={() => {
                  setSelectedId(item.id);
                  setDraft(null);
                }}
              >
                <span
                  className={`question-status question-status--${statusClass[item.status]}`}
                >
                  {statusName[item.status]}
                </span>
                <strong>{item.stem}</strong>
                <small>
                  {item.quest_id} · {typeName[item.type]} · {item.source_title}
                </small>
              </button>
            ))
          ) : (
            <p className="question-empty">
              暂无题目。选择一份资料开始出题。
            </p>
          )}
        </div>
        {selected ? (
          <QuestionReview
            question={selected}
            saving={saving}
            onEdit={() => setDraft(draftOf(selected))}
            onAction={action}
          />
        ) : (
          <article className="question-review">
            <p className="question-empty">选择题目或新建草稿。</p>
          </article>
        )}
      </div>
    </section>
  );
}

function QuestionReview({
  question,
  saving,
  onEdit,
  onAction,
}: {
  question: Question;
  saving: boolean;
  onEdit: () => void;
  onAction: (name: "review" | "publish" | "withdraw", body?: object) => void;
}) {
  return (
    <article className="question-review">
      <div className="question-review__heading">
        <div>
          <span
            className={`question-status question-status--${statusClass[question.status]}`}
          >
            {statusName[question.status]}
          </span>
          <h3>题目详情</h3>
        </div>
      </div>
      <dl>
        <div>
          <dt>题干</dt>
          <dd>{question.stem}</dd>
        </div>
        <div>
          <dt>关卡 / 类型</dt>
          <dd>
            {question.quest_id} · {typeName[question.type]} · 第{" "}
            {question.position} 题
          </dd>
        </div>
        <div>
          <dt>来源</dt>
          <dd>
            {question.source_title} · {question.source_locator}
          </dd>
        </div>
        <div>
          <dt>选项</dt>
          <dd>{question.options.map((option) => `${option.id.toUpperCase()}. ${option.text}`).join("；")}</dd>
        </div>
        <div>
          <dt>答案与解析（仅管理员）</dt>
          <dd>
            {answerLabel(question)}；{question.explanation}
          </dd>
        </div>
        <div>
          <dt>三级提示（仅管理员）</dt>
          <dd>{question.hints.join(" / ")}</dd>
        </div>
      </dl>
      <div className="question-review__actions">
        {(question.status === "draft" || question.status === "rejected") && (
          <button disabled={saving} onClick={onEdit}>
            编辑草稿
          </button>
        )}
        {question.status === "draft" && (
          <>
            <button
              disabled={saving}
              onClick={() => onAction("review", { approved: false })}
            >
              <XCircle />
              退回修改
            </button>
            <button
              className="question-publish"
              disabled={saving}
              onClick={() => onAction("review", { approved: true })}
            >
              <CheckCircle2 />
              审核通过
            </button>
          </>
        )}
        {question.status === "approved" && (
          <button
            className="question-publish"
            disabled={saving}
            onClick={() => onAction("publish")}
          >
            发布到学习端
          </button>
        )}
        {question.status === "published" && (
          <button
            disabled={saving}
            onClick={() => {
              const reason = window.prompt("撤回原因");
              if (reason?.trim()) onAction("withdraw", { reason });
            }}
          >
            撤回题目
          </button>
        )}
      </div>
    </article>
  );
}

function Editor({
  draft,
  update,
  saving,
  onSave,
  onCancel,
}: {
  draft: Draft;
  update: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  saving: boolean;
  onSave: (event: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const setOption = (index: number, key: keyof Option, value: string) =>
    update(
      "options",
      draft.options.map((option, position) =>
        position === index ? { ...option, [key]: value } : option,
      ),
    );
  return (
    <form id="question-editor" className="question-review question-edit-form" onSubmit={onSave}>
      <h3>编辑题目草稿</h3>
      <div className="question-edit-grid">
        <label>
          关卡 ID
          <input
            value={draft.quest_id}
            onChange={(event) => update("quest_id", event.target.value)}
          />
        </label>
        <label>
          题型
          <SelectField ariaLabel="题型" value={draft.type} onChange={(value) => update("type", value as Type)} options={[{ value: 'single', label: '单选题' }, { value: 'multiple', label: '多选题' }, { value: 'judgement', label: '判断题' }]} />
        </label>
        <label className="question-edit-wide">
          题干
          <textarea
            rows={3}
            value={draft.stem}
            onChange={(event) => update("stem", event.target.value)}
          />
        </label>
        <label>
          来源标题
          <input
            value={draft.source_title}
            onChange={(event) => update("source_title", event.target.value)}
          />
        </label>
        <label>
          条款定位
          <input
            value={draft.source_locator}
            onChange={(event) => update("source_locator", event.target.value)}
          />
        </label>
        <label>
          排序
          <input
            type="number"
            min="1"
            value={draft.position}
            onChange={(event) =>
              update("position", Number(event.target.value) || 1)
            }
          />
        </label>
        <label className="question-edit-wide">
          解析
          <textarea
            rows={3}
            value={draft.explanation}
            onChange={(event) => update("explanation", event.target.value)}
          />
        </label>
      </div>
      <fieldset className="question-options">
        <legend>选项与答案</legend>
        {draft.options.map((option, index) => (
          <div key={index}>
            <input
              value={option.id}
              onChange={(event) => setOption(index, "id", event.target.value)}
            />
            <input
              value={option.text}
              onChange={(event) => setOption(index, "text", event.target.value)}
            />
            <label>
              <input
                type={draft.type === "single" ? "radio" : "checkbox"}
                checked={draft.answer.includes(option.id)}
                onChange={() =>
                  update(
                    "answer",
                    draft.type === "single"
                      ? [option.id]
                      : draft.answer.includes(option.id)
                        ? draft.answer.filter((id) => id !== option.id)
                        : [...draft.answer, option.id],
                  )
                }
              />
              正确
            </label>
            {draft.options.length > 2 && (
              <button
                type="button"
                onClick={() =>
                  update(
                    "options",
                    draft.options.filter((_, position) => position !== index),
                  )
                }
              >
                删除
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            update("options", [
              ...draft.options,
              { id: String.fromCharCode(97 + draft.options.length), text: "" },
            ])
          }
        >
          添加选项
        </button>
      </fieldset>
      <fieldset className="question-options">
        <legend>三级提示</legend>
        {draft.hints.map((hint, index) => (
          <label key={index}>
            提示 {index + 1}
            <input
              value={hint}
              onChange={(event) =>
                update(
                  "hints",
                  draft.hints.map((value, position) =>
                    position === index ? event.target.value : value,
                  ),
                )
              }
            />
          </label>
        ))}
      </fieldset>
      <div className="question-review__actions">
        <button type="button" onClick={onCancel}>
          取消
        </button>
        <button className="question-publish" disabled={saving}>
          保存草稿
        </button>
      </div>
    </form>
  );
}
