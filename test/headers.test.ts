import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { wrapRenderers } from '../src/project.ts';
import { builds, click } from './fixtures.ts';

// The pass-through renderer draws exactly what Pi draws, for every built-in tool.
for (const { name, Pi } of builds) describe(name, () => {
  const cwd = '/work';
  const ui = { requestRender() {} } as never;
  let codemode: unknown;
  Pi.createCodemodeExtension()({ on() {}, registerTool: (definition: unknown) => { codemode = definition; } } as never);
  const tools: Array<[string, unknown, Record<string, unknown>]> = [
    ['read', Pi.createReadToolDefinition(cwd), { path: 'src/a.ts', offset: 3, limit: 20 }],
    ['bash', Pi.createBashToolDefinition(cwd), { command: 'npm test -- --watch=false' }],
    ['powershell', Pi.createPowerShellToolDefinition(cwd), { command: 'Get-ChildItem' }],
    ['edit', Pi.createEditToolDefinition(cwd), { path: 'src/a.ts', edits: [{ oldText: 'a', newText: 'b' }] }],
    ['write', Pi.createWriteToolDefinition(cwd), { path: 'src/b.ts', content: 'export {};\n' }],
    ['grep', Pi.createGrepToolDefinition(cwd), { pattern: 'retry', path: 'src' }],
    ['find', Pi.createFindToolDefinition(cwd), { pattern: '*.ts', path: 'src' }],
    ['ls', Pi.createLsToolDefinition(cwd), { path: 'src' }],
    ['codemode', codemode, { code: 'await tools.read({ path: "a.ts" })' }],
  ];
  const outcomes = ['running', 'done', 'failed'] as const;

  for (const [tool, definition, args] of tools) test(`${tool}: wrapped and native render the same bytes`, () => {
    for (const outcome of outcomes) {
      const make = (renderers: unknown) => {
        const component = new Pi.ToolExecutionComponent(tool, 'call-1', args, {}, renderers as never, ui, cwd);
        component.markExecutionStarted();
        component.setArgsComplete();
        if (outcome !== 'running') component.updateResult({ content: [{ type: 'text', text: 'line 1\nline 2' }], isError: outcome === 'failed', durationMs: 1234 } as never);
        return component;
      };
      const native = make(definition);
      const wrapped = make(wrapRenderers(definition as never));
      for (const width of [30, 80, 200]) assert.deepEqual([...wrapped.render(width)], [...native.render(width)], `${outcome} at ${width}`);
      native.setExpanded(true);
      wrapped.setExpanded(true);
      assert.deepEqual([...wrapped.render(80)], [...native.render(80)], `${outcome}, expanded`);
      assert.equal(wrapped.handleMouse(click(2))?.handled, native.handleMouse(click(2))?.handled, `${outcome}, click`);
      assert.deepEqual([...wrapped.render(80)], [...native.render(80)], `${outcome}, after a click`);
      if (outcome === 'running') for (const c of [native, wrapped]) c.updateResult({ content: [], isError: false } as never); // stops Pi's timers
    }
  });
});
