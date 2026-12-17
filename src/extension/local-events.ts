import * as vscode from 'vscode';
import {
    classifyTaskGroup,
    durationMs,
    FOCUS_MINUTES,
    focusResume,
    focusRewardAudience,
    focusStartDecision,
    FocusSurface,
    localReactionMessage,
    LocalReaction,
    normalizeReminder,
    reactionForTask,
    RunTracker,
    shellLooksLikeTest,
    TaskSignal,
    SingleTimer,
} from '../common/reactions';

export type PanelPost = (message: {
    command: string;
    reaction?: LocalReaction;
    text?: string;
    target?: FocusSurface;
}) => void;

type ShellStartEvent = {
    execution: { commandLine?: { value?: string } };
};

type ShellEndEvent = {
    execution: object;
    exitCode: number | undefined;
};

const FOCUS_ENDS_KEY = 'vscode-pets.focusEndsAt';
const FOCUS_ID_KEY = 'vscode-pets.focusId';
const FOCUS_GRANTED_KEY = 'vscode-pets.focusGranted';
const FOCUS_HOST_KEY = 'vscode-pets.focusHost';

function storedNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

function postReaction(post: PanelPost, reaction: LocalReaction | undefined) {
    if (!reaction) {
        return;
    }
    const message = localReactionMessage(reaction);
    if (message) {
        post(message);
    }
}

function taskSignal(
    task: vscode.Task,
    phase: TaskSignal['phase'],
    exitCode?: number,
): TaskSignal {
    const scriptValue = task.definition.script;
    const script = typeof scriptValue === 'string' ? scriptValue : undefined;
    return {
        group: classifyTaskGroup(task.group?.id, script, task.definition.type),
        background: task.isBackground,
        phase,
        exitCode,
    };
}

/**
 * Test, success, fail, one reminder, and one focus timer.
 * Messages carry a reaction kind or the user's reminder, never a path or error.
 */
