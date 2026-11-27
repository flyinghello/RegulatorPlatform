import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import '@fontsource/open-sans/latin-400.css'
import '@fontsource/open-sans/latin-600.css'
import '@fontsource/open-sans/latin-700.css'
import '@fontsource/open-sans/latin-800.css'
import './styles/typography-tokens.css'
import './index.css'
import './components/content-workspace.css'
import './theme-d.css'
import './azure-mono.css'
import './components/live-coverflow.css'
import './components/ui/date-ui.css'
import './components/ui/select-ui.css'
import './components/ui/tabs.css'
import './components/ui/control-shape.css'

const RegulationEvidenceReader = lazy(() => import('./components/library/RegulationEvidenceReader'))
const query = new URLSearchParams(window.location.search)
const evidenceBook = query.get('evidence')
const evidenceChunk = Number(query.get('chunk'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {evidenceBook && Number.isSafeInteger(evidenceChunk) && evidenceChunk > 0
      ? <Suspense fallback={<p role="status">正在打开法规原文…</p>}>
        <RegulationEvidenceReader bookId={evidenceBook} ordinal={evidenceChunk} />
      </Suspense>
      : <App />}
  </StrictMode>,
)
