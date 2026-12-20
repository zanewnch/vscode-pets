import * as vscode from 'vscode';
import { ColorThemeKind } from 'vscode';
import {
    PetSize,
    PetColor,
    PetType,
    ExtPosition,
    Theme,
    WebviewMessage,
    ALL_COLORS,
    ALL_PETS,
    ALL_SCALES,
    ALL_THEMES,
    EXCLUSIVE_PETS,
    EXCLUSIVE_PETS_LABEL,
} from '../common/types';
import { randomName } from '../common/names';
import * as localize from '../common/localize';
import {
    actionForEditorChange,
    editorSchemeIsUserTyping,
    normalizeBongoGamepadMode,
    BongoGamepadMode,
} from '../common/bongo';
import {
    DESK_PHRASE,
    DeskQuietClock,
    normalizeDeskSignal,
    SLEEP_AFTER_QUIET_MS,
} from '../common/desk';
import { availableColors, normalizeColor } from '../panel/pets';
import {
    FocusSurface,
    localReactionMessage,
    reminderMessage,
} from '../common/reactions';
import { registerLocalReactions } from './local-events';
import {
    ContentItem,
    ContentSlot,
    emptyContent,
    isContentFileName,
    menuTreats,
    parseContentFiles,
    WORK_CHOICES,
} from '../panel/care';

const EXTRA_PETS_KEY = 'vscode-pets.extra-pets';
const EXTRA_PETS_KEY_TYPES = EXTRA_PETS_KEY + '.types';
const EXTRA_PETS_KEY_COLORS = EXTRA_PETS_KEY + '.colors';
const EXTRA_PETS_KEY_NAMES = EXTRA_PETS_KEY + '.names';
const DEFAULT_PET_SCALE = PetSize.nano;
const DEFAULT_COLOR = PetColor.brown;
const DEFAULT_PET_TYPE = PetType.cat;
const DEFAULT_POSITION = ExtPosition.panel;
const DEFAULT_THEME = Theme.none;

export const EDITOR_TEXT_CHANGED_COMMAND = 'editor-text-changed';

/**
 * A real edit in an open editor. The message carries no text, path, or name.
 * Output channels and other hidden documents are not editors.
 */
export function messageForEditorTextChange(
    event: vscode.TextDocumentChangeEvent,
): { command: typeof EDITOR_TEXT_CHANGED_COMMAND } | undefined {
    if (event.contentChanges.length === 0) {
        return undefined;
    }
    const openInEditor = vscode.window.visibleTextEditors.some(
        (editor) => editor.document === event.document,
    );
    if (!openInEditor) {
        return undefined;
    }
    return { command: EDITOR_TEXT_CHANGED_COMMAND };
}

function postEditorTextChanged(message: { command: string }): void {
    let webview: vscode.Webview | undefined;
    try {
        webview = getWebview();
    } catch {
        return;
    }
    if (!webview) {
        return;
    }
    void webview.postMessage(message);
}

class PetQuickPickItem implements vscode.QuickPickItem {
    constructor(
        public readonly name_: string,
        public readonly type: string,
        public readonly color: string,
    ) {
        this.name = name_;
        this.label = name_;
        this.description = `${color} ${type}`;
    }

    name: string;
    label: string;
    kind?: vscode.QuickPickItemKind | undefined;
    description?: string | undefined;
    detail?: string | undefined;
    picked?: boolean | undefined;
    alwaysShow?: boolean | undefined;
    buttons?: readonly vscode.QuickInputButton[] | undefined;
}

let webviewViewProvider: PetWebviewViewProvider;
let extensionContext: vscode.ExtensionContext | undefined;
const BONGO_GAMEPAD_FORCED_KEY = 'vscode-pets.bongoGamepad.forcedUnavailable';

function getConfiguredSize(): PetSize {
    var size = vscode.workspace
        .getConfiguration('vscode-pets')
        .get<PetSize>('petSize', DEFAULT_PET_SCALE);
    if (ALL_SCALES.lastIndexOf(size) === -1) {
        size = DEFAULT_PET_SCALE;
    }
    return size;
}

function getConfiguredTheme(): Theme {
    var theme = vscode.workspace
        .getConfiguration('vscode-pets')
        .get<Theme>('theme', DEFAULT_THEME);
    if (ALL_THEMES.lastIndexOf(theme) === -1) {
        theme = DEFAULT_THEME;
    }
    return theme;
}

function getConfiguredThemeKind(): ColorThemeKind {
    return vscode.window.activeColorTheme.kind;
}

function getConfigurationPosition() {
    return vscode.workspace
        .getConfiguration('vscode-pets')
        .get<ExtPosition>('position', DEFAULT_POSITION);
}

function getThrowWithMouseConfiguration(): boolean {
    return vscode.workspace
        .getConfiguration('vscode-pets')
        .get<boolean>('throwBallWithMouse', true);
}

function getEffectsDisabledConfiguration(): boolean {
    return vscode.workspace
        .getConfiguration('vscode-pets')
        .get<boolean>('disableEffects', false);
}

function updatePanelDisableEffects(): void {
    const panel = getPetPanel();
    if (panel !== undefined) {
        panel.updateDisableEffects(getEffectsDisabledConfiguration());
    }
}

function updatePanelThrowWithMouse(): void {
    const panel = getPetPanel();
    if (panel !== undefined) {
        panel.setThrowWithMouse(getThrowWithMouseConfiguration());
    }
}

function getBongoGamepadMode(): BongoGamepadMode {
    return normalizeBongoGamepadMode(
        vscode.workspace
            .getConfiguration('vscode-pets')
            .get<string>('bongoGamepad', 'on'),
    );
}

function bongoGamepadTarget(): vscode.ConfigurationTarget {
    const inspected = vscode.workspace
        .getConfiguration('vscode-pets')
        .inspect<string>('bongoGamepad');
    if (inspected?.workspaceFolderValue !== undefined) {
        return vscode.ConfigurationTarget.WorkspaceFolder;
    }
    if (inspected?.workspaceValue !== undefined) {
        return vscode.ConfigurationTarget.Workspace;
    }
    return vscode.ConfigurationTarget.Global;
}

function postBongoToPanel(actionId: string): void {
    getPetPanel()?.showBongo(actionId);
}

function postBongoGamepadMode(): void {
    getPetPanel()?.setBongoGamepadMode(getBongoGamepadMode());
}

async function applyGamepadReport(text: string): Promise<void> {
    const available = text === 'available';
    const mode = getBongoGamepadMode();
    const forced =
        extensionContext?.globalState.get<boolean>(
            BONGO_GAMEPAD_FORCED_KEY,
            false,
        ) ?? false;
    if (!available && mode === 'on') {
        await extensionContext?.globalState.update(
            BONGO_GAMEPAD_FORCED_KEY,
            true,
        );
        await vscode.workspace
            .getConfiguration('vscode-pets')
            .update('bongoGamepad', 'unavailable', bongoGamepadTarget());
        return;
    }
    if (available && mode === 'unavailable' && forced) {
        await extensionContext?.globalState.update(
            BONGO_GAMEPAD_FORCED_KEY,
            false,
        );
        await vscode.workspace
            .getConfiguration('vscode-pets')
            .update('bongoGamepad', 'on', bongoGamepadTarget());
        return;
    }
    postBongoGamepadMode();
}

