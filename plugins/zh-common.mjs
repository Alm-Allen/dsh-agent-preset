import { nativeText, ptcText } from './native-text.mjs'
import { isPresetEnabled } from './preset-state.mjs'

// 雅言、仓颉、马良三份汉化层共用的机制，各自的翻译表留在自己文件里。
// 机制与取舍见 文档/机制/翻译层.md 与 文档/机制/身份段.md。

/** 身份段的英文原文，也是各表 PROSE 的第一项 */
const IDENTITY_EN = 'You are an AI agent powered by DeepSeek Harness.'

/** 身份段的 section 名：dsh-system-prompt 里的常量，比那句英文稳定 */
const IDENTITY_SECTION = 'harness:identity'

/** 纪律已就位的标记：section 文本里出现它就不再注入 */
const DISCIPLINE_MARK = '执行政策'

/** 原生 persona 的段名。启用汉化时清空它，让身份段独占身份 */
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

/** Timeline 展示引导：只在原生主代理规划段存在时注入，避免 Timeline 关闭时留下指向不存在工具的话 */
const TIMELINE_USAGE_SECTION = 'timeline:usage-zh'
const TIMELINE_USAGE_ORDER = 200
const TIMELINE_MANAGER_MARKS = ['## Task planning with Timeline', '## 用 Timeline 规划任务']
const TIMELINE_USAGE_ZH = `## 用 Timeline 展示工作状态

用 Timeline 向用户展示你当前的工作状态，包括你现在的发现，进展也记得写给用户看。不要在任务全部完成时才记得更新，否则用户看到的就是一个任务突然100%的进度了，中间的过程用户看不到`

// 历史防线，不要移除：早期版本把工作目录写进身份段，整份系统提示词的前缀缓存因此从头失效。
// 这行兜底把 {{cwd}} 整行删掉，既防路径回流，也避开未注册变量炸掉整份组装（见 文档/机制/身份段.md）
const CWD_PLACEHOLDER = '{{cwd}}'
const CWD_LINE = /^[^\S\n]*你的工作目录是 \{\{cwd\}\}。[^\S\n]*$/gm

/** 单行 JSDoc 注释：tools:sdk 的生成格式固定 */
const DOC_RE = /\/\*\* ([\s\S]*?) \*\//g

/** 已包装的 assemble 实例 → 包装状态。同一服务只包一次，三层按需增删 */
const ASSEMBLE_PATCHES = new WeakMap()

/** 逐层叠加工具翻译；全部层都返回原对象时保持原数组引用 */
function translateToolList(tools, layers) {
	let changed = false
	let next = tools
	for (const layer of layers) {
		next = next.map(tool => {
			const translated = layer(tool)
			if (translated !== tool) changed = true
			return translated
		})
	}
	return changed ? next : tools
}

/**
 * 让工具翻译穿过装配层。
 *
 * 装配层（SystemPrompt.assemble）在瀑布之后用 tool provider 的原始 schema 覆盖
 * tools 字段，因此在返回时翻译工具描述。
 * 详见 文档/机制/翻译层.md 的「为什么要包一层 assemble」。
 */
function installAssemblePatch(service, translate) {
	const original = service?.assemble
	if (typeof original !== 'function') return () => {}
	let patch = ASSEMBLE_PATCHES.get(service)
	if (patch === undefined) {
		const layers = new Set()
		const patched = async function (...args) {
			const assembly = await original.apply(this, args)
			if (assembly === null || typeof assembly !== 'object' || !Array.isArray(assembly.tools)) return assembly
			const tools = translateToolList(assembly.tools, layers)
			return tools === assembly.tools ? assembly : { ...assembly, tools }
		}
		// 原方法常在原型上：还原时删掉自有属性，而不是留一个同值副本
		const owned = Object.hasOwn(service, 'assemble')
		const dispose = () => {
			if (service.assemble !== patched) return
			if (owned) service.assemble = original
			else delete service.assemble
			ASSEMBLE_PATCHES.delete(service)
		}
		try {
			service.assemble = patched
		} catch {
			// 服务实例冻结时无能为力：退回只有 sections 生效
			return () => {}
		}
		patch = { layers, dispose }
		ASSEMBLE_PATCHES.set(service, patch)
	}
	patch.layers.add(translate)
	return () => {
		patch.layers.delete(translate)
		if (patch.layers.size === 0) patch.dispose()
	}
}

