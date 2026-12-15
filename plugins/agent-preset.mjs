import z from '@deepseek-ai/schemastery'
import { ADVISOR_SUBAGENT_PRESET, PRESET_DEFAULTS, PRESET_KEYS, setPresetState } from './preset-state.mjs'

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

			// 子代理缺省继承主代理的 preset，非 GPT、非 DeepSeek 时要主动改选当前默认预设
			const modelName = model.slice(model.lastIndexOf('/') + 1)
			let presetToSelect
			if (isSubagent && /deepseek/i.test(model)) presetToSelect = 'ptc'
			else if (/^gpt/i.test(model) || (isSubagent && /^gpt/i.test(modelName))) presetToSelect = 'standard'
			else if (isSubagent) presetToSelect = scope.agentPresets.defaultId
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
