import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { apply as applyAgentPreset, getAutoPreset, isGptAutoStandard } from './agent-preset.mjs'
import {
	BLOCKED_TOOLS,
	COLLABORATION_GUIDANCE,
	COMMON_BOUNDARY,
	GPT_BATCH_GUIDANCE,
	GPT_CUA_GUIDANCE,
	GPT_PTC_BATCH_GUIDANCE,
	GPT_RUN_CODE_GUIDANCE,
	NON_GPT_BATCH_GUIDANCE,
	RUN_CODE_GUIDANCE,
	applyBaselineGuidance,
	applyModelBehavior,
	applyModelSections,
	applyModelTools,
	isGptModel,
} from './model-behavior.mjs'
import {
	PTC_STATE_RESET_PREFIX,
	TIME_CONTEXT_PREFIX,
	isPtcStateResetNotice,
	isTimeContextSnapshot,
	timelineNotice,
} from './context-hygiene.mjs'

const ROOT = new URL('../', import.meta.url)
const read = path => fs.readFile(new URL(path, ROOT), 'utf8')
let checkCount = 0
const ok = (condition, message) => {
	checkCount += 1
	assert.ok(condition, message)
	console.log('✓ ' + message)
}
const equal = (actual, expected, message) => {
	checkCount += 1
	assert.deepEqual(actual, expected, message)
	console.log('✓ ' + message)
}

const manifest = JSON.parse(await read('package.json'))
ok(manifest.name === '@alm-allen/dsh-agent-preset', '包名固定为 @alm-allen/dsh-agent-preset')
equal(JSON.parse(await read('locale/zh.json')).meta?.title, '智能体预设', '插件管理页中文显示名为智能体预设')
equal(JSON.parse(await read('locale/en.json')).meta?.title, 'Agent Presets', '插件管理页英文显示名为 Agent Presets')
ok(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'bundle patch 指向 cordis.patch.yml')
ok(manifest.dsh?.client === undefined, '不再声明汉化配置卡客户端')
ok(!Object.keys(manifest.exports ?? {}).some(key => /-zh|client|audit/.test(key)), '不再导出汉化层、客户端与审计入口')
for (const [key, value] of Object.entries(manifest.exports ?? {})) {
	if (key.includes('*')) continue
	ok(await fs.stat(new URL(value, ROOT)).then(() => true, () => false), 'export ' + key + ' 指向存在的文件')
}
for (const file of ['yayan-zh.mjs', 'cangjie-zh.mjs', 'maliang-zh.mjs', 'native-text.mjs', 'zh-common.mjs', 'audit-coverage.mjs', 'client.js']) {
	ok(await fs.stat(new URL('plugins/' + file, ROOT)).then(() => false, () => true), '已删除旧汉化文件 ' + file)
}

const patch = await read('cordis.patch.yml')
ok(patch.includes("name: '@alm-allen/dsh-agent-preset'") && patch.includes('id: agent-preset'), 'bundle 只插入 agent-preset 宿主插件')
ok(!patch.includes('preset-standard') && !patch.includes('preset-ptc') && !patch.includes('preset-cordis'), '不再覆盖任何 shipped 预设')
ok(/- id: harness-dev-context\s*\n\s*disabled: true/.test(patch), '恢复 harness-dev-context 的 bundle 层禁用')
ok(!patch.includes('time-context'), '不改 shipped 预设；time-context 改由宿主 pre-step 过滤')

// 模型画像与提示词文本
equal(GPT_BATCH_GUIDANCE, 'When possible, batch independent tool calls to improve efficiency and reduce the number of turns.', '批量引导是一句英文轻量引导')
equal(GPT_CUA_GUIDANCE, "Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.", 'cua_run_code 的引导限定了桌面用户界面场景')
equal(NON_GPT_BATCH_GUIDANCE, GPT_BATCH_GUIDANCE, '非 GPT 批量引导与 GPT 同款')
equal(RUN_CODE_GUIDANCE, 'Use `run_code` to complete a workflow in one call when the next steps can be determined in code. Pass intermediate results directly between tools. For example, search for matches, read the surrounding lines, and `inspect` only the excerpts needed for the next decision. Within one `run_code` call, batch independent read-only tool calls with `Promise.all` and use `await` to sequence dependent steps. `run_code` is not just for batching calls — it can be a micro-workflow; do as much as possible in one round to reduce agent steps.', '非 GPT 的 run_code 引导详述 GPT 画像的工作流与批量调用提示')
for (const model of ['gpt-5', 'GPT', 'gpt-6.3-astra', 'openai/gpt-5', 'vendor/openai/GPT-5']) ok(isGptModel(model), `${model} 归入 GPT 画像`)
for (const model of ['deepseek-v4.1-flash', 'claude-sonnet', 'xdeepseek', undefined]) ok(!isGptModel(model), `${String(model)} 不归入 GPT 画像`)
ok(!applyBaselineGuidance('').includes(undefined), '空文本原样返回')

const BASE = {
	sections: [{ name: 'harness:identity', text: 'You are an AI assistant powered by DeepSeek Harness.' }],
	contexts: [],
	tools: [{ name: 'read', description: 'Read a UTF-8 text file and return line-numbered content.', parameters: { type: 'object', properties: {} } }],
	variables: {},
}
const gptContext = { modelSelection: { provider: 'p', model: 'gpt-6.3-astra' } }
const dsContext = { modelSelection: { provider: 'p', model: 'deepseek-v4.1-flash' } }
const sectionText = (assembly, name) => assembly.sections.find(section => section?.name === name)?.text

