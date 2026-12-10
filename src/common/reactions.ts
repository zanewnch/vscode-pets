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

export type LocalReaction = 'test' | 'success' | 'fail';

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
    if (reaction !== 'test' && reaction !== 'success' && reaction !== 'fail') {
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

/** One test run can contain several processes. The line waits until they finish. */
export class TaskReactions {
    private runningTests = 0;
    private sawFailure = false;

    onSignal(signal: TaskSignal): LocalReaction | undefined {
        if (signal.background) {
            return undefined;
        }
        if (signal.group !== 'test') {
            return reactionForTask(signal);
        }
        if (signal.phase === 'start') {
            this.runningTests += 1;
            return 'test';
        }
        if (signal.exitCode === undefined) {
            this.runningTests = Math.max(0, this.runningTests - 1);
            if (this.runningTests === 0) {
                this.sawFailure = false;
            }
            return undefined;
        }
        if (signal.exitCode !== 0) {
            this.sawFailure = true;
        }
        this.runningTests = Math.max(0, this.runningTests - 1);
        if (this.runningTests > 0) {
            return undefined;
        }
        const outcome: LocalReaction = this.sawFailure ? 'fail' : 'success';
        this.sawFailure = false;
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
