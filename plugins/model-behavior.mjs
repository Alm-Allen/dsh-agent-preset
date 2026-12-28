/**
 * 按模型画像注入行为优化提示词。
 *
 * DSH 在 systemPrompt.assemble 瀑布之后会用 tool provider 的原始 schema 覆盖 tools，
 * 所以最终工具描述必须在包装后的 service.assemble 上改；只改瀑布结果对工具不起作用。
 */

export const ADVISOR_SUBAGENT_PRESET = 'dsh-tools-advisor'
const CHAT_PRESET = 'chat'
export const BLOCKED_TOOLS = Object.freeze(['subagent_fork'])
const BLOCKED_SDK_MEMBER = new RegExp(String.raw`^(?:  \/\*\* .* \*\/\n)?  (?:${BLOCKED_TOOLS.join('|')}): .*\n(?:    .*\n|  \}.*\n)*`, 'gm')
const SDK_TOOL_SECTION = /(?:^|\n\n)Available `run_code` tool `(\w+)`:\n(?:\n[^\n]*\n)?```ts\ntools\.\1: \(args: [\s\S]*?\n```(?=\n|$)/g

export const COMMON_BOUNDARY = 'Do reversible work that is part of the current request (reading files, editing code, running tests, cleaning up temporary files you created in this session) directly; for irreversible or out-of-scope operations (deleting or overwriting user data, rewriting git history, modifying global configuration or credentials, installing dependencies, operating on content outside the workspace, etc.), ask the user first.'

export const GPT_BATCH_GUIDANCE = 'When possible, batch independent tool calls to improve efficiency and reduce the number of turns.'

export const GPT_PTC_BATCH_GUIDANCE = 'Within one `run_code` call, batch independent read-only tool calls with `Promise.all` and use `await` to sequence dependent steps.'

export const GPT_RUN_CODE_GUIDANCE = 'Use `run_code` to complete a workflow in one call when the next steps can be determined in code. Pass intermediate results directly between tools. For example, search for matches, read the surrounding lines, and `inspect` only the excerpts needed for the next decision.'

export const COLLABORATION_GUIDANCE = 'Only use subagents when explicitly requested by the user. `consult_advisor` is an exception to this rule: when the tool is available, use it to obtain a second opinion from the configured advisor as its tool guidance recommends, without requiring the user to explicitly request the consultation; the rule still applies to all other subagent delegation. Treat the user as a colleague and actively involve them throughout the work, from shaping the direction and making key decisions to sharing meaningful tasks, reviewing results, and iterating together. Users want to be genuine collaborators, not just observers.'

export const GPT_CUA_GUIDANCE = "Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface."

export const NON_GPT_BATCH_GUIDANCE = GPT_BATCH_GUIDANCE

export const RUN_CODE_GUIDANCE = GPT_RUN_CODE_GUIDANCE + ' ' + GPT_PTC_BATCH_GUIDANCE + ' `run_code` is not just for batching calls — it can be a micro-workflow; do as much as possible in one round to reduce agent steps.'

const SUBAGENT_WAIT_EN = 'Once a subagent starts working, stop other work and wait for its result before continuing.'
const WRITE_LIMIT_EN = 'Do not use Python, shell scripts, or similar methods for these file operations.'

const COMMON_SECTION_NAME = 'model-behavior:common'
const GPT_SECTION_NAME = 'model-behavior:gpt'
const COMMON_SECTION_ORDER = 5100
const GPT_SECTION_ORDER = 5101
const NON_GPT_BATCH_SECTION_NAME = 'model-behavior:non-gpt'
const NON_GPT_BATCH_SECTION_ORDER = 5102
const COLLABORATION_SECTION_NAME = 'model-behavior:collaboration'
const COLLABORATION_SECTION_ORDER = 5103
const RUN_CODE_GUIDANCE_ANCHOR = 'Execute a TypeScript program against the available tools.'