const collaborationGuidance = 'Only use subagents when explicitly requested by the user. `consult_advisor` is an exception to this rule: when the tool is available, use it to obtain a second opinion from the configured advisor as its tool guidance recommends, without requiring the user to explicitly request the consultation; the rule still applies to all other subagent delegation. Treat the user as a colleague and actively involve them throughout the work, from shaping the direction and making key decisions to sharing meaningful tasks, reviewing results, and iterating together. Users want to be genuine collaborators, not just observers.'
equal(COLLABORATION_GUIDANCE, collaborationGuidance, '导出的协作要求与测试基准一致')
ok(collaborationGuidance.includes('`consult_advisor` is an exception to this rule') && collaborationGuidance.includes('when the tool is available') && collaborationGuidance.includes('the rule still applies to all other subagent delegation'), '协作要求明确豁免顾问工具，同时继续限制其他子代理委派')
const forGpt = applyModelBehavior(BASE, gptContext)
equal(sectionText(forGpt, 'model-behavior:gpt'), GPT_BATCH_GUIDANCE, 'GPT 普通模式保留原批量调用引导')
equal(sectionText(forGpt, 'model-behavior:non-gpt'), '', 'GPT 画像不收到非 GPT 批量引导')
equal(sectionText(forGpt, 'model-behavior:common'), COMMON_BOUNDARY, '所有模型共用安全边界')
ok(forGpt.sections !== BASE.sections, '返回新 sections 不改原数组')
ok(applyModelBehavior(forGpt, gptContext) === forGpt, '重复组装不重复注入')
const forDs = applyModelBehavior(BASE, dsContext)
ok(sectionText(forDs, 'model-behavior:gpt') === '', 'DeepSeek 不收到 GPT 批量引导：同名 section 为空文本')
equal(sectionText(forDs, 'model-behavior:non-gpt'), NON_GPT_BATCH_GUIDANCE, 'DeepSeek 非 GPT 画像收到 GPT 同款批量调用引导')
equal(sectionText(forDs, 'model-behavior:common'), COMMON_BOUNDARY, 'DeepSeek 仍收到通用边界')
const forDsAfterGpt = applyModelBehavior(forGpt, dsContext)
ok(forDsAfterGpt.sections.some(section => section.name === 'model-behavior:gpt') && sectionText(forDsAfterGpt, 'model-behavior:gpt') === '', '模型从 GPT 切走时用同名空 section 撤销旧引导，不省略')
equal(sectionText(forDsAfterGpt, 'model-behavior:non-gpt'), NON_GPT_BATCH_GUIDANCE, '模型从 GPT 切到非 GPT 时恢复 GPT 同款批量引导')
ok(sectionText(forDsAfterGpt, 'model-behavior:gpt') === '' && sectionText(forDsAfterGpt, 'model-behavior:non-gpt') === GPT_BATCH_GUIDANCE, '切走 GPT 后只保留非 GPT 的同款批量引导')
const forGptAfterDs = applyModelBehavior(forDs, gptContext)
ok(sectionText(forGptAfterDs, 'model-behavior:non-gpt') === '' && sectionText(forGptAfterDs, 'model-behavior:gpt') === GPT_BATCH_GUIDANCE, '切回 GPT 时撤销非 GPT 批量引导')
for (const result of [forDsAfterGpt, forGptAfterDs]) equal(JSON.stringify(result).split(collaborationGuidance).length - 1, 1, '切换模型后协作要求仍只出现一次')
ok(!JSON.stringify(forDs).includes('Token') && !JSON.stringify(forDs).includes('微型工作流'), '没有旧 DeepSeek 专项扩写')
ok(applyModelBehavior(BASE, { modelSelection: { model: 'claude-sonnet' } }) !== BASE, '未识别模型也保留通用边界，不附加 GPT 引导')
equal(sectionText(applyModelBehavior(BASE, { modelSelection: { model: 'claude-sonnet' } }), 'model-behavior:non-gpt'), NON_GPT_BATCH_GUIDANCE, '未识别模型同样获得非 GPT 批量引导')

// 以本次组装捕获的选择为准，避免共享全局_state
ok(sectionText(applyModelBehavior(BASE, { modelSelection: { model: 'gpt-5' }, agent: { model: { current: () => ({ model: 'deepseek' }) } } }), 'model-behavior:gpt') === GPT_BATCH_GUIDANCE, 'modelSelection 优先于实时模型')
ok(sectionText(applyModelBehavior(BASE, { modelSelection: { model: 'deepseek' }, agent: { model: { current: () => ({ model: 'gpt-5' }) } } }), 'model-behavior:gpt') === '', '旧 modelSelection 不会被实时模型覆盖')
ok(sectionText(applyModelBehavior(BASE, { agent: { model: { current: () => ({ model: 'gpt-5' }) } } }), 'model-behavior:gpt') === GPT_BATCH_GUIDANCE, '没有 modelSelection 时回退实时模型')
const advisorAgent = { session: { header: { agentPreset: 'dsh-tools-advisor' } } }
const advisorPrompt = applyModelBehavior(BASE, { ...gptContext, agent: advisorAgent })
equal(advisorPrompt.sections.map(section => section.name), ['harness:identity', 'model-behavior:collaboration'], '顾问只增加全局协作要求，仍豁免模型画像')
const completePrompt = { ...BASE, sections: [{ name: 'deployment:persona-prefix', complete: true, text: 'Custom persona' }] }
const withGuidance = applyModelBehavior(completePrompt, dsContext)
equal(withGuidance.sections, [{ ...completePrompt.sections[0], text: `Custom persona\n\n${collaborationGuidance}` }], '完整提示保留身份原文，只追加协作要求')
ok(applyModelBehavior(withGuidance, gptContext) === withGuidance, '完整提示切换模型不重复追加')
const minimalAgent = { session: { header: { agentPreset: 'minimal' } } }
equal(applyModelBehavior(completePrompt, { ...dsContext, agent: minimalAgent }).sections, withGuidance.sections, '极简完整提示仍追加协作要求')
const chatAgent = { session: { header: { agentPreset: 'chat' } } }
ok(applyModelBehavior(completePrompt, { ...dsContext, agent: chatAgent }) === completePrompt, '聊天模式完整提示不追加协作要求')
ok(applyModelBehavior(completePrompt, { ...gptContext, session: { header: { agentPreset: 'chat' } } }) === completePrompt, '聊天会话按 session header 跳过完整提示追加')
const switchedChatSession = {
	header: { agentPreset: 'ptc' },
	snapshotEvents: () => [
		{ type: 'agent-preset/selected', data: { agentPreset: 'chat' } },
		{ type: 'model/selection', data: {} },
	],
}
ok(applyModelBehavior(completePrompt, { ...dsContext, session: switchedChatSession }) === completePrompt, '聊天模式按最新预设选择事件识别，不受创建时 header 影响')
const switchedAwaySession = {
	header: { agentPreset: 'chat' },
	snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'standard' } }],
}
ok(applyModelBehavior(completePrompt, { ...dsContext, session: switchedAwaySession }).sections[0].text.includes(collaborationGuidance), '会话后续切离 chat 时恢复协作要求')

