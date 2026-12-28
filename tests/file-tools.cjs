// 用当前 DSH 安装目录的真实工具注册表组装提示，不加载用户 profile
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { join } = require('node:path')
const load = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
const { Context } = load('@deepseek-ai/cordis')
const { createScope } = load('@deepseek-ai/dsh-scope')
const { Session, canonicalHeader } = load('@deepseek-ai/dsh-session-store')
const { ToolStep } = load('@deepseek-ai/dsh-tools/pipeline')
const { PtcToolRegistry } = load('@deepseek-ai/dsh-tool-registry-ptc')
const preset = require('../plugins/agent-preset.mjs')
const { COLLABORATION_GUIDANCE, GPT_BATCH_GUIDANCE, GPT_PTC_BATCH_GUIDANCE, GPT_RUN_CODE_GUIDANCE, RUN_CODE_GUIDANCE } = require('../plugins/model-behavior.mjs')
const blockedArgs = {
	subagent_fork: { description: 'Test blocked tool', prompt: 'test' },
}
const blockedNames = Object.keys(blockedArgs)
const allowedNames = ['apply_patch', 'edit', 'read', 'subagent', 'write']

// CLI 不含测试工具包，按宿主的注册流程让当前作用域负责注销测试代理
function registerTestAgent(ctx, agent) {
	if (typeof ctx.agents.register === 'function') return ctx.agents.register(agent)
	return ctx.effect(async function* () {
		yield ctx.agents.enter(agent)
		await ctx.agents.announce(agent, 'startup')
	}, 'registerTestAgent()')
}

