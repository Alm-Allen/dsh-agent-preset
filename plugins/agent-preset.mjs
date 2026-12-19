/**
 * dsh-agent-preset 按模型注入行为提示词，仅对子代理自动选择预设
 */
import { ADVISOR_SUBAGENT_PRESET, BLOCKED_TOOLS, installModelBehavior } from './model-behavior.mjs'
import { installContextHygiene } from './context-hygiene.mjs'

/** Cordis 插件名；同时是 profile 里的条目 id。 */
export const name = 'agent-preset'

export function isGptAutoStandard(model, isSubagent) {
	if (!isSubagent || typeof model !== 'string') return false
	const modelName = model.slice(model.lastIndexOf('/') + 1)
	return /^gpt/i.test(model) || /^gpt/i.test(modelName)
}

export function getAutoPreset(model, isSubagent) {
	if (!isSubagent || typeof model !== 'string') return
	if (/deepseek/i.test(model)) return 'ptc'
	if (isGptAutoStandard(model, isSubagent)) return 'standard'
}

function restrictTools(ctx) {
	// 预设工具由代理继承，限制在原生声明和 PTC 绑定生成前生效
	const restrictions = new Map()
	function restrict(agent) {
		if (restrictions.has(agent)) return
		restrictions.set(agent, agent.ctx.tools.restrict({ deny: BLOCKED_TOOLS }))
	}
	ctx.effect(() => () => {
		for (const dispose of restrictions.values()) dispose()
		restrictions.clear()
	}, 'agent-preset: tool restrictions')
	ctx.on('agent/created', ({ agent }) => restrict(agent), { global: true })
	ctx.on('agent/disposed', ({ agent }) => {
		const dispose = restrictions.get(agent)
		restrictions.delete(agent)
		dispose?.()
	}, { global: true })
	for (const agent of ctx.agents.list()) restrict(agent)

	// 代理本地注册的同名工具不受继承限制
	ctx.tools.guard(exec => BLOCKED_TOOLS.includes(exec.name) ? 'Unknown tool.' : undefined)
}

export function apply(ctx) {
	ctx.inject(['agents', 'tools'], restrictTools)
	ctx.inject(['systemPrompt', 'agents', 'agentPresets'], scope => {
		installModelBehavior(scope)
		const refreshContextHygiene = installContextHygiene(scope)

		const switchingAgents = new WeakSet()
		scope.on('agent/inbox/inserted', async ({ agent, message }) => {
			refreshContextHygiene()
			// 侧边对话和回退会话也可能有 parentSession，只有 origin 能区分子代理
			const isSubagent = agent.session.header.origin === 'subagent'
			if (!isSubagent) return
			if (switchingAgents.has(agent)) return
			if (message.source.kind !== 'user' && !agent.inbox.nextTurn.length) return
			if (scope.agents.turnBoundaryOf(agent.session).lastTurn !== 0) return
			const model = agent.model.current()?.model
			if (!model) return

			const presetToSelect = getAutoPreset(model, isSubagent)
			if (!presetToSelect) return
			const preset = scope.agentPresets.composedPreset(agent.ctx)
			if (!preset || preset === presetToSelect) return
			if (agent.session.header.agentPreset === ADVISOR_SUBAGENT_PRESET || preset === ADVISOR_SUBAGENT_PRESET) return
			// fork 会重放祖先的 descriptor，只检查本会话的后端是否能独立选择预设
			const descriptor = agent.session.snapshotEvents().find(event =>
				event.type === 'subagent/descriptor' && agent.session.isOwnSeq(event.seq))
			const provider = descriptor && scope.get('subagents')?.getProvider(descriptor.data.provider)
			if (!provider?.capabilities.agentPreset || provider.inheritsParentContext) return

			// 入队通知先于首轮唤醒，必须同步进入维护阶段，等预设切换完成再启动首轮
			switchingAgents.add(agent)
			try {
				await agent.runMaintenance(() => scope.agentPresets.select(agent, presetToSelect))
			} catch (error) {
				scope.logger.warn(`会话 ${agent.id} 自动切换预设 ${presetToSelect} 失败：${error}`)
			} finally {
				switchingAgents.delete(agent)
				refreshContextHygiene()
			}
		})
	})
}
