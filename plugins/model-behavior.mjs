/**
 * 按模型画像注入行为优化提示词。
 *
 * DSH 在 systemPrompt.assemble 瀑布之后会用 tool provider 的原始 schema 覆盖 tools，
 * 所以最终工具描述必须在包装后的 service.assemble 上改；只改瀑布结果对工具不起作用。
 */

export const ADVISOR_SUBAGENT_PRESET = 'dsh-tools-advisor'

export const COMMON_BOUNDARY = 'Do reversible work that is part of the current request (reading files, editing code, running tests, cleaning up temporary files you created in this session) directly; for irreversible or out-of-scope operations (deleting or overwriting user data, rewriting git history, modifying global configuration or credentials, installing dependencies, operating on content outside the workspace, etc.), ask the user first.'

export const GPT_BATCH_GUIDANCE = 'When possible, batch independent tool calls to improve efficiency and reduce the number of turns.'

export const GPT_CUA_GUIDANCE = "Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface."

const SUBAGENT_WAIT_EN = 'Once a subagent starts working, stop other work and wait for its result before continuing.'
const WRITE_LIMIT_EN = 'Do not write files using Python, shell scripts, or similar methods.'
const EDIT_PREFERENCE_EN = 'Prefer apply_patch over edit even for a single change. Use edit when a patch is unavailable or unsuitable.'
const WRITE_PREFERENCE_EN = 'Prefer apply_patch for new files, full replacements, and targeted changes. Use write only for creating or replacing files when a patch is unavailable or unsuitable.'

const COMMON_SECTION_NAME = 'model-behavior:common'
const GPT_SECTION_NAME = 'model-behavior:gpt'
const COMMON_SECTION_ORDER = 5100
const GPT_SECTION_ORDER = 5101

export function isAdvisorAgent(agent) {
	return agent?.session?.header?.agentPreset === ADVISOR_SUBAGENT_PRESET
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

/** 这些是跨模型的通用工作约定，不随模型画像变化。 */
export function applyBaselineGuidance(text) {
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
			guided = guided.replace('Create or fully replace a UTF-8 text file.', sentence => `${sentence} ${WRITE_PREFERENCE_EN} ${WRITE_LIMIT_EN}`)
		}
		if (guided.includes('Edit an existing UTF-8 text file by replacing literal text.')) {
			guided = guided.replace('Edit an existing UTF-8 text file by replacing literal text.', sentence => `${sentence} ${EDIT_PREFERENCE_EN} ${WRITE_LIMIT_EN}`)
		}
		if (guided.includes('Read a file before editing it unless you just created or edited it in this session.')) {
			guided = `${guided} ${EDIT_PREFERENCE_EN} ${WRITE_LIMIT_EN}`
		}
		if (guided.includes('Read an existing file before overwriting it with write')) {
			guided = guided.replace(' and prefer edit for targeted changes.', '.')
			guided = `${guided} ${WRITE_PREFERENCE_EN} ${WRITE_LIMIT_EN}`
		}
	}

	return guided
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

function applyToTool(tool, gpt) {
	if (tool === null || typeof tool !== 'object') return tool
	let changed = false
	const next = { ...tool }
	let description = applyBaselineGuidance(tool.description)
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

export function applyModelSections(assembly, context) {
	if (assembly === null || typeof assembly !== 'object') return assembly
	if (isAdvisorAgent(context?.agent)) return assembly
	const gpt = isGptModel(readModelId(context))
	if (!Array.isArray(assembly.sections)) return assembly
	let nextSections = assembly.sections
	const mapped = assembly.sections.map(section => {
		if (section === null || typeof section !== 'object' || typeof section.text !== 'string') return section
		const text = applyBaselineGuidance(section.text)
		return text === section.text ? section : { ...section, text }
	})
	if (mapped.some((section, index) => section !== assembly.sections[index])) nextSections = mapped
	nextSections = setOwnedSection(nextSections, COMMON_SECTION_NAME, COMMON_SECTION_ORDER, COMMON_BOUNDARY)
	// DSH 的系统提示词是增量提交：模型切走时不能省略旧 section，要用同名空文本撤销
	nextSections = setOwnedSection(nextSections, GPT_SECTION_NAME, GPT_SECTION_ORDER, gpt ? GPT_BATCH_GUIDANCE : '')
	if (nextSections === assembly.sections) return assembly
	return { ...assembly, sections: nextSections }
}

export function applyModelTools(assembly, context) {
	if (assembly === null || typeof assembly !== 'object') return assembly
	if (isAdvisorAgent(context?.agent)) return assembly
	const gpt = isGptModel(readModelId(context))
	if (!Array.isArray(assembly.tools)) return assembly
	const mapped = assembly.tools.map(tool => applyToTool(tool, gpt))
	if (mapped.every((tool, index) => tool === assembly.tools[index])) return assembly
	return { ...assembly, tools: mapped }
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
		const patched = async function (...args) {
			let assembly = await original.apply(this, args)
			for (const layer of layers) assembly = layer(assembly, args[0])
			return assembly
		}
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
