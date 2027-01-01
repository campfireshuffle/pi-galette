import type { ToolRenderers } from '@earendil-works/pi-coding-agent';
import type { Component, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { foldedThinkingChildren, type Host } from './pi-private.ts';
import { formatDuration, type OpenState, RunView, ruleView, type Step } from './view.ts';

// ── Call headers ─────────────────────────────────────────────────────────────────────────────
// registerToolRenderer wraps each tool's renderCall so the component it returns draws through a
// Header delegate: the bytes are the renderer's own, and the delegate keeps the context Pi rendered
// it with (running, failed, duration). Pi calls renderCall again whenever a tool's state changes.

export type CallContext = { isPartial: boolean; isError: boolean; durationMs?: number };

/**
 * How wide a header is rendered to get it on one line. Wider than any folded row; a header longer
 * than this is cut at it, as it would be at the row anyway.
 */
export const HEADER_LINE_WIDTH = 512;

export class Header implements Component {
  inner: Component;
  context: CallContext;
  /** The tool draws its own box (`renderShell: 'self'`, e.g. edit). */
  readonly selfRender: boolean;
  /**
   * Pi's header on one line, rendered once per change. Lifetime: until Pi gives this delegate a new
   * call component (renderCall runs again), invalidates it, or the theme or the install changes.
   */
  private line?: { text: string; owner: object; theme: string };
  /**
   * What the last `renderCapturing` drew: this header's own lines and the whole component's, at
   * one width. Lifetime: until the next capture that draws this header.
   */
  drawn?: { own: readonly string[]; outer: readonly string[] };

  constructor(inner: Component, context: CallContext, selfRender: boolean) {
    this.inner = inner;
    this.context = context;
    this.selfRender = selfRender;
  }

  render(width: number): readonly string[] {
    if (!capturing) return this.inner.render(width);
    const seen: Captured = { header: this };
    capturing.push(seen);
    seen.lines = this.inner.render(width);
    return seen.lines;
  }

  /** The one-line header for `owner` (one install) under `theme` (a sample of its colors). */
  oneLine(owner: object, theme: string, render: (inner: Component) => string): string {
    const line = this.line;
    if (line && line.owner === owner && line.theme === theme) return line.text;
    this.line = { text: render(this.inner), owner, theme };
    return this.line.text;
  }

  update(inner: Component, context: CallContext): void {
    this.inner = inner;
    this.context = context;
    this.line = undefined;
  }

  invalidate(): void {
    this.line = undefined;
    this.inner.invalidate();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    return this.inner.handleMouse?.(event);
  }
}

/** The same renderers, with `renderCall`'s component drawn through a `Header`. */
export function wrapRenderers<T extends ToolRenderers>(renderers: T | undefined): T | undefined {
  const renderCall = renderers?.renderCall;
  if (!renderers || !renderCall) return renderers;
  const selfRender = renderers.renderShell === 'self';
  const wrapped: NonNullable<ToolRenderers['renderCall']> = (args, theme, context) => {
    const last = context.lastComponent instanceof Header ? context.lastComponent : undefined;
    const inner = renderCall(args, theme, last ? { ...context, lastComponent: last.inner } : context);
    const state = { isPartial: context.isPartial, isError: context.isError, durationMs: context.durationMs };
    if (!last) return new Header(inner, state, selfRender);
    last.update(inner, state);
    return last;
  };
  return { ...renderers, renderCall: wrapped };
}

type Captured = { header: Header; lines?: readonly string[] };
let capturing: Captured[] | undefined;

/**
 * Render a component as Pi does, and return the first header it drew through a `Header`, which
 * keeps both its own lines and the component's: an extension outside galette may decorate them.
 */
export function renderCapturing(component: Component, width: number): { lines: readonly string[]; header?: Header } {
  const outer = capturing;
  const seen: Captured[] = [];
  capturing = seen;
  try {
    const lines = component.render(width);
    const first = seen[0];
    if (first) first.header.drawn = { own: first.lines ?? [], outer: lines };
    return { lines, header: first?.header };
  } finally {
    capturing = outer;
  }
}

// ── Assistant messages ───────────────────────────────────────────────────────────────────────

type Block = { thinking: boolean; children: Component[] };
type Range = { thinking: boolean; start: number; end: number };
/** Pi's render of a message at one width, cut into its parts' lines. */
type Drawn = { width: number; lines: readonly string[]; ranges: Range[]; parts: string[][] };
type MessageEntry = { children: readonly Component[]; length: number; blocks: Block[]; widths: Drawn[] };

/**
 * One part of an assistant message with both folded thinking and other content: a thinking run,
 * which is a step, or the content around it, which stays visible. Its lines are a slice of Pi's own
 * render of the whole message. Parts live as long as their message component.
 */
export class Part implements Component {
  /** The chat's width this frame: a folded part reads its title there, so Pi renders the message at one width. */
  chatWidth = 80;
  readonly message: Component;
  readonly index: number;
  readonly thinking: boolean;
  private readonly projection: Projection;

  constructor(projection: Projection, message: Component, index: number, thinking: boolean) {
    this.projection = projection;
    this.message = message;
    this.index = index;
    this.thinking = thinking;
  }

  render(width: number): readonly string[] {
    return this.projection.drawn(this.message, width).parts[this.index] ?? [];
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const { lines, ranges } = this.projection.drawn(this.message, event.width);
    const start = ranges[this.index]?.start ?? 0;
    return this.message.handleMouse?.({ ...event, y: event.y + start, height: lines.length });
  }

  invalidate(): void {
    this.message.invalidate();
  }
}

// ── The projection ───────────────────────────────────────────────────────────────────────────

const sameLines = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((line, i) => line === b[i]));