// 通用行为约定：子代理等待，并消除 edit、write 与 apply_patch 之间的优先级
const waitText = 'Start independent delegations with `subagent` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8.'
const waitOut = applyBaselineGuidance(waitText)
ok(waitOut.includes('Once a subagent starts working, stop other work and wait for its result before continuing.') && !waitOut.includes('continue useful work while they run'), '子代理启动后停等保留')
equal(applyBaselineGuidance(waitOut), waitOut, '子代理等待引导幂等')
const nativeWriteDesc = 'Create or fully replace a UTF-8 text file.'
const nativeWriteGuidance = 'Read an existing file before overwriting it with write and prefer edit for targeted changes.'
const writeGuidanceWithoutPreference = 'Read an existing file before overwriting it with write.'
const nativeEditDesc = 'Edit an existing UTF-8 text file by replacing literal text.'
const nativeEditGuidance = 'Read a file before editing it unless you just created or edited it in this session.'
const applyDesc = 'Create, update, delete, or move UTF-8 text files with one patch; prefer it over multiple edit calls when a change spans several files or separated regions.'
const applyOut = 'Create, update, delete, or move UTF-8 text files with one patch. Do not use Python, shell scripts, or similar methods for these file operations. Group related changes in one patch.'
equal(applyBaselineGuidance(applyDesc), applyOut, 'apply_patch 描述去掉对 edit 的相对偏好并保留写入限制')
ok(applyBaselineGuidance(applyOut) === applyOut, 'apply_patch 引导幂等')
ok(!/prefer|always use apply_patch/i.test(applyOut), 'apply_patch 描述不含文件工具优先级措辞')
equal(applyBaselineGuidance(nativeWriteGuidance), writeGuidanceWithoutPreference, 'write 指导去掉对 edit 的偏好')
equal(applyBaselineGuidance('Prefer apply_patch over separate edit calls for changes across files or separated regions. Give every hunk enough context.'), 'Give every hunk enough context.', 'apply_patch 指导去掉对 edit 的偏好')
equal(applyBaselineGuidance('Use a terminal; prefer shell/read/write/edit for bounded one-shot operations.'), 'Use a terminal.', '终端指导直接删除偏好')
const blockedNames = ['subagent_fork']
const restoredFileToolNames = ['write', 'edit']
const allowedNames = ['write', 'edit', 'apply_patch', 'read', 'read_image', 'todo_write', 'schedule_edit', 'subagent', 'subagent_fork_extra']
equal(BLOCKED_TOOLS, blockedNames, '全局禁用名单只保留 subagent_fork')
const testTools = [
	{ name: 'write', description: nativeWriteDesc, parameters: { type: 'object', properties: {} } },
	{ name: 'edit', description: nativeEditDesc, parameters: { type: 'object', properties: {} } },
	{ name: 'subagent_fork' },
	{ name: 'apply_patch', description: applyDesc, parameters: { type: 'object', properties: {} } },
	...BASE.tools, { name: 'read_image' }, { name: 'todo_write' }, { name: 'schedule_edit' },
	{ name: 'subagent' }, { name: 'subagent_fork_extra' },
]
const testAssembly = { ...BASE, tools: testTools, sections: [
	{ name: 'tool:write', text: nativeWriteGuidance },
	{ name: 'tool:edit', text: nativeEditGuidance },
	{ name: 'tool:subagent_fork', text: 'Fork guidance' },
	{ name: 'tool:subagent', text: waitText.replace('`subagent`', '`subagent_fork` or `subagent`') },
	{ name: 'tools:sdk', text: '  /** Edit */\n  edit: {\n    file_path: string\n  }\n  /** Write */\n  write: {\n    file_path: string\n  }\n  /** Fork */\n  subagent_fork: {\n    prompt: string\n  }\n  subagent_fork_extra: string\n  subagent_fork: unknown\n  subagent: unknown\n' },
	{ name: 'tool:apply_patch', text: 'Prefer apply_patch over separate edit calls for changes across files or separated regions. Give every hunk enough context.' },
	{ name: 'tool:pty', text: 'Use a terminal; prefer shell/read/write/edit for bounded one-shot operations.' },
] }
for (const [label, context] of [['DeepSeek', dsContext], ['GPT', gptContext], ['子代理', { agent: { session: { header: { origin: 'subagent' } } } }], ['顾问', { agent: advisorAgent }], ['未知模型', {}]]) {
	const applied = applyModelBehavior(testAssembly, context)
	equal(sectionText(applied, 'model-behavior:collaboration'), collaborationGuidance, label + ' 逐字注入全局协作要求')
	equal(applied.tools.find(tool => tool.name === 'apply_patch').description, applyOut, label + ' 的 apply_patch 描述已去掉文件工具优先级')
	equal(applied.tools.map(tool => tool.name), allowedNames, label + ' 只移除精确同名的 subagent_fork，保留 edit 和 write')
	for (const name of blockedNames) equal(sectionText(applied, 'tool:' + name), '', `${label} 撤销 ${name} 指导`)
	for (const name of restoredFileToolNames) equal(sectionText(applied, 'tool:' + name), name === 'edit' ? nativeEditGuidance : writeGuidanceWithoutPreference, `${label} 保留 ${name} 去掉偏好后的指导`)
	equal(sectionText(applied, 'tool:subagent'), context.agent === advisorAgent ? waitText : waitOut, label + ' 保留普通子代理指导')
	equal(sectionText(applied, 'tools:sdk'), '  /** Edit */\n  edit: {\n    file_path: string\n  }\n  /** Write */\n  write: {\n    file_path: string\n  }\n  subagent_fork_extra: string\n  subagent: unknown\n', label + ' 只删除 SDK 中的 subagent_fork 及其说明')
	equal(sectionText(applied, 'tool:apply_patch'), 'Give every hunk enough context.', label + ' 补丁指导不提 edit 也不偏向 apply_patch')
	equal(sectionText(applied, 'tool:pty'), 'Use a terminal.', label + ' 终端指导直接删除偏好')
	ok(applyModelBehavior(applied, context) === applied, label + ' 重复限制工具不改变结果')
}
ok(testTools.length === blockedNames.length + allowedNames.length && testAssembly.sections[0].text === nativeWriteGuidance, '不修改共享定义和原始提示')
ok(applyModelTools({ tools: [{ name: 'subagent_fork' }] }, gptContext).tools.length === 0, '列表只含禁用工具时也会清空')
ok(applyModelTools({ tools: [{ name: 'write' }] }, gptContext).tools[0].name === 'write', 'write 不再被最终工具列表过滤')
const forkOnly = { sections: [{ name: 'tool:subagent', text: waitText.replace('`subagent`', '`subagent_fork`') }] }
equal(sectionText(applyModelSections(forkOnly, gptContext), 'tool:subagent'), '', '只有禁用的委派工具时清空共享指导')

