import { useCallback, useEffect, useRef, useState } from "react";

type Configuration = {
  configured: boolean;
  base_url: string;
  model: string;
  updated_at: number | null;
};

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`/api/v1/admin${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "仅系统管理员可以配置 AI 密钥。"
        : (await response.json().catch(() => null))?.detail ||
          (init?.method === "PUT" ? "保存失败，请重试。" : "无法读取配置，请重试。"),
    );
  return response.json();
}

export default function AiConfigurationSettings() {
  const apiKeyInput = useRef<HTMLInputElement>(null);
  const [configuration, setConfiguration] = useState<Configuration | null>(
    null,
  );
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [maxRelatedBooks, setMaxRelatedBooks] = useState(10);
  const [chatSettingsSaving, setChatSettingsSaving] = useState(false);
  const [chatSettingsError, setChatSettingsError] = useState("");
  const [chatSettingsNotice, setChatSettingsNotice] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const value = (await request("/ai-configuration")) as Configuration;
      setConfiguration(value);
      setBaseUrl(value.base_url);
      setModel(value.model);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法读取配置。");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    const controller = new AbortController();
    void request("/library-chat-settings", { signal: controller.signal })
      .then((value: { max_related_books: number }) => { if (!controller.signal.aborted) setMaxRelatedBooks(value.max_related_books); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setChatSettingsError(failure instanceof Error ? failure.message : "无法读取文档问答设置。"); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const input = apiKeyInput.current;
    return () => { if (input) input.value = ""; };
  }, [loading]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (loading || saving || !configuration) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const apiKey = apiKeyInput.current?.value ?? "";
      const value = (await request("/ai-configuration", {
        method: "PUT",
        body: JSON.stringify({
          api_key: apiKey || undefined,
          base_url: baseUrl,
          model,
        }),
      })) as Configuration;
      setConfiguration(value);
      setBaseUrl(value.base_url);
      setModel(value.model);
      if (apiKeyInput.current) apiKeyInput.current.value = "";
      setNotice("AI 配置已保存到服务端数据库，密钥不会再次显示。");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }
  async function saveChatSettings(event: React.FormEvent) {
    event.preventDefault();
    if (chatSettingsSaving) return;
    setChatSettingsSaving(true);
    setChatSettingsError("");
    setChatSettingsNotice("");
    try {
      const value = (await request("/library-chat-settings", {
        method: "PUT", body: JSON.stringify({ max_related_books: maxRelatedBooks }),
      })) as { max_related_books: number };
      setMaxRelatedBooks(value.max_related_books);
      setChatSettingsNotice("文档问答的关联文件数量已保存。");
    } catch (failure) { setChatSettingsError(failure instanceof Error ? failure.message : "保存失败。"); }
    finally { setChatSettingsSaving(false); }
  }
  return (
    <section className="admin-panel admin-key-settings" aria-labelledby="ai-configuration-title">
      <div className="admin-panel-title">
        <h2 id="ai-configuration-title">AI 服务配置</h2>
        <p>设置模型服务地址和访问密钥。已有密钥不会回显。</p>
      </div>
      {loading ? <div className="admin-empty" role="status"><strong>正在读取密钥设置…</strong></div> : !configuration ? (
        <div className="admin-empty">
          <strong role="alert">{error || "无法读取密钥设置。"}</strong>
          {error !== "仅系统管理员可以配置 AI 密钥。" && <button type="button" onClick={() => void load()}>重试</button>}
        </div>
      ) : <form className="admin-settings-form" onSubmit={save}>
        <div>
          <label htmlFor="ai-api-key">API Key</label>
          <input
            id="ai-api-key"
            ref={apiKeyInput}
            type="password"
            autoComplete="new-password"
            placeholder={
              configuration.configured ? "留空以保留当前密钥" : "粘贴 API Key"
            }
            required={!configuration.configured}
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="ai-base-url">Base URL</label>
          <input
            id="ai-base-url"
            type="url"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://api.example.com/v1"
            required
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="ai-model">模型</label>
          <input
            id="ai-model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="例如：gpt-4.1-mini"
            required
            disabled={saving}
          />
        </div>
        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="admin-save-success" role="status">
            {notice}
          </p>
        )}
        <div className="admin-form-actions">
          <button className="admin-primary" disabled={saving}>
            {saving ? "处理中…" : "保存设置"}
          </button>
        </div>
      </form>}
      <div className="admin-panel-title"><h2>法规文档问答</h2><p>设置每次提问最多可通过 @ 添加的其他法规文件数；当前文档始终包含在内。</p></div>
      <form className="admin-settings-form" onSubmit={saveChatSettings}>
        <div><label htmlFor="library-max-related-books">最多关联文件</label><input id="library-max-related-books" type="number" min={1} max={20} value={maxRelatedBooks} disabled={chatSettingsSaving} onChange={event => setMaxRelatedBooks(Number(event.target.value))} /></div>
        {chatSettingsError && <p className="admin-error" role="alert">{chatSettingsError}</p>}
        {chatSettingsNotice && <p className="admin-save-success" role="status">{chatSettingsNotice}</p>}
        <div className="admin-form-actions"><button className="admin-primary" disabled={chatSettingsSaving}>{chatSettingsSaving ? "保存中…" : "保存问答设置"}</button></div>
      </form>
    </section>
  );
}
