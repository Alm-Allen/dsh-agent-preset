import { nativeText, ptcText } from './native-text.mjs'
import { ADVISOR_SUBAGENT_PRESET, isPresetEnabled } from './preset-state.mjs'

// 雅言、仓颉、马良三份汉化层共用的机制，各自的翻译表留在自己文件里。
// 机制与取舍见 文档/机制/翻译层.md 与 文档/机制/身份段.md。

/** dsh-tools 的顾问专用预设不参与本插件的汉化与引导注入。 */
function isAdvisorAgent(agent) {
	return agent?.session?.header?.agentPreset === ADVISOR_SUBAGENT_PRESET
}

/** 身份段的英文原文，也是各表 PROSE 的第一项 */
const IDENTITY_EN = 'You are an AI agent powered by DeepSeek Harness.'

/** 身份段的 section 名：dsh-system-prompt 里的常量，比那句英文稳定 */
const IDENTITY_SECTION = 'harness:identity'

/** 纪律已就位的标记：section 文本里出现它就不再注入 */
const DISCIPLINE_MARK = '执行政策'

/** 关闭汉化时仍生效的自有提示词（英文版）；原文继续透传，只把这些贴到对应位置 */
const REPLY_CHINESE_EN = 'Reply body text and tool-call descriptions must be in Chinese.'
const WRITE_LIMIT_EN = 'Do not write files using Python, shell scripts, or similar methods.'
const EDIT_PREFERENCE_EN = 'Prefer apply_patch over edit even for a single change. Use edit when a patch is unavailable or unsuitable.'
const WRITE_PREFERENCE_EN = 'Prefer apply_patch for new files, full replacements, and targeted changes. Use write only for creating or replacing files when a patch is unavailable or unsuitable.'
const SUBAGENT_WAIT_EN = 'Once a subagent starts working, stop other work and wait for its result before continuing.'
const TIMELINE_PLANNING_REMINDER_EN = 'After finishing each phase or subtask, immediately update the matching task with timeline_tasks: set its status and done, and fill in the result (note, details) before moving on. Do not wait until the whole job is done to catch up; update promptly so the task tree reflects real progress and the user can see it at any time.'
const TIMELINE_TASKS_REMINDER_EN = "After finishing each phase or subtask, immediately use it to update that task's status, done, and result note; do not save it all up for one batch at the end."
const RUN_CODE_GUIDANCE_EN = `run_code is not just for batching calls — it can be a micro-workflow; do as much as possible in one round to reduce agent steps:
- Parallelize read-only calls with Promise.all; make write calls serially in submission order, and await any read that depends on a write.
- Search and retrieval: probe multiple keywords or paths in parallel in one round, then judge by hits which file to read or which section to inspect; return only files, line numbers, and match counts, keeping raw output in the program.
- Read, edit, and verify in the same program: after reading, make exact edits by content, then read back to confirm; process a batch of files in one program and return the change list.
- Consistency check: read and compare in place values that should match (defaults, constants, copy), reporting only mismatches.
- Probe before deciding: write both outcomes into the program and branch on the actual result; do not hand the decision back to the next round.
- Output only conclusions: keep intermediate results in the program because long output gets truncated; catch failed subcalls with try/catch and return the completed portion.
- Wait for DSH background jobs with job_output's wait instead of sleep-polling; poll only when waiting on external services and stay within the timeoutMs budget.`
const BATCH_GUIDANCE_EN = `Batch tool calls: issue the calls needed for the current step together in one assistant message; do not wait for one result before sending the next.
- Independent calls can run in parallel: issue mutually independent reads, searches, globs, queries, and independent writes together; the runtime runs read-only calls concurrently and applies mutating calls one at a time in submission order.
- Dependent calls must wait: when a call's arguments depend on an earlier result, wait for that result before sending it.
- Do not send calls one at a time "to be safe": splitting independent calls that fit in one round across multiple rounds only wastes rounds and tokens.
- Some tool descriptions say "must be sent in the same batch" or "do not call one by one" — that is a direct requirement of that mode; follow it. "Call inside the program" and "use Promise.all" are wording not used in this mode; no need to look for it.`