export function registerLocalReactions(
    context: vscode.ExtensionContext,
    post: PanelPost,
    activeSurface: () => FocusSurface | undefined,
): {
    onPanelReady: (
        stillFocusing: boolean,
        reportedReward: number,
        source: FocusSurface,
    ) => void;
    onFocusRewarded: (rewardId: number) => void;
} {
    const runs = new RunTracker();
    const focus = new SingleTimer();
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    let reminderTimer: ReturnType<typeof setTimeout> | undefined;
    let focusEndsAt = storedNumber(context.globalState.get(FOCUS_ENDS_KEY));
    let focusId = storedNumber(context.globalState.get(FOCUS_ID_KEY)) ?? 0;
    let focusGranted =
        storedNumber(context.globalState.get(FOCUS_GRANTED_KEY)) ?? 0;
    const storedHost = context.globalState.get(FOCUS_HOST_KEY);
    let rewardHost: FocusSurface | undefined =
        storedHost === 'explorer' || storedHost === 'panel'
            ? storedHost
            : undefined;

    const isForegroundTest = (task: vscode.Task): boolean => {
        const signal = taskSignal(task, 'start');
        return signal.group === 'test' && !signal.background;
    };

    const clearFocusTimer = () => {
        if (focusTimer !== undefined) {
            clearTimeout(focusTimer);
            focusTimer = undefined;
        }
    };

    const rememberFocus = (endsAt: number | undefined, id: number) => {
        focusEndsAt = endsAt;
        focusId = id;
        void context.globalState.update(FOCUS_ENDS_KEY, endsAt);
        void context.globalState.update(FOCUS_ID_KEY, id);
    };

    const postFocusComplete = () => {
        post({
            command: 'focus-complete',
            text: focusId > 0 ? String(focusId) : undefined,
            target: ensureHost(),
        });
    };

    const alreadyGranted = () => focusId > 0 && focusGranted === focusId;

    const noteGranted = (rewardId: number) => {
        if (
            !Number.isInteger(rewardId) ||
            rewardId !== focusId ||
            rewardId <= 0
        ) {
            return;
        }
        focusGranted = rewardId;
        void context.globalState.update(FOCUS_GRANTED_KEY, rewardId);
        clearFocusTimer();
        if (focus.running) {
            focus.cancel();
        }
        if (focusEndsAt !== undefined) {
            rememberFocus(undefined, focusId);
        }
        rewardHost = undefined;
        void context.globalState.update(FOCUS_HOST_KEY, undefined);
    };

    const pinHost = (source: FocusSurface) => {
        rewardHost = source;
        void context.globalState.update(FOCUS_HOST_KEY, source);
    };

    const ensureHost = (): FocusSurface | undefined => {
        if (rewardHost === undefined) {
            const active = activeSurface();
            if (active !== undefined) {
                pinHost(active);
            }
        }
        return rewardHost;
    };

    /** Keep a due marker until the panel confirms the treat was saved. */
    const keepDue = () => {
        if (focusId <= 0) {
            focusId = 1;
        }
        if (focusEndsAt === undefined || focusEndsAt > Date.now()) {
            rememberFocus(0, focusId);
        }
    };

    const armFocus = (endsAt: number) => {
        clearFocusTimer();
        const wait = Math.max(0, endsAt - Date.now());
        focusTimer = setTimeout(() => {
            focusTimer = undefined;
            if (focus.complete()) {
                keepDue();
                postFocusComplete();
            }
        }, wait);
    };

    if (
        focusEndsAt !== undefined &&
        focusEndsAt > Date.now() &&
        focus.start()
    ) {
        armFocus(focusEndsAt);
    }

    context.subscriptions.push(
        vscode.tasks.onDidStartTask((event) => {
            if (!isForegroundTest(event.execution.task)) {
                return;
            }
            postReaction(post, runs.begin(event.execution));
        }),
    );
    context.subscriptions.push(
        vscode.tasks.onDidEndTaskProcess((event) => {
            const signal = taskSignal(
                event.execution.task,
                'process-end',
                event.exitCode,
            );
            if (signal.background) {
                return;
            }
            if (signal.group === 'test') {
                runs.noteExit(event.execution, event.exitCode);
                return;
            }
            postReaction(post, reactionForTask(signal));
        }),
    );
    context.subscriptions.push(
        vscode.tasks.onDidEndTask((event) => {
            if (!isForegroundTest(event.execution.task)) {
                return;
            }
            postReaction(post, runs.finish(event.execution));
        }),
    );

    const shellWindow = vscode.window as typeof vscode.window & {
        onDidStartTerminalShellExecution?: vscode.Event<ShellStartEvent>;
        onDidEndTerminalShellExecution?: vscode.Event<ShellEndEvent>;
    };
    if (shellWindow.onDidStartTerminalShellExecution) {
        context.subscriptions.push(
            shellWindow.onDidStartTerminalShellExecution((event) => {
                const command = event.execution.commandLine?.value;
                if (
                    typeof command !== 'string' ||
                    !shellLooksLikeTest(command)
                ) {
                    return;
                }
                postReaction(post, runs.begin(event.execution));
            }),
        );
    }
    if (shellWindow.onDidEndTerminalShellExecution) {
        context.subscriptions.push(
            shellWindow.onDidEndTerminalShellExecution((event) => {
                runs.noteExit(event.execution, event.exitCode);
                postReaction(post, runs.finish(event.execution));
            }),
        );
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.start-focus', async () => {
            const decision = focusStartDecision(
                focus.running,
                focusEndsAt,
                Date.now(),
                alreadyGranted(),
            );
            if (decision === 'running') {
                void vscode.window.showInformationMessage('已經在專注');
                return;
            }
            if (decision === 'deliver') {
                postFocusComplete();
                void vscode.window.showInformationMessage('先收下這次的點心');
                return;
            }
            const picked = await vscode.window.showQuickPick(
                FOCUS_MINUTES.map((minutes) => ({
                    label: `${minutes} 分鐘`,
                    minutes,
                })),
                { placeHolder: '專注多久' },
            );
            const wait = picked ? durationMs(picked.minutes) : undefined;
            if (wait === undefined || !focus.start()) {
                return;
            }
            const endsAt = Date.now() + wait;
            rememberFocus(endsAt, focusId + 1);
            post({ command: 'focus-start' });
            armFocus(endsAt);
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.cancel-focus', () => {
            const finished =
                focusEndsAt !== undefined && focusEndsAt <= Date.now();
            if (!focus.running && focusEndsAt === undefined) {
                void vscode.window.showInformationMessage('現在沒有專注');
                return;
            }
            clearFocusTimer();
            focus.cancel();
            if (finished) {
                keepDue();
                postFocusComplete();
                return;
            }
            rememberFocus(undefined, focusId);
            post({ command: 'focus-cancel' });
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.feed-treat', () => {
            post({ command: 'feed-treat' });
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.set-reminder',
            async () => {
                const picked = await vscode.window.showQuickPick(
                    FOCUS_MINUTES.map((minutes) => ({
                        label: `${minutes} 分鐘`,
                        minutes,
                    })),
                    { placeHolder: '多久之後提醒' },
                );
                const wait = picked ? durationMs(picked.minutes) : undefined;
                if (wait === undefined) {
                    return;
                }
                const entered = await vscode.window.showInputBox({
                    prompt: '寫下一句提醒',
                    placeHolder: '喝水',
                });
                const text = normalizeReminder(entered);
                if (text === undefined) {
                    return;
                }
                if (reminderTimer !== undefined) {
                    clearTimeout(reminderTimer);
                }
                reminderTimer = setTimeout(() => {
                    reminderTimer = undefined;
                    post({ command: 'reminder', text });
                }, wait);
            },
        ),
    );

    const onPanelReady = (
        stillFocusing: boolean,
        reportedReward: number,
        source: FocusSurface,
    ) => {
        if (reportedReward === focusId && focusId > 0) {
            noteGranted(reportedReward);
        }
        if (alreadyGranted()) {
            clearFocusTimer();
            if (focus.running) {
                focus.cancel();
            }
            if (focusEndsAt !== undefined) {
                rememberFocus(undefined, focusId);
            }
            if (stillFocusing) {
                post({ command: 'focus-cancel', target: source });
            }
            return;
        }
        const decision = focusResume(focusEndsAt, Date.now(), stillFocusing);
        if (decision === 'resume' && focusEndsAt !== undefined) {
            if (!focus.running && focus.start()) {
                armFocus(focusEndsAt);
            }
            post({ command: 'focus-start', target: source });
            return;
        }
        if (decision === 'complete') {
            const audience = focusRewardAudience(rewardHost, source);
            if (audience === 'ignore') {
                return;
            }
            if (audience === 'pin') {
                pinHost(source);
            }
            clearFocusTimer();
            if (focus.running) {
                focus.complete();
            }
            keepDue();
            postFocusComplete();
        }
    };

    const onFocusRewarded = (rewardId: number) => {
        noteGranted(rewardId);
    };

    context.subscriptions.push({
        dispose: () => {
            clearFocusTimer();
            if (reminderTimer !== undefined) {
                clearTimeout(reminderTimer);
                reminderTimer = undefined;
            }
        },
    });

    return { onPanelReady, onFocusRewarded };
}