function readAgentPreset(session) {
	const events = session?.snapshotEvents?.()
	if (Array.isArray(events)) {
		for (let index = events.length - 1; index >= 0; index -= 1) {
			const event = events[index]
			if (event?.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string') return event.data.agentPreset
		}
	}
	return session?.header?.agentPreset
}

export function isAdvisorAgent(agent) {
	return readAgentPreset(agent?.session) === ADVISOR_SUBAGENT_PRESET
}

function isChatSession(session) {
	return readAgentPreset(session) === CHAT_PRESET
}

function isChatContext(context) {
	return isChatSession(context?.session) || isChatSession(context?.agent?.session)
}

/** 模型 ID 最后一段以 gpt 开头就算 GPT 画像。 */
export function isGptModel(model) {
	if (typeof model !== 'string') return false
	const modelName = model.slice(model.lastIndexOf('/') + 1).trim()
	return /^gpt/i.test(modelName)
}

/** 用本次组装捕获的模型选择；没有时退回实时模型。 */
function readModelId(context) {
	const selected = context?.modelSelection?.model
	if (typeof selected === 'string' && selected.trim() !== '') return selected
	const current = context?.agent?.model?.current?.()
	return typeof current?.model === 'string' ? current.model : undefined
}

// 去掉 DSH 原文对文件工具的偏好，让 edit、write 和 apply_patch 由模型自选
function applyFileGuidance(text) {
	if (typeof text !== 'string' || text.length === 0) return text
	return text
		.replace('Prefer apply_patch over separate edit calls for changes across files or separated regions. ', '')
		.replace('Create, update, delete, or move UTF-8 text files with one patch; prefer it over multiple edit calls when a change spans several files or separated regions.',
			`Create, update, delete, or move UTF-8 text files with one patch. ${WRITE_LIMIT_EN} Group related changes in one patch.`)
		.replace(' and prefer edit for targeted changes', '')
		.replace('; prefer shell/read/write/edit for bounded one-shot operations', '')
}

/** 这些是跨模型的通用工作约定，不随模型画像变化。 */
export function applyBaselineGuidance(text) {
	if (typeof text !== 'string' || text.length === 0) return text
	return applyFileGuidance(text).replaceAll(' and continue useful work while they run.', `. ${SUBAGENT_WAIT_EN}`)
}

function mapSchemaDescriptions(schema, mapText, depth = 8) {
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
		if (!Array.isArray(schema[key])) continue
		let variantsChanged = false
		const nextVariants = schema[key].map(variant => {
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

function hasRunCodeGuidanceAnchor(...toolLists) {
	return toolLists.some(tools => Array.isArray(tools) && tools.some(tool => typeof tool?.description === 'string' && tool.description.includes(RUN_CODE_GUIDANCE_ANCHOR)))
}

function getDeclaredTools(context) {
	if (context?.toolStep === undefined || context.toolStep.agent !== context.scope) return undefined
	return context.toolStep.declarations
}

function applyToTool(tool, gpt, advisor) {
	if (tool === null || typeof tool !== 'object') return tool
	if (advisor) {
		const description = applyFileGuidance(tool.description)
		return description === tool.description ? tool : { ...tool, description }
	}
	let changed = false
	const next = { ...tool }
	let description = applyBaselineGuidance(tool.description)
	if (typeof description === 'string' && (tool.name === 'run_code' || description.includes(RUN_CODE_GUIDANCE_ANCHOR))) {
		// 复用已组装的工具声明时，先撤销上一模型的工作流提示
		const previous = gpt ? RUN_CODE_GUIDANCE : GPT_RUN_CODE_GUIDANCE
		if (description === previous) description = ''
		if (description.endsWith('\n\n' + previous)) description = description.slice(0, -previous.length - 2)
		const applies = gpt ? tool.name === 'run_code' : description.includes(RUN_CODE_GUIDANCE_ANCHOR)
		const guidance = gpt ? GPT_RUN_CODE_GUIDANCE : RUN_CODE_GUIDANCE
		if (applies && !description.includes(guidance)) description = description ? `${description}\n\n${guidance}` : guidance
	}
	if (gpt && tool.name === 'cua_run_code' && typeof description === 'string' && !description.includes(GPT_CUA_GUIDANCE)) {
		description = description.length === 0 ? GPT_CUA_GUIDANCE : `${description} ${GPT_CUA_GUIDANCE}`
	}
	if (description !== tool.description) {
		next.description = description
		changed = true
	}
	const parameters = mapSchemaDescriptions(tool.parameters, applyBaselineGuidance)
	if (parameters !== tool.parameters) {
		next.parameters = parameters
		changed = true
	}
	return changed ? next : tool
}

function setOwnedSection(sections, name, order, text) {
	const found = sections.find(section => section?.name === name)
	if (found !== undefined) {
		if (found.text === text && found.order === order && found.interpolate === false) return sections
		return sections.map(section => section === found ? { ...section, text, order, interpolate: false } : section)
	}
	return [...sections, { name, order, text, interpolate: false }]
}

// 完整提示只保留一个段落，展示和增量提交都要在原文末尾追加协作要求；聊天模式保持原文
function withCompleteGuidance(sections, append = true) {
	if (!append) return sections
	const section = sections?.[0]
	if (sections?.length !== 1 || !section?.complete || section.retire || section.kind === 'retired') return sections
	if (section.text.includes(COLLABORATION_GUIDANCE)) return sections
	const text = section.text ? `${section.text}\n\n${COLLABORATION_GUIDANCE}` : COLLABORATION_GUIDANCE
	return [{ ...section, text }]
}

export function applyModelSections(assembly, context) {
	if (assembly === null || typeof assembly !== 'object') return assembly
	if (!Array.isArray(assembly.sections)) return assembly
	const complete = assembly.sections.find(section => section?.complete)
	if (complete) {
		const sections = withCompleteGuidance(assembly.sections.length === 1 ? assembly.sections : [complete], !isChatContext(context))
		return sections === assembly.sections ? assembly : { ...assembly, sections }
	}
	const advisor = isAdvisorAgent(context?.agent)
	const mapped = assembly.sections.map(section => {
		if (section === null || typeof section !== 'object' || typeof section.text !== 'string') return section
		// 空文本撤销旧会话的指导，省略 section 会让旧指导继续生效
		if (BLOCKED_TOOLS.some(name => section.name === `tool:${name}`)) return section.text ? { ...section, text: '' } : section
		let text = advisor ? applyFileGuidance(section.text) : applyBaselineGuidance(section.text)
		// 委派工具共用一段指导，本地同名注册会让禁用工具重新出现在列表里
		if (section.name === 'tool:subagent') {
			const delegation = /^Start independent delegations with (.+?) together in one assistant message/.exec(text)
			if (delegation) {
				const available = delegation[1].split(' or ').filter(name => !BLOCKED_TOOLS.includes(name.slice(1, -1)))
				text = available.length ? text.replace(delegation[1], available.join(' or ')) : ''
			}
		}
		// 代理本地重注册会绕过继承限制。α 的参数与 RC 的工具成员缩进相同，两种格式要分开处理
		if (section.name === 'tools:sdk') {
			text = /^Available `run_code` tool `/m.test(text)
				? text.replace(SDK_TOOL_SECTION, (block, name) => BLOCKED_TOOLS.includes(name) ? '' : block)
				: text.replace(BLOCKED_SDK_MEMBER, '')
		}
		return text === section.text ? section : { ...section, text }
	})
	let nextSections = mapped.every((section, index) => section === assembly.sections[index]) ? assembly.sections : mapped
	nextSections = setOwnedSection(nextSections, COLLABORATION_SECTION_NAME, COLLABORATION_SECTION_ORDER, COLLABORATION_GUIDANCE)
	if (advisor) return nextSections === assembly.sections ? assembly : { ...assembly, sections: nextSections }
	const gpt = isGptModel(readModelId(context))
	// PromptPresentation 不含 tools；宿主只对同一 scope 的 toolStep 提供本步最终声明
	const declaredTools = getDeclaredTools(context)
	const hasRunCode = (declaredTools ?? assembly.tools)?.some(tool => tool?.name === 'run_code')
	const gptGuidance = hasRunCode ? GPT_PTC_BATCH_GUIDANCE : GPT_BATCH_GUIDANCE
	nextSections = setOwnedSection(nextSections, COMMON_SECTION_NAME, COMMON_SECTION_ORDER, COMMON_BOUNDARY)
	// DSH 的系统提示词是增量提交：模型切走时不能省略旧 section，要用同名空文本撤销
	nextSections = setOwnedSection(nextSections, GPT_SECTION_NAME, GPT_SECTION_ORDER, gpt ? gptGuidance : '')
	nextSections = setOwnedSection(nextSections, NON_GPT_BATCH_SECTION_NAME, NON_GPT_BATCH_SECTION_ORDER, gpt || hasRunCodeGuidanceAnchor(assembly.tools, declaredTools) ? '' : NON_GPT_BATCH_GUIDANCE)
	if (nextSections === assembly.sections) return assembly
	return { ...assembly, sections: nextSections }
}

export function applyModelTools(assembly, context) {
	if (assembly === null || typeof assembly !== 'object') return assembly
	if (!Array.isArray(assembly.tools)) return assembly
	const advisor = isAdvisorAgent(context?.agent)
	const gpt = !advisor && isGptModel(readModelId(context))
	const mapped = assembly.tools
		.filter(tool => !BLOCKED_TOOLS.includes(tool?.name))
		.map(tool => applyToTool(tool, gpt, advisor))
	const unchanged = mapped.length === assembly.tools.length && mapped.every((tool, index) => tool === assembly.tools[index])
	let nextAssembly = unchanged ? assembly : { ...assembly, tools: mapped }
	if (advisor) return nextAssembly
	if (!gpt && Array.isArray(assembly.sections) && assembly.sections.some(section => section?.name === NON_GPT_BATCH_SECTION_NAME)) {
		const hasRunCode = hasRunCodeGuidanceAnchor(assembly.tools, getDeclaredTools(context))
		if (hasRunCode) {
			const nextSections = setOwnedSection(nextAssembly.sections, NON_GPT_BATCH_SECTION_NAME, NON_GPT_BATCH_SECTION_ORDER, '')
			if (nextSections !== nextAssembly.sections) nextAssembly = { ...nextAssembly, sections: nextSections }
		}
	}
	return nextAssembly
}

export function applyModelBehavior(assembly, context) {
	return applyModelTools(applyModelSections(assembly, context), context)
}

const ASSEMBLE_PATCHES = new WeakMap()

/** 包装 ctx.systemPrompt.assemble，补上瀑布之后被宿主原始 tools 覆盖的那一层。 */
function installAssemblePatch(service, transform) {
	const original = service?.assemble
	if (typeof original !== 'function') return () => {}
	let patch = ASSEMBLE_PATCHES.get(service)
	if (patch === undefined) {
		const layers = new Set()
		// DSH 在瀑布后恢复完整提示，并将渲染副本交给 systemUpdates，详见文档/机制/模型画像.md
		const originalUpdates = service.systemUpdates
		const ownedUpdates = Object.hasOwn(service, 'systemUpdates')
		const patchedUpdates = function (session, sections, retry) {
			return originalUpdates.call(this, session, withCompleteGuidance(sections, !isChatSession(session)), retry)
		}
		const patched = async function (...args) {
			let assembly = await original.apply(this, args)
			const sections = withCompleteGuidance(assembly?.sections, !isChatContext(args[0]))
			if (sections !== assembly?.sections) assembly = { ...assembly, sections }
			for (const layer of layers) assembly = layer(assembly, args[0])
			return assembly
		}
		const owned = Object.hasOwn(service, 'assemble')
		const dispose = () => {
			if (service.systemUpdates === patchedUpdates) {
				if (ownedUpdates) service.systemUpdates = originalUpdates
				else delete service.systemUpdates
			}
			if (service.assemble === patched) {
				if (owned) service.assemble = original
				else delete service.assemble
			}
			ASSEMBLE_PATCHES.delete(service)
		}
		try {
			service.assemble = patched
			if (typeof originalUpdates === 'function') service.systemUpdates = patchedUpdates
		} catch {
			dispose()
			return () => {}
		}
		patch = { layers, dispose }
		ASSEMBLE_PATCHES.set(service, patch)
	}
	patch.layers.add(transform)
	return () => {
		patch.layers.delete(transform)
		if (patch.layers.size === 0) patch.dispose()
	}
}

export function installModelBehavior(ctx) {
	const tracedPrompt = ctx.systemPrompt
	const systemPrompt = tracedPrompt?.[Symbol.for('cordis.original')] ?? tracedPrompt
	const transformTools = (assembly, context) => applyModelTools(assembly, context)
	ctx.effect(() => installAssemblePatch(systemPrompt, transformTools), 'model-behavior: patch systemPrompt.assemble')
	ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
		const assembled = await next()
		return applyModelSections(assembled, context)
	})
}