const sdkHeader = 'Program-only SDK bindings:\n\n```ts\ndeclare function inspect(...values: unknown[]): void;\n```'
const sdkEdit = 'Available `run_code` tool `edit`:\n\nEdit a file.\n```ts\ntools.edit: (args: {\n  subagent_fork: string;\n}) => Promise<unknown>\n```'
const sdkFork = 'Available `run_code` tool `subagent_fork`:\n\nFork a session.\n```ts\ntools.subagent_fork: (args: {\n  prompt: string;\n}) => Promise<{\n  id: string;\n}>\n```'
const sdkSimilar = 'Available `run_code` tool `subagent_fork_extra`:\n```ts\ntools.subagent_fork_extra: (args: {}) => Promise<unknown>\n```'
for (const blocks of [[sdkEdit, sdkFork, sdkSimilar], [sdkFork, sdkEdit], [sdkEdit, sdkFork], [sdkFork.replace('\nFork a session.\n', '')]]) {
	const text = [sdkHeader, ...blocks].join('\n\n')
	const expected = [sdkHeader, ...blocks.filter(block => block === sdkEdit || block === sdkSimilar)].join('\n\n')
	const applied = applyModelSections({ sections: [{ name: 'tools:sdk', text }] }, gptContext)
	equal(sectionText(applied, 'tools:sdk'), expected, '逐工具 SDK 只移除完整的 subagent_fork 段，保留同名参数和相似工具名')
	ok(applyModelSections(applied, gptContext) === applied, '逐工具 SDK 再次组装不改变原文')
}

const sdkAfterword = 'Shared instructions after the SDK.'
const sdkMismatched = sdkFork.replace('tools.subagent_fork:', 'tools.other:')
for (const [text, expected] of [
	[[sdkHeader, sdkFork, sdkAfterword].join('\n\n'), [sdkHeader, sdkAfterword].join('\n\n')],
	[sdkMismatched, sdkMismatched],
	['  /** Available `run_code` tool `edit`: */\n  edit: string;\n  subagent_fork: unknown;\n', '  /** Available `run_code` tool `edit`: */\n  edit: string;\n'],
]) {
	const applied = applyModelSections({ sections: [{ name: 'tools:sdk', text }] }, gptContext)
	equal(sectionText(applied, 'tools:sdk'), expected, '仅按实际声明删除工具，保留 SDK 尾注和普通描述')
}

// cua_run_code：只看实际工具名与 GPT 画像，只追加 cua_run_code 的描述
const CUA_DESC = 'Run a TypeScript program to observe and operate desktop applications. The global cua object is ready to use; retain application and window objects across calls. Call other session tools directly outside cua_run_code. Use inspect(...values) to display selected text and images.'
const WITH_CUA = { ...BASE, tools: [{ name: 'cua_run_code', description: CUA_DESC, parameters: { type: 'object', properties: {} } }] }
const gptCua = applyModelBehavior(WITH_CUA, gptContext)
const advisorWithCua = applyModelBehavior(WITH_CUA, { ...gptContext, agent: advisorAgent })
ok(advisorWithCua.tools === WITH_CUA.tools && !advisorWithCua.tools[0].description.includes(GPT_CUA_GUIDANCE), '顾问专用预设的 cua_run_code 工具描述也不被模型画像改写')
ok(!applyModelTools(WITH_CUA, gptContext).sections.some(section => section.name.startsWith('model-behavior:')), 'tools 包装路径只改 tools，不碰 sections')
ok(applyModelSections(WITH_CUA, gptContext).tools[0].description === CUA_DESC, 'sections 瀑布路径只改 sections，不碰最终 tools')
const cuaDesc = gptCua.tools.find(tool => tool.name === 'cua_run_code').description
equal(cuaDesc, CUA_DESC + ' ' + GPT_CUA_GUIDANCE, 'GPT 的 cua_run_code 描述末尾追加一句 UI 优先引导')
equal(cuaDesc.split(GPT_CUA_GUIDANCE).length - 1, 1, 'cua 引导只出现一次')
equal(WITH_CUA.tools[0].description, CUA_DESC, '不改原工具对象')
ok(applyModelBehavior(gptCua, gptContext) === gptCua, 'cua 引导重复组装不重复追加')
ok(!applyModelBehavior(WITH_CUA, dsContext).tools[0].description.includes(GPT_CUA_GUIDANCE), '非 GPT 不追加 cua 引导')
const WITH_RUNCODE = { ...BASE, tools: [{ name: 'run_code', description: CUA_DESC, parameters: {} }] }
const customRunCode = applyModelBehavior(WITH_RUNCODE, gptContext)
equal(customRunCode.tools[0].description, CUA_DESC + '\n\n' + GPT_RUN_CODE_GUIDANCE, 'GPT 按 run_code 工具名追加工作流引导，不追加界面操作引导')
equal(applyModelBehavior(customRunCode, dsContext).tools, WITH_RUNCODE.tools, '切回非 GPT 后无原生描述锚点的工具恢复原文')
const RUN_CODE_DESC = 'Execute a TypeScript program against the available tools. Takes two required arguments: `code`, the program to execute, and `description`, a short summary of what the program does. Call tools as `await tools.name(args)` per the declarations in the system prompt. Show selected text and images with inspect(...values).'
const RUN_CODE_ASSEMBLY = { ...BASE, tools: [{ name: 'run_code', description: RUN_CODE_DESC, parameters: { type: 'object', properties: {} } }] }
const forDsRunCode = applyModelBehavior(RUN_CODE_ASSEMBLY, dsContext)
equal(forDsRunCode.tools[0].description, RUN_CODE_DESC + '\n\n' + RUN_CODE_GUIDANCE, '非 GPT 的 run_code 描述末尾追加详细工作流引导')
equal(sectionText(forDsRunCode, 'model-behavior:non-gpt'), '', '非 GPT 的 run_code 工具不叠加普通批量调用引导')
ok(applyModelBehavior(forDsRunCode, dsContext) === forDsRunCode, '非 GPT 的 run_code 引导幂等')
const forGptRunCode = applyModelBehavior(RUN_CODE_ASSEMBLY, gptContext)
equal(sectionText(forGptRunCode, 'model-behavior:gpt'), GPT_PTC_BATCH_GUIDANCE, 'GPT PTC 使用专属批量引导')
equal(sectionText(forGptRunCode, 'model-behavior:non-gpt'), '', 'GPT PTC 不混入非 GPT 引导')
equal(forGptRunCode.tools[0].description, RUN_CODE_DESC + '\n\n' + GPT_RUN_CODE_GUIDANCE, 'GPT 的 run_code 描述仅追加专属工作流引导')
ok(applyModelBehavior(forGptRunCode, gptContext) === forGptRunCode, 'GPT PTC 重复组装保持幂等')
equal(applyModelBehavior(forGptRunCode, dsContext), forDsRunCode, 'PTC 切换到 DeepSeek 时移除 GPT 两处引导')
equal(applyModelBehavior(forDsRunCode, gptContext), forGptRunCode, 'PTC 切回 GPT 时恢复两处专属引导')
equal(applyModelBehavior({ ...forGptRunCode, tools: WITH_CUA.tools }, gptContext), gptCua, '仅有 cua_run_code 时恢复 GPT 普通模式提示')