async function check(agentPreset, model) {
	const ptc = agentPreset === 'ptc'
	const ctx = new Context()
	let scope, registry
	try {
		for (const name of ['session-data-persisted', 'session-projection', 'system-prompt', 'tools', 'agent']) {
			await ctx.plugin(load('@deepseek-ai/dsh-' + name).default)
		}
		const data = await ctx.sessionData.create('test', { agentPreset })
		const session = Session.fromData(data, { mode: 'create' })
		const agent = { id: 'test', session }
		ctx.provide('agentPresets', {})
		ctx.provide('fs', {})
		ctx.provide('workingDirectory', {})
		// 加载出货工具定义，不提供启动子代理的后端
		ctx.provide('subagents', {
			getProvider: name => ({ name, inheritsParentContext: name === 'fork', capabilities: {} }),
			resolveMaxDepth: () => undefined,
			maxActiveSubagents: 8,
		})
		await ctx.plugin(Object.assign(inner => {
			scope = createScope(inner, agent)
			agent.ctx = scope.ctx
			if (ptc) {
				registry = new PtcToolRegistry(inner, { name: 'run_code', runtime: { language: 'typescript', programFormat: 'function-body' } })
				registry.mountRoot()
			}
		}, { inject: ['tools', 'systemPrompt'] }))
		if (!ptc) await ctx.plugin(load('@deepseek-ai/dsh-tool-registry-native'))
		await ctx.plugin(load('@deepseek-ai/dsh-tool-fs'))
		const delegation = load('@deepseek-ai/dsh-tool-subagent')
		await ctx.plugin(delegation, { provider: 'spawn', toolName: 'subagent' })
		await ctx.plugin(delegation, { provider: 'fork', toolName: 'subagent_fork' })
		const definitions = step => ptc ? registry.bindings(agent, step) : step.declarations
		const names = step => definitions(step).map(tool => tool.name).sort()
		const original = ToolStep.capture(ctx.tools, agent)
		const before = names(original)
		assert.deepEqual(before, [...allowedNames, ...blockedNames].sort())
		// 分别验证插件热加载时已有的代理和之后创建的代理
		if (!ptc) await registerTestAgent(ctx, agent)
		const installed = await ctx.plugin(preset)
		if (ptc) await registerTestAgent(ctx, agent)
		const step = ToolStep.capture(ctx.tools, agent)
		assert.deepEqual(names(step), allowedNames)
		const config = { provider: 'test', model }
		const promptContext = { scope: agent, agent, session, modelSelection: config }
		const prompt = await ctx.systemPrompt.assemble({ ...promptContext, toolStep: step })
		// 按宿主首步的格式记录组装结果，不向模型发送请求
		for (const { message, intent } of prompt.systemUpdates(false)) {
			session.append('system/message', { turn: 1, step: 1, message }, intent)
		}
		session.append('request/header', { header: canonicalHeader({ config, tools: prompt.tools }), reason: 'initial' })
		const events = data.snapshotEvents()
		const systemMessages = events.filter(event => event.type === 'system/message').map(event => event.data.message)
		assert.equal(JSON.stringify(systemMessages).split(COLLABORATION_GUIDANCE).length - 1, 1, config.model)
		assert.deepEqual(prompt.systemUpdates(false), [])
		const header = events.find(event => event.type === 'request/header').data.header
		assert.deepEqual(header.tools.map(tool => tool.name).sort(), ptc ? ['run_code'] : allowedNames)
		const systemText = systemMessages.flatMap(message => message.content.map(block => block.text))
		const batchGuidance = systemText.filter(text => text === GPT_BATCH_GUIDANCE || text === GPT_PTC_BATCH_GUIDANCE)
		if (!ptc) assert.deepEqual(batchGuidance, [GPT_BATCH_GUIDANCE])
		if (ptc) {
			const gpt = model === 'gpt-5'
			assert.deepEqual(batchGuidance, gpt ? [GPT_PTC_BATCH_GUIDANCE] : [])
			const description = header.tools[0].description
			assert.equal(description.split(GPT_RUN_CODE_GUIDANCE).length - 1, 1)
			assert.equal(description.split(RUN_CODE_GUIDANCE).length - 1, gpt ? 0 : 1)
			if (!gpt) assert.equal(description.split(GPT_PTC_BATCH_GUIDANCE).length - 1, 1)
		}
		const visible = prompt.sections.filter(section => section.text).map(section => section.text).join('\n')
		assert.doesNotMatch(visible, /subagent_fork/im)
		assert.match(visible, /before editing it/)
		assert.match(visible, /overwriting it with write/)
		assert.match(visible, /Start independent delegations with `subagent` together/)
		assert.doesNotMatch(visible, /prefer apply_patch|prefer edit|always use apply_patch|use apply_patch for file changes/i)
		assert.match(visible, /Give every hunk enough surrounding context/)
		assert.match(ptc ? visible : prompt.tools.find(tool => tool.name === 'apply_patch').description, /Do not use Python/)
		if (ptc) {
			const sdk = systemMessages.filter(message => message.source.sections.some(section => section.name === 'tools:sdk'))
				.flatMap(message => message.content.map(block => block.text)).join('\n')
			if (sdk.includes('Available `run_code` tool `')) {
				const headings = [...sdk.matchAll(/^Available `run_code` tool `(\w+)`:$/gm)]
				const signatures = [...sdk.matchAll(/^tools\.(\w+): \(args: /gm)]
				assert.deepEqual(headings.map(match => match[1]), allowedNames)
				assert.deepEqual(signatures.map(match => match[1]), allowedNames)
			} else {
				for (const map of ['ToolArgsMap', 'ToolOutputMap']) {
					const body = sdk.match(new RegExp(`${map} [^{]*\\{([\\s\\S]*?)^\\}`, 'm'))?.[1]
					assert.ok(body, map)
					assert.deepEqual([...body.matchAll(/^  (\w+):/gm)].map(match => match[1]).sort(), allowedNames, map)
				}
			}
		} else {
			for (const name of ['edit', 'write']) assert.ok(ctx.tools.get(name, agent))
			for (const name of blockedNames) assert.equal(ctx.tools.get(name, agent), undefined)
		}
		// 模拟其他插件在代理本地重注册同名工具，不能依赖继承限制
		let executed = false
		const shadows = definitions(original).filter(tool => blockedNames.includes(tool.name))
		assert.equal(shadows.length, blockedNames.length)
		const disposers = shadows.map(tool => agent.ctx.tools.register({ ...tool, execute: async () => { executed = true } }))
		const shadowStep = ToolStep.capture(ctx.tools, agent)
		const shadowPrompt = await ctx.systemPrompt.assemble({ ...promptContext, toolStep: shadowStep })
		assert.deepEqual(shadowPrompt.tools, prompt.tools)
		assert.equal(shadowPrompt.sections.map(section => section.text).filter(Boolean).join('\n'), visible)
		for (const tool of shadows) assert.ok(ctx.tools.checkGuards({ agent, name: tool.name }))
		if (!ptc) {
			const calls = shadows.map(({ name }) => ({ type: 'tool-call', id: name, name, arguments: JSON.stringify(blockedArgs[name]) }))
			const result = await ctx.tools.execute({ agent, toolStep: shadowStep, calls, signal: new AbortController().signal })
			assert.equal(result.results.length, blockedNames.length)
			for (const call of result.results) {
				assert.equal(call.result.isError, true)
				assert.match(call.result.error.message, /Unknown tool/)
			}
			assert.equal(executed, false)
		}
		for (const dispose of disposers) dispose()
		await installed.dispose()
		assert.deepEqual(names(ToolStep.capture(ctx.tools, agent)), before)
		for (const name of blockedNames) assert.equal(ctx.tools.checkGuards({ agent, name }), undefined)
		console.log(agentPreset, model, ptc ? 'PTC SDK OK' : 'Native OK')
	} finally {
		await scope?.dispose()
		await ctx.fiber.dispose()
	}
}

async function checkCompletePrompt(agentPreset, prefix, model, expectGuidance = true, createPreset = agentPreset) {
	const ctx = new Context()
	try {
		for (const name of ['session-data-persisted', 'session-projection', 'system-prompt', 'tools', 'agent']) {
			await ctx.plugin(load('@deepseek-ai/dsh-' + name).default)
		}
		ctx.provide('agentPresets', {})
		await ctx.plugin(load('@deepseek-ai/dsh-tool-registry-native'))
		await ctx.plugin(load('@deepseek-ai/dsh-persona'), { prefix, complete: true, includeRuntimeContext: false })
		const data = await ctx.sessionData.create('test', { agentPreset: createPreset })
		const session = Session.fromData(data, { mode: 'create' })
		if (createPreset !== agentPreset) session.append('agent-preset/selected', { agentPreset })
		const context = { session, agent: { session }, modelSelection: { model } }
		const original = await ctx.systemPrompt.assemble(context)
		assert.equal(original.sections.length, 1)
		assert.equal(original.sections[0].text, prefix)
		// 已有会话热加载时，原身份已经写入历史
		if (agentPreset === 'minimal') {
			for (const { message, intent } of original.systemUpdates(false)) {
				session.append('system/message', { turn: 1, step: 1, message }, intent)
			}
		}
		const installed = await ctx.plugin(preset)
		const prompt = await ctx.systemPrompt.assemble(context)
		const expected = expectGuidance ? `${prefix}\n\n${COLLABORATION_GUIDANCE}` : prefix
		assert.deepEqual(prompt.sections, [{ ...original.sections[0], text: expected }])
		const updates = prompt.systemUpdates(false)
		assert.equal(updates.length, 1)
		const [{ message, intent }] = updates
		assert.equal(message.source.complete, true)
		assert.equal(message.content.at(-1).text, expected)
		assert.equal(message.source.sections.length, 1)
		session.append('system/message', { turn: 1, step: 1, message }, intent)
		const repeated = await ctx.systemPrompt.assemble(context)
		assert.deepEqual(repeated.systemUpdates(false), [])
		await installed.dispose()
		const restored = await ctx.systemPrompt.assemble(context)
		assert.deepEqual(restored.sections, original.sections)
		if (expectGuidance) {
			assert.equal(restored.systemUpdates(false)[0].message.content.at(-1).text, prefix)
		} else {
			assert.deepEqual(restored.systemUpdates(false), [])
		}
		console.log(agentPreset + ' complete prompt OK')
	} finally {
		await ctx.fiber.dispose()
	}
}

async function run() {
	await check('standard', 'gpt-5')
	await check('ptc', 'gpt-5')
	await check('ptc', 'deepseek')
	await check('cordis', 'claude-sonnet')
	await checkCompletePrompt('chat', '该助手为DeepSeek，由深度求索公司创造。', 'deepseek', false, 'ptc')
	await checkCompletePrompt('minimal', 'You are a helpful software engineer assistant.', 'gpt-5')
	await checkCompletePrompt('dsh-tools-advisor', 'Test advisor persona.', 'gpt-5')
}

run().catch(error => { console.error(error); process.exitCode = 1 })
