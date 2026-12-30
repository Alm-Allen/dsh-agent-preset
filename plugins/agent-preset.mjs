/**
 * dsh-agent-preset 按模型画像注入行为提示词，不选择或切换 Agent 预设
 */
import { BLOCKED_TOOLS, installModelBehavior } from './model-behavior.mjs'
import { installContextHygiene } from './context-hygiene.mjs'

/** Cordis 插件名；同时是 profile 里的条目 id。 */
export const name = 'agent-preset'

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
	ctx.inject(['systemPrompt'], scope => {
		installModelBehavior(scope)
		const refreshContextHygiene = installContextHygiene(scope)
		scope.on('agent/inbox/inserted', refreshContextHygiene)
	})
}