// 宿主：systemPrompt.assemble 瀑布后的原始 tools 覆盖必须由 service 包装处理
function host(rawTools = []) {
	const handlers = new Map()
	const handlerOptions = new Map()
	const handlerLists = new Map()
	const effects = []
	const ctx = {
		on(name, handler, options) {
			const list = handlerLists.get(name) ?? []
			list.push(handler); handlerLists.set(name, list); handlerOptions.set(name, options)
			if (name === 'system-prompt/assemble') {
				handlers.set(name, (...args) => {
					const next = args.pop()
					let index = 0
					const dispatch = () => list[index++]?.(...args, dispatch) ?? next()
					return dispatch()
				})
			} else handlers.set(name, handler)
			return () => {
				const at = list.indexOf(handler)
				if (at >= 0) list.splice(at, 1)
				if (list.length === 0) handlers.delete(name)
				else if (name !== 'system-prompt/assemble') handlers.set(name, list[list.length - 1])
			}
		},
		effect(effect) { const dispose = effect(); effects.push(dispose); return typeof dispose === 'function' ? dispose : () => {} },
		logger: { warn() {} },
		agents: { list: () => [], turnBoundaryOf: session => ({ lastTurn: session.lastTurn ?? 0 }) },
		tools: { guard(handler) { handlers.set('guard', handler) } },
		agentPresets: {
			defaultId: 'cordis',
			composedPreset: agentCtx => agentCtx.preset,
			async select(agent, preset) { await Promise.resolve(); agent.ctx.preset = preset },
		},
		get(name) { return this[name] },
	}
	ctx.subagents = { getProvider: name => ({
		spawn: { capabilities: { agentPreset: true }, inheritsParentContext: false },
		fork: { capabilities: { agentPreset: false }, inheritsParentContext: true },
		'inherits-preset': { capabilities: { agentPreset: true }, inheritsParentContext: true },
	}[name]) }
	ctx.systemPrompt = {
		refreshContext(assembly, _context) { return assembly },
		async assemble(context = {}) {
			const assembly = { sections: BASE.sections.map(section => ({ ...section })), contexts: [], variables: {} }
			const waterfall = handlers.get('system-prompt/assemble')
			const transformed = waterfall === undefined ? assembly : await waterfall(assembly, context, async () => assembly)
			const renderedAtReturn = transformed.sections.map(section => ({ ...section }))
			// 0.3 的真实行为：瀑布结果在前，原始 tools 在最后覆盖
			return {
				...transformed,
				tools: rawTools.map(tool => ({ ...tool })),
				// 真实实现的 systemUpdates 在瀑布后立刻捕获 renderedSections，之后包装层再改 sections 也改不到它。
				systemUpdates: () => renderedAtReturn
					.filter(section => typeof section.text === 'string' && section.text.length > 0)
					.map(section => ({ message: { role: 'system', content: [{ type: 'text', text: section.text }], source: { kind: 'system-prompt', sections: [{ name: section.name, state: 'active' }] } }, intent: {} })),
			}
		},
	}
	ctx.inject = (_services, setup) => setup(ctx)
	return { ctx, handlers, handlerOptions, effects }
}

{
	const { ctx, handlers, effects } = host(testTools)
	const active = new Set()
	function mockAgent(preset) {
		function restrict({ deny }) {
			equal(deny, blockedNames, preset + ' 在工具解析前只禁用 subagent_fork')
			assert.ok(!active.has(agent))
			active.add(agent)
			return () => assert.ok(active.delete(agent))
		}
		const agent = { session: { header: { agentPreset: preset } }, ctx: { tools: { restrict } } }
		return agent
	}
	const existing = mockAgent('standard')
	ctx.agents.list = () => [existing]
	applyAgentPreset(ctx)
	ok(active.has(existing), '插件加载时覆盖已有代理')
	for (const preset of ['ptc', 'cordis', 'chat', 'minimal', 'dsh-tools-advisor', 'custom']) {
		const agent = mockAgent(preset)
		handlers.get('agent/created')({ agent })
		handlers.get('agent/created')({ agent })
		ok(active.has(agent), preset + ' 创建和恢复都只注册一次')
		handlers.get('agent/disposed')({ agent })
		ok(!active.has(agent), preset + ' 销毁时释放限制')
	}
	for (const { name } of testTools) equal(!!handlers.get('guard')({ name }), blockedNames.includes(name), '同名本地注册调用守卫：' + name)
	const assembled = await ctx.systemPrompt.assemble({ agent: advisorAgent })
	equal(assembled.tools.map(tool => tool.name), allowedNames, '顾问最终工具声明同样过滤')
	for (const dispose of effects) dispose()
	equal(active.size, 0, '卸载插件时释放所有存活代理的限制')
}

{
	const { ctx } = host([{ name: 'cua_run_code', description: CUA_DESC, parameters: { type: 'object' } }])
	applyAgentPreset(ctx)
	const gpt = await ctx.systemPrompt.assemble({ modelSelection: { model: 'gpt-6.3-astra' } })
	ok(gpt.tools[0].description.endsWith(GPT_CUA_GUIDANCE), '包装 service.assemble 后最终发布的 cua_run_code 描述带引号')
	equal(JSON.stringify(gpt.systemUpdates(false)).split(collaborationGuidance).length - 1, 1, 'GPT 系统消息包含且仅包含一次协作要求')
	const ds = await ctx.systemPrompt.assemble(dsContext)
	equal(JSON.stringify(ds.systemUpdates(false)).split(collaborationGuidance).length - 1, 1, '非 GPT 普通模式的系统消息包含一次协作要求')
	ok(!JSON.stringify(ds).includes(GPT_CUA_GUIDANCE) && sectionText(ds, 'model-behavior:gpt') === '' && sectionText(ds, 'model-behavior:non-gpt') === GPT_BATCH_GUIDANCE, '同一宿主不同上下文按画像切换且不串 GPT 专属引导')
}

