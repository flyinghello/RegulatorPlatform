/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FEISHU_LIVE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
