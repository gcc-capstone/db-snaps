import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CreateMLCEngine, type MLCEngine } from '@mlc-ai/web-llm'

// Standalone test page for the in-browser LLM (WebLLM). Not wired into the rest of the app yet.
// The model runs on the user's GPU through WebGPU, so there is no server and no API key.
// The first load downloads the model (about 1 GB); the browser caches it after that.
// Raw chat: no system prompt or schema is added, only the conversation itself is sent.

// q4f16 needs the GPU's shader-f16 feature; q4f32 is the fallback for GPUs without it.
const MODEL_F16 = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC'
const MODEL_F32 = 'Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC'

type Message = { id: number; role: 'user' | 'assistant'; text: string }

type Status =
  | { kind: 'idle' }
  | { kind: 'loading'; text: string; progress: number }
  | { kind: 'ready' }
  | { kind: 'error'; text: string }

// Minimal WebGPU typing, so the page does not need the full @webgpu/types package.
type GpuNavigator = Navigator & {
  gpu?: {
    requestAdapter: (options?: { powerPreference?: 'high-performance' | 'low-power' }) => Promise<{
      features: Set<string>
      info?: { vendor: string; architecture: string; description: string }
    } | null>
  }
}

function SqlAi() {
  const engineRef = useRef<MLCEngine | null>(null)
  const nextId = useRef(1)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [modelId, setModelId] = useState('')
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [generating, setGenerating] = useState(false)
  const [gpuName, setGpuName] = useState('')
  // Speed of the last reply, from WebLLM's own counters.
  const [stats, setStats] = useState('')
  const logRef = useRef<HTMLDivElement>(null)
  // Follow new text down, unless the user has scrolled up to read something.
  const stickToBottom = useRef(true)

  useEffect(() => {
    const log = logRef.current
    if (log && stickToBottom.current) log.scrollTop = log.scrollHeight
  }, [messages])

  const handleLogScroll = () => {
    const log = logRef.current
    if (log) stickToBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  }

  const loadModel = async () => {
    const gpu = (navigator as GpuNavigator).gpu
    if (!gpu) {
      setStatus({ kind: 'error', text: 'This browser does not support WebGPU. Try a recent version of Chrome or Edge.' })
      return
    }
    setStatus({ kind: 'loading', text: 'Checking GPU…', progress: 0 })
    try {
      // Same preference WebLLM uses, so this checks the GPU the model will actually run on.
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
      if (!adapter) throw new Error('No compatible GPU was found.')
      const info = adapter.info
      setGpuName(info ? [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') : '')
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

  const send = async (event: FormEvent) => {
    event.preventDefault()
    const engine = engineRef.current
    const text = draft.trim()
    if (!engine || !text || generating) return

    const history = [...messages, { id: nextId.current++, role: 'user' as const, text }]
    const id = nextId.current++
    setMessages([...history, { id, role: 'assistant', text: '' }])
    setDraft('')
    stickToBottom.current = true
    setGenerating(true)
    try {
      const stream = await engine.chat.completions.create({
        messages: history.map((m) => ({ role: m.role, content: m.text })),
        stream: true,
      })
      let reply = ''
      for await (const chunk of stream) {
        reply += chunk.choices[0]?.delta.content ?? ''
        setMessages((current) => current.map((m) => (m.id === id ? { ...m, text: reply } : m)))
      }
      setStats(await engine.runtimeStatsText())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setMessages((current) => current.map((m) => (m.id === id ? { ...m, text: `Error: ${message}` } : m)))
    } finally {
      setGenerating(false)
    }
  }

  const clearChat = () => {
    setMessages([])
    engineRef.current?.resetChat()
  }

  return (
    <main className="page">
      <h1>AI Chat (test page)</h1>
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
      {status.kind === 'ready' && (
        <p className="message message-success">
          Model loaded: {modelId}{gpuName && ` on ${gpuName}`}
        </p>
      )}

      {messages.length > 0 && (
        <div className="chat-log" ref={logRef} onScroll={handleLogScroll} role="log" aria-live="polite" aria-label="Conversation">
          {messages.map((message) => (
            <div key={message.id} className={`chat-msg chat-msg-${message.role}`}>
              <p style={{ whiteSpace: 'pre-wrap' }}>{message.text || '…'}</p>
            </div>
          ))}
        </div>
      )}

      {stats && <p className="muted">{stats}</p>}

      <form className="chat-input" onSubmit={send}>
        <label htmlFor="ai-chat-input" className="visually-hidden">Message to the model</label>
        <input
          id="ai-chat-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={status.kind === 'ready' ? 'Say anything' : 'Load the model first'}
          disabled={status.kind !== 'ready'}
          autoComplete="off"
        />
        <button type="submit" className="btn btn-primary" disabled={status.kind !== 'ready' || !draft.trim() || generating}>
          {generating ? 'Writing…' : 'Send'}
        </button>
        {messages.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={clearChat} disabled={generating}>Clear</button>
        )}
      </form>
    </main>
  )
}

export default SqlAi
