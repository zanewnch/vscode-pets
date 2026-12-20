import * as vscode from 'vscode';
import {
    classifyTaskGroup,
    durationMs,
    FOCUS_MINUTES,
    focusDeliveryTarget,
    focusFeedTarget,
    focusResume,
    focusStartDecision,
    focusSurfaceAction,
    focusTreatClaim,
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
}) => boolean;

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
const FOCUS_FED_KEY = 'vscode-pets.focusFed';
const FOCUS_OWNER_KEY = 'vscode-pets.focusOwner';
const FOCUS_TREAT_KEY = 'vscode-pets.focusTreat';
const FOCUS_SURFACES: readonly FocusSurface[] = ['explorer', 'panel'];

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
    reachableSurfaces: () => readonly FocusSurface[],
): {
    onPanelReady: (
        stillFocusing: boolean,
        reportedReward: number,
        source: FocusSurface,
        holdsTreat: boolean | undefined,
    ) => void;
    onFocusRewarded: (
        rewardId: number,
        source: FocusSurface,
        holdsTreat: boolean | undefined,
    ) => void;
    onTreatFed: (source: FocusSurface, rewardId: number) => void;
    onTreatMissed: (rewardId: number) => void;
} {
    const runs = new RunTracker();
    const focus = new SingleTimer();
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    let reminderTimer: ReturnType<typeof setTimeout> | undefined;
    let focusEndsAt = storedNumber(context.globalState.get(FOCUS_ENDS_KEY));
    let focusId = storedNumber(context.globalState.get(FOCUS_ID_KEY)) ?? 0;
    let focusGranted =
        storedNumber(context.globalState.get(FOCUS_GRANTED_KEY)) ?? 0;
    let treatFedId = storedNumber(context.globalState.get(FOCUS_FED_KEY)) ?? 0;
    const storedHost = context.globalState.get(FOCUS_HOST_KEY);
    let rewardHost: FocusSurface | undefined =
        storedHost === 'explorer' || storedHost === 'panel'
            ? storedHost
            : undefined;
    const storedOwner = context.globalState.get(FOCUS_OWNER_KEY);
    const storedTreat =
        storedNumber(context.globalState.get(FOCUS_TREAT_KEY)) ?? 0;
    let treatOwner: FocusSurface | undefined =
        storedTreat > 0 &&
        storedTreat !== treatFedId &&
        (storedOwner === 'explorer' || storedOwner === 'panel')
            ? storedOwner
            : undefined;
    let treatRewardId = treatOwner === undefined ? 0 : storedTreat;
    let movingRewardId = 0;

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

    const alreadyGranted = () => focusId > 0 && focusGranted === focusId;

    const postTo = (
        command: string,
        target: FocusSurface,
        text?: string,
    ): boolean => post({ command, text, target }) === true;

    const releaseOthers = (keep: FocusSurface | undefined) => {
        for (const surface of FOCUS_SURFACES) {
            if (surface !== keep) {
                postTo('focus-cancel', surface);
            }
        }
    };

    const pinHost = (source: FocusSurface) => {
        rewardHost = source;
        void context.globalState.update(FOCUS_HOST_KEY, source);
    };

    const clearHost = () => {
        rewardHost = undefined;
        void context.globalState.update(FOCUS_HOST_KEY, undefined);
    };

    const hostReachable = (source: FocusSurface): boolean => {
        if (rewardHost === undefined) {
            return false;
        }
        if (rewardHost === source) {
            return true;
        }
        return reachableSurfaces().includes(rewardHost);
    };

    const rememberOwner = (source: FocusSurface, rewardId: number) => {
        treatOwner = source;
        treatRewardId = rewardId;
        void context.globalState.update(FOCUS_OWNER_KEY, source);
        void context.globalState.update(FOCUS_TREAT_KEY, rewardId);
    };

    const clearOwner = () => {
        treatOwner = undefined;
        treatRewardId = 0;
        void context.globalState.update(FOCUS_OWNER_KEY, undefined);
        void context.globalState.update(FOCUS_TREAT_KEY, undefined);
    };

    const noteGranted = (
        rewardId: number,
        source: FocusSurface,
        holdsTreat: boolean | undefined,
    ) => {
        if (!Number.isInteger(rewardId) || rewardId <= 0) {
            return;
        }
        if (focusGranted !== rewardId) {
            if (rewardId !== focusId) {
                return;
            }
            focusGranted = rewardId;
            void context.globalState.update(FOCUS_GRANTED_KEY, rewardId);
            if (holdsTreat !== false) {
                rememberOwner(source, rewardId);
            }
            clearFocusTimer();
            if (focus.running) {
                focus.cancel();
            }
            if (focusEndsAt !== undefined) {
                rememberFocus(undefined, focusId);
            }
            clearHost();
            return;
        }
        if (holdsTreat === undefined) {
            return;
        }
        const claim = focusTreatClaim(
            treatOwner,
            source,
            holdsTreat,
            treatFedId === rewardId,
        );
        if (claim === 'adopt') {
            rememberOwner(source, rewardId);
            return;
        }
        if (claim === 'forget') {
            postTo('forget-reward', source, String(rewardId));
        }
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

    const deliverReward = (): boolean => {
        const target = focusDeliveryTarget(rewardHost, reachableSurfaces());
        if (target === undefined) {
            return false;
        }
        if (target !== rewardHost) {
            pinHost(target);
        }
        const posted = postTo(
            'focus-complete',
            target,
            focusId > 0 ? String(focusId) : undefined,
        );
        releaseOthers(target);
        return posted;
    };

    const armFocus = (endsAt: number) => {
        clearFocusTimer();
        const wait = Math.max(0, endsAt - Date.now());
        focusTimer = setTimeout(() => {
            focusTimer = undefined;
            if (focus.complete()) {
                keepDue();
                deliverReward();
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
                const opened = deliverReward();
                void vscode.window.showInformationMessage(
                    opened ? '先收下這次的點心' : '先打開寵物',
                );
                return;
            }
            const target = focusDeliveryTarget(undefined, reachableSurfaces());
            if (target === undefined) {
                void vscode.window.showInformationMessage('先打開寵物');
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
            pinHost(target);
            postTo('focus-start', target);
            releaseOthers(target);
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
                if (!deliverReward()) {
                    void vscode.window.showInformationMessage('先打開寵物');
                }
                return;
            }
            rememberFocus(undefined, focusId);
            clearHost();
            for (const surface of FOCUS_SURFACES) {
                postTo('focus-cancel', surface);
            }
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.feed-treat', () => {
            const live = reachableSurfaces();
            const due =
                !alreadyGranted() &&
                typeof focusEndsAt === 'number' &&
                focusEndsAt <= Date.now();
            if (due) {
                const target = focusDeliveryTarget(rewardHost, live);
                if (target === undefined) {
                    void vscode.window.showInformationMessage('先打開寵物');
                    return;
                }
                if (target !== rewardHost) {
                    pinHost(target);
                }
                postTo(
                    'focus-complete',
                    target,
                    focusId > 0 ? String(focusId) : undefined,
                );
                releaseOthers(target);
                postTo('feed-treat', target);
                return;
            }
            const feeding = focusFeedTarget(
                treatOwner,
                treatRewardId,
                treatFedId,
                movingRewardId,
                live,
            );
            if (feeding.action === 'closed') {
                void vscode.window.showInformationMessage('先打開寵物');
                return;
            }
            if (feeding.action === 'wait' || feeding.surface === undefined) {
                return;
            }
            if (feeding.action === 'move') {
                movingRewardId = treatRewardId;
                const posted = postTo(
                    'feed-held-treat',
                    feeding.surface,
                    String(treatRewardId),
                );
                if (!posted) {
                    movingRewardId = 0;
                }
                return;
            }
            postTo('feed-treat', feeding.surface);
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
        holdsTreat: boolean | undefined,
    ) => {
        if (
            reportedReward > 0 &&
            (reportedReward === focusId || reportedReward === focusGranted)
        ) {
            noteGranted(reportedReward, source, holdsTreat);
        }
        if (alreadyGranted()) {
            if (stillFocusing) {
                postTo('focus-cancel', source);
            }
            releaseOthers(source);
            return;
        }
        const decision = focusResume(focusEndsAt, Date.now(), stillFocusing);
        const action = focusSurfaceAction(
            decision,
            rewardHost,
            source,
            hostReachable(source),
        );
        if (action === 'ignore') {
            return;
        }
        if (action === 'release') {
            postTo('focus-cancel', source);
            return;
        }
        if (action === 'resume' && focusEndsAt !== undefined) {
            if (rewardHost !== source) {
                pinHost(source);
            }
            if (!focus.running && focus.start()) {
                armFocus(focusEndsAt);
            }
            postTo('focus-start', source);
            releaseOthers(source);
            return;
        }
        if (action === 'reward') {
            pinHost(source);
            clearFocusTimer();
            if (focus.running) {
                focus.complete();
            }
            keepDue();
            postTo(
                'focus-complete',
                source,
                focusId > 0 ? String(focusId) : undefined,
            );
            releaseOthers(source);
        }
    };

    const onFocusRewarded = (
        rewardId: number,
        source: FocusSurface,
        holdsTreat: boolean | undefined,
    ) => {
        noteGranted(rewardId, source, holdsTreat);
    };

    const onTreatFed = (source: FocusSurface, rewardId: number) => {
        if (!Number.isInteger(rewardId) || rewardId <= 0) {
            return;
        }
        if (rewardId !== treatRewardId && rewardId !== focusGranted) {
            return;
        }
        if (treatFedId === rewardId) {
            return;
        }
        if (
            treatOwner !== undefined &&
            treatOwner !== source &&
            treatRewardId === rewardId
        ) {
            postTo('forget-reward', treatOwner, String(rewardId));
        }
        treatFedId = rewardId;
        void context.globalState.update(FOCUS_FED_KEY, rewardId);
        if (movingRewardId === rewardId) {
            movingRewardId = 0;
        }
        if (treatRewardId === rewardId) {
            clearOwner();
        }
    };

    const onTreatMissed = (rewardId: number) => {
        if (movingRewardId === rewardId) {
            movingRewardId = 0;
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

    return { onPanelReady, onFocusRewarded, onTreatFed, onTreatMissed };
}