function forwardEditorTyping(event: vscode.TextDocumentChangeEvent): void {
    try {
        if (
            event.reason === vscode.TextDocumentChangeReason.Undo ||
            event.reason === vscode.TextDocumentChangeReason.Redo
        ) {
            return;
        }
        if (!editorSchemeIsUserTyping(event.document.uri.scheme)) {
            return;
        }
        const uri = event.document.uri.toString();
        const visible = vscode.window.visibleTextEditors.some(
            (editor) => editor.document.uri.toString() === uri,
        );
        if (!visible) {
            return;
        }
        const change = event.contentChanges.at(-1);
        if (!change) {
            return;
        }
        const action = actionForEditorChange({
            text: change.text,
            rangeLength: change.rangeLength,
        });
        if (!action) {
            return;
        }
        postBongoToPanel(action.id);
    } catch {
        // Keep other document listeners running if one change event is unusable.
    }
}

async function updateExtensionPositionContext() {
    await vscode.commands.executeCommand(
        'setContext',
        'vscode-pets.position',
        getConfigurationPosition(),
    );
}

export class PetSpecification {
    color: PetColor;
    type: PetType;
    size: PetSize;
    name: string;

    constructor(color: PetColor, type: PetType, size: PetSize, name?: string) {
        this.color = color;
        this.type = type;
        this.size = size;
        if (!name) {
            this.name = randomName(type);
        } else {
            this.name = name;
        }
    }

    static fromConfiguration(): PetSpecification {
        var color = vscode.workspace
            .getConfiguration('vscode-pets')
            .get<PetColor>('petColor', DEFAULT_COLOR);
        if (ALL_COLORS.lastIndexOf(color) === -1) {
            color = DEFAULT_COLOR;
        }
        var type = vscode.workspace
            .getConfiguration('vscode-pets')
            .get<PetType>('petType', DEFAULT_PET_TYPE);
        if (ALL_PETS.lastIndexOf(type) === -1) {
            type = DEFAULT_PET_TYPE;
        }

        return new PetSpecification(color, type, getConfiguredSize());
    }

    static collectionFromMemento(
        context: vscode.ExtensionContext,
        size: PetSize,
    ): PetSpecification[] {
        var contextTypes = context.globalState.get<PetType[]>(
            EXTRA_PETS_KEY_TYPES,
            [],
        );
        var contextColors = context.globalState.get<PetColor[]>(
            EXTRA_PETS_KEY_COLORS,
            [],
        );
        var contextNames = context.globalState.get<string[]>(
            EXTRA_PETS_KEY_NAMES,
            [],
        );
        var result: PetSpecification[] = new Array();
        for (let index = 0; index < contextTypes.length; index++) {
            result.push(
                new PetSpecification(
                    contextColors?.[index] ?? DEFAULT_COLOR,
                    contextTypes[index],
                    size,
                    contextNames[index],
                ),
            );
        }
        return result;
    }
}

export async function storeCollectionAsMemento(
    context: vscode.ExtensionContext,
    collection: PetSpecification[],
) {
    var contextTypes = new Array(collection.length);
    var contextColors = new Array(collection.length);
    var contextNames = new Array(collection.length);
    for (let index = 0; index < collection.length; index++) {
        contextTypes[index] = collection[index].type;
        contextColors[index] = collection[index].color;
        contextNames[index] = collection[index].name;
    }
    await context.globalState.update(EXTRA_PETS_KEY_TYPES, contextTypes);
    await context.globalState.update(EXTRA_PETS_KEY_COLORS, contextColors);
    await context.globalState.update(EXTRA_PETS_KEY_NAMES, contextNames);
    context.globalState.setKeysForSync([
        EXTRA_PETS_KEY_TYPES,
        EXTRA_PETS_KEY_COLORS,
        EXTRA_PETS_KEY_NAMES,
    ]);
}

let spawnPetStatusBar: vscode.StatusBarItem;

interface IPetInfo {
    type: PetType;
    name: string;
    color: PetColor;
}

async function handleRemovePetMessage(
    this: vscode.ExtensionContext,
    message: WebviewMessage,
) {
    var petList: IPetInfo[] = Array();
    switch (message.command) {
        case 'list-pets':
            message.text.split('\n').forEach((pet) => {
                if (!pet) {
                    return;
                }
                var parts = pet.split(',');
                petList.push({
                    type: parts[0] as PetType,
                    name: parts[1],
                    color: parts[2] as PetColor,
                });
            });
            break;
        default:
            return;
    }
    if (!petList) {
        return;
    }
    if (!petList.length) {
        await vscode.window.showErrorMessage(
            vscode.l10n.t('There are no pets to remove.'),
        );
        return;
    }
    await vscode.window
        .showQuickPick<PetQuickPickItem>(
            petList.map((val) => {
                return new PetQuickPickItem(val.name, val.type, val.color);
            }),
            {
                placeHolder: vscode.l10n.t('Select the pet to remove.'),
            },
        )
        .then(async (pet: PetQuickPickItem | undefined) => {
            if (pet) {
                const panel = getPetPanel();
                if (panel !== undefined) {
                    panel.deletePet(pet.name, pet.type, pet.color);
                    const collection = petList
                        .filter((item) => {
                            return item.name !== pet.name;
                        })
                        .map<PetSpecification>((item) => {
                            return new PetSpecification(
                                item.color,
                                item.type,
                                PetSize.medium,
                                item.name,
                            );
                        });
                    await storeCollectionAsMemento(this, collection);
                }
            }
        });
}

function getPetPanel(): IPetPanel | undefined {
    if (
        getConfigurationPosition() === ExtPosition.explorer &&
        webviewViewProvider
    ) {
        return webviewViewProvider;
    } else if (PetPanel.currentPanel) {
        return PetPanel.currentPanel;
    } else {
        return undefined;
    }
}

let extensionUri: vscode.Uri | undefined;

function readDyberSettings(): {
    followQueue: boolean;
    soundEnabled: boolean;
    soundVolume: number;
    soundFeed: string;
    soundFocus: string;
} {
    const config = vscode.workspace.getConfiguration('vscode-pets');
    return {
        followQueue: config.get<boolean>('followQueue', false),
        soundEnabled: config.get<boolean>('soundEnabled', false),
        soundVolume: config.get<number>('soundVolume', 50),
        soundFeed: config.get<string>('soundFeed', '') ?? '',
        soundFocus: config.get<string>('soundFocus', '') ?? '',
    };
}

async function soundWebviewUri(
    webview: vscode.Webview,
    filePath: string,
): Promise<{ uri: string; root?: vscode.Uri }> {
    const trimmed = filePath.trim();
    if (!trimmed) {
        return { uri: '' };
    }
    const file = vscode.Uri.file(trimmed);
    try {
        await vscode.workspace.fs.stat(file);
    } catch {
        return { uri: '' };
    }
    return {
        uri: webview.asWebviewUri(file).toString(),
        root: vscode.Uri.joinPath(file, '..'),
    };
}

async function pushDyberConfig(): Promise<void> {
    const webview = getWebview();
    if (!webview || !extensionUri) {
        return;
    }
    const settings = readDyberSettings();
    const feed = await soundWebviewUri(webview, settings.soundFeed);
    const focusSound = await soundWebviewUri(webview, settings.soundFocus);
    const roots = [vscode.Uri.joinPath(extensionUri, 'media')];
    if (feed.root) {
        roots.push(feed.root);
    }
    if (focusSound.root) {
        roots.push(focusSound.root);
    }
    webview.options = {
        enableScripts: true,
        localResourceRoots: roots,
    };
    void webview.postMessage({
        command: 'dyber-config',
        followQueue: settings.followQueue,
        soundEnabled: settings.soundEnabled,
        soundVolume: settings.soundVolume,
        feedUrl: feed.uri,
        focusUrl: focusSound.uri,
    });
}

