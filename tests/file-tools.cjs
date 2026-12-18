// 用当前 DSH 安装目录的真实工具注册表组装提示，不加载用户 profile
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { join } = require('node:path')
const load = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
const { Context } = load('@deepseek-ai/cordis')
const { createScope } = load('@deepseek-ai/dsh-scope')
const { ToolStep } = load('@deepseek-ai/dsh-tools/pipeline')
const { PtcToolRegistry } = load('@deepseek-ai/dsh-tool-registry-ptc')
const preset = require('../plugins/agent-preset.mjs')

async function check(ptc) {
	const ctx = new Context()
	const agent = { id: 'test', session: { id: 'test', header: { agentPreset: ptc ? 'ptc' : 'standard' } } }
	let scope, registry
	try {
		for (const name of ['session-data-persisted', 'session-projection', 'system-prompt', 'tools', 'agent']) {
			await ctx.plugin(load('@deepseek-ai/dsh-' + name).default)
		}
		ctx.provide('agentPresets', {})
		ctx.provide('fs', {})
		ctx.provide('workingDirectory', {})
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
		const definitions = step => ptc ? registry.bindings(agent, step) : step.declarations
		const names = step => definitions(step).map(tool => tool.name).sort()
		const original = ToolStep.capture(ctx.tools, agent)
		const before = names(original)
		assert.deepEqual(before, ['apply_patch', 'edit', 'read', 'write'])
		// 分别验证插件热加载时已有的代理和之后创建的代理
		if (!ptc) await ctx.agents.register(agent)
		const installed = await ctx.plugin(preset)
		if (ptc) await ctx.agents.register(agent)
		const step = ToolStep.capture(ctx.tools, agent)
		assert.deepEqual(names(step), ['apply_patch', 'read'])
		const prompt = await ctx.systemPrompt.assemble({ scope: agent, agent, toolStep: step })
		const visible = prompt.sections.filter(section => section.text).map(section => section.text).join('\n')
		assert.doesNotMatch(visible, /prefer edit|separate edit calls|multiple edit calls|before editing it|overwriting it with write|^  (edit|write):/im)
		assert.match(visible, /Use apply_patch for file changes/)
		assert.deepEqual(prompt.tools.map(tool => tool.name).sort(), ptc ? ['run_code'] : ['apply_patch', 'read'])
		assert.match(ptc ? visible : prompt.tools.find(tool => tool.name === 'apply_patch').description, /Always use apply_patch/)
		if (ptc) {
			assert.match(visible, /^  apply_patch:/m)
			assert.match(visible, /^  read:/m)
		} else {
			for (const name of ['edit', 'write']) assert.equal(ctx.tools.get(name, agent), undefined)
		}
		// 模拟其他插件在代理本地重注册同名工具，不能依赖继承限制
		let executed = false
		const shadows = definitions(original).filter(tool => ['write', 'edit'].includes(tool.name))
		const disposers = shadows.map(tool => agent.ctx.tools.register({ ...tool, execute: async () => { executed = true } }))
		const shadowStep = ToolStep.capture(ctx.tools, agent)
		const shadowPrompt = await ctx.systemPrompt.assemble({ scope: agent, agent, toolStep: shadowStep })
		assert.deepEqual(shadowPrompt.tools, prompt.tools)
		assert.equal(shadowPrompt.sections.map(section => section.text).filter(Boolean).join('\n'), visible)
		for (const tool of shadows) assert.ok(ctx.tools.checkGuards({ agent, name: tool.name }))
		if (!ptc) {
			const calls = shadows.map(({ name }) => {
				const args = name === 'edit' ? { file_path: 'test', old_string: 'a', new_string: 'b' } : { file_path: 'test', content: 'a' }
				return { type: 'tool-call', id: name, name, arguments: JSON.stringify(args) }
			})
			const result = await ctx.tools.execute({ agent, toolStep: shadowStep, calls, signal: new AbortController().signal })
			assert.equal(result.results.length, 2)
			for (const call of result.results) {
				assert.equal(call.result.isError, true)
				assert.match(call.result.error.message, /Unknown tool/)
			}
			assert.equal(executed, false)
		}
		for (const dispose of disposers) dispose()
		await installed.dispose()
		assert.deepEqual(names(ToolStep.capture(ctx.tools, agent)), before)
		assert.equal(ctx.tools.checkGuards({ agent, name: 'write' }), undefined)
		console.log(ptc ? 'PTC SDK OK' : 'Native OK')
	} finally {
		await scope?.dispose()
		await ctx.fiber.dispose()
	}
}

check(false).then(() => check(true)).catch(error => { console.error(error); process.exitCode = 1 })
