import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

export const name = 'dsh-action-guard'
export const inject = ['tools']

const actions = ['read', 'warn', 'ask', 'block']
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const secret = /\b(?:token|api[_-]?key|security[_ ]code|password)"?\s*[:=]\s*"?[^\s"',}]+/i

function compile(config) {
  const { mode = 'enforce', revision, ttlMs = 60000 } = config
  if (!['observe', 'enforce'].includes(mode) || !/^[\w.-]{1,64}$/.test(revision ?? '') ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 300000) {
    throw new Error('Invalid guard configuration')
  }
  const rules = new Map()
  for (const action of actions) {
    const tools = config[action] ?? []
    if (!Array.isArray(tools)) throw new Error('Expected a list of tools')
    for (const tool of tools) {
      if (typeof tool !== 'string' || !/^[\w.-]{1,100}$/.test(tool) || rules.has(tool)) {
        throw new Error('Invalid or duplicate tool rule')
      }
      rules.set(tool, action)
    }
  }
  return { mode, revision, ttlMs, rules }
}

// Bind the decision to the exact frozen DSH invocation. A reordered object
// may require new approval, which is safe for a write.
function evidence(ctx, exec, policy) {
  const provider = ctx.get('actionGuardEvidence')
  const proof = provider?.check(exec)
  if (!exec.agent || !proof || proof.allowed !== true ||
      !['principal', 'resource', 'version', 'operationId'].every(k => typeof proof[k] === 'string' && proof[k])) {
    return
  }
  return {
    provider,
    fingerprint: digest([policy.revision, exec.agent.id, exec.name, exec.arguments,
      proof.principal, proof.resource, proof.version, proof.operationId])
  }
}

function evaluate(ctx, exec, policy) {
  const rule = policy.rules.get(exec.name)
  if (!rule || rule === 'block') return { action: 'block', reason: rule ? 'forbidden' : 'unlisted' }
  if (rule === 'read') return { action: 'allow', reason: 'read' }
  if (rule === 'warn') return { action: 'warn', reason: 'sensitive_read' }
  if (secret.test(JSON.stringify(exec.arguments))) return { action: 'block', reason: 'sensitive_argument' }
  const proof = evidence(ctx, exec, policy)
  if (!proof) return { action: 'block', reason: 'missing_or_denied_evidence' }
  return { action: 'ask', reason: 'write', proof }
}

export function apply(ctx, config) {
  const policy = compile(config)
  const calls = new Map()
  const audit = (state, stage, extra = {}) => {
    const event = { id: state.id, revision: policy.revision, mode: policy.mode, tool: state.tool,
      action: state.action, reason: state.reason, stage, ...extra }
    const sink = ctx.get('actionGuardAudit')
    if (sink) sink.record(event)
    else console.info(JSON.stringify(event))
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    const state = {
      id: randomUUID(), tool: policy.rules.has(exec.name) ? exec.name : 'unlisted',
      agent: exec.agent, definition: exec.definition, started: performance.now()
    }
    calls.set(exec.token, state)
    try {
      Object.assign(state, evaluate(ctx, exec, policy))
    } catch {
      state.action = 'block'
      state.reason = 'evidence_error'
    }
    audit(state, 'decision')
    if (policy.mode === 'observe') return next()
    if (state.action === 'block') return { kind: 'deny', reason: state.reason }
    const downstream = await next()
    if (state.action !== 'ask' || downstream.kind === 'deny' || downstream.kind === 'cancel') {
      return downstream
    }
    state.asked = true
    const summary = JSON.stringify(exec.arguments)
    if (summary.length > 1200) return { kind: 'deny', reason: 'approval_summary_too_long' }
    const reason = 'Confirm ' + exec.name + ' [' + state.proof.fingerprint.slice(0, 12) + ']'
    const display = reason + ' ' + summary + (downstream.reason ? ' | ' + downstream.reason : '')
    return { kind: 'ask', reason, displayReason: { en: display, zh: display } }
  })

  ctx.tools.guard(exec => {
    if (policy.mode === 'observe') return
    const state = calls.get(exec.token)
    if (!state || state.agent !== exec.agent || state.definition !== exec.definition ||
        state.tool !== exec.name || state.action === 'block') return 'missing_or_invalid_decision'
    if (state.action !== 'ask') return
    let reason
    if (!state.asked || state.consumed) reason = 'missing_or_reused_approval'
    else if (performance.now() - state.started >= policy.ttlMs) reason = 'expired'
    else {
      try {
        const current = evidence(ctx, exec, policy)
        if (!current || current.provider !== state.proof.provider ||
            current.fingerprint !== state.proof.fingerprint) reason = 'evidence_changed'
      } catch {
        reason = 'evidence_error'
      }
    }
    state.consumed = true
    if (reason) {
      audit(state, 'guard', { denial: reason })
      return reason
    }
  })

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const state = calls.get(exec.token)
    if (!state || !secret.test(JSON.stringify([result.value, result.content]))) return next()
    audit(state, 'sensitive_result')
    if (policy.mode === 'observe') return next()
    return { kind: 'block', feedback: [{ type: 'text', text: 'Sensitive result withheld' }] }
  })

  ctx.on('tools/result', (exec, result) => {
    const state = calls.get(exec.token)
    if (!state) return
    calls.delete(exec.token)
    audit(state, 'result', { error: result.isError })
  })
  ctx.on('agent/disposed', ({ agent }) => {
    for (const [token, state] of calls) if (state.agent === agent) calls.delete(token)
  })
  ctx.effect(() => () => calls.clear())
}
