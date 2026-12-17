/** Fixed lines for program events. Nothing else may be shown for these. */
export const LINE_TEST = '在測試';
export const LINE_SUCCESS = '過了';
export const LINE_FAIL = '這次沒過';
export const LINE_FOCUS_DONE = '專注完成';
export const LINE_FED = '好吃';

export const BUBBLE_MS = 3000;

/** One point of 精力 per 30s is defined with the other vitals. A treat adds this much 飽食. */
export const TREAT_SATIETY = 10;

export const FOCUS_MINUTES = [1, 5, 15, 25] as const;

export type LocalReaction = 'test' | 'success' | 'fail' | 'clear';

export type TaskGroupKind = 'test' | 'build' | 'other';

export interface TaskSignal {
    group: TaskGroupKind;
    background: boolean;
    phase: 'start' | 'process-end';
    exitCode?: number;
}

const TEST_STATE_RUNNING = 2;
const TEST_STATE_PASSED = 3;
const TEST_STATE_FAILED = 4;
const TEST_STATE_ERRORED = 6;

/**
 * Package-manager test scripts and a few runners. The command is only used
 * to choose a line; it is never returned.
 */
const SHELL_TEST =
    /(?:^|[;&|]\s*)(?:(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test(?:[:\s]|$)|(?:npx\s+)?(?:jest|vitest|mocha)(?:\s|$)|pytest(?:\s|$)|go\s+test(?:\s|$)|cargo\s+test(?:\s|$)|dotnet\s+test(?:\s|$))/i;

export function fixedReactionLine(reaction: unknown): string | undefined {
    switch (reaction) {
        case 'test':
            return LINE_TEST;
        case 'success':
            return LINE_SUCCESS;
        case 'fail':
            return LINE_FAIL;
        default:
            return undefined;
    }
}

export function localReactionMessage(
    reaction: unknown,
): { command: 'local-reaction'; reaction: LocalReaction } | undefined {
    if (
        reaction !== 'test' &&
        reaction !== 'success' &&
        reaction !== 'fail' &&
        reaction !== 'clear'
    ) {
        return undefined;
    }
    return { command: 'local-reaction', reaction };
}

export function normalizeReminder(text: unknown): string | undefined {
    if (typeof text !== 'string') {
        return undefined;
    }
    const trimmed = text.trim();
    if (trimmed.length === 0) {
        return undefined;
    }
    return trimmed;
}

export function reminderMessage(
    text: unknown,
): { command: 'reminder'; text: string } | undefined {
    const line = normalizeReminder(text);
    if (line === undefined) {
        return undefined;
    }
    return { command: 'reminder', text: line };
}

export function durationMs(minutes: number): number | undefined {
    if (minutes !== 1 && minutes !== 5 && minutes !== 15 && minutes !== 25) {
        return undefined;
    }
    return minutes * 60_000;
}

/**
 * The countdown is kept outside the pets view, so a reload has to decide
 * from the saved deadline. A future deadline continues. A past deadline
 * finishes. A pose with no deadline was left by a cancel or a missed
 * message: it steps out of the pose and does not give a treat.
 */
export function focusResume(
    endsAt: number | undefined,
    now: number,
    stillFocusing: boolean,
): 'resume' | 'complete' | 'release' | 'idle' {
    if (typeof endsAt === 'number' && Number.isFinite(endsAt)) {
        return endsAt > now ? 'resume' : 'complete';
    }
    return stillFocusing ? 'release' : 'idle';
}

export type FocusSurface = 'explorer' | 'panel';

/** A due treat is delivered again to the surface that first received it. */
export function focusRewardAudience(
    host: FocusSurface | undefined,
    source: FocusSurface,
): 'pin' | 'retry' | 'ignore' {
    if (host === undefined) {
        return 'pin';
    }
    return host === source ? 'retry' : 'ignore';
}

/**
 * One surface holds the session. A different view that still has the pose
 * lets it go. If the holder is closed or hidden, the view that is here
 * takes the session instead of leaving the pose stuck.
 */
export function focusSurfaceAction(
    decision: 'resume' | 'complete' | 'release' | 'idle',
    host: FocusSurface | undefined,
    source: FocusSurface,
    hostReachable: boolean,
): 'resume' | 'reward' | 'release' | 'ignore' {
    if (decision === 'idle') {
        return 'ignore';
    }
    if (decision === 'release') {
        return 'release';
    }
    if (host !== undefined && host !== source && hostReachable) {
        return 'release';
    }
    if (decision === 'resume') {
        return 'resume';
    }
    return 'reward';
}

/** The pinned surface, or the first open one when that surface is gone. */
export function focusDeliveryTarget(
    host: FocusSurface | undefined,
    reachable: readonly FocusSurface[],
): FocusSurface | undefined {
    if (host !== undefined && reachable.includes(host)) {
        return host;
    }
    return reachable[0];
}

/**
 * Feed the view that still has the snack. A hidden holder is fed once through
 * the open view. A second request while that move is in flight does not
 * create another snack.
 */
export function focusFeedTarget(
    owner: FocusSurface | undefined,
    rewardId: number,
    fedId: number,
    movingId: number,
    reachable: readonly FocusSurface[],
): { action: 'feed' | 'move' | 'wait' | 'closed'; surface?: FocusSurface } {
    if (rewardId > 0 && (fedId === rewardId || movingId === rewardId)) {
        return { action: 'wait' };
    }
    if (owner !== undefined && rewardId > 0) {
        if (reachable.includes(owner)) {
            return { action: 'feed', surface: owner };
        }
        const open = reachable[0];
        if (open === undefined) {
            return { action: 'closed' };
        }
        return { action: 'move', surface: open };
    }
    const open = reachable[0];
    if (open === undefined) {
        return { action: 'closed' };
    }
    return { action: 'feed', surface: open };
}

/**
 * Only a view that still has the snack can hold it. Remembering the reward
 * id after the snack is gone does not take it away from the holder.
 */
export function focusTreatClaim(
    owner: FocusSurface | undefined,
    source: FocusSurface,
    holdsTreat: boolean,
    fed: boolean,
): 'adopt' | 'forget' | 'ignore' {
    if (!holdsTreat) {
        return 'ignore';
    }
    if (fed || (owner !== undefined && owner !== source)) {
        return 'forget';
    }
    return 'adopt';
}

/**
 * A finished session that the panel has not confirmed still owns the timer.
 * Starting another one would replace that treat.
 */
export function focusStartDecision(
    running: boolean,
    endsAt: number | undefined,
    now: number,
    granted: boolean,
): 'running' | 'deliver' | 'start' {
    if (running || (typeof endsAt === 'number' && endsAt > now)) {
        return 'running';
    }
    if (!granted && typeof endsAt === 'number' && endsAt <= now) {
        return 'deliver';
    }
    return 'start';
}

export function classifyTaskGroup(
    groupId: string | undefined,
    script: string | undefined,
    definitionType: string | undefined,
): TaskGroupKind {
    if (groupId === 'test') {
        return 'test';
    }
    if (groupId === 'build' || groupId === 'rebuild') {
        return 'build';
    }
    if (
        definitionType === 'npm' &&
        (script === 'test' ||
            (typeof script === 'string' && script.startsWith('test:')))
    ) {
        return 'test';
    }
    return 'other';
}

export function reactionForTask(signal: TaskSignal): LocalReaction | undefined {
    if (signal.background) {
        return undefined;
    }
    if (signal.group === 'test' && signal.phase === 'start') {
        return 'test';
    }
    if (signal.phase !== 'process-end' || signal.exitCode === undefined) {
        return undefined;
    }
    if (signal.group !== 'test' && signal.group !== 'build') {
        return undefined;
    }
    return signal.exitCode === 0 ? 'success' : 'fail';
}

interface OpenRun {
    failed: boolean;
    sawExit: boolean;
}

/**
 * Test runs are paired by the execution object.
 * A process exit only records the code. The line is chosen when that run ends.
 * A failure sticks, so a later exit of 0 cannot replace 「這次沒過」.
 * A run that ends with no exit code clears 「在測試」 once nothing else is open.
 */
export class RunTracker {
    private open = new Map<object, OpenRun>();
    private sawFailure = false;
    private sawSuccess = false;

    begin(key: object): LocalReaction {
        if (!this.open.has(key)) {
            this.open.set(key, { failed: false, sawExit: false });
        }
        return 'test';
    }

    noteExit(key: object, exitCode: number | undefined): void {
        const run = this.open.get(key);
        if (!run || typeof exitCode !== 'number') {
            return;
        }
        run.sawExit = true;
        if (exitCode !== 0) {
            run.failed = true;
        }
    }

    finish(key: object): LocalReaction | undefined {
        const run = this.open.get(key);
        if (!run) {
            return undefined;
        }
        this.open.delete(key);
        if (run.failed) {
            this.sawFailure = true;
        } else if (run.sawExit) {
            this.sawSuccess = true;
        }
        if (this.open.size > 0) {
            return undefined;
        }
        const outcome: LocalReaction = this.sawFailure
            ? 'fail'
            : this.sawSuccess
              ? 'success'
              : 'clear';
        this.sawFailure = false;
        this.sawSuccess = false;
        return outcome;
    }
}

export function shellLooksLikeTest(commandLine: string): boolean {
    const line = commandLine.trim();
    if (line.length === 0 || line.length > 2000) {
        return false;
    }
    return SHELL_TEST.test(line);
}

interface TestStateCounts {
    running: number;
    passed: number;
    failed: number;
}

function countStates(node: unknown, counts: TestStateCounts): void {
    if (!node || typeof node !== 'object') {
        return;
    }
    const record = node as {
        taskStates?: unknown;
        children?: unknown;
    };
    if (Array.isArray(record.taskStates)) {
        for (const task of record.taskStates) {
            if (!task || typeof task !== 'object') {
                continue;
            }
            const state = (task as { state?: unknown }).state;
            if (state === TEST_STATE_RUNNING) {
                counts.running += 1;
            } else if (state === TEST_STATE_PASSED) {
                counts.passed += 1;
            } else if (
                state === TEST_STATE_FAILED ||
                state === TEST_STATE_ERRORED
            ) {
                counts.failed += 1;
            }
        }
    }
    if (Array.isArray(record.children)) {
        for (const child of record.children) {
            countStates(child, counts);
        }
    }
}

/**
 * Reads only numeric test states. Labels, paths, and messages are ignored.
 * `results` is newest-first, matching the editor's test result list.
 */
export function reactionForTestResults(
    results: unknown,
): LocalReaction | undefined {
    if (!Array.isArray(results) || results.length === 0) {
        return undefined;
    }
    const newest = results[0] as { results?: unknown };
    const counts: TestStateCounts = { running: 0, passed: 0, failed: 0 };
    const roots = Array.isArray(newest?.results) ? newest.results : [newest];
    for (const item of roots) {
        countStates(item, counts);
    }
    if (counts.running > 0) {
        return 'test';
    }
    if (counts.failed > 0) {
        return 'fail';
    }
    if (counts.passed > 0) {
        return 'success';
    }
    return undefined;
}

/** The panel keeps a single focus timer. A second start does not replace it. */
export class SingleTimer {
    private armed = false;

    get running(): boolean {
        return this.armed;
    }

    start(): boolean {
        if (this.armed) {
            return false;
        }
        this.armed = true;
        return true;
    }

    cancel(): boolean {
        if (!this.armed) {
            return false;
        }
        this.armed = false;
        return true;
    }

    complete(): boolean {
        if (!this.armed) {
            return false;
        }
        this.armed = false;
        return true;
    }
}