function getWebview(): vscode.Webview | undefined {
    if (
        getConfigurationPosition() === ExtPosition.explorer &&
        webviewViewProvider
    ) {
        return webviewViewProvider.getWebview();
    } else if (PetPanel.currentPanel) {
        return PetPanel.currentPanel.getWebview();
    }
}

function postToPets(message: Record<string, unknown>): boolean {
    let webview: vscode.Webview | undefined;
    try {
        webview = getWebview();
    } catch {
        webview = undefined;
    }
    if (!webview) {
        return false;
    }
    void webview.postMessage(message);
    return true;
}

export function activate(context: vscode.ExtensionContext) {
    extensionUri = context.extensionUri;
    extensionContext = context;
    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.start', async () => {
            if (
                getConfigurationPosition() === ExtPosition.explorer &&
                webviewViewProvider
            ) {
                await vscode.commands.executeCommand('petsView.focus');
            } else {
                const spec = PetSpecification.fromConfiguration();
                PetPanel.createOrShow(
                    context.extensionUri,
                    spec.color,
                    spec.type,
                    spec.size,
                    getConfiguredTheme(),
                    getConfiguredThemeKind(),
                    getThrowWithMouseConfiguration(),
                    getEffectsDisabledConfiguration(),
                );

                if (PetPanel.currentPanel) {
                    var collection = PetSpecification.collectionFromMemento(
                        context,
                        getConfiguredSize(),
                    );
                    collection.forEach((item) => {
                        PetPanel.currentPanel?.spawnPet(item);
                    });
                    // Store the collection in the memento, incase any of the null values (e.g. name) have been set
                    await storeCollectionAsMemento(context, collection);
                }
            }
        }),
    );

    spawnPetStatusBar = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Right,
        100,
    );
    spawnPetStatusBar.command = 'vscode-pets.spawn-pet';
    context.subscriptions.push(spawnPetStatusBar);

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(updateStatusBar),
    );
    context.subscriptions.push(
        vscode.window.onDidChangeTextEditorSelection(updateStatusBar),
    );
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(forwardEditorTyping),
    );
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(
            updateExtensionPositionContext,
        ),
    );
    const deskClock = new DeskQuietClock();
    let deskSleepTimer: ReturnType<typeof setTimeout> | undefined;
    const postDeskSignal = (signal: string, text?: string) => {
        try {
            getPetPanel()?.deskSignal(signal, text);
        } catch {
            return;
        }
    };
    context.subscriptions.push({
        dispose: () => {
            if (deskSleepTimer) {
                clearTimeout(deskSleepTimer);
            }
        },
    });
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument((event) => {
            const message = messageForEditorTextChange(event);
            if (!message) {
                return;
            }
            const cleared = deskClock.noteEdit(Date.now());
            if (cleared) {
                postDeskSignal(cleared);
            }
            postEditorTextChanged(message);
            if (deskSleepTimer) {
                clearTimeout(deskSleepTimer);
            }
            deskSleepTimer = setTimeout(() => {
                const signal = deskClock.poll(Date.now());
                if (signal) {
                    postDeskSignal(signal);
                }
            }, SLEEP_AFTER_QUIET_MS);
        }),
    );
    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.desk-event',
            (signal?: unknown, text?: unknown) => {
                const normalized = normalizeDeskSignal(signal);
                if (!normalized) {
                    return;
                }
                postDeskSignal(
                    normalized,
                    typeof text === 'string' ? text : undefined,
                );
            },
        ),
    );
    updateStatusBar();

    const spec = PetSpecification.fromConfiguration();
    webviewViewProvider = new PetWebviewViewProvider(
        context.extensionUri,
        spec.color,
        spec.type,
        spec.size,
        getConfiguredTheme(),
        getConfiguredThemeKind(),
        getThrowWithMouseConfiguration(),
        getEffectsDisabledConfiguration(),
    );
    updateExtensionPositionContext().catch((e) => {
        console.error(e);
    });

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            PetWebviewViewProvider.viewType,
            webviewViewProvider,
        ),
    );

    const surfaceLive = (surface: FocusSurface): boolean => {
        if (surface === 'explorer') {
            return webviewViewProvider?.isLive() === true;
        }
        return PetPanel.currentPanel?.isLive() === true;
    };
    const reachableSurfaces = (): FocusSurface[] => {
        const preferExplorer =
            getConfigurationPosition() === ExtPosition.explorer;
        const ordered: FocusSurface[] = preferExplorer
            ? ['explorer', 'panel']
            : ['panel', 'explorer'];
        return ordered.filter((surface) => surfaceLive(surface));
    };
    const webviewFor = (surface: FocusSurface): vscode.Webview | undefined => {
        try {
            if (!surfaceLive(surface)) {
                return undefined;
            }
            if (surface === 'explorer') {
                return webviewViewProvider.getWebview();
            }
            return PetPanel.currentPanel?.getWebview();
        } catch {
            return undefined;
        }
    };

    const reactions = registerLocalReactions(
        context,
        (message) => {
            const surface = message.target ?? reachableSurfaces()[0];
            if (surface === undefined) {
                return false;
            }
            const webview = webviewFor(surface);
            if (!webview) {
                return false;
            }
            if (message.command === 'local-reaction') {
                const safe = localReactionMessage(message.reaction);
                if (!safe) {
                    return false;
                }
                void webview.postMessage(safe);
                return true;
            }
            if (message.command === 'reminder') {
                const safe = reminderMessage(message.text);
                if (!safe) {
                    return false;
                }
                void webview.postMessage(safe);
                return true;
            }
            if (message.command === 'focus-complete') {
                const rewardId = Number(message.text);
                void webview.postMessage(
                    Number.isInteger(rewardId) && rewardId > 0
                        ? {
                              command: 'focus-complete',
                              text: String(rewardId),
                          }
                        : { command: 'focus-complete' },
                );
                return true;
            }
            if (
                message.command === 'forget-reward' ||
                message.command === 'feed-held-treat'
            ) {
                const rewardId = Number(message.text);
                if (!Number.isInteger(rewardId) || rewardId <= 0) {
                    return false;
                }
                void webview.postMessage({
                    command: message.command,
                    text: String(rewardId),
                });
                return true;
            }
            if (
                message.command === 'focus-start' ||
                message.command === 'focus-cancel' ||
                message.command === 'feed-treat'
            ) {
                void webview.postMessage({ command: message.command });
                return true;
            }
            return false;
        },
        reachableSurfaces,
    );
    onPanelReady = reactions.onPanelReady;
    onFocusRewarded = reactions.onFocusRewarded;
    onTreatFed = reactions.onTreatFed;
    onTreatMissed = reactions.onTreatMissed;

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.throw-ball', () => {
            const panel = getPetPanel();
            if (panel !== undefined) {
                panel.throwBall();
            }
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.delete-pet', async () => {
            const panel = getPetPanel();
            if (panel !== undefined) {
                panel.listPets();
                getWebview()?.onDidReceiveMessage(
                    handleRemovePetMessage,
                    context,
                );
            } else {
                await createPetPlayground(context);
            }
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.roll-call', async () => {
            const panel = getPetPanel();
            if (panel !== undefined) {
                panel.rollCall();
            } else {
                await createPetPlayground(context);
            }
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.set-dog-vital',
            async () => {
                const stat = await vscode.window.showQuickPick(
                    [
                        { label: '飽食', stat: 'satiety' },
                        { label: '好感', stat: 'affection' },
                    ],
                    {
                        placeHolder: vscode.l10n.t('Which number?'),
                    },
                );
                if (!stat) {
                    return;
                }
                const raw = await vscode.window.showInputBox({
                    prompt: vscode.l10n.t('Enter a whole number from 0 to 100'),
                    value: '50',
                });
                if (raw === undefined) {
                    return;
                }
                const value = Number(raw);
                if (!Number.isFinite(value)) {
                    return;
                }
                if (
                    !postToPets({
                        command: 'set-vital',
                        stat: stat.stat,
                        value,
                    })
                ) {
                    await vscode.window.showInformationMessage(
                        vscode.l10n.t('Open the pets panel first.'),
                    );
                }
            },
        ),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.toggle-follow-queue',
            async () => {
                const config = vscode.workspace.getConfiguration('vscode-pets');
                const next = !config.get<boolean>('followQueue', false);
                await config.update(
                    'followQueue',
                    next,
                    vscode.ConfigurationTarget.Global,
                );
                await vscode.window.showInformationMessage(
                    vscode.l10n.t(
                        next
                            ? 'Pets line up behind the first pet.'
                            : 'Pets wander on their own again.',
                    ),
                );
            },
        ),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.export-pet-list',
            async () => {
                const pets = PetSpecification.collectionFromMemento(
                    context,
                    getConfiguredSize(),
                );
                const petJson = JSON.stringify(pets, null, 2);
                const fileName = `pets-${Date.now()}.json`;
                if (!vscode.workspace.workspaceFolders) {
                    await vscode.window.showErrorMessage(
                        vscode.l10n.t(
                            'You must have a folder or workspace open to export pets.',
                        ),
                    );
                    return;
                }
                const filePath = vscode.Uri.joinPath(
                    vscode.workspace.workspaceFolders[0].uri,
                    fileName,
                );
                const newUri = vscode.Uri.file(fileName).with({
                    scheme: 'untitled',
                    path: filePath.fsPath,
                });
                await vscode.workspace
                    .openTextDocument(newUri)
                    .then(async (doc) => {
                        await vscode.window
                            .showTextDocument(doc)
                            .then(async (editor) => {
                                await editor.edit((edit) => {
                                    edit.insert(
                                        new vscode.Position(0, 0),
                                        petJson,
                                    );
                                });
                            });
                    });
            },
        ),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.import-pet-list',
            async () => {
                const options: vscode.OpenDialogOptions = {
                    canSelectMany: false,
                    openLabel: 'Open pets.json',
                    filters: {
                        json: ['json'],
                    },
                };
                const fileUri = await vscode.window.showOpenDialog(options);

                if (fileUri && fileUri[0]) {
                    console.log('Selected file: ' + fileUri[0].fsPath);
                    try {
                        const fileContents = await vscode.workspace.fs.readFile(
                            fileUri[0],
                        );
                        const petsToLoad = JSON.parse(
                            String.fromCharCode.apply(
                                null,
                                Array.from(fileContents),
                            ),
                        );

                        // load the pets into the collection
                        var collection = PetSpecification.collectionFromMemento(
                            context,
                            getConfiguredSize(),
                        );
                        // fetch just the pet types
                        const panel = getPetPanel();
                        for (let i = 0; i < petsToLoad.length; i++) {
                            const pet = petsToLoad[i];
                            const petSpec = new PetSpecification(
                                normalizeColor(pet.color, pet.type),
                                pet.type,
                                pet.size,
                                pet.name,
                            );
                            collection.push(petSpec);
                            if (panel !== undefined) {
                                panel.spawnPet(petSpec);
                            }
                        }
                        await storeCollectionAsMemento(context, collection);
                    } catch (e: any) {
                        await vscode.window.showErrorMessage(
                            vscode.l10n.t(
                                'Failed to import pets: {0}',
                                e?.message,
                            ),
                        );
                    }
                }
            },
        ),
    );

    const pathExists = async (uri: vscode.Uri): Promise<boolean> => {
        try {
            await vscode.workspace.fs.stat(uri);
            return true; // File exists
        } catch {
            return false; // File doesn't exist
        }
    };

    const getPetIconPath = async (
        petType: PetType,
        color?: PetColor,
    ): Promise<vscode.ThemeIcon | vscode.Uri> => {
        if (color) {
            const colorClean = color.replace(' ', '_');
            const iconColorUri = vscode.Uri.joinPath(
                context.extensionUri,
                'media',
                petType,
                `icon_${colorClean}.png`,
            );
            if (await pathExists(iconColorUri)) {
                return iconColorUri;
            }
        }
        const iconUri = vscode.Uri.joinPath(
            context.extensionUri,
            'media',
            petType,
            'icon.png',
        );
        if (await pathExists(iconUri)) {
            return iconUri;
        }

        // No custom icon found, use fallback
        return vscode.Uri.joinPath(context.extensionUri, 'media', 'cat.svg');
    };

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.spawn-pet', async () => {
            const panel = getPetPanel();
            if (
                getConfigurationPosition() === ExtPosition.explorer &&
                webviewViewProvider
            ) {
                await vscode.commands.executeCommand('petsView.focus');
            }
            if (panel) {
                const standardPets = ALL_PETS.filter(
                    (pet) => !EXCLUSIVE_PETS.includes(pet),
                );
                const exclusiveQuickPickItems = await Promise.all(
                    localize
                        .stringListAsQuickPickItemList<PetType>([
                            ...EXCLUSIVE_PETS,
                        ])
                        .map(async (qpi) => ({
                            ...qpi,
                            description: EXCLUSIVE_PETS_LABEL,
                            iconPath: await getPetIconPath(qpi.value),
                        })),
                );
                const standardQuickPickItems = await Promise.all(
                    localize
                        .stringListAsQuickPickItemList<PetType>(standardPets)
                        .map(async (qpi) => ({
                            ...qpi,
                            iconPath: await getPetIconPath(qpi.value),
                        })),
                );
                // Create QuickPick items with Exclusive Zane & Luna section at the top
                const quickPickItems: Array<
                    vscode.QuickPickItem & { value?: PetType }
                > = [
                    {
                        label: EXCLUSIVE_PETS_LABEL,
                        kind: vscode.QuickPickItemKind.Separator,
                    },
                    ...exclusiveQuickPickItems,
                    {
                        label: vscode.l10n.t('All Pets'),
                        kind: vscode.QuickPickItemKind.Separator,
                    },
                    ...standardQuickPickItems,
                ];

                const selectedPetType = await vscode.window.showQuickPick(
                    quickPickItems,
                    {
                        placeHolder: vscode.l10n.t('Select a pet'),
                    },
                );
                if (
                    selectedPetType === undefined ||
                    selectedPetType.value === undefined
                ) {
                    console.log(
                        'Cancelled Spawning Pet - No Pet Type Selected',
                    );
                    return;
                }
                const petType = selectedPetType.value;
                var petColor: PetColor = DEFAULT_COLOR;
                const possibleColors = availableColors(petType);

                if (possibleColors.length > 1) {
                    const colorQuickPickItems = await Promise.all(
                        localize
                            .stringListAsQuickPickItemList<PetColor>(
                                possibleColors,
                            )
                            .map(async (qpi) => ({
                                ...qpi,
                                iconPath: await getPetIconPath(
                                    petType,
                                    qpi.value,
                                ),
                            })),
                    );

                    var selectedColor = await vscode.window.showQuickPick(
                        colorQuickPickItems,
                        {
                            placeHolder: vscode.l10n.t('Select a color'),
                        },
                    );
                    if (selectedColor === undefined) {
                        console.log(
                            'Cancelled Spawning Pet - No Pet Color Selected',
                        );
                        return;
                    }
                    petColor = selectedColor.value;
                } else {
                    petColor = possibleColors[0];
                }

                if (petColor === undefined) {
                    console.log(
                        'Cancelled Spawning Pet - No Pet Color Selected',
                    );
                    return;
                }

                const name = await vscode.window.showInputBox({
                    placeHolder: vscode.l10n.t('Leave blank for a random name'),
                    prompt: vscode.l10n.t('Name your pet'),
                    value: randomName(petType),
                });
                const spec = new PetSpecification(
                    petColor,
                    petType,
                    getConfiguredSize(),
                    name,
                );
                if (!spec.type || !spec.color || !spec.size) {
                    return vscode.window.showWarningMessage(
                        vscode.l10n.t('Cancelled Spawning Pet'),
                    );
                } else if (spec) {
                    panel.spawnPet(spec);
                }
                var collection = PetSpecification.collectionFromMemento(
                    context,
                    getConfiguredSize(),
                );
                collection.push(spec);
                await storeCollectionAsMemento(context, collection);
            } else {
                await createPetPlayground(context);
                await vscode.window.showInformationMessage(
                    vscode.l10n.t(
                        "A Pet Playground has been created. You can now use the 'Spawn Additional Pet' Command to add more pets.",
                    ),
                );
            }
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.change-theme',
            async () => {
                const panel = getPetPanel();
                if (
                    getConfigurationPosition() === ExtPosition.explorer &&
                    webviewViewProvider
                ) {
                    await vscode.commands.executeCommand('petsView.focus');
                }
                if (panel) {
                    const quickPickItems =
                        localize.stringListAsQuickPickItemList<Theme>(
                            ALL_THEMES,
                        );
                    const selectedTheme = await vscode.window.showQuickPick(
                        quickPickItems,
                        {
                            placeHolder: vscode.l10n.t('Select a theme'),
                        },
                    );
                    if (selectedTheme === undefined) {
                        console.log(
                            'Cancelled Changing Theme - No Theme Selected',
                        );
                        return;
                    }
                    // trigger onDidChangeConfiguration() and update the theme
                    await vscode.workspace
                        .getConfiguration('vscode-pets')
                        .update(
                            'theme',
                            selectedTheme.value,
                            vscode.ConfigurationTarget.Global,
                        );
                } else {
                    await createPetPlayground(context);
                    await vscode.window.showInformationMessage(
                        vscode.l10n.t(
                            "A Pet Playground has been created. You can now use the 'Change Theme' Command to change the theme.",
                        ),
                    );
                }
            },
        ),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.remove-all-pets',
            async () => {
                const panel = getPetPanel();
                if (panel !== undefined) {
                    panel.resetPets();
                    await storeCollectionAsMemento(context, []);
                } else {
                    await createPetPlayground(context);
                    await vscode.window.showInformationMessage(
                        vscode.l10n.t(
                            "A Pet Playground has been created. You can now use the 'Remove All Pets' Command to remove all pets.",
                        ),
                    );
                }
            },
        ),
    );

    // Listening to configuration changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(
            (e: vscode.ConfigurationChangeEvent): void => {
                if (
                    e.affectsConfiguration('vscode-pets.petColor') ||
                    e.affectsConfiguration('vscode-pets.petType') ||
                    e.affectsConfiguration('vscode-pets.petSize') ||
                    e.affectsConfiguration('vscode-pets.theme') ||
                    e.affectsConfiguration('workbench.colorTheme')
                ) {
                    const spec = PetSpecification.fromConfiguration();
                    const panel = getPetPanel();
                    if (panel) {
                        panel.updatePetColor(spec.color);
                        panel.updatePetSize(spec.size);
                        panel.updatePetType(spec.type);
                        panel.updateTheme(
                            getConfiguredTheme(),
                            getConfiguredThemeKind(),
                        );
                        panel.update();
                    }
                }

                if (e.affectsConfiguration('vscode-pets.position')) {
                    void updateExtensionPositionContext();
                }

                if (e.affectsConfiguration('vscode-pets.throwBallWithMouse')) {
                    updatePanelThrowWithMouse();
                }

                if (e.affectsConfiguration('vscode-pets.disableEffects')) {
                    updatePanelDisableEffects();
                }

                if (
                    e.affectsConfiguration('vscode-pets.followQueue') ||
                    e.affectsConfiguration('vscode-pets.soundEnabled') ||
                    e.affectsConfiguration('vscode-pets.soundVolume') ||
                    e.affectsConfiguration('vscode-pets.soundFeed') ||
                    e.affectsConfiguration('vscode-pets.soundFocus')
                ) {
                    void pushDyberConfig();
                }

                if (e.affectsConfiguration('vscode-pets.bongoGamepad')) {
                    if (getBongoGamepadMode() !== 'unavailable') {
                        void extensionContext?.globalState.update(
                            BONGO_GAMEPAD_FORCED_KEY,
                            false,
                        );
                    }
                    postBongoGamepadMode();
                }

                if (e.affectsConfiguration('vscode-pets.contentFolder')) {
                    void publishContentSlot(false);
                }
            },
        ),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.feed', async () => {
            const dog = await pickCareDog();
            if (!dog) {
                return;
            }
            const picked = await vscode.window.showQuickPick(
                menuTreats(loadedContent).map((treat) => {
                    return {
                        label: `${treat.emoji} ${treat.name}`,
                        id: treat.id,
                    };
                }),
                { placeHolder: '選點心或水' },
            );
            if (!picked) {
                return;
            }
            const panel = getPetPanel();
            panel?.sendContent(loadedContent.phrases, loadedContent.items);
            panel?.feedPet(dog.name, dog.type, dog.color, picked.id);
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.work', async () => {
            const dog = await pickCareDog();
            if (!dog) {
                return;
            }
            const picked = await vscode.window.showQuickPick(
                WORK_CHOICES.map((choice) => {
                    return { label: choice.label, ms: choice.ms };
                }),
                { placeHolder: '去工作' },
            );
            if (!picked) {
                return;
            }
            getPetPanel()?.startWork(dog.name, dog.type, dog.color, picked.ms);
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vscode-pets.climb', async () => {
            const dog = await pickCareDog();
            if (!dog) {
                return;
            }
            getPetPanel()?.climbPet(dog.name, dog.type, dog.color);
        }),
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'vscode-pets.load-content',
            async () => {
                const picked = await vscode.window.showOpenDialog({
                    canSelectFiles: false,
                    canSelectFolders: true,
                    canSelectMany: false,
                    openLabel: '載入內容槽',
                });
                const folder = picked?.[0];
                if (!folder) {
                    return;
                }
                await vscode.workspace
                    .getConfiguration('vscode-pets')
                    .update(
                        'contentFolder',
                        folder.fsPath,
                        vscode.ConfigurationTarget.Global,
                    );
                await publishContentSlot(true);
            },
        ),
    );

    if (vscode.window.registerWebviewPanelSerializer) {
        // Make sure we register a serializer in activation event
        vscode.window.registerWebviewPanelSerializer(PetPanel.viewType, {
            async deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel) {
                // Reset the webview options so we use latest uri for `localResourceRoots`.
                webviewPanel.webview.options = getWebviewOptions(
                    context.extensionUri,
                );
                const spec = PetSpecification.fromConfiguration();
                PetPanel.revive(
                    webviewPanel,
                    context.extensionUri,
                    spec.color,
                    spec.type,
                    spec.size,
                    getConfiguredTheme(),
                    getConfiguredThemeKind(),
                    getThrowWithMouseConfiguration(),
                    getEffectsDisabledConfiguration(),
                );
            },
        });
    }
}