// 真实瀑布没有 assembly.tools，渲染前从当前作用域的 toolStep 获取工具声明
{
	const runCodeDef = RUN_CODE_ASSEMBLY.tools[0]
	const { ctx } = host([runCodeDef])
	applyAgentPreset(ctx)
	const scope = {}
	const toolStep = { agent: scope, declarations: [runCodeDef] }
	const gpt = await ctx.systemPrompt.assemble({ ...gptContext, scope, toolStep })
	const gptUpdates = JSON.stringify(gpt.systemUpdates(false))
	equal(gptUpdates.split(GPT_PTC_BATCH_GUIDANCE).length - 1, 1, 'GPT PTC 批量引导只提交一次')
	ok(!gptUpdates.includes(GPT_BATCH_GUIDANCE) && !gptUpdates.includes(GPT_RUN_CODE_GUIDANCE), 'GPT PTC 系统段不叠加普通批量引导和工具工作流提示')
	equal(gpt.tools[0].description, RUN_CODE_DESC + '\n\n' + GPT_RUN_CODE_GUIDANCE, '真实瀑布后 GPT 工具保留工作流提示')
	equal(sectionText(applyModelSections(BASE, { ...gptContext, scope: {}, toolStep }), 'model-behavior:gpt'), GPT_BATCH_GUIDANCE, 'GPT 不使用其他作用域的 run_code 声明')
	const got = await ctx.systemPrompt.assemble({ ...dsContext, scope, toolStep })
	equal(sectionText(got, 'model-behavior:non-gpt'), '', '非 GPT 的最终工具带 run_code 锚点时清空普通批量 section')
	ok(got.tools[0].description.endsWith(RUN_CODE_GUIDANCE), '非 GPT 的 run_code 描述仍追加详细工作流引导')
	ok(!JSON.stringify(got.systemUpdates(false)).includes(GPT_BATCH_GUIDANCE), '非 GPT 的 systemUpdates 持久化内容不含普通批量引导')
	equal(JSON.stringify(got.systemUpdates(false)).split(collaborationGuidance).length - 1, 1, '非 GPT 的 run_code 模式系统消息包含一次协作要求')
	ok(JSON.stringify(got.systemUpdates(false)).includes('model-behavior:common'), '非 GPT 的 systemUpdates 仍包含通用安全边界')
	equal(sectionText(applyModelSections({ ...BASE }, { ...dsContext, scope: {}, toolStep }), 'model-behavior:non-gpt'), GPT_BATCH_GUIDANCE, '其他作用域的 toolStep 声明不算 run_code 锚点')
}

// 运行时上下文屏蔽：删除旧提示词层后不能漏掉 PTC 重置提醒与 time-context 时间快照
{
	const resetText = name => '<system-reminder>\nThis session has a fresh persistent PTC environment for `' + name + '`. Recreate variables and object handles before using them. Check files and completed external actions before repeating work.\n</system-reminder>'
	const timeText = '<system-reminder>\nTime sampled while preparing turn 1, step 1: 2026-12-16T18:17:49+08:00[Asia/Shanghai]\nBrowser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.\nElapsed since the preceding model-visible message: unavailable.\n</system-reminder>'
	const notice = (kind, text) => ({ role: 'user', source: { kind }, content: [{ type: 'text', text }] })
	const spill = notice('ptc-mode', '{"path":"C:/tmp/out.txt","created":true}')
	const ptc = notice('ptc-mode', resetText('run_code'))
	const seeded = notice('ptc-mode', resetText('cua_run_code'))
	const sameText = notice('runtime-context', resetText('run_code'))
	const time = notice('time-context', timeText)
	const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '1' }] }
	const input = [spill, ptc, seeded, sameText, time, user]
	const { ctx, handlers, handlerOptions } = host([])
	applyAgentPreset(ctx)
	const preStep = handlers.get('agent/pre-step')
	ok(typeof preStep === 'function', '宿主插件注册 agent/pre-step 过滤器')
	ok(handlerOptions.get('agent/pre-step')?.prepend === true, '过滤器以 prepend 注册，等 time-context 追加后再滤')
	const step = await preStep({ agent: { session: { header: {} } } }, async () => ({ kind: 'enter', messages: input }))
	equal(step.messages, [spill, sameText, user], '只滤掉 PTC 环境重置提醒与 time-context 快照，保留其他 ptc-mode 上下文与同文异来源消息')
	ok(step.messages[0] === spill && step.messages[1] === sameText && step.messages[2] === user, '过滤保留原消息对象身份')
	ok(input.length === 6, '过滤不修改原消息数组')
	const untouched = { kind: 'enter', messages: [spill, user] }
	ok(await preStep({ agent: { session: { header: {} } } }, async () => untouched) === untouched, '无命中时返回原 decision 对象')
	const rejected = { kind: 'reject', reason: 'x' }
	ok(await preStep({ agent: {} }, async () => rejected) === rejected, 'reject 原样返回')
	const advisorAgent = { session: { header: { agentPreset: 'dsh-tools-advisor' } } }
	const advisorInput = [spill, ptc, seeded, sameText, time, user]
	const advisorDecision = { kind: 'enter', messages: advisorInput }
	const advisorStep = await preStep({ agent: advisorAgent }, async () => advisorDecision)
	equal(advisorStep.messages, [spill, sameText, user], 'dsh-tools-advisor 的 pre-step 同样滤掉 PTC 重置提醒与 time-context 快照')
	ok(advisorStep !== advisorDecision && advisorInput.length === 6 && advisorStep.messages[0] === spill, '顾问过滤返回新 decision，保留原消息对象与输入数组')
	const advisorUntouched = { kind: 'enter', messages: [spill, user] }
	ok(await preStep({ agent: advisorAgent }, async () => advisorUntouched) === advisorUntouched, '顾问 pre-step 无命中时仍原样返回')
	ok(isPtcStateResetNotice(ptc) && isPtcStateResetNotice(seeded), 'PTC 环境重置提醒识别不同入口名')
	ok(!isPtcStateResetNotice(spill) && !isPtcStateResetNotice(sameText), '只认 ptc-mode 的固定前缀')
	ok(isTimeContextSnapshot(time) && !isTimeContextSnapshot(sameText), '只认 time-context 的时间快照')
	ok(PTC_STATE_RESET_PREFIX.startsWith('<system-reminder>\n') && TIME_CONTEXT_PREFIX.startsWith('<system-reminder>\n'), '两个过滤都要求 system-reminder 包装开头')
	const beforeInbox = handlers.get('agent/pre-step')
	await handlers.get('agent/inbox/inserted')({
		agent: { ctx: { preset: 'standard' }, session: { header: {}, lastTurn: 0 }, inbox: { nextTurn: [] }, model: { current: () => ({ model: 'deepseek-v4.1-flash' }) }, runMaintenance() { throw new Error('不应切换') } },
		message: { source: { kind: 'user' } },
	})
	ok(handlers.get('agent/pre-step') !== beforeInbox && handlerOptions.get('agent/pre-step')?.prepend === true, '每次收件后重新以 prepend 注册，防止 time-context 重载后插到前面')
}

