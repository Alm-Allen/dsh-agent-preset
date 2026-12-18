/**
 * dsh-agent-preset：按模型画像注入行为优化提示词，并按模型处理主代理和子代理的预设选择。
 */
import { ADVISOR_SUBAGENT_PRESET, BLOCKED_FILE_TOOLS, installModelBehavior } from './model-behavior.mjs'
import { installContextHygiene } from './context-hygiene.mjs'

/** Cordis 插件名；同时是 profile 里的条目 id。 */
export const name = 'agent-preset'

/** GPT 模型匹配：主代理只认开头，子代理也认最后一段。 */
export function isGptAutoStandard(model, isSubagent) {
	if (typeof model !== 'string') return false
	const modelName = model.slice(model.lastIndexOf('/') + 1)
	return /^gpt/i.test(model) || (isSubagent && /^gpt/i.test(modelName))
}

/** 子代理按模型选择预设：DeepSeek → PTC，GPT → standard，其他模型继承父代理。 */
export function getAutoPreset(model, isSubagent) {
	if (typeof model !== 'string') return
	if (isSubagent && /deepseek/i.test(model)) return 'ptc'
	if (isGptAutoStandard(model, isSubagent)) return 'standard'
}

function restrictFileTools(ctx) {
	// 预设工具由代理继承，限制在原生声明和 PTC 绑定生成前生效
	const restrictions = new Map()
	function restrict(agent) {
		if (restrictions.has(agent)) return
		restrictions.set(agent, agent.ctx.tools.restrict({ deny: BLOCKED_FILE_TOOLS }))
	}
	ctx.effect(() => () => {
		for (const dispose of restrictions.values()) dispose()
		restrictions.clear()
	}, 'agent-preset: file tool restrictions')
	ctx.on('agent/created', ({ agent }) => restrict(agent), { global: true })
	ctx.on('agent/disposed', ({ agent }) => {
		const dispose = restrictions.get(agent)
		restrictions.delete(agent)
		dispose?.()
	}, { global: true })
	for (const agent of ctx.agents.list()) restrict(agent)

	// 代理本地注册的同名工具不受继承限制
	ctx.tools.guard(exec => BLOCKED_FILE_TOOLS.includes(exec.name) ? 'Unknown tool.' : undefined)
}

export function apply(ctx) {
	ctx.inject(['agents', 'tools'], restrictFileTools)
	ctx.inject(['systemPrompt', 'agents', 'agentPresets'], scope => {
		installModelBehavior(scope)
		const refreshContextHygiene = installContextHygiene(scope)

		const switchingAgents = new WeakSet()
		scope.on('agent/inbox/inserted', async ({ agent, message }) => {
			refreshContextHygiene()
			if (switchingAgents.has(agent)) return
			if (message.source.kind !== 'user' && !agent.inbox.nextTurn.length) return
			if (scope.agents.turnBoundaryOf(agent.session).lastTurn !== 0) return
			const model = agent.model.current()?.model
			if (!model) return

			// origin 才是子代理的分类依据；带 parentSession 的侧边对话和 rewind 不参与任何模式选择
			const origin = agent.session.header.origin
			if (origin !== undefined && origin !== 'subagent') return
			const isSubagent = origin === 'subagent'
			if (isSubagent) {
				if (agent.session.header.agentPreset === ADVISOR_SUBAGENT_PRESET || scope.agentPresets.composedPreset(agent.ctx) === ADVISOR_SUBAGENT_PRESET) return
				// fork 的种子会重放祖先 descriptor，只看本会话追加的那一条；再按真实 provider 的能力排除不能独立选预设的后端
				const descriptor = agent.session.snapshotEvents().find(event =>
					event.type === 'subagent/descriptor' && agent.session.isOwnSeq(event.seq))
				const provider = descriptor && scope.get('subagents')?.getProvider(descriptor.data.provider)
				if (!provider?.capabilities.agentPreset || provider.inheritsParentContext) return
			}

			const presetToSelect = getAutoPreset(model, isSubagent)
			if (!presetToSelect) return
			const preset = scope.agentPresets.composedPreset(agent.ctx)
			if (!preset || preset === presetToSelect) return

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