/** Pi's shell-integration zone markers (OSC 133), zero-width. */
const ZONE_MARK = /\x1b\]133;[^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** A box line without its fill: the background Pi paints behind a header, and its padding. */
const unfill = (line: string) => line.replace(/^\x1b\[[\d;]*m/, '').replace(/\x1b\[49m$/, '');

/** A background SGR, such as Pi's box fill. */
const FILL = /\x1b\[(?:4[0-7]|48;[\d;]*|10[0-7])m/;

/**
 * Presents Pi's chat children through runs: consecutive steps (tools and folded thinking) become one
 * RunView, a faint rule precedes every user message but the first, and everything else passes
 * through as is. Lifetime: one install.
 */
export class Projection {
  private readonly host: Host;
  private readonly state: OpenState;
  private readonly runs = new WeakMap<Component, RunView>();
  private readonly rules = new WeakMap<Component, Component>();
  private readonly parts = new WeakMap<Component, Part[]>();
  /**
   * A message's blocks, and its renders at the last two widths (`drawn`). Lifetime: until Pi
   * rebuilds the message's blocks, which gives it a new children list (new content, Pi's
   * invalidate, a theme change, thinking shown or hidden).
   */
  private readonly messages = new WeakMap<Component, MessageEntry>();
  /** The theme's failure mark, as Pi draws it: read once a frame, in `project`. */
  private failure = '';
  private readonly steps = new WeakMap<Component, { lines: readonly string[]; header?: Header; context?: CallContext; failure: string; step: Step }>();

  constructor(host: Host, state: OpenState) {
    this.host = host;
    this.state = state;
  }

  /** First line Pi draws with visible text, without the plain padding spaces around it. */
  firstLine(lines: readonly string[], clean = (line: string) => line): string {
    const line = lines.find(candidate => this.host.tui.stripTerminalSequences(candidate).trim() !== '') ?? '';
    return clean(line).replace(ZONE_MARK, '').replace(/^ +/, '').replace(/ +$/, '');
  }

  /** A message's content components grouped into blocks, each with the spacers Pi draws before it. */
  blocks(message: Component): Block[] | undefined {
    return this.entry(message)?.blocks;
  }

  /** A message's cache entry, if Pi folds its thinking; a new one whenever Pi rebuilds its blocks. */
  private entry(message: Component): MessageEntry | undefined {
    if (!(message instanceof this.host.pi.AssistantMessageComponent)) return undefined;
    const children = foldedThinkingChildren(message);
    if (!children) return undefined;
    const cached = this.messages.get(message);
    if (cached?.children === children && cached.length === children.length) return cached;
    const entry = { children, length: children.length, blocks: this.group(children), widths: [] };
    this.messages.set(message, entry);
    return entry;
  }

  private group(children: readonly Component[]): Block[] {
    const blocks: Block[] = [];
    let spacers: Component[] = [];
    for (const child of children) {
      if (child instanceof this.host.tui.Spacer) {
        spacers.push(child);
        continue;
      }
      blocks.push({ thinking: child instanceof this.host.tui.MouseRegion, children: [...spacers, child] });
      spacers = [];
    }
    if (spacers.length) blocks.at(-1)?.children.push(...spacers);
    return blocks;
  }

  /** The line ranges of a mixed message's parts: consecutive blocks of one kind form a part. */
  private layout(message: Component, width: number): Drawn {
    const ranges: Range[] = [];
    let at = 0;
    for (const block of this.blocks(message) ?? []) {
      const height = block.children.reduce((sum, child) => sum + child.render(width).length, 0);
      const last = ranges.at(-1);
      if (last?.thinking === block.thinking) last.end += height;
      else ranges.push({ thinking: block.thinking, start: at, end: at + height });
      at += height;
    }
    const lines = message.render(width);
    if (at !== lines.length) throw new Error('assistant message layout differs from its render');
    return { width, lines, ranges, parts: ranges.map(range => lines.slice(range.start, range.end)) };
  }

  /**
   * A mixed message as Pi renders it at `width`, and its parts. An open run shows a thinking part
   * at the run's inner width while the text beside it stays at the chat's: Pi's Markdown keeps one
   * width, so both renders are kept, with the message's blocks, instead of laying the message out
   * twice a frame.
   */
  drawn(message: Component, width: number): Drawn {
    const entry = this.entry(message);
    if (!entry) return this.layout(message, width);
    const hit = entry.widths.find(drawn => drawn.width === width);
    if (hit) return hit;
    const drawn = this.layout(message, width);
    entry.widths = [drawn, ...entry.widths.slice(0, 1)];
    return drawn;
  }

  /** A mixed message's parts, kept per message so a run's open state survives Pi updating it. */
  partsOf(message: Component, width: number): Part[] | undefined {
    const blocks = this.blocks(message);
    if (!blocks?.some(block => block.thinking) || blocks.every(block => block.thinking)) return undefined;
    const old = this.parts.get(message);
    const list = this.drawn(message, width).ranges.map((range, i) => old?.[i]?.thinking === range.thinking ? old[i]! : new Part(this, message, i, range.thinking));
    // A thinking-only message that gains text splits: its thinking keeps the run's open state.
    if (!old) this.state.carry(message, list.filter(part => part.thinking));
    this.parts.set(message, list);
    for (const part of list) part.chatWidth = width;
    return list;
  }

  /** A component that folds: a tool, a message with only folded thinking, or a thinking part. */
  isStep(child: Component): boolean {
    if (child instanceof this.host.pi.ToolExecutionComponent) return true;
    if (child instanceof Part) return child.thinking;
    const blocks = this.blocks(child);
    return !!blocks?.length && blocks.every(block => block.thinking);
  }

  /** The step a run member shows when folded, read from what Pi draws for it. */
  describe(member: Component, innerWidth: number): Step | undefined {
    // A folded part reads its title at the chat's width, where Pi renders the rest of its message.
    const width = member instanceof Part ? member.chatWidth : innerWidth;
    const { lines, header } = renderCapturing(member, width);
    if (lines.length === 0) return undefined;
    // The same lines, header and header context (a new object whenever renderCall runs) mean the
    // same step. Lines are compared one by one: a self-render tool (edit) copies Pi's lines into a
    // new array every render. Lifetime: the member's, at most one entry each.
    const failure = this.failure;
    const context = header?.context;
    const cached = this.steps.get(member);
    if (cached && cached.header === header && cached.context === context && cached.failure === failure && sameLines(cached.lines, lines)) return cached.step;
    const step = this.step(member, lines, header, failure);
    this.steps.set(member, { lines, header, context, failure, step });
    return step;
  }

  /**
   * A folded row hides its member's lines but keeps their zone markers: they move off the title, in
   * Pi's order, to the start of the row, so terminals still find each zone.
   */
  private step(member: Component, lines: readonly string[], header: Header | undefined, failure: string): Step {
    const step = this.read(member, lines, header, failure);
    const marks = lines.join('').match(ZONE_MARK);
    return marks ? { ...step, title: step.title.replace(ZONE_MARK, ''), marks: marks.join('') } : step;
  }

  private read(member: Component, lines: readonly string[], header: Header | undefined, failure: string): Step {
    if (!(member instanceof this.host.pi.ToolExecutionComponent)) return { status: 'thinking', title: this.firstLine(lines) };
    // Failure first: Pi's own row shows it, e.g. a nested Codemode call it draws as a red ✗, even while running.
    const failed = lines.some(line => line.includes(failure));
    return header ? this.headerStep(header, lines, failed) : this.drawnStep(lines, failed);
  }

  private headerStep(header: Header, lines: readonly string[], failed: boolean): Step {
    const clean = header.selfRender ? unfill : undefined;
    const render = (inner: Component) => this.firstLine(inner.render(HEADER_LINE_WIDTH), clean);
    // A title that is only decoration, or paints a background (a box's fill), shows Pi's lines.
    const decorated = this.decorated(header, clean);
    const title = decorated === undefined ? header.oneLine(this, this.host.theme().fg('toolTitle', 'x'), render) : decorated;
    if (title === null || FILL.test(title)) return { status: 'unknown', title: '', lines };
    const { isPartial, isError, durationMs } = header.context;
    if (isError || failed) return { status: 'failed', title, meta: 'failed' };
    if (isPartial) return { status: 'running', title };
    return { status: 'done', title, meta: durationMs === undefined ? undefined : formatDuration(durationMs) };
  }

  /**
   * The first line Pi drew for a header that something outside galette changed (an extension that
   * wraps the call component, loaded before galette): the title is what Pi draws, not galette's
   * inner component. Undefined when Pi drew the header's own first line; null when that line lacks
   * the header's title (the decoration is on a box's padding line).
   */
  private decorated(header: Header, clean?: (line: string) => string): string | null | undefined {
    if (!header.drawn) return undefined;
    const own = this.firstLine(header.drawn.own, clean).replace(ZONE_MARK, '');
    const drawn = this.firstLine(header.drawn.outer, unfill);
    if (!own || drawn.replace(ZONE_MARK, '') === own) return undefined;
    const plain = this.host.tui.stripTerminalSequences;
    return plain(drawn).includes(plain(own)) ? drawn : null;
  }

  /**
   * A tool whose renderCall never reached the wrapper: its header line, and its state as Pi drew it.
   * Without Pi's context, a state is only claimed when Pi draws it: a red ✗, or a background the
   * theme keeps apart for each state. Otherwise the step is unknown, and its run shows Pi's lines.
   */
  private drawnStep(lines: readonly string[], failed: boolean): Step {
    const line = lines.find(candidate => this.host.tui.stripTerminalSequences(candidate).trim() !== '') ?? '';
    const title = this.firstLine([line], unfill);
    const status = failed ? 'failed' : this.background(line);
    if (status === 'failed') return { status, title, meta: 'failed' };
    return status ? { status, title } : { status: 'unknown', title, lines };
  }

  /** The state of the background Pi paints behind a tool's row, if the theme paints each state its own. */
  private background(line: string): 'running' | 'failed' | 'done' | undefined {
    const theme = this.host.theme();
    const open = (name: 'toolPendingBg' | 'toolSuccessBg' | 'toolErrorBg') => theme.bg(name, '').replace(/\x1b\[49m$/, '');
    const fills = [open('toolPendingBg'), open('toolSuccessBg'), open('toolErrorBg')];
    if (fills.some(fill => !fill) || new Set(fills).size < 3) return undefined;
    const states = ['running', 'done', 'failed'] as const;
    return states.find((_, i) => line.startsWith(fills[i]!));
  }

  run(members: Component[]): RunView {
    let run = this.runs.get(members[0]!);
    if (!run) {
      run = new RunView(this.host, this.state, (member, width) => this.describe(member, width));
      this.runs.set(members[0]!, run);
    }
    run.members = members;
    return run;
  }

  rule(user: Component): Component {
    let rule = this.rules.get(user);
    if (!rule) this.rules.set(user, (rule = ruleView(this.host)));
    return rule;
  }

  /** The components the chat renders this frame, in Pi's order. */
  project(source: readonly Component[], width: number): Component[] {
    const { AssistantMessageComponent } = this.host.pi;
    const out = new Output(this);
    this.failure = this.host.theme().fg('error', '✗');
    for (const child of source.flatMap(item => this.partsOf(item, width) ?? [item])) {
      const step = this.isStep(child);
      // Components that draw nothing never end a run, e.g. a tool-call-only assistant message.
      // A run of steps that draw nothing draws nothing either.
      if (step || (child instanceof AssistantMessageComponent && child.render(width).length === 0)) {
        out.pend(child, step);
      } else {
        out.push(child);
      }
    }
    return out.done();
  }

  /** Whether `child` gets a rule before it. */
  ruled(child: Component, previous: Component | undefined): boolean {
    const { UserMessageComponent, SkillInvocationMessageComponent } = this.host.pi;
    if (!(child instanceof UserMessageComponent) && !(child instanceof SkillInvocationMessageComponent)) return false;
    return !(child instanceof UserMessageComponent && previous instanceof SkillInvocationMessageComponent);
  }

  isUser(child: Component): boolean {
    return child instanceof this.host.pi.UserMessageComponent || child instanceof this.host.pi.SkillInvocationMessageComponent;
  }

  isSpacer(child: Component | undefined): boolean {
    return child instanceof this.host.tui.Spacer;
  }
}

/** One frame's projected list, built in Pi's order. */
class Output {
  private readonly projected: Component[] = [];
  private pending: Component[] = [];
  private hasStep = false;
  private seenUser = false;
  private previous: Component | undefined;
  private readonly projection: Projection;

  constructor(projection: Projection) {
    this.projection = projection;
  }

  pend(child: Component, step: boolean): void {
    this.pending.push(child);
    this.previous = child;
    if (step) this.hasStep = true;
  }

  push(child: Component): void {
    this.flush();
    if (this.projection.isUser(child)) {
      if (this.seenUser && this.projection.ruled(child, this.previous)) {
        const at = this.projection.isSpacer(this.projected.at(-1)) ? this.projected.length - 1 : this.projected.length;
        this.projected.splice(at, 0, this.projection.rule(child));
      }
      this.seenUser = true;
    }
    this.projected.push(child);
    if (!this.projection.isSpacer(child)) this.previous = child;
  }

  done(): Component[] {
    this.flush();
    return this.projected;
  }

  private flush(): void {
    if (this.hasStep) this.projected.push(this.projection.run(this.pending));
    else this.projected.push(...this.pending);
    this.pending = [];
    this.hasStep = false;
  }
}
