import { useRef, useState, type FormEvent } from 'react'
import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm'
import { sampleTables } from '../data/sampleTables'

// Standalone test page for the in-browser LLM (WebLLM). Not wired into the rest of the app yet.
// The model runs on the user's GPU through WebGPU, so there is no server and no API key.
// The first load downloads the model (about 1 GB); the browser caches it after that.

// q4f16 needs the GPU's shader-f16 feature; q4f32 is the fallback for GPUs without it.
const MODEL_F16 = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC'
const MODEL_F32 = 'Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC'

const SYSTEM_PROMPT = `You are an expert PostgreSQL assistant.
Write one SQL query that answers the user's request, using only the tables and columns in the schema.
Reply with only the SQL query, no explanation and no markdown.`

const defaultSchema = sampleTables
  .map((table) => `CREATE TABLE ${table.name} (\n${table.columns.map((c) => `  ${c.name} ${c.type}`).join(',\n')}\n);`)
  .join('\n\n')

type Answer = { id: number; question: string; sql: string }

type Status =
  | { kind: 'idle' }
  | { kind: 'loading'; text: string; progress: number }
  | { kind: 'ready' }
  | { kind: 'error'; text: string }

// Minimal WebGPU typing, so the page does not need the full @webgpu/types package.
type GpuNavigator = Navigator & {
  gpu?: { requestAdapter: () => Promise<{ features: Set<string> } | null> }
}

// Small models often wrap the query in a ```sql fence even when told not to.
function cleanSql(text: string) {
  return text.replace(/^\s*```(?:sql)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
}

function SqlAi() {
  const engineRef = useRef<MLCEngine | null>(null)
  const nextId = useRef(1)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [modelId, setModelId] = useState('')
  const [schema, setSchema] = useState(defaultSchema)
  const [question, setQuestion] = useState('')
  const [answers, setAnswers] = useState<Answer[]>([])
  const [generating, setGenerating] = useState(false)

  const loadModel = async () => {
    const gpu = (navigator as GpuNavigator).gpu
    if (!gpu) {
      setStatus({ kind: 'error', text: 'This browser does not support WebGPU. Try a recent version of Chrome or Edge.' })
      return
    }
    setStatus({ kind: 'loading', text: 'Checking GPU…', progress: 0 })
    try {
      const adapter = await gpu.requestAdapter()
      if (!adapter) throw new Error('No compatible GPU was found.')
      const model = adapter.features.has('shader-f16') ? MODEL_F16 : MODEL_F32
      setModelId(model)
      engineRef.current = await CreateMLCEngine(model, {
        initProgressCallback: (report) => setStatus({ kind: 'loading', text: report.text, progress: report.progress }),
      })
      setStatus({ kind: 'ready' })
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const ask = async (event: FormEvent) => {
    event.preventDefault()
    const engine = engineRef.current
    const text = question.trim()
    if (!engine || !text || generating) return

    const id = nextId.current++
    setAnswers((current) => [...current, { id, question: text, sql: '' }])
    setQuestion('')
    setGenerating(true)
    try {
      // Each question is sent on its own with the schema; small models do better without earlier turns.
      const stream = await engine.chat.completions.create({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Schema:\n${schema}\n\nRequest: ${text}` },
        ],
        temperature: 0.1,
        stream: true,
      })
      let reply = ''
      for await (const chunk of stream) {
        reply += chunk.choices[0]?.delta.content ?? ''
        const sql = cleanSql(reply)
        setAnswers((current) => current.map((a) => (a.id === id ? { ...a, sql } : a)))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setAnswers((current) => current.map((a) => (a.id === id ? { ...a, sql: `-- Error: ${message}` } : a)))
    } finally {
      setGenerating(false)
    }
  }

  return (
    <main className="page">
      <h1>SQL AI (test page)</h1>
      <p className="muted">
        Runs a small open model (Qwen2.5 Coder 1.5B) in your browser with WebLLM. The first load downloads about 1 GB,
        then it is cached.
      </p>

      {status.kind === 'idle' && (
        <button type="button" className="btn btn-primary" onClick={loadModel}>Load model</button>
      )}
      {status.kind === 'loading' && (
        <div role="status">
          <progress value={status.progress} max={1} style={{ width: '100%' }} />
          <p className="muted">{status.text}</p>
        </div>
      )}
      {status.kind === 'error' && (
        <>
          <p className="message message-error">{status.text}</p>
          <button type="button" className="btn btn-secondary" onClick={loadModel}>Try again</button>
        </>
      )}
      {status.kind === 'ready' && <p className="message message-success">Model loaded: {modelId}</p>}

      <details className="schema">
        <summary>Schema sent with each question</summary>
        <label htmlFor="schema" className="visually-hidden">Schema</label>
        <textarea
          id="schema"
          className="sql-editor"
          rows={14}
          value={schema}
          onChange={(e) => setSchema(e.target.value)}
          spellCheck={false}
        />
      </details>

      {answers.length > 0 && (
        <div className="chat-log" role="log" aria-live="polite" aria-label="Answers">
          {answers.map((answer) => (
            <div key={answer.id}>
              <div className="chat-msg chat-msg-user"><p>{answer.question}</p></div>
              <div className="chat-msg chat-msg-assistant">
                <pre className="sql-block">{answer.sql || '…'}</pre>
              </div>
            </div>
          ))}
        </div>
      )}

      <form className="chat-input" onSubmit={ask}>
        <label htmlFor="sql-ai-input" className="visually-hidden">Describe the query you want</label>
        <input
          id="sql-ai-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={status.kind === 'ready' ? 'e.g. Average GPA by major for active students' : 'Load the model first'}
          disabled={status.kind !== 'ready'}
          autoComplete="off"
        />
        <button type="submit" className="btn btn-primary" disabled={status.kind !== 'ready' || !question.trim() || generating}>
          {generating ? 'Writing…' : 'Ask'}
        </button>
      </form>
    </main>
  )
}

export default SqlAi