function updateStatusBar(): void {
    spawnPetStatusBar.text = `$(squirrel)`;
    spawnPetStatusBar.tooltip = vscode.l10n.t('Spawn Pet');
    spawnPetStatusBar.show();
}

export function spawnPetDeactivate() {
    spawnPetStatusBar.dispose();
}

function getWebviewOptions(
    extensionUri: vscode.Uri,
): vscode.WebviewOptions & vscode.WebviewPanelOptions {
    return {
        // Enable javascript in the webview
        enableScripts: true,
        // And restrict the webview to only loading content from our extension's `media` directory.
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
    };
}

interface IPetPanel {
    throwBall(): void;
    feedPet(name: string, type: string, color: string, treatId: string): void;
    startWork(
        name: string,
        type: string,
        color: string,
        durationMs: number,
    ): void;
    climbPet(name: string, type: string, color: string): void;
    sendContent(phrases: string[], items: ContentItem[]): void;
    resetPets(): void;
    spawnPet(spec: PetSpecification): void;
    deletePet(petName: string, petType: string, petColor: string): void;
    listPets(): void;
    rollCall(): void;
    themeKind(): vscode.ColorThemeKind;
    throwBallWithMouse(): boolean;
    updatePetColor(newColor: PetColor): void;
    updatePetType(newType: PetType): void;
    updatePetSize(newSize: PetSize): void;
    updateTheme(newTheme: Theme, themeKind: vscode.ColorThemeKind): void;
    update(): void;
    setThrowWithMouse(newThrowWithMouse: boolean): void;
    updateDisableEffects(disableEffects: boolean): void;
    tick(): void;
    showBongo(actionId: string): void;
    setBongoGamepadMode(mode: string): void;
    dispose(): void;
    deskSignal(signal: string, text?: string): void;
}