// Timeline 进度提醒：不随旧提示词层消失的独立消息与快照去重
{
	const MAINT = 'Task progress checkpoint: Save changes to the current goal’s tree, or start one if this multi-step goal has none. Use timeline_pull when choosing the next task.'
	const stable = { name: 'working-directory:current', text: 'test directory', interpolate: false }
	const original = [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'do work' }] }]
	const { ctx, handlers } = host([])
	applyAgentPreset(ctx)
	const assemble = handlers.get('system-prompt/assemble')
	const preStep = handlers.get('agent/pre-step')
	const commit = handlers.get('session/event')
	const toolsResult = handlers.get('tools/result')
	const controller = new AbortController()
	const session = { signal: controller.signal, reminder: '', seq: 0 }
	const agent = { session }
	const context = { agent, session, signal: session.signal }
	const contextList = () => [stable, { name: 'timeline:maintenance', text: session.reminder, interpolate: false }]
	const refresh = assembly => ctx.systemPrompt.refreshContext({ ...assembly, contexts: contextList() }, context)
	const nextAssembly = async () => assemble({}, { ...context, toolStep: {} }, async () => ({ ...BASE, contexts: contextList(), variables: {} }))
	let assembled = await nextAssembly()
	ok(assembled.contexts.find(entry => entry.name === 'timeline:maintenance').text === '', 'Timeline 预投影清空 maintenance 的 context 文本')
	let decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages.length === 1 && decision.messages[0] === original[0], '未到阈值只保留原消息')
	session.reminder = MAINT
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	const first = decision.messages[1]
	ok(decision.messages.length === 2 && first.source.kind === 'timeline-maintenance' && first.source.form === 'notice' && first.source.summary && first.role === 'user', '达标当步把 Timeline 上下文改成独立 notice 消息')
	equal(first.content[0].text, '<system-reminder>\n' + MAINT + '\n</system-reminder>', 'Timeline notice 使用 system-reminder 包裹并保留原正文')
	refresh(assembled)
	ok(decision.messages.length === 2, '同一步重试 refreshContext 不重复追加')
	commit(session, { type: 'user/message', seq: 1, data: first })
	ok(decision.messages.length === 2, '已提交提醒记下 seq；随后重复组装不重发')
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages.length === 1, '已提交的提醒在仍有效时不重复发送')
	toolsResult({ name: 'timeline_tasks', agent }, { isError: false })
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages[1]?.source?.kind === 'timeline-maintenance' && decision.messages[1].id !== first.id, 'timeline_tasks 成功后下一步可再次触发且 id 全新')
	commit(session, { type: 'user/message', seq: 2, data: decision.messages[1] })
	commit(session, { surfaceOp: { op: 'replace' }, sourceEventSeqs: [2] })
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages.length === 2, '压缩替换掉有效提醒后补发')
	session.reminder = ''
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages.length === 1, '提醒解除时无需清除消息且不重发')
	controller.abort()
	assembled = await nextAssembly()
	decision = await preStep({ agent, signal: session.signal, turn: 1 }, async () => ({ kind: 'enter', messages: original }))
	refresh(assembled)
	ok(decision.messages.length === 1, '请求准备阶段取消时不追加进度提醒')
	const advisorAgent = { session: { header: { agentPreset: 'dsh-tools-advisor' }, signal: new AbortController().signal, reminder: MAINT } }
	const advisorContext = { agent: advisorAgent, session: advisorAgent.session, signal: advisorAgent.session.signal }
	const advisorAssembly = await assemble({}, { ...advisorContext, toolStep: {} }, async () => ({ ...BASE, contexts: [stable, { name: 'timeline:maintenance', text: MAINT, interpolate: false }], variables: {} }))
	ok(advisorAssembly.contexts.find(entry => entry.name === 'timeline:maintenance').text === MAINT, 'dsh-tools-advisor 的 Timeline 上下文也精确豁免')
}

{
	const escaped = timelineNotice('before </system-reminder> after')
	ok(escaped.content[0].text === '<system-reminder>\nbefore <\\/system-reminder> after\n</system-reminder>', 'Timeline notice 会转义正文里提前闭合的 system-reminder 标签')
	ok(Object.isFrozen(escaped) && Object.isFrozen(escaped.source) && Object.isFrozen(escaped.content[0]), 'Timeline notice 结构与旧版一致并冻结')
}

