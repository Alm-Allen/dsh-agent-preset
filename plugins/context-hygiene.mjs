/**
 * 与模型画像无关的运行时上下文卫生。
 *
 * 这些过滤与 Timeline 独立进度提醒原先附在旧提示词层的共用逻辑里，
 * 独立于旧的翻译开关；删掉旧层时不能把它们一起丢掉。
 */

import { isAdvisorAgent } from './model-behavior.mjs'

/** dsh-tool-registry-ptc 的环境重置提醒开头。 */
export const PTC_STATE_RESET_PREFIX = '<system-reminder>\nThis session has a fresh persistent PTC environment for `'

/** dsh-time-context 的时间快照开头。 */
export const TIME_CONTEXT_PREFIX = '<system-reminder>\nTime sampled while preparing turn '

export const TIMELINE_MAINTENANCE = 'timeline:maintenance'

function hasTextPrefix(message, kind, prefix) {
	return message?.role === 'user'
		&& message.source?.kind === kind
		&& Array.isArray(message.content)
		&& message.content.some(block => block?.type === 'text'
			&& typeof block.text === 'string'
			&& block.text.startsWith(prefix))
}

/** PTC 工具注册表在 agent/pre-step 追加的重复环境重置提醒。 */
export function isPtcStateResetNotice(message) {
	return hasTextPrefix(message, 'ptc-mode', PTC_STATE_RESET_PREFIX)
}

/** time-context 每个可注入步骤追加的时间快照。 */
export function isTimeContextSnapshot(message) {
	return hasTextPrefix(message, 'time-context', TIME_CONTEXT_PREFIX)
}

// 沿用 DSH 的 user notice 格式：提醒正文里的闭合标签要转义，避免提前结束 system-reminder。
export function timelineNotice(text) {
	const body = text.replace(/<\/system-reminder\s*>/gi, tag => '<\\' + tag.slice(1))
	return Object.freeze({
		id: crypto.randomUUID(),
		role: 'user',
		source: Object.freeze({
			kind: 'timeline-maintenance',
			form: 'notice',
			summary: 'Timeline task progress checkpoint',
		}),
		content: Object.freeze([Object.freeze({ type: 'text', text: '<system-reminder>\n' + body + '\n</system-reminder>' })]),
	})
}

/** 已包装的 refreshContext 实例 → 包装状态。同一服务只包一次，按安装者引用计数。 */
const REFRESH_PATCHES = new WeakMap()

function installRefreshContextPatch(service, transform) {
	const original = service?.refreshContext
	if (typeof original !== 'function') return () => {}
	let patch = REFRESH_PATCHES.get(service)
	if (patch === undefined) {
		const layers = new Set()
		const patched = function (...args) {
			const refreshed = original.apply(this, args)
			if (refreshed === null || typeof refreshed !== 'object' || !Array.isArray(refreshed.contexts)) return refreshed
			if (isAdvisorAgent(args[1]?.agent)) return refreshed
			let changed = false
			const contexts = refreshed.contexts.map(entry => {
				let next = entry
				for (const layer of layers) next = layer(next, args[1])
				if (next !== entry) changed = true
				return next
			})
			return changed ? { ...refreshed, contexts } : refreshed
		}
		const owned = Object.hasOwn(service, 'refreshContext')
		const dispose = () => {
			if (service.refreshContext !== patched) return
			if (owned) service.refreshContext = original
			else delete service.refreshContext
			REFRESH_PATCHES.delete(service)
		}
		try {
			service.refreshContext = patched
		} catch {
			return () => {}
		}
		patch = { layers, dispose }
		REFRESH_PATCHES.set(service, patch)
	}
	patch.layers.add(transform)
	return () => {
		patch.layers.delete(transform)
		if (patch.layers.size === 0) patch.dispose()
	}
}