class PetWebviewContainer implements IPetPanel {
    protected _extensionUri: vscode.Uri;
    protected _disposables: vscode.Disposable[] = [];
    protected _petColor: PetColor;
    protected _petType: PetType;
    protected _petSize: PetSize;
    protected _theme: Theme;
    protected _themeKind: vscode.ColorThemeKind;
    protected _throwBallWithMouse: boolean;
    protected _disableEffects: boolean;
    protected _tickIntervalId: NodeJS.Timeout | number | undefined;

    constructor(
        extensionUri: vscode.Uri,
        color: PetColor,
        type: PetType,
        size: PetSize,
        theme: Theme,
        themeKind: ColorThemeKind,
        throwBallWithMouse: boolean,
        disableEffects: boolean,
    ) {
        this._extensionUri = extensionUri;
        this._petColor = color;
        this._petType = type;
        this._petSize = size;
        this._theme = theme;
        this._themeKind = themeKind;
        this._throwBallWithMouse = throwBallWithMouse;
        this._disableEffects = disableEffects;
        this._tickIntervalId = setInterval(() => {
            this.tick();
        }, 100);
    }

    public petColor(): PetColor {
        return normalizeColor(this._petColor, this._petType);
    }

    public petType(): PetType {
        return this._petType;
    }

    public petSize(): PetSize {
        return this._petSize;
    }

