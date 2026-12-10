import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    DESK_PHRASE,
    DeskQuietClock,
    normalizeDeskSignal,
    permissionPrompt,
    SLEEP_AFTER_QUIET_MS,
} from '../../common/desk';

suite('Desk signal contract', () => {
    suiteSetup(async () => {
        await vscode.extensions
            .getExtension('tonybaloney.vscode-pets')
            ?.activate();
    });

    test('Normalizes event numbers and keeps permission text on the allow list', () => {
        assert.strictEqual(normalizeDeskSignal(1), 'sleep');
        assert.strictEqual(normalizeDeskSignal('8'), 'celebrate');
        assert.strictEqual(normalizeDeskSignal('think'), 'think');
        assert.strictEqual(normalizeDeskSignal('clear'), 'clear');
        assert.strictEqual(normalizeDeskSignal('helper'), 'helper');
        assert.strictEqual(normalizeDeskSignal('nope'), undefined);
        assert.strictEqual(normalizeDeskSignal(99), undefined);
        assert.strictEqual(permissionPrompt(DESK_PHRASE.ask), DESK_PHRASE.ask);
        assert.strictEqual(
            permissionPrompt('rm -rf /secret'),
            DESK_PHRASE.decide,
        );
        assert.strictEqual(permissionPrompt(undefined), DESK_PHRASE.decide);
    });

    test('Sleeps once after an edit goes quiet, and the next edit clears it', () => {
        const clock = new DeskQuietClock();
        const start = 1_000;
        assert.strictEqual(clock.poll(start), undefined);
        assert.strictEqual(clock.noteEdit(start), undefined);
        assert.strictEqual(
            clock.poll(start + SLEEP_AFTER_QUIET_MS - 1),
            undefined,
        );
        assert.strictEqual(clock.poll(start + SLEEP_AFTER_QUIET_MS), 'sleep');
        assert.strictEqual(
            clock.poll(start + SLEEP_AFTER_QUIET_MS + 10),
            undefined,
        );
        assert.strictEqual(
            clock.noteEdit(start + SLEEP_AFTER_QUIET_MS + 20),
            'clear',
        );
        assert.strictEqual(
            clock.poll(start + SLEEP_AFTER_QUIET_MS + 20),
            undefined,
        );
    });

    test('The desk command is registered and drops an unknown signal', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('vscode-pets.desk-event'));
        await vscode.commands.executeCommand(
            'vscode-pets.desk-event',
            'not-a-real-event',
            'C:\\secret\\file.ts',
        );
        await vscode.commands.executeCommand('vscode-pets.desk-event', 'build');
    });
});
