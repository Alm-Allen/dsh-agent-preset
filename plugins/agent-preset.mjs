import z from '@deepseek-ai/schemastery'
import { PRESET_DEFAULTS, PRESET_KEYS, setPresetState } from './preset-state.mjs'

/** Cordis 插件名；同时是 profile 里的条目 id 与设置表单命名空间。 */
export const name = 'agent-preset'

/**
 * 插件管理页上的三个开关，只控制各自预设是否汉化。
 *
 * 开关关闭（默认）时不做翻译，仍生效英文行为优化提示词与英文版中文回复要求，其余原文透传；
 * 打开时写入中文译文。字段必须保持 volatile：Loader 才会在设置写入后原地更新运行中的引用并通知本插件，
 * 无需重载整个 bundle。
 */
export const Config = z.object({
	yayan: z.boolean().default(PRESET_DEFAULTS.yayan).volatile(),
	cangjie: z.boolean().default(PRESET_DEFAULTS.cangjie).volatile(),
	maliang: z.boolean().default(PRESET_DEFAULTS.maliang).volatile(),
})

/** 读取一个 volatile 字段；Cordis 直接挂载测试时也接受普通布尔值。 */
function readFlag(config, key) {
	const value = config?.[key]
	return (value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value) === true
}

/** 当前配置的纯值快照。 */
function snapshot(config) {
	return Object.fromEntries(PRESET_KEYS.map(key => [key, readFlag(config, key)]))
}

/** 主插件负责会话预设选择和汉化开关同步 */
export function apply(ctx, config) {
	ctx.inject(['agents', 'agentPresets'], scope => {
		const switchingAgents = new WeakSet()
		scope.on('agent/inbox/inserted', async ({ agent, message }) => {
			if (agent.session.header.parentSession || switchingAgents.has(agent)) return
			if (message.source.kind !== 'user' && !agent.inbox.nextTurn.length) return
			if (scope.agents.turnBoundaryOf(agent.session).lastTurn !== 0) return
			if (!/^gpt/i.test(agent.model.current()?.model)) return

			const preset = scope.agentPresets.composedPreset(agent.ctx)
			if (!preset || preset === 'standard') return

			// 入队通知先于首轮唤醒，必须同步进入维护阶段，等预设切换完成再启动首轮
			switchingAgents.add(agent)
			try {
				await agent.runMaintenance(() => scope.agentPresets.select(agent, 'standard'))
			} catch (error) {
				scope.logger.warn(`会话 ${agent.id} 自动切换标准模式失败：${error}`)
			} finally {
				switchingAgents.delete(agent)
			}
		})
	})

	let active = true

	const publish = () => {
		const flags = snapshot(config)
		setPresetState(flags)
		return flags
	}

	const sync = () => {
		if (!active) return
		publish()
	}

	ctx.on('loader/volatile-update', sync)
	// 启动收尾会重载一次 profile，运行时的发布值被冲回初始值，而这次重载不会重新 apply 本插件。
	// 所以监听条目停用并在防抖后重发一次。
	let resyncTimer
	const scheduleResync = () => {
		clearTimeout(resyncTimer)
		resyncTimer = setTimeout(() => {
			if (active) sync()
		}, 800)
	}
	ctx.on('loader/partial-dispose', scheduleResync)
	ctx.effect(() => () => clearTimeout(resyncTimer), 'agent-preset: cancel pending resync')
	ctx.effect(() => {
		sync()
		return () => {
			active = false
		}
	}, 'agent-preset: publish switches')
}

export { PRESET_DEFAULTS, PRESET_KEYS }