    public theme(): Theme {
        return this._theme;
    }

    public themeKind(): vscode.ColorThemeKind {
        return this._themeKind;
    }

    public throwBallWithMouse(): boolean {
        return this._throwBallWithMouse;
    }

    public disableEffects(): boolean {
        return this._disableEffects;
    }

    public updatePetColor(newColor: PetColor) {
        this._petColor = newColor;
    }

    public updatePetType(newType: PetType) {
        this._petType = newType;
    }

    public updatePetSize(newSize: PetSize) {
        this._petSize = newSize;
    }

    public updateTheme(newTheme: Theme, themeKind: vscode.ColorThemeKind) {
        this._theme = newTheme;
        this._themeKind = themeKind;
    }

    public setThrowWithMouse(newThrowWithMouse: boolean): void {
        this._throwBallWithMouse = newThrowWithMouse;
        void this.getWebview().postMessage({
            command: 'throw-with-mouse',
            enabled: newThrowWithMouse,
        });
    }

    public updateDisableEffects(disableEffects: boolean): void {
        this._disableEffects = disableEffects;
        void this.getWebview().postMessage({
            command: 'disable-effects',
            disabled: disableEffects,
        });
    }

    public throwBall() {
        void this.getWebview().postMessage({
            command: 'throw-ball',
        });
    }

    public deskSignal(signal: string, text?: string): void {
        try {
            void this.getWebview().postMessage({
                command: 'desk-signal',
                signal,
                text,
            });
        } catch {
            return;
        }
    }

    public feedPet(name: string, type: string, color: string, treatId: string) {
        void this.getWebview().postMessage({
            command: 'feed',
            name,
            type,
            color,
            treatId,
        });
    }

    public startWork(
        name: string,
        type: string,
        color: string,
        durationMs: number,
    ) {
        void this.getWebview().postMessage({
            command: 'work',
            name,
            type,
            color,
            durationMs,
        });
    }

    public climbPet(name: string, type: string, color: string) {
        void this.getWebview().postMessage({
            command: 'climb',
            name,
            type,
            color,
        });
    }

    public sendContent(phrases: string[], items: ContentItem[]) {
        void this.getWebview().postMessage({
            command: 'content-slot',
            phrases,
            items,
        });
    }

    public resetPets(): void {
        void this.getWebview().postMessage({
            command: 'reset-pet',
        });
    }

    public spawnPet(spec: PetSpecification) {
        void this.getWebview().postMessage({
            command: 'spawn-pet',
            type: spec.type,
            color: spec.color,
            name: spec.name,
        });
        void this.getWebview().postMessage({
            command: 'set-size',
            size: spec.size,
        });
    }

    public listPets() {
        void this.getWebview().postMessage({ command: 'list-pets' });
    }

    public rollCall(): void {
        void this.getWebview().postMessage({ command: 'roll-call' });
    }

    public deletePet(petName: string, petType: string, petColor: string) {
        void this.getWebview().postMessage({
            command: 'delete-pet',
            name: petName,
            type: petType,
            color: petColor,
        });
    }

    public showBongo(actionId: string): void {
        this.postToWebview({ command: 'bongo-input', text: actionId });
    }

    public setBongoGamepadMode(mode: string): void {
        this.postToWebview({
            command: 'bongo-gamepad-mode',
            text: normalizeBongoGamepadMode(mode),
        });
    }