/** 已包装的 refreshContext 实例 → 包装状态。同一服务只包一次，三层按需增删 */
const REFRESH_PATCHES = new WeakMap()

/**
 * 让 context 翻译穿过每步的 refreshContext。
 *
 * contexts（身份段、团队身份、工作目录快照）在组装之后还会按注册表原文重建一次，
 * 瀑布里翻好的文本下一步就被覆盖。refreshContext 是同步方法，包一层对两版都成立。
 * 详见 文档/机制/翻译层.md 的「为什么还要包一层 refreshContext」。
 */
function installRefreshContextPatch(service, translate) {
	const original = service?.refreshContext
	if (typeof original !== 'function') return () => {}
	let patch = REFRESH_PATCHES.get(service)
	if (patch === undefined) {
		const layers = new Set()
		const patched = function (...args) {
			const refreshed = original.apply(this, args)
			if (refreshed === null || typeof refreshed !== 'object' || !Array.isArray(refreshed.contexts)) return refreshed
			let changed = false
			const contexts = refreshed.contexts.map(entry => {
				let next = entry
				for (const layer of layers) next = layer(next)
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
			// 服务实例冻结时无能为力：contexts 只剩组装那一步生效
			return () => {}
		}
		patch = { layers, dispose }
		REFRESH_PATCHES.set(service, patch)
	}
	patch.layers.add(translate)
	return () => {
		patch.layers.delete(translate)
		if (patch.layers.size === 0) patch.dispose()
	}
}

/** 翻译工作区指令预算的明细片段（truncated <路径> from A to B bytes 或 omitted <路径>） */
export function translateBudgetDetail(detail) {
	if (typeof detail !== 'string' || detail.length === 0) return detail
	return detail
		.replace(/truncated (.+?) from (\d+) to (\d+) bytes/g, '截断 $1：从 $2 字节到 $3 字节')
		.replace(/omitted ([^\n;]+)/g, '省略 $1')
}

/**
 * 造一个汉化层，返回注册两条监听的 apply。
 * prose 是精确段落表，patterns 是正则表，docs 是 tools:sdk 的 JSDoc 表（只有仓颉有），
 * planMode 是 plan mode 段的英中对照，batch 是只属于 PTC 的批量引导段。
 */
export function createZhLayer({ presetKey, prose, patterns, docs, planMode, batch }) {
	prose = new Map([...(presetKey === 'cangjie' ? ptcText : []), ...nativeText, ...prose])
	const identityZh = prose.get(IDENTITY_EN) ?? ''

	// 正文必须是常量：写进工作目录这类每轮都变的事实会让整份系统提示词的前缀缓存失效
	const identityText = () => {
		if (!identityZh.includes(CWD_PLACEHOLDER)) return identityZh
		return identityZh.replace(CWD_LINE, '').replace(/\n{3,}/g, '\n\n')
	}

	/** 把注释里的转义闭合符还原成真正的注释闭合符，用于查表 */
	const unescapeDoc = (body) => body.includes('*\\/') ? body.replaceAll('*\\/', '*/') : body

	/** 把中文里可能出现的注释闭合符重新转义，避免提前终止 JSDoc */
	const escapeDoc = (body) => body.replaceAll('*/', '*\\/')

	// 渲染侧把工具描述折叠成单行（docLines 的 \s+ → 空格），表里带换行的键必须
	// 也能命中折叠后的文本；两侧都归一化空白再查。
	const collapseDoc = (text) => text.replace(/\s+/g, ' ').trim()
	const docIndex = docs === undefined
		? undefined
		: new Map([...prose, ...docs].map(([key, value]) => [collapseDoc(key), value]))

	// 同一段文本里同一句话可能出现多次（schedule_create 与 schedule_edit 共用 TITLE_HELP，
	// 两段参数说明在一份 tools:sdk 里各出现一次）。非全局替换只翻第一处，后面几处透出英文原文。
	// PATTERNS 里少数条目直接写句子而不是正则，转义后再取全局，替换语义保持一致。
	const globalPatterns = [
		[/Maximum entries to return, from 1 to (\d+)\. Defaults to (\d+)\./g, '最多返回的条目数，范围为 1 到 $1，默认为 $2。'],
		[/1–(\d+) search queries; their results are merged\./g, '提供 1–$1 个搜索词，合并返回搜索结果。'],
		[/The (read|write|edit|apply_patch|glob|grep|bash|pwsh|web_fetch|web_search|workflow) tool is no longer available\. Its (?:guidance no longer applies|instructions no longer apply)\./g, '$1 工具已不可用，相关指引不再生效。'],
		[/Start independent delegations with (`[^`]+`(?: or `[^`]+`)*) together in one assistant message and continue useful work while they run\. The concurrency limit of all the subagents is (\d+)\. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn\. Collect the subagent results required to complete the task before giving the user a final answer\./g,
			(_, names, limit) => `在同一条助手消息中用 ${names.replaceAll(' or ', ' 或 ')} 一起发出相互独立的委派。所有子智能体合计最多并发 ${limit} 个。只剩等待结果时结束本回合，不要休眠或轮询；下一个结果会开启新回合。答复用户前，收齐完成任务所需的子智能体结果。`],
		[/Delegation depth for `([^`]+)`: current (\d+), maximum (\d+), remaining levels 0\. Do not call `([^`]+)` at this depth; carry out the work directly\./g,
			'工具 `$1` 的当前委派深度为 $2，上限为 $3，剩余 0 层。此深度下不要调用 `$4`，请直接完成工作。'],
		...patterns,
	].map(([pattern, replacement]) => {
		if (typeof pattern === 'string') return [new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), replacement]
		return pattern.global ? [pattern, replacement] : [new RegExp(pattern.source, pattern.flags + 'g'), replacement]
	})

	const goalPatterns = globalPatterns.filter(([pattern]) => pattern.source.startsWith('<goal_'))

	// 顺序固定：精确段落、正则、JSDoc、子串。未知文本原样返回
	const translateText = (text) => {
		if (typeof text !== 'string' || text.length === 0) return text
		const exact = prose.get(text)
		if (exact !== undefined) return exact
		let translated = text
		for (const [pattern, replacement] of globalPatterns) translated = translated.replace(pattern, replacement)
		if (docs !== undefined && translated.includes('/** ')) {
			translated = translated.replace(DOC_RE, (whole, body) => {
				const raw = unescapeDoc(body)
				const zh = docIndex.get(collapseDoc(raw))
				return zh === undefined ? whole : `/** ${escapeDoc(zh)} */`
			})
		}
		for (const [en, zh] of prose) {
			if (translated.includes(en)) translated = translated.split(en).join(zh)
		}
		return translated
	}

	// 只认白名单里的注入：运行时上下文快照不能翻，见 文档/机制/运行时上下文.md。
	// Timeline 的优先级通知是另一种 user 注入，按它的固定开头放行。
	const INJECTED_PREFIXES = ['<system-reminder>', 'Timeline priority update:']
	const isInjectedBlock = (text) => INJECTED_PREFIXES.some(prefix => text.startsWith(prefix))

	const translateMessage = (message) => {
		if (message === null || typeof message !== 'object' || message.role !== 'user') return message
		const kind = message.source?.kind
		if (kind === 'user' || kind === 'runtime-context') return message
		const content = message.content
		if (!Array.isArray(content)) return message
		let changed = false
		const next = content.map(block => {
			if (block === null || typeof block !== 'object' || block.type !== 'text') return block
			if (typeof block.text !== 'string') return block
			// 只翻译目标模板，避免对目标正文和阻塞原因做二次替换。
			const goal = kind === 'goal' || kind === 'tool-goal'
			if (!goal && !isInjectedBlock(block.text)) return block
			let zh = block.text
			if (goal) {
				for (const [pattern, replacement] of goalPatterns) zh = zh.replace(pattern, replacement)
			} else {
				zh = translateText(block.text)
			}
			if (zh === block.text) return block
			changed = true
			return { ...block, text: zh }
		})
		return changed ? { ...message, content: next } : message
	}

	const translateContribution = (entry) => {
		if (entry === null || typeof entry !== 'object') return entry
		const zh = planMode !== undefined && entry.text === `The following instructions apply only while plan mode is active.\n\n${planMode.en}`
			? `以下指令仅在计划模式生效期间适用。\n\n${planMode.zh}`
			: translateText(entry.text)
		const replacement = translateText(entry.replacement)
		if (zh === entry.text && replacement === entry.replacement) return entry
		return { ...entry, text: zh, ...(replacement === undefined ? {} : { replacement }) }
	}

	// 只翻顶层不够：workflow 的 meta.phases[].title 这类嵌套参数同样发给模型。深度上限只防异常结构
	const translateSchema = (schema, depth = 8) => {
		if (schema === null || typeof schema !== 'object' || depth <= 0) return schema
		let changed = false
		const next = { ...schema }
		const description = translateText(schema.description)
		if (description !== schema.description) {
			next.description = description
			changed = true
		}
		if (schema.properties !== null && typeof schema.properties === 'object') {
			let propertiesChanged = false
			const nextProperties = { ...schema.properties }
			for (const [name, property] of Object.entries(schema.properties)) {
				const translated = translateSchema(property, depth - 1)
				if (translated === property) continue
				nextProperties[name] = translated
				propertiesChanged = true
			}
			if (propertiesChanged) {
				next.properties = nextProperties
				changed = true
			}
		}
		if (schema.items !== null && typeof schema.items === 'object') {
			const items = translateSchema(schema.items, depth - 1)
			if (items !== schema.items) {
				next.items = items
				changed = true
			}
		}
		for (const key of ['oneOf', 'anyOf', 'allOf']) {
			const variants = schema[key]
			if (!Array.isArray(variants)) continue
			let variantsChanged = false
			const nextVariants = variants.map(variant => {
				const translated = translateSchema(variant, depth - 1)
				if (translated !== variant) variantsChanged = true
				return translated
			})
			if (variantsChanged) {
				next[key] = nextVariants
				changed = true
			}
		}
		return changed ? next : schema
	}

	const translateTool = (tool) => {
		if (tool === null || typeof tool !== 'object') return tool
		let changed = false
		const next = { ...tool }
		const description = translateText(tool.description)
		if (description !== tool.description) {
			next.description = description
			changed = true
		}
		const parameters = translateSchema(tool.parameters)
		if (parameters !== tool.parameters) {
			next.parameters = parameters
			changed = true
		}
		return changed ? next : tool
	}

	// 按 section 名写入而不是按句子匹配：句子会随 dsh 升级改写，纪律会静默消失（见 文档/机制/身份段.md）
	const pinDiscipline = (sections, identity) => {
		if (identity === '') return sections
		let pinned = false
		const next = sections.map(section => {
			if (pinned || section === null || typeof section !== 'object') return section
			if (section.name !== IDENTITY_SECTION || typeof section.text !== 'string') return section
			pinned = true
			if (section.text === identity && section.interpolate === false) return section
			return { ...section, text: identity, interpolate: false }
		})
		if (pinned) return next
		if (next.some(section => typeof section?.text === 'string' && section.text.includes(DISCIPLINE_MARK))) return next
		return [{ name: IDENTITY_SECTION, order: -1000, text: identity, interpolate: false }, ...next]
	}

	const clearNativePersona = (sections) => {
		if (!Array.isArray(sections)) return sections
		let changed = false
		const next = sections.map(section => {
			if (section === null || typeof section !== 'object' || section.name !== PERSONA_PREFIX_SECTION) return section
			changed = true
			if (section.text === '') return section
			return { ...section, text: '' }
		})
		return changed ? next : sections
	}

	// 0.3.0 在瀑布后按 order 排序并持久化，批量引导始终排在最后。同名先剔除，重复应用不会堆出两段
	const appendBatchSection = (sections) => {
		if (!Array.isArray(sections) || batch === undefined) return sections
		const rest = sections.filter(section => section?.name !== batch.section)
		return [...rest, { name: batch.section, order: Number.MAX_SAFE_INTEGER, text: batch.text, interpolate: false }]
	}

	// 只在原生 Timeline 的主代理规划段出现时补一段展示引导；worker 继续用原生 Shared task planning。
	const appendTimelineSection = (sections, source) => {
		if (!Array.isArray(sections) || !Array.isArray(source)) return sections
		const manager = source.some(section =>
			section?.name === 'timeline:planning' &&
			section.retire !== true &&
			typeof section.text === 'string' &&
			TIMELINE_MANAGER_MARKS.some(mark => section.text.includes(mark)))
		if (!manager) return sections
		const rest = sections.filter(section => section?.name !== TIMELINE_USAGE_SECTION)
		return [...rest, { name: TIMELINE_USAGE_SECTION, order: TIMELINE_USAGE_ORDER, text: TIMELINE_USAGE_ZH, interpolate: false }]
	}

	return function apply(ctx) {
		// 装配层会用 tool provider 的原始 schema 覆盖 tools，瀑布里的工具翻译必须在这里补一次。
		// 开关检查留在包装内部：关闭时原样返回，与原生逐字节一致
		const translateToolWhenEnabled = tool => isPresetEnabled(presetKey) ? translateTool(tool) : tool
		ctx.effect(() => installAssemblePatch(ctx.systemPrompt, translateToolWhenEnabled), `${presetKey}-zh: patch assemble tools`)

		// contexts 每步按注册表原文重建，翻译必须在这里再补一次；开关检查同样留在包装内部
		const translateContextWhenEnabled = entry => isPresetEnabled(presetKey) ? translateContribution(entry) : entry
		ctx.effect(() => installRefreshContextPatch(ctx.systemPrompt, translateContextWhenEnabled), `${presetKey}-zh: patch refresh contexts`)

		ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
			if (!isPresetEnabled(presetKey)) return next()
			const assembled = await next()
			if (assembled === null || typeof assembled !== 'object') return assembled
			const sections = Array.isArray(assembled.sections)
				? pinDiscipline(clearNativePersona(assembled.sections.map(translateContribution)), identityText())
				: assembled.sections
			return {
				...assembled,
				sections: appendBatchSection(appendTimelineSection(sections, assembled.sections)),
				contexts: Array.isArray(assembled.contexts) ? assembled.contexts.map(translateContribution) : assembled.contexts,
				tools: Array.isArray(assembled.tools) ? assembled.tools.map(translateTool) : assembled.tools,
			}
		})

		// 技能目录以 user 消息注入，不经过 assemble 瀑布，所以在这里补一层同样只做文本替换的处理
		ctx.on('agent/pre-step', async (_payload, next) => {
			if (!isPresetEnabled(presetKey)) return next()
			const decision = await next()
			if (decision === null || typeof decision !== 'object' || decision.kind === 'reject') return decision
			if (!Array.isArray(decision.messages)) return decision
			let changed = false
			const messages = decision.messages.map(message => {
				const translated = translateMessage(message)
				if (translated !== message) changed = true
				return translated
			})
			return changed ? { ...decision, messages } : decision
		})
	}
}
