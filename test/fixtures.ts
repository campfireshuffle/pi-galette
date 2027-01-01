import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as DistPi from '@earendil-works/pi-coding-agent';
import * as DistTui from '@earendil-works/pi-tui';
import type { Component, Container, TuiMouseEvent } from '@earendil-works/pi-tui';
import { installProjection, type Host } from '../src/install.ts';
import { wrapRenderers } from '../src/project.ts';

type PiModule = typeof DistPi;
type TuiModule = typeof DistTui;
export type Build = { name: string; Pi: PiModule; Tui: TuiModule };

// Pi ships twice: `dist` for SDK users, and a minified bundle the `pi` CLI runs. The CLI hands
// extensions the bundle's own modules, so both are tested.
async function bundled(): Promise<Build> {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const chunks = join(dist, 'bundle/chunks');
  const file = readdirSync(chunks).find(name => name.startsWith('virtual-modules-'))!;
  const { VIRTUAL_MODULES } = await import(pathToFileURL(join(chunks, file)).href) as { VIRTUAL_MODULES: Record<string, unknown> };
  return { name: 'bundled CLI', Pi: VIRTUAL_MODULES['@earendil-works/pi-coding-agent'] as PiModule, Tui: VIRTUAL_MODULES['@earendil-works/pi-tui'] as TuiModule };
}

export const builds: Build[] = [{ name: 'dist', Pi: DistPi, Tui: DistTui }, await bundled()];

DistPi.initTheme('dark');
export const theme = (globalThis as Record<symbol, DistPi.Theme>)[Symbol.for('@earendil-works/pi-coding-agent:theme')]!;

const ui = { requestRender() {} } as never;
const cwd = '/work';
type Outcome = { durationMs?: number; isError?: boolean; output?: string; details?: unknown } | 'running';

export function fixtures({ Pi, Tui }: Build) {
  const assistant = (content: unknown[], stopReason: string) =>
    new Pi.AssistantMessageComponent({ role: 'assistant', content, stopReason } as never, true);

  // Pi hands every tool component the renderers its resolvers return, pi-galette's wrapper included.
  const tool = (name: string, args: Record<string, unknown>, definition: unknown, outcome: Outcome) => {
    const component = new Pi.ToolExecutionComponent(name, `${name}-${Math.random()}`, args, {}, wrapRenderers(definition as never), ui, cwd);
    component.markExecutionStarted();
    component.setArgsComplete();
    if (outcome !== 'running') {
      component.updateResult({
        content: [{ type: 'text', text: outcome.output ?? 'ok' }],
        isError: outcome.isError ?? false,
        durationMs: outcome.durationMs,
        details: outcome.details,
      } as never);
    }
    return component;
  };

  const host = (overrides: Partial<Host> = {}): Host & { notices: string[] } => {
    const notices: string[] = [];
    // Pi's ctx.ui.setToolsExpanded on a mode with an empty chat; tests adopt their own chat after.
    const setToolsExpanded = (value: boolean) => void adopt(new Tui.Container(), value);
    return { pi: Pi, tui: Tui, theme: () => theme, toolsExpanded: () => false, setToolsExpanded, notify: message => notices.push(message), ...overrides, notices };
  };

  /** Make `container` Pi's chat container, as the extension does: a no-op setToolsExpanded call from Pi's mode. */
  const adopt = (container: Container, expanded = false) => {
    const mode = { toolOutputExpanded: expanded, chatContainer: container };
    (Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(expanded: boolean): void }).setToolsExpanded.call(mode, expanded);
    return container;
  };

  let codemodeDefinition: unknown;
  Pi.createCodemodeExtension()({ on() {}, registerTool: (definition: unknown) => { codemodeDefinition = definition; } } as never);

  return {
    Pi,
    Tui,
    host,
    assistant,
    tool,
    user: (text: string) => new Pi.UserMessageComponent(text),
    thinking: (text = 'Find where uploads are sent.') =>
      assistant([{ type: 'thinking', thinking: text }, { type: 'toolCall', id: 'x', name: 'read', arguments: {} }], 'toolUse'),
    says: (text: string, withThinking = false) =>
      assistant(withThinking ? [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text }] : [{ type: 'text', text }], 'stop'),
    read: (path: string, outcome: Outcome = { durationMs: 120 }) => tool('read', { path }, Pi.createReadToolDefinition(cwd), outcome),
    bash: (command: string, outcome: Outcome = { durationMs: 210 }) => tool('bash', { command }, Pi.createBashToolDefinition(cwd), outcome),
    edit: (path: string, outcome: Outcome = { durationMs: 80 }) =>
      tool('edit', { path, edits: [{ oldText: 'a', newText: 'b' }] }, Pi.createEditToolDefinition(cwd), outcome),
    codemode: (code: string, outcome: Outcome) => tool('codemode', { code }, codemodeDefinition, outcome),
    adopt,
    /** A container of transcript components; Pi's chat container unless `outside`. */
    chat(...children: Component[]): Container {
      const container = new Tui.Container();
      container.children = children;
      return adopt(container);
    },
    /** Install for the duration of one test. */
    install(t: { after(fn: () => void): void }, options: Partial<Host> = {}) {
      const h = host(options);
      const dispose = installProjection(h);
      t.after(() => dispose?.());
      return { dispose, notices: h.notices };
    },
    plain: (line: string) => Tui.stripTerminalSequences(line),
    /**
     * First line of Pi's call header with visible text, exactly as its renderer produced it. A
     * self-render tool's header is drawn inside its own box: the box's fill and padding are left out.
     */
    nativeHeader(component: Component, width: number): string {
      const state = component as unknown as { contentBox: Container; selfRenderContainer: Container; toolDefinition?: { renderShell?: string } };
      const self = state.toolDefinition?.renderShell === 'self';
      const header = (self ? state.selfRenderContainer : state.contentBox).children[0]!;
      const line = header.render(width).find(candidate => Tui.stripTerminalSequences(candidate).trim() !== '')!;
      const unfilled = self ? line.replace(/^\x1b\[[\d;]*m/, '').replace(/\x1b\[49m$/, '') : line;
      return unfilled.replace(/^ +/, '').replace(/ +$/, '');
    },
  };
}

export function click(y: number, x = 3, width = 80): TuiMouseEvent {
  return { type: 'click', button: 'left', x, y, screenX: x, screenY: y, width, height: 10_000, shift: false, alt: false, ctrl: false };
}
