import * as vscode from 'vscode';
import {
    classifyTaskGroup,
    durationMs,
    FOCUS_MINUTES,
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
}) => void;

type ShellStartEvent = {
    execution: { commandLine?: { value?: string } };
};

type ShellEndEvent = {
    execution: object;
    exitCode: number | undefined;
};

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
): { onPanelReady: () => void } {
    const runs = new RunTracker();
    const focus = new SingleTimer();
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    let reminderTimer: ReturnType<typeof setTimeout> | undefined;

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
            if (focus.running) {
                void vscode.window.showInformationMessage('已經在專注');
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
            post({ command: 'focus-start' });
            focusTimer = setTimeout(() => {
                focusTimer = undefined;
                if (focus.complete()) {
                    post({ command: 'focus-complete' });
                }
            }, wait);
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.cancel-focus', () => {
            if (!focus.cancel()) {
                void vscode.window.showInformationMessage('現在沒有專注');
                return;
            }
            clearFocusTimer();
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

    const onPanelReady = () => {
        if (focus.running) {
            post({ command: 'focus-start' });
        }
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

    return { onPanelReady };
}