    private postToWebview(message: { command: string; text: string }): void {
        try {
            void this.getWebview().postMessage(message);
        } catch {
            // The pets view is not open yet.
        }
    }

    protected getWebview(): vscode.Webview {
        throw new Error('Not implemented');
    }

    protected _update() {
        const webview = this.getWebview();
        webview.html = this._getHtmlForWebview(webview);
    }

    public update() {
        this._update();
    }

    protected _getHtmlForWebview(webview: vscode.Webview) {
        // Local path to main script run in the webview
        const scriptPathOnDisk = vscode.Uri.joinPath(
            this._extensionUri,
            'media',
            'main-bundle.js',
        );

        // And the uri we use to load this script in the webview
        const scriptUri = webview.asWebviewUri(scriptPathOnDisk);

        // Local path to css styles
        const styleResetPath = vscode.Uri.joinPath(
            this._extensionUri,
            'media',
            'reset.css',
        );
        const stylesPathMainPath = vscode.Uri.joinPath(
            this._extensionUri,
            'media',
            'pets.css',
        );
        const silkScreenFontPath = webview.asWebviewUri(
            vscode.Uri.joinPath(
                this._extensionUri,
                'media',
                'Silkscreen-Regular.ttf',
            ),
        );

        // Uri to load styles into webview
        const stylesResetUri = webview.asWebviewUri(styleResetPath);
        const stylesMainUri = webview.asWebviewUri(stylesPathMainPath);

        // Get path to resource on disk
        const basePetUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'media'),
        );

        // Use a nonce to only allow specific scripts to be run
        const nonce = getNonce();

        return `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<!--
					Use a content security policy to only allow loading images from https or from our extension directory,
					and only allow scripts that have a specific nonce.
				-->
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${
                    webview.cspSource
                } 'nonce-${nonce}'; img-src ${
                    webview.cspSource
                } https:; script-src 'nonce-${nonce}';
                font-src ${webview.cspSource}; media-src ${webview.cspSource};">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<link href="${stylesResetUri}" rel="stylesheet" nonce="${nonce}">
				<link href="${stylesMainUri}" rel="stylesheet" nonce="${nonce}">
                <style nonce="${nonce}">
                @font-face {
                    font-family: 'silkscreen';
                    src: url('${silkScreenFontPath}') format('truetype');
                }
                </style>
				<title>VS Code Pets</title>
			</head>
			<body>
                <div id="petCanvasContainer">
                    <canvas id="ballCanvas"></canvas>
                    <canvas id="foregroundEffectCanvas"></canvas>
                    <canvas id="backgroundEffectCanvas"></canvas>
                </div>
				<div id="petsContainer"></div>
				<div id="foreground"></div>
                <div id="background"></div>
				<script nonce="${nonce}" src="${scriptUri}"></script>
				<script nonce="${nonce}">petApp.petPanelApp("${basePetUri}", "${this.theme()}", ${this.themeKind()}, "${this.petColor()}", "${this.petSize()}", "${this.petType()}", ${this.throwBallWithMouse()}, ${this.disableEffects()}, undefined, "${getBongoGamepadMode()}");</script>
			</body>
			</html>`;
    }

    public tick() {
        throw new Error('Not implemented');
    }

    public dispose() {
        // Dispose of all disposables
        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) {
                x.dispose();
            }
        }

        if (this._tickIntervalId) {
            clearInterval(this._tickIntervalId);
            this._tickIntervalId = undefined;
        }
    }
}

let onPanelReady: (
    stillFocusing: boolean,
    reportedReward: number,
    source: 'explorer' | 'panel',
    holdsTreat: boolean | undefined,
) => void = () => undefined;
let onFocusRewarded: (
    rewardId: number,
    source: 'explorer' | 'panel',
    holdsTreat: boolean | undefined,
) => void = () => undefined;
let onTreatFed: (source: 'explorer' | 'panel', rewardId: number) => void = () =>
    undefined;
let onTreatMissed: (rewardId: number) => void = () => undefined;

let loadedContent: ContentSlot = emptyContent();

function contentFolderPath(): string {
    return (
        vscode.workspace
            .getConfiguration('vscode-pets')
            .get<string>('contentFolder', '') ?? ''
    );
}

async function publishContentSlot(announceError: boolean): Promise<void> {
    const folder = contentFolderPath();
    if (!folder) {
        loadedContent = emptyContent();
        postLoadedContent();
        return;
    }
    try {
        loadedContent = await readContentFolder(vscode.Uri.file(folder));
        postLoadedContent();
    } catch {
        if (announceError) {
            await vscode.window.showErrorMessage('讀不到內容槽資料夾。');
        }
    }
}

async function readContentFolder(folder: vscode.Uri): Promise<ContentSlot> {
    const entries = await vscode.workspace.fs.readDirectory(folder);
    const files: { name: string; text: string }[] = [];
    for (const [name, fileType] of entries) {
        if (fileType !== vscode.FileType.File || !isContentFileName(name)) {
            continue;
        }
        const bytes = await vscode.workspace.fs.readFile(
            vscode.Uri.joinPath(folder, name),
        );
        files.push({ name, text: new TextDecoder('utf-8').decode(bytes) });
    }
    return parseContentFiles(files);
}

function postLoadedContent(): void {
    const panel = getPetPanel();
    if (!panel) {
        return;
    }
    try {
        panel.sendContent(loadedContent.phrases, loadedContent.items);
    } catch {
        // The pets view is not open yet.
    }
}

function parsePetLines(text: string): IPetInfo[] {
    const pets: IPetInfo[] = [];
    for (const line of text.split('\n')) {
        if (!line) {
            continue;
        }
        const parts = line.split(',');
        if (parts.length < 3) {
            continue;
        }
        pets.push({
            type: parts[0] as PetType,
            name: parts[1],
            color: parts[2] as PetColor,
        });
    }
    return pets;
}

function listPanelPets(): Promise<IPetInfo[]> {
    const panel = getPetPanel();
    if (!panel) {
        return Promise.resolve([]);
    }
    let webview: vscode.Webview;
    try {
        webview = getWebview() as vscode.Webview;
    } catch {
        return Promise.resolve([]);
    }
    if (!webview) {
        return Promise.resolve([]);
    }
    return new Promise((resolve) => {
        // eslint-disable-next-line prefer-const -- closed over by the listener, then assigned once
        let timer: ReturnType<typeof setTimeout> | undefined;
        const disposable = webview.onDidReceiveMessage(
            (message: WebviewMessage) => {
                if (message.command !== 'list-pets') {
                    return;
                }
                if (timer) {
                    clearTimeout(timer);
                }
                disposable.dispose();
                resolve(parsePetLines(message.text ?? ''));
            },
        );
        timer = setTimeout(() => {
            disposable.dispose();
            resolve([]);
        }, 1500);
        panel.listPets();
    });
}

async function pickCareDog(): Promise<IPetInfo | undefined> {
    const dogs = (await listPanelPets()).filter(
        (pet) =>
            pet.type === PetType.blackDog || pet.type === PetType.puddingDog,
    );
    if (dogs.length === 0) {
        await vscode.window.showInformationMessage(
            '沒有可以照顧的小黑狗或布丁狗。',
        );
        return undefined;
    }
    if (dogs.length === 1) {
        return dogs[0];
    }
    const picked = await vscode.window.showQuickPick(
        dogs.map((dog) => {
            return new PetQuickPickItem(dog.name, dog.type, dog.color);
        }),
        { placeHolder: '選一隻狗' },
    );
    if (!picked) {
        return undefined;
    }
    return {
        name: picked.name,
        type: picked.type as PetType,
        color: picked.color as PetColor,
    };
}