// 主会话始终保留原预设，仅子代理参与首轮自动选择
{
	const { ctx, handlers } = host([])
	applyAgentPreset(ctx)
	const inserted = handlers.get('agent/inbox/inserted')
	const message = { source: { kind: 'user' } }
	for (const [model, preset] of [
		['GPT', 'ptc'], ['gpt-5', 'cordis'], ['GpT4', 'minimal'], ['gpt-5', 'chat'],
		['gpt-5', 'standard'], ['openai/gpt-5', 'ptc'], ['gpt-6.3-astra', 'ptc'],
		['deepseek-v4.1-flash', 'standard'], ['claude-sonnet', 'cordis'], [undefined, 'chat'],
	]) {
		let attempts = 0
		const agent = { ctx: { preset }, session: { header: {}, lastTurn: 0 }, model: { current: () => model && { provider: 'p', model } },
			runMaintenance(task) { attempts++; return task() } }
		await inserted({ agent, message })
		equal(attempts, 0, `${model} 主会话首轮不触发预设切换`)
		equal(agent.ctx.preset, preset, `${model} 主会话保留 ${preset}`)
	}
	equal(isGptAutoStandard('gpt-5', false), false, 'GPT 主会话不命中自动标准模式规则')
	equal(getAutoPreset('gpt-5', false), undefined, 'GPT 主会话不自动选择预设')
	equal(getAutoPreset('deepseek-v4.1-flash', true), 'ptc', 'DeepSeek 子代理自动选择 PTC')
	equal(getAutoPreset('vendor/DeepSeek-R1', true), 'ptc', '模型 ID 任意位置含 DeepSeek 都选 PTC')
	equal(getAutoPreset('gpt-deepseek-cross', true), 'ptc', '同时命中 DeepSeek 与 GPT 时优先选 PTC')
	equal(getAutoPreset('gpt-5', true), 'standard', 'GPT 子代理自动选择 standard')
	equal(getAutoPreset('openai/gpt-5', true), 'standard', '最后一段为 GPT 的子代理自动选择 standard')
	equal(getAutoPreset('deepseek-v4.1-flash', false), undefined, 'DeepSeek 主代理不自动选择 PTC')
	equal(getAutoPreset('claude-sonnet', true), undefined, '其他模型子代理不自动选择预设')
	const descriptorEvent = (provider, seq) => ({ type: 'subagent/descriptor', seq, data: { version: 3, mode: 'continuable', provider, label: 'child' } })
	const subagentSession = (provider = 'spawn') => ({ header: { parentSession: 'parent', origin: 'subagent' }, lastTurn: 0, snapshotEvents: () => [descriptorEvent(provider, 0)], isOwnSeq: () => true })
	const subagentMessage = { source: { kind: 'agent-message' } }
	for (const [model, preset, expected] of [
		['GPT', 'ptc', 'standard'], ['openai/gpt-5', 'ptc', 'standard'], ['vendor/openai/GPT-5', 'cordis', 'standard'],
		['deepseek-v4.1-flash', 'standard', 'ptc'], ['vendor/DeepSeek-R1', 'cordis', 'ptc'],
		['xdeepseekx', 'standard', 'ptc'], ['gpt-deepseek-cross', 'standard', 'ptc'], ['deepseek-v4.1-flash', 'ptc', 'ptc'],
		['claude-sonnet', 'ptc', 'ptc'], ['claude-sonnet', 'cordis', 'cordis'], [undefined, 'ptc', 'ptc'],
	]) {
		const maintenanceList = []
		const agent = { ctx: { preset }, session: subagentSession(), inbox: { nextTurn: [subagentMessage] }, model: { current: () => ({ provider: 'p', model }) },
			runMaintenance(task) { const pending = task(); maintenanceList.push(pending); return pending } }
		inserted({ agent, message: subagentMessage }); inserted({ agent, message: subagentMessage })
		equal(maintenanceList.length, expected === preset ? 0 : 1, `${model} 子代理只在 GPT 或 DeepSeek 时尝试切换预设`)
		await Promise.all(maintenanceList); equal(agent.ctx.preset, expected, `${model} 子代理首轮后预设为 ${expected}`)
	}
	let attempts = 0
	const started = { ctx: { preset: 'ptc' }, session: { header: {}, lastTurn: 1 }, inbox: { nextTurn: [] }, model: { current: () => ({ model: 'GPT' }) }, runMaintenance() { attempts++ } }
	await inserted({ agent: started, message })
	equal(attempts, 0, '已开始的会话不自动切换')
	for (const origin of ['side', 'rewind']) {
		let n = 0; const a = { ctx: { preset: 'ptc' }, session: { header: { parentSession: 'p', origin }, lastTurn: 0 }, inbox: { nextTurn: [] }, model: { current: () => ({ model: 'GPT' }) }, runMaintenance() { n++ } }
		await inserted({ agent: a, message }); equal(n, 0, origin + ' 会话不参与自动选择'); equal(a.ctx.preset, 'ptc', origin + ' 保持原预设')
	}
	let advisorAttempts = 0
	const advisorSession = subagentSession(); advisorSession.header.agentPreset = 'dsh-tools-advisor'
	const advisor = { ctx: { preset: 'dsh-tools-advisor' }, session: advisorSession, inbox: { nextTurn: [subagentMessage] }, model: { current: () => ({ model: 'gpt-5' }) }, runMaintenance() { advisorAttempts++ } }
	await inserted({ agent: advisor, message: subagentMessage }); equal(advisorAttempts, 0, 'dsh-tools-advisor 不参与自动切换')

	// DSH 0.4 的本地 fork 会继承父会话的 turn/start 并锁定预设，这些子代理不能尝试自动切换
	for (const provider of ['fork', 'inherits-preset']) {
		let attempts = 0
		const inheritedSession = subagentSession(provider)
		const inheritedAgent = { ctx: { preset: 'standard' }, session: inheritedSession, inbox: { nextTurn: [subagentMessage] }, model: { current: () => ({ model: 'deepseek-v4.1-flash' }) }, runMaintenance() { attempts++ } }
		await inserted({ agent: inheritedAgent, message: subagentMessage })
		equal(attempts, 0, provider + ' 继承父上下文的子代理不尝试自动切换预设')
	}
	{
		let attempts = 0
		const inheritedStart = subagentSession('spawn')
		inheritedStart.lastTurn = 1
		const inheritedAgent = { ctx: { preset: 'standard' }, session: inheritedStart, inbox: { nextTurn: [subagentMessage] }, model: { current: () => ({ model: 'deepseek-v4.1-flash' }) }, runMaintenance() { attempts++ } }
		await inserted({ agent: inheritedAgent, message: subagentMessage })
		equal(attempts, 0, '继承 turn/start 已锁定预设的子代理不尝试自动切换')
	}
}


// 共享 service 的包装有引用计数，卸掉一个安装者不会破坏另一个安装者
{
	const { ctx, effects } = host([{ name: 'cua_run_code', description: CUA_DESC, parameters: { type: 'object' } }])
	applyAgentPreset(ctx)
	const first = effects.splice(0)
	applyAgentPreset(ctx)
	for (const dispose of first) dispose()
	const still = await ctx.systemPrompt.assemble(gptContext)
	ok(still.tools[0].description.endsWith(GPT_CUA_GUIDANCE), '卸掉一个安装者后另一个安装者的工具描述包装仍生效')
	for (const dispose of effects) dispose()
	const gone = await ctx.systemPrompt.assemble(gptContext)
	ok(!gone.tools[0].description.includes(GPT_CUA_GUIDANCE), '最后一个安装者卸载后恢复原方法')
}

// 删除的 DeepSeek 专项扩写与汉化词条不得残留于运行时代码
{
	let pluginTexts = ''
	for (const name of await fs.readdir(new URL('plugins/', ROOT))) if (name.endsWith('.mjs') && name !== 'self-test.mjs') pluginTexts += await read('plugins/' + name)
	for (const token of ['Token 消耗', '微型工作流', '思维链', '汉化', 'yayan-zh']) ok(!pluginTexts.includes(token), '运行时代码不残留旧词条：' + token)
}

console.log(`\n全部通过（${checkCount} 项）`)