/** 原生 persona 的段名。启用汉化时清空它，让身份段独占身份 */
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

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
			if (isAdvisorAgent(args[0]?.agent)) return assembly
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

const TIMELINE_MAINTENANCE = 'timeline:maintenance'

// 沿用 DSH 的 user notice 格式，见 文档/机制/运行时上下文.md
function timelineNotice(text, chinese) {
	const body = text.replace(/<\/system-reminder\s*>/gi, tag => `<\\${tag.slice(1)}`)
	return Object.freeze({
		id: crypto.randomUUID(),
		role: 'user',
		source: Object.freeze({
			kind: 'timeline-maintenance',
			form: 'notice',
			summary: chinese ? 'Timeline 进度更新提醒' : 'Timeline task progress checkpoint',
		}),
		content: Object.freeze([Object.freeze({ type: 'text', text: `<system-reminder>\n${body}\n</system-reminder>` })]),
	})
}

/** 已包装的 refreshContext 实例 → 包装状态。同一服务只包一次，三层按需增删 */
const REFRESH_PATCHES = new WeakMap()

/** 组装后按注册表重建 contexts，在最终刷新时处理翻译和 Timeline 提醒 */
function installRefreshContextPatch(service, translate) {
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
 * 造一个汉化层，返回挂载公共机制的 apply。
 * prose 是精确段落表，patterns 是正则表，docs 是 tools:sdk 的 JSDoc 表（只有仓颉有），
 * planMode 是 plan mode 段的英中对照，executionPolicyEn 是关闭汉化时注入的英文执行政策（各表自行保存）。
 */
export function createZhLayer({ presetKey, prose, patterns, docs, planMode, executionPolicyEn }) {
	prose = new Map([...(presetKey === 'cangjie' ? ptcText : []), ...nativeText, ...prose])
	const identityZh = prose.get(IDENTITY_EN) ?? ''
	// 关闭汉化时身份段保留原生英文，只追加英文语言要求、执行政策与批量调用说明
	const ownedIdentityEn = [REPLY_CHINESE_EN, executionPolicyEn, ...(presetKey === 'cangjie' ? [] : [BATCH_GUIDANCE_EN])]
		.filter(text => typeof text === 'string' && text.length > 0)
		.join('\n\n')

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
	// 审批策略变更通知里的两个策略名；出现未知值就原样保留。
	const approvalPolicyZh = new Map([
		['ask the user for approval', '向用户请求批准'],
		['never ask the user for approval', '绝不向用户请求批准'],
	])
	const globalPatterns = [
		[/Maximum entries to return, from 1 to (\d+)\. Defaults to (\d+)\./g, '最多返回的条目数，范围为 1 到 $1，默认为 $2。'],
		[/1–(\d+) search queries; their results are merged\./g, '提供 1–$1 个搜索词，合并返回搜索结果。'],
		[/The (read|write|edit|apply_patch|glob|grep|bash|pwsh|web_fetch|web_search|workflow) tool is no longer available\. Its (?:guidance no longer applies|instructions no longer apply)\./g, '$1 工具已不可用，相关指引不再生效。'],
		[/Start independent delegations with (`[^`]+`(?: or `[^`]+`)*) together in one assistant message and continue useful work while they run\. The concurrency limit of all the subagents is (\d+)\. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn\. Collect the subagent results required to complete the task before giving the user a final answer\./g,
			(_, names, limit) => `在同一条助手消息中用 ${names.replaceAll(' or ', ' 或 ')} 一起发出相互独立的委派。所有子智能体合计最多并发 ${limit} 个。子代理开始工作后，停下手上的其他工作，等它的结果回来再继续。只剩等待结果时结束本回合，不要休眠或轮询；下一个结果会开启新回合。答复用户前，收齐完成任务所需的子智能体结果。`],
		[/Delegation depth for `([^`]+)`: current (\d+), maximum (\d+), remaining levels 0\. Do not call `([^`]+)` at this depth; carry out the work directly\./g,
			'工具 `$1` 的当前委派深度为 $2，上限为 $3，剩余 0 层。此深度下不要调用 `$4`，请直接完成工作。'],
		[/The user changed the approval policy from "([^"]+)" to "([^"]+)"\./g,
			(_m, from, to) => `用户把审批策略从「${approvalPolicyZh.get(from) ?? from}」改为「${approvalPolicyZh.get(to) ?? to}」。`],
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

	// 关闭汉化时不做翻译：保留英文原文，只把自有行为优化提示词用英文贴到对应位置。
	const guideTextEn = (text) => {
		if (typeof text !== 'string' || text.length === 0) return text
		let guided = text

		if (guided.includes(' and continue useful work while they run.')) {
			guided = guided.replaceAll(' and continue useful work while they run.', `. ${SUBAGENT_WAIT_EN}`)
		}

		if (guided.includes('Create, update, delete, or move UTF-8 text files with one patch;')) {
			guided = guided.replace(
				'; prefer it over multiple edit calls when a change spans several files or separated regions.',
				'. Prefer me (apply_patch) over edit or write for new files, full replacements, and even single edits. Group related changes in one patch.',
			)
		}

		if (!guided.includes(WRITE_LIMIT_EN)) {
			if (guided.includes('Create or fully replace a UTF-8 text file.')) {
				guided = guided.replace(
					'Create or fully replace a UTF-8 text file.',
					`$& ${WRITE_PREFERENCE_EN} ${WRITE_LIMIT_EN}`,
				)
			}
			if (guided.includes('Edit an existing UTF-8 text file by replacing literal text.')) {
				guided = guided.replace(
					'Edit an existing UTF-8 text file by replacing literal text.',
					`$& ${EDIT_PREFERENCE_EN} ${WRITE_LIMIT_EN}`,
				)
			}
			if (guided.includes('Read a file before editing it unless you just created or edited it in this session.')) {
				guided = `${guided} ${EDIT_PREFERENCE_EN} ${WRITE_LIMIT_EN}`
			}
			if (guided.includes('Read an existing file before overwriting it with write')) {
				guided = guided.replace(' and prefer edit for targeted changes.', '.')
				guided = `${guided} ${WRITE_PREFERENCE_EN} ${WRITE_LIMIT_EN}`
			}
		}

		if (guided.includes('Preserve completed work.') && !guided.includes(TIMELINE_PLANNING_REMINDER_EN)) {
			guided = guided.replace('Preserve completed work.', `Preserve completed work.\n\n${TIMELINE_PLANNING_REMINDER_EN}`)
		}
		if (
			guided.includes('The batch is atomic and omitted tasks and fields stay unchanged.') &&
			!guided.includes(TIMELINE_TASKS_REMINDER_EN)
		) {
			guided = guided.replace(
				'The batch is atomic and omitted tasks and fields stay unchanged.',
				`The batch is atomic and omitted tasks and fields stay unchanged. ${TIMELINE_TASKS_REMINDER_EN}`,
			)
		}
		if (guided.includes('Execute a TypeScript program against the available tools.') && !guided.includes(RUN_CODE_GUIDANCE_EN)) {
			guided = `${guided}\n\n${RUN_CODE_GUIDANCE_EN}`
		}
		return guided
	}

	// 只认白名单里的注入：运行时上下文快照不能翻，见 文档/机制/运行时上下文.md。
	// Timeline 的优先级通知与审批策略变更通知是另外两种 user 注入，按各自的固定开头放行。
	const INJECTED_PREFIXES = ['<system-reminder>', 'Timeline priority update:', 'The user changed the approval policy from']
	const isInjectedBlock = (text) => INJECTED_PREFIXES.some(prefix => text.startsWith(prefix))
	// PTC 的环境重置提醒在未被接纳时会每步重新提出，直到写入会话历史。
	// tool-registry-ptc 没有关闭开关，所以在 pre-step 入口滤掉它；只认 source.kind 和固定开头，
	// 不碰 spill 结果、图片输出等其他 ptc-mode 上下文。
	const PTC_STATE_RESET_PREFIX = '<system-reminder>\nThis session has a fresh persistent PTC environment for `'
	const isPtcStateResetNotice = (message) => message?.role === 'user'
		&& message.source?.kind === 'ptc-mode'
		&& Array.isArray(message.content)
		&& message.content.some(block => block?.type === 'text'
			&& typeof block.text === 'string'
			&& block.text.startsWith(PTC_STATE_RESET_PREFIX))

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
	const mapSchemaDescriptions = (schema, mapText, depth = 8) => {
		if (schema === null || typeof schema !== 'object' || depth <= 0) return schema
		let changed = false
		const next = { ...schema }
		const description = mapText(schema.description)
		if (description !== schema.description) {
			next.description = description
			changed = true
		}
		if (schema.properties !== null && typeof schema.properties === 'object') {
			let propertiesChanged = false
			const nextProperties = { ...schema.properties }
			for (const [name, property] of Object.entries(schema.properties)) {
				const mapped = mapSchemaDescriptions(property, mapText, depth - 1)
				if (mapped === property) continue
				nextProperties[name] = mapped
				propertiesChanged = true
			}
			if (propertiesChanged) {
				next.properties = nextProperties
				changed = true
			}
		}
		if (schema.items !== null && typeof schema.items === 'object') {
			const items = mapSchemaDescriptions(schema.items, mapText, depth - 1)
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
				const mapped = mapSchemaDescriptions(variant, mapText, depth - 1)
				if (mapped !== variant) variantsChanged = true
				return mapped
			})
			if (variantsChanged) {
				next[key] = nextVariants
				changed = true
			}
		}
		return changed ? next : schema
	}

	const translateSchema = (schema) => mapSchemaDescriptions(schema, translateText)
	const guideSchemaEn = (schema) => mapSchemaDescriptions(schema, guideTextEn)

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

	const guideToolEn = (tool) => {
		if (tool === null || typeof tool !== 'object') return tool
		let changed = false
		const next = { ...tool }
		const description = guideTextEn(tool.description)
		if (description !== tool.description) {
			next.description = description
			changed = true
		}
		const parameters = guideSchemaEn(tool.parameters)
		if (parameters !== tool.parameters) {
			next.parameters = parameters
			changed = true
		}
		return changed ? next : tool
	}

	// 关闭汉化时的英文身份段：保留原生英文句子，只在后面追加自有英文提示词
	const guideIdentityTextEn = (text) => {
		if (text.includes(REPLY_CHINESE_EN)) return text
		return text.length === 0 ? ownedIdentityEn : `${text}\n\n${ownedIdentityEn}`
	}

	const guideSectionEn = (section) => {
		if (section === null || typeof section !== 'object' || typeof section.text !== 'string') return section
		if (section.name === IDENTITY_SECTION) {
			const text = guideIdentityTextEn(section.text)
			return text === section.text && section.interpolate === false ? section : { ...section, text, interpolate: false }
		}
		if (section.name === 'tools:sdk') {
			const text = section.text.replace(DOC_RE, (whole, body) => {
				const guided = guideTextEn(body)
				return guided === body ? whole : `/** ${guided} */`
			})
			return text === section.text ? section : { ...section, text }
		}
		const text = guideTextEn(section.text)
		return text === section.text ? section : { ...section, text }
	}

	const guideSectionsEn = (sections) => {
		if (!Array.isArray(sections)) return sections
		let hasIdentity = false
		let hasEnglishGuidance = false
		let changed = false
		const next = sections.map(section => {
			if (section !== null && typeof section === 'object' && section.name === IDENTITY_SECTION) hasIdentity = true
			if (section !== null && typeof section === 'object' && typeof section.text === 'string' && section.text.includes(REPLY_CHINESE_EN)) hasEnglishGuidance = true
			const guided = guideSectionEn(section)
			if (guided !== section) changed = true
			return guided
		})
		if (!hasIdentity && !hasEnglishGuidance) {
			return [{ name: IDENTITY_SECTION, order: -1000, text: `${IDENTITY_EN}\n\n${ownedIdentityEn}`, interpolate: false }, ...next]
		}
		return changed ? next : sections
	}

	const guideAssembledEn = (assembled) => {
		if (assembled === null || typeof assembled !== 'object') return assembled
		const sections = guideSectionsEn(assembled.sections)
		const tools = Array.isArray(assembled.tools) ? translateToolList(assembled.tools, [guideToolEn]) : assembled.tools
		if (sections === assembled.sections && tools === assembled.tools) return assembled
		return { ...assembled, sections, tools }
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

	return function apply(ctx) {
		// Cordis 每次访问可能生成新代理，包装和卸载都要认同一个服务实例
		const tracedPrompt = ctx.systemPrompt
		const systemPrompt = tracedPrompt?.[Symbol.for('cordis.original')] ?? tracedPrompt

		// 装配层会用 tool provider 的原始 schema 覆盖 tools，瀑布里的工具翻译必须在这里补一次。
		// 开关检查留在包装内部：关闭时只贴英文自有提示词，不翻译原文
		const transformTool = tool => isPresetEnabled(presetKey) ? translateTool(tool) : guideToolEn(tool)
		ctx.effect(() => installAssemblePatch(systemPrompt, transformTool), `${presetKey}-zh: patch assemble tools`)

		const timelineBySession = new WeakMap()

		// 只对已提交、未被压缩替换的提醒去重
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

		// 阈值为 1 时，更新成功后的下一步仍会有提醒文本
		ctx.on('tools/result', (exec, result) => {
			if (exec.name !== 'timeline_tasks' || result.isError) return
			const timeline = timelineBySession.get(exec.agent?.session)
			if (timeline) timeline.noticeSeq = undefined
		})

		const refreshContribution = (entry, context) => {
			const chinese = isPresetEnabled(presetKey)
			if (entry?.name !== TIMELINE_MAINTENANCE) return chinese ? translateContribution(entry) : entry
			const timeline = timelineBySession.get(context?.session)
			if (!timeline || timeline.signal !== context.signal || context.signal.aborted) return entry
			const translated = chinese ? translateContribution(entry) : entry

			// 原生在 agent/request 里计步，最终刷新才知道本步是否需要提醒
			const messages = timeline.messages
			timeline.messages = undefined
			if (!translated.text) timeline.noticeSeq = undefined
			if (messages && translated.text && timeline.noticeSeq === undefined) {
				const notice = timelineNotice(translated.text, chinese)
				messages.push(notice)
				timeline.pendingId = notice.id
			}
			return translated.text ? { ...translated, text: '' } : translated
		}
		ctx.effect(() => installRefreshContextPatch(systemPrompt, refreshContribution), `${presetKey}-zh: patch refresh contexts`)

		ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
			let assembled = await next()
			if (assembled === null || typeof assembled !== 'object') return assembled
			if (isAdvisorAgent(context?.agent)) return assembled

			// 预投影也要排除提醒，保留注册名供 refreshContext 重新求值
			const { session, signal, toolStep } = context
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
			if (!isPresetEnabled(presetKey)) return guideAssembledEn(assembled)
			const sections = Array.isArray(assembled.sections)
				? pinDiscipline(clearNativePersona(assembled.sections.map(translateContribution)), identityText())
				: assembled.sections
			return {
				...assembled,
				sections,
				contexts: Array.isArray(assembled.contexts) ? assembled.contexts.map(translateContribution) : assembled.contexts,
				tools: Array.isArray(assembled.tools) ? assembled.tools.map(translateTool) : assembled.tools,
			}
		})

		// 最外层保留本步独立消息数组，刷新时填入提醒，由 Agent Loop 正常提交
		ctx.on('agent/pre-step', async ({ agent, signal, turn }, next) => {
			const decision = await next()
			if (decision?.kind === 'reject' || !Array.isArray(decision?.messages)) return decision
			if (isAdvisorAgent(agent)) return decision
			let messages = decision.messages
			const keptMessages = messages.filter(message => !isPtcStateResetNotice(message))
			if (keptMessages.length !== messages.length) messages = keptMessages
			if (isPresetEnabled(presetKey)) {
				const translated = messages.map(translateMessage)
				if (translated.some((message, i) => message !== messages[i])) messages = translated
			}
			const timeline = timelineBySession.get(agent?.session)
			if (timeline && timeline.signal === signal && !signal.aborted) {
				if (timeline.turn !== turn) timeline.noticeSeq = undefined
				timeline.turn = turn
				if (messages === decision.messages) messages = [...messages]
				timeline.messages = messages
			}
			return messages === decision.messages ? decision : { ...decision, messages }
		}, { prepend: true })
	}
}