async function runAfterPreStep(context, next, timelineBySession) {
	const { agent, signal, turn } = context
	const result = await next()
	if (result?.kind === 'reject' || !Array.isArray(result?.messages)) return result
	let messages = result.messages
	const keptMessages = messages.filter(message => !isPtcStateResetNotice(message) && !isTimeContextSnapshot(message))
	if (keptMessages.length !== messages.length) messages = keptMessages
	// 顾问只豁免 Timeline 提醒，PTC 环境重置提醒和 time-context 快照同样要滤掉
	if (isAdvisorAgent(agent)) return messages === result.messages ? result : { ...result, messages }
	const timeline = timelineBySession.get(agent?.session)
	if (timeline && timeline.signal === signal && !signal?.aborted) {
		if (timeline.turn !== turn) timeline.noticeSeq = undefined
		timeline.turn = turn
		if (messages === result.messages) messages = [...messages]
		timeline.messages = messages
	}
	return messages === result.messages ? result : { ...result, messages }
}

/**
 * 在宿主插件作用域注册上下文卫生与 Timeline 独立进度提醒，并返回“重新置顶”函数。
 * time-context 也与本模块一样用 prepend 注册，换预设后重载会把自身插到前面；
 * 每次收件时重新注册一次，保证本层始终是最外层，能在 next() 返回后过滤。
 */
export function installContextHygiene(ctx) {
	const tracedPrompt = ctx.systemPrompt
	const systemPrompt = tracedPrompt?.[Symbol.for('cordis.original')] ?? tracedPrompt
	const timelineBySession = new WeakMap()

	ctx.on('session/event', (session, event) => {
		const timeline = timelineBySession.get(session)
		if (!timeline) return
		if (event.type === 'user/message' && timeline.pendingId && event.data.id === timeline.pendingId) {
			timeline.noticeSeq = event.seq
			timeline.pendingId = undefined
		}
		if (event.surfaceOp?.op === 'replace' && event.sourceEventSeqs?.includes(timeline.noticeSeq)) {
			timeline.noticeSeq = undefined
		}
	})

	ctx.on('tools/result', (exec, result) => {
		if (exec.name !== 'timeline_tasks' || result.isError) return
		const timeline = timelineBySession.get(exec.agent?.session)
		if (timeline) timeline.noticeSeq = undefined
	})

	const refreshContribution = (entry, context) => {
		if (entry?.name !== TIMELINE_MAINTENANCE) return entry
		const timeline = timelineBySession.get(context?.session)
		if (!timeline || timeline.signal !== context?.signal || context?.signal?.aborted) return entry
		// 原生在 agent/request 里计步，最终刷新才知道本步是否需要提醒
		const messages = timeline.messages
		timeline.messages = undefined
		if (!entry.text) timeline.noticeSeq = undefined
		if (messages && entry.text && timeline.noticeSeq === undefined) {
			const notice = timelineNotice(entry.text)
			messages.push(notice)
			timeline.pendingId = notice.id
		}
		return entry.text ? { ...entry, text: '' } : entry
	}
	ctx.effect(() => installRefreshContextPatch(systemPrompt, refreshContribution), 'context-hygiene: timeline refreshContext patch')

	ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
		let assembled = await next()
		if (assembled === null || typeof assembled !== 'object') return assembled
		if (isAdvisorAgent(context?.agent)) return assembled
		// 预投影也要排除提醒，保留注册名供 refreshContext 重新求值；是否发独立消息等最终刷新再定。
		const { session, signal, toolStep } = context ?? {}
		if (session && signal && toolStep && REFRESH_PATCHES.has(systemPrompt)) {
			const reminder = assembled.contexts?.find(entry => entry.name === TIMELINE_MAINTENANCE)
			if (reminder) {
				const timeline = timelineBySession.get(session) ?? {}
				timeline.signal = signal
				timeline.messages = undefined
				timelineBySession.set(session, timeline)
				if (reminder.text) {
					const contexts = assembled.contexts.map(entry => entry === reminder ? { ...entry, text: '' } : entry)
					assembled = { ...assembled, contexts }
				}
			} else {
				timelineBySession.delete(session)
			}
		}
		return assembled
	})

	let dispose
	const install = () => ctx.on('agent/pre-step', async (event, next) => runAfterPreStep(event, next, timelineBySession), { prepend: true })
	dispose = install()
	return () => {
		dispose()
		dispose = install()
	}
}