function handleWebviewMessage(
    message: WebviewMessage,
    source: 'explorer' | 'panel',
) {
    switch (message.command) {
        case 'panel-ready': {
            const [pose, reward, held] = message.text.split(':');
            const reported = Number(reward);
            onPanelReady(
                pose === '1',
                Number.isInteger(reported) && reported > 0 ? reported : 0,
                source,
                held === '1' ? true : held === '0' ? false : undefined,
            );
            void publishContentSlot(false);
            void pushDyberConfig();
            return;
        }
        case 'focus-rewarded': {
            const [idText, held] = message.text.split(':');
            const rewardId = Number(idText);
            onFocusRewarded(
                rewardId,
                source,
                held === '1' ? true : held === '0' ? false : undefined,
            );
            return;
        }
        case 'treat-fed':
            onTreatFed(source, Number(message.text));
            return;
        case 'treat-missed':
            onTreatMissed(Number(message.text));
            return;
        case 'alert':
            void vscode.window.showErrorMessage(message.text);
            return;
        case 'info':
            void vscode.window.showInformationMessage(message.text);
            return;
        case 'bongo-gamepad':
            void applyGamepadReport(message.text);
            return;
        case 'desk-choice':
            if (
                message.text === DESK_PHRASE.allow ||
                message.text === DESK_PHRASE.decline
            ) {
                void vscode.window.showInformationMessage(message.text);
            }
            return;
    }
}

/**
 * Manages pet coding webview panels
 */
class PetPanel extends PetWebviewContainer implements IPetPanel {
    /**
     * Track the currently panel. Only allow a single panel to exist at a time.
     */
    public static currentPanel: PetPanel | undefined;

    public static readonly viewType = 'petCoding';

    private readonly _panel: vscode.WebviewPanel;

    public static createOrShow(
        extensionUri: vscode.Uri,
        petColor: PetColor,
        petType: PetType,
        petSize: PetSize,
        theme: Theme,
        themeKind: ColorThemeKind,
        throwBallWithMouse: boolean,
        disableEffects: boolean,
    ) {
        const column = vscode.window.activeTextEditor
            ? vscode.window.activeTextEditor.viewColumn
            : undefined;
        // If we already have a panel, show it.
        if (PetPanel.currentPanel) {
            if (
                petColor === PetPanel.currentPanel.petColor() &&
                petType === PetPanel.currentPanel.petType() &&
                petSize === PetPanel.currentPanel.petSize()
            ) {
                PetPanel.currentPanel._panel.reveal(column);
                return;
            } else {
                PetPanel.currentPanel.updatePetColor(petColor);
                PetPanel.currentPanel.updatePetType(petType);
                PetPanel.currentPanel.updatePetSize(petSize);
                PetPanel.currentPanel.update();
            }
        }

        // Otherwise, create a new panel.
        const panel = vscode.window.createWebviewPanel(
            PetPanel.viewType,
            vscode.l10n.t('Pet Panel'),
            vscode.ViewColumn.Two,
            getWebviewOptions(extensionUri),
        );

        PetPanel.currentPanel = new PetPanel(
            panel,
            extensionUri,
            petColor,
            petType,
            petSize,
            theme,
            themeKind,
            throwBallWithMouse,
            disableEffects,
        );
    }

    public static revive(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        petColor: PetColor,
        petType: PetType,
        petSize: PetSize,
        theme: Theme,
        themeKind: ColorThemeKind,
        throwBallWithMouse: boolean,
        disableEffects: boolean,
    ) {
        PetPanel.currentPanel = new PetPanel(
            panel,
            extensionUri,
            petColor,
            petType,
            petSize,
            theme,
            themeKind,
            throwBallWithMouse,
            disableEffects,
        );
    }

    private constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        color: PetColor,
        type: PetType,
        size: PetSize,
        theme: Theme,
        themeKind: ColorThemeKind,
        throwBallWithMouse: boolean,
        disableEffects: boolean,
    ) {
        super(
            extensionUri,
            color,
            type,
            size,
            theme,
            themeKind,
            throwBallWithMouse,
            disableEffects,
        );

        this._panel = panel;

        // Set the webview's initial html content
        this._update();

        // Listen for when the panel is disposed
        // This happens when the user closes the panel or when the panel is closed programmatically
        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

        // Update the content based on view changes
        this._panel.onDidChangeViewState(
            () => {
                this.update();
            },
            null,
            this._disposables,
        );
        // Handle messages from the webview
        this._panel.webview.onDidReceiveMessage(
            (message) => {
                handleWebviewMessage(message, 'panel');
            },
            null,
            this._disposables,
        );
    }

    public isLive(): boolean {
        return this._panel.visible;
    }

    public tick() {
        if (this._panel.visible) {
            void this.getWebview().postMessage({ command: 'tick' });
        }
    }

    public dispose() {
        PetPanel.currentPanel = undefined;

        // Clean up our resources
        this._panel.dispose();

        super.dispose();
    }

    public update() {
        if (this._panel.visible) {
            this._update();
        }
    }

    getWebview(): vscode.Webview {
        return this._panel.webview;
    }
}

/**
 * Managers pet coding webview views (Explorer)
 */
class PetWebviewViewProvider extends PetWebviewContainer {
    public static readonly viewType = 'petsView';

    private _webviewView?: vscode.WebviewView;

    resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
        this._webviewView = webviewView;

        webviewView.webview.options = getWebviewOptions(this._extensionUri);
        webviewView.webview.onDidReceiveMessage(
            (message) => {
                handleWebviewMessage(message, 'explorer');
            },
            null,
            this._disposables,
        );
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);
    }

    public isLive(): boolean {
        return this._webviewView?.visible === true;
    }

    public tick() {
        if (this._webviewView) {
            void this.getWebview().postMessage({ command: 'tick' });
        }
    }

    getWebview(): vscode.Webview {
        if (this._webviewView === undefined) {
            throw new Error(
                vscode.l10n.t(
                    'Panel not active, make sure the pets view is visible before running this command.',
                ),
            );
        } else {
            return this._webviewView.webview;
        }
    }

    public dispose() {
        this._webviewView = undefined;
        super.dispose();
    }
}

function getNonce() {
    let text = '';
    const possible =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}

async function createPetPlayground(context: vscode.ExtensionContext) {
    const spec = PetSpecification.fromConfiguration();
    PetPanel.createOrShow(
        context.extensionUri,
        spec.color,
        spec.type,
        spec.size,
        getConfiguredTheme(),
        getConfiguredThemeKind(),
        getThrowWithMouseConfiguration(),
        getEffectsDisabledConfiguration(),
    );
    if (PetPanel.currentPanel) {
        var collection = PetSpecification.collectionFromMemento(
            context,
            getConfiguredSize(),
        );
        collection.forEach((item) => {
            PetPanel.currentPanel?.spawnPet(item);
        });
        await storeCollectionAsMemento(context, collection);
    } else {
        var collection = PetSpecification.collectionFromMemento(
            context,
            getConfiguredSize(),
        );
        collection.push(spec);
        await storeCollectionAsMemento(context, collection);
    }
}
