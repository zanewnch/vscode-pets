import * as vscode from 'vscode';
import {
    classifyTaskGroup,
    durationMs,
    FOCUS_MINUTES,
    localReactionMessage,
    LocalReaction,
    normalizeReminder,
    shellLooksLikeTest,
    TaskReactions,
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
): void {
    const tasks = new TaskReactions();
    const focus = new SingleTimer();
    const testShells = new Set<object>();
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    let reminderTimer: ReturnType<typeof setTimeout> | undefined;

    const clearFocusTimer = () => {
        if (focusTimer !== undefined) {
            clearTimeout(focusTimer);
            focusTimer = undefined;
        }
    };

    context.subscriptions.push(
        vscode.tasks.onDidStartTask((event) => {
            postReaction(
                post,
                tasks.onSignal(taskSignal(event.execution.task, 'start')),
            );
        }),
    );
    context.subscriptions.push(
        vscode.tasks.onDidEndTaskProcess((event) => {
            postReaction(
                post,
                tasks.onSignal(
                    taskSignal(
                        event.execution.task,
                        'process-end',
                        event.exitCode,
                    ),
                ),
            );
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
                testShells.add(event.execution);
                postReaction(post, 'test');
            }),
        );
    }
    if (shellWindow.onDidEndTerminalShellExecution) {
        context.subscriptions.push(
            shellWindow.onDidEndTerminalShellExecution((event) => {
                if (!testShells.delete(event.execution)) {
                    return;
                }
                if (typeof event.exitCode !== 'number') {
                    return;
                }
                postReaction(post, event.exitCode === 0 ? 'success' : 'fail');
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

    context.subscriptions.push({
        dispose: () => {
            clearFocusTimer();
            if (reminderTimer !== undefined) {
                clearTimeout(reminderTimer);
                reminderTimer = undefined;
            }
        },
    });
}
