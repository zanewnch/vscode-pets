import * as assert from 'assert';
import * as vscode from 'vscode';
import { PetColor, PetSize, PetType } from '../../common/types';
import { BallState, setPointerClientX, States } from '../../panel/states';
import * as pets from '../../panel/pets';
import { LEDGE } from '../../panel/ledge';
import {
    BUBBLE_DONE,
    BUBBLE_SICK,
    BUBBLE_YUM,
    emptyContent,
    landingSurface,
    parseContentFiles,
    SATIETY_LOW,
    setActiveContent,
    treatById,
    WORK_AFFECTION,
    PUT_DOWN_AFFECTION,
} from '../../panel/care';
import { bindDogCare } from '../../panel/care-input';
import {
    ENERGY_MS_PER_POINT,
    SATIETY_MS_PER_POINT,
    VITAL_START,
    VitalsPet,
} from '../../panel/vitals';
import {
    dynamicThrowOff,
    dynamicThrowOn,
    setupBallThrowing,
} from '../../panel/ball';
import { PetElement } from '../../panel/pets';

const BLACK_HELLO = 'Woof! Exclusive companion for Zane and Luna! 🐾';
const PUDDING_HELLO = 'Purin~ Exclusive companion for Zane and Luna! 🍮';

function createDog(type: PetType = PetType.blackDog) {
    const image = document.createElement('img') as HTMLImageElement;
    const speech = document.createElement('div') as HTMLDivElement;
    const collision = document.createElement('div') as HTMLDivElement;
    const color = type === PetType.blackDog ? PetColor.black : PetColor.yellow;
    const pet = pets.createPet(
        type,
        image,
        collision,
        speech,
        PetSize.small,
        100,
        0,
        `media/${type}/${color}`,
        0,
        'Tester',
    );
    if (!(pet instanceof VitalsPet)) {
        throw new Error('expected 小黑狗 or 布丁狗');
    }
    return { pet, image, speech, collision, color };
}

function frames(pet: VitalsPet, count: number) {
    for (let i = 0; i < count; i++) {
        pet.nextFrame();
    }
}

suite('VPet care', () => {
    teardown(() => {
        setPointerClientX(undefined);
        setActiveContent(emptyContent());
        dynamicThrowOff();
    });

    test('greetings stay the two original lines', () => {
        const black = createDog(PetType.blackDog);
        const pudding = createDog(PetType.puddingDog);
        const biscuit = treatById('biscuit');
        if (!biscuit) {
            throw new Error('missing biscuit');
        }
        black.pet.feed(biscuit);
        black.pet.speak();
        black.pet.startWork(60_000);
        pudding.pet.vitals.satiety = SATIETY_LOW - 1;
        pudding.pet.nextFrame();
        assert.strictEqual(black.pet.hello, BLACK_HELLO);
        assert.strictEqual(pudding.pet.hello, PUDDING_HELLO);
    });

    test('feeding plays the swipe GIF, says 好吃, and raises 飽食', () => {
        for (const type of [PetType.blackDog, PetType.puddingDog]) {
            const { pet, image, speech } = createDog(type);
            const before = pet.vitals.satiety;
            const biscuit = treatById('biscuit');
            assert.ok(biscuit);
            assert.ok(pet.feed(biscuit));
            assert.strictEqual(speech.textContent, BUBBLE_YUM);
            assert.strictEqual(pet.vitals.satiety, before + biscuit.satiety);
            assert.strictEqual(pet.vitals.thirst, 50);
            pet.nextFrame();
            assert.ok(image.src.endsWith('_swipe_8fps.gif'));
            assert.ok(!image.src.includes('vup'));
            assert.strictEqual(
                pet.hello,
                type === PetType.blackDog ? BLACK_HELLO : PUDDING_HELLO,
            );
        }
    });

    test('water lowers 口渴 and still raises 飽食', () => {
        const { pet } = createDog();
        const water = treatById('water');
        assert.ok(water);
        pet.feed(water);
        assert.strictEqual(pet.vitals.satiety, VITAL_START + water.satiety);
        assert.strictEqual(pet.vitals.thirst, 50 + water.thirst);
    });

    test('low 飽食 lies down, says 不舒服, and ignores the ball and the cursor', () => {
        const { pet, image, speech } = createDog();
        pet.vitals.satiety = SATIETY_LOW - 1;
        const ball = new BallState(0, 0, 0, 0);
        const canvas = document.createElement('canvas') as HTMLCanvasElement;
        pet.chase(ball, canvas);
        assert.notStrictEqual(pet.currentStateEnum, States.chase);
        setPointerClientX(0);
        pet.nextFrame();
        assert.ok(image.src.endsWith('_lie_8fps.gif'));
        assert.strictEqual(speech.textContent, BUBBLE_SICK);
        assert.strictEqual(pet.canChase, false);
        assert.strictEqual(pet.canSwipe, false);
        assert.notStrictEqual(pet.currentStateEnum, States.chaseCursor);
        assert.strictEqual(pet.startWork(60_000), false);
        assert.strictEqual(pet.startClimb(), false);
        assert.strictEqual(pet.hello, BLACK_HELLO);
    });

    test('one snack leaves the low band and the dog can chase again', () => {
        const { pet } = createDog();
        pet.vitals.satiety = 0;
        pet.vitals.health = 80;
        const biscuit = treatById('biscuit');
        assert.ok(biscuit);
        pet.feed(biscuit);
        assert.ok(pet.vitals.satiety >= SATIETY_LOW);
        assert.strictEqual(pet.vitals.health, 90);
        frames(pet, 20);
        assert.strictEqual(pet.canChase, true);
        assert.notStrictEqual(pet.currentStateEnum, States.swipe);
        setPointerClientX(0);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
    });

    test('a small drink does not clear illness', () => {
        const { pet, image } = createDog();
        pet.vitals.satiety = 0;
        const water = treatById('water');
        assert.ok(water);
        pet.feed(water);
        assert.ok(pet.vitals.satiety < SATIETY_LOW);
        pet.nextFrame();
        assert.ok(image.src.endsWith('_swipe_8fps.gif'));
        frames(pet, 20);
        assert.strictEqual(pet.canChase, false);
        assert.ok(image.src.endsWith('_lie_8fps.gif'));
    });

    test('work holds the idle GIF, then says 做完了 and pays 好感, 金錢, and 等級', () => {
        const { pet, image } = createDog();
        assert.ok(pet.startWork(60_000));
        assert.strictEqual(pet.canChase, false);
        assert.strictEqual(pet.canSwipe, false);
        pet.nextFrame();
        assert.ok(image.src.endsWith('_idle_8fps.gif'));
        assert.ok(!image.src.includes('wallclimb'));
        pet.vitals.spendWork(ENERGY_MS_PER_POINT);
        assert.strictEqual(pet.vitals.energy, VITAL_START - 1);

        const finished = createDog();
        const started = Date.now();
        assert.ok(finished.pet.startWork(10 * 60_000, started - 10 * 60_000));
        finished.pet.nextFrame();
        assert.strictEqual(finished.speech.textContent, BUBBLE_DONE);
        assert.strictEqual(
            finished.pet.vitals.affection,
            VITAL_START + WORK_AFFECTION,
        );
        assert.strictEqual(finished.pet.vitals.money, 10);
        assert.strictEqual(finished.pet.vitals.level, 2);
        assert.strictEqual(finished.pet.canChase, true);
        assert.strictEqual(finished.pet.hello, BLACK_HELLO);

        const restored = createDog();
        restored.pet.recoverState(finished.pet.getState());
        assert.strictEqual(restored.pet.vitals.money, 10);
        assert.strictEqual(restored.pet.vitals.level, 2);
        assert.strictEqual(
            restored.pet.vitals.affection,
            VITAL_START + WORK_AFFECTION,
        );
    });

    test('pickup drops onto the ledge or the floor and raises 好感 once', () => {
        const ledge = createDog();
        assert.deepStrictEqual(landingSurface(100, 0, 400, 0), {
            bottom: LEDGE.bottom,
            ledge: true,
        });
        assert.ok(ledge.pet.dropCarry(100, 400) === false);
        assert.ok(ledge.pet.beginCarry(100, 400));
        ledge.pet.dragCarry(100, 400);
        assert.ok(ledge.pet.dropCarry(100, 400));
        ledge.pet.nextFrame();
        assert.ok(ledge.image.src.endsWith('_idle_8fps.gif'));
        assert.ok(!ledge.image.src.includes('fall_from_grab'));
        frames(ledge.pet, 80);
        assert.strictEqual(ledge.pet.bottom, LEDGE.bottom);
        assert.strictEqual(ledge.pet.isOnLedge, true);
        assert.strictEqual(ledge.pet.surface.bottom, LEDGE.bottom);
        assert.strictEqual(
            ledge.pet.vitals.affection,
            VITAL_START + PUT_DOWN_AFFECTION,
        );

        const floor = createDog();
        floor.pet.beginCarry(10, 400);
        floor.pet.dropCarry(10, 400);
        frames(floor.pet, 100);
        assert.strictEqual(floor.pet.bottom, 0);
        assert.strictEqual(floor.pet.isOnLedge, false);
        assert.strictEqual(floor.pet.hello, BLACK_HELLO);
    });

    test('climb uses the walk GIF and stays on the ledge', () => {
        const { pet, image } = createDog();
        assert.ok(pet.startClimb());
        pet.nextFrame();
        assert.ok(image.src.endsWith('_walk_8fps.gif'));
        assert.ok(!image.src.includes('wallclimb'));
        assert.ok(!image.src.includes('wallgrab'));
        for (let i = 0; i < 400 && !pet.isOnLedge; i++) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.isOnLedge, true);
        assert.strictEqual(pet.bottom, LEDGE.bottom);
        assert.strictEqual(pet.startClimb(), false);
        const saved = pet.getState();
        const restored = createDog();
        restored.pet.recoverState(saved);
        assert.strictEqual(restored.pet.isOnLedge, true);
        assert.strictEqual(restored.pet.bottom, LEDGE.bottom);
    });

    test('a click says a short line, and a content folder replaces that line', () => {
        const { pet, speech, collision } = createDog();
        bindDogCare(collision, pet);
        collision.dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        );
        assert.strictEqual(speech.textContent, '在這邊');
        assert.strictEqual(pet.hello, BLACK_HELLO);

        const slot = parseContentFiles([
            { name: 'speech.txt', text: '窗邊\n第二句\n' },
            {
                name: 'plugin.js',
                text: 'while (true) { throw new Error("no"); }',
            },
            { name: 'items.txt', text: '蘋果 🍎\n骨頭' },
            {
                name: 'behavior.json',
                text: '{"speech":["行為一句"],"items":["玩具"],"run":"process.exit(1)"}',
            },
        ]);
        assert.deepStrictEqual(slot.phrases, ['窗邊', '第二句', '行為一句']);
        assert.deepStrictEqual(slot.items, [
            { name: '蘋果', emoji: '🍎' },
            { name: '骨頭', emoji: '🍪' },
            { name: '玩具', emoji: '🍪' },
        ]);
        assert.ok(!slot.phrases.some((line) => line.includes('process')));
        setActiveContent(slot);
        const fed = createDog();
        fed.pet.speak();
        assert.strictEqual(fed.speech.textContent, '窗邊');
        fed.pet.speak();
        assert.strictEqual(fed.speech.textContent, '第二句');
        const apple = treatById('slot-0');
        assert.ok(apple);
        assert.strictEqual(apple.name, '蘋果');
        const before = fed.pet.vitals.satiety;
        assert.ok(fed.pet.feed(apple));
        assert.strictEqual(fed.speech.textContent, BUBBLE_YUM);
        assert.strictEqual(fed.pet.vitals.satiety, before + apple.satiety);
        assert.strictEqual(fed.pet.hello, BLACK_HELLO);
        assert.strictEqual(fed.pet.sequence.startingState, States.sitIdle);
        assert.strictEqual(pet.hello, BLACK_HELLO);
        assert.strictEqual(speech.textContent, '在這邊');
    });

    test('a drag does not throw the ball, and a click is not a throw', () => {
        const { pet, collision, color } = createDog();
        const canvas = document.createElement('canvas');
        canvas.id = 'care-ball-canvas';
        document.body.appendChild(canvas);
        setupBallThrowing(canvas.id, PetSize.small, 0);
        const element = new PetElement(
            document.createElement('img'),
            collision,
            document.createElement('div'),
            pet,
            color,
            PetType.blackDog,
        );
        dynamicThrowOn([element]);
        bindDogCare(collision, pet);
        document.body.appendChild(collision);
        collision.dispatchEvent(
            new window.MouseEvent('mousedown', {
                bubbles: true,
                clientX: 100,
                clientY: 40,
            }),
        );
        assert.notStrictEqual(pet.currentStateEnum, States.chase);
        window.dispatchEvent(
            new window.MouseEvent('mouseup', {
                bubbles: true,
                clientX: 100,
                clientY: 40,
            }),
        );
        collision.remove();
        canvas.remove();
    });

    test('口渴 rises with hidden time, 健康 falls only while ill, 金錢 stays', () => {
        const healthy = createDog();
        const stored = healthy.pet.vitals.snapshot().vitalsUpdatedAt;
        if (stored === undefined) {
            throw new Error('missing clock');
        }
        healthy.pet.vitals.catchUpSatiety(stored + 2 * SATIETY_MS_PER_POINT);
        assert.strictEqual(healthy.pet.vitals.thirst, 52);
        assert.strictEqual(healthy.pet.vitals.health, 100);
        assert.strictEqual(healthy.pet.vitals.money, 0);
        assert.strictEqual(healthy.pet.vitals.level, 1);
        assert.strictEqual(healthy.pet.vitals.affection, VITAL_START);

        const sick = createDog();
        sick.pet.vitals.satiety = 10;
        const sickAt = sick.pet.vitals.snapshot().vitalsUpdatedAt;
        if (sickAt === undefined) {
            throw new Error('missing clock');
        }
        sick.pet.vitals.catchUpSatiety(sickAt + 2 * SATIETY_MS_PER_POINT);
        assert.strictEqual(sick.pet.vitals.satiety, 8);
        assert.strictEqual(sick.pet.vitals.health, 98);
        assert.strictEqual(sick.pet.vitals.money, 0);
        assert.strictEqual(sick.pet.vitals.affection, VITAL_START);
        assert.strictEqual(sick.pet.vitals.energy, VITAL_START);
    });

    test('reload keeps a cat on the ledge when the save has no flag', () => {
        const image = document.createElement('img') as HTMLImageElement;
        const cat = pets.createPet(
            PetType.cat,
            image,
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            100,
            LEDGE.bottom,
            'media/cat/brown',
            0,
            'Whiskers',
        );
        cat.considerLedge(false);
        assert.strictEqual(cat.isOnLedge, true);
        cat.recoverState({ currentStateEnum: States.sitIdle });
        assert.strictEqual(cat.isOnLedge, true);
        assert.strictEqual(cat.bottom, LEDGE.bottom);
    });

    test('a reload counts hidden 口渴 and 健康, and health waits for the low band', () => {
        const start = 5_000_000;
        const { pet } = createDog();
        pet.vitals.restore(
            {
                satiety: 10,
                energy: 70,
                affection: 15,
                thirst: 40,
                health: 90,
                money: 3,
                level: 2,
                vitalsUpdatedAt: start,
            },
            start + 2 * SATIETY_MS_PER_POINT,
        );
        assert.strictEqual(pet.vitals.satiety, 8);
        assert.strictEqual(pet.vitals.thirst, 42);
        assert.strictEqual(pet.vitals.health, 88);
        assert.strictEqual(pet.vitals.energy, 70);
        assert.strictEqual(pet.vitals.affection, 15);
        assert.strictEqual(pet.vitals.money, 3);
        assert.strictEqual(pet.vitals.level, 2);

        const crossing = createDog();
        crossing.pet.vitals.satiety = 50;
        crossing.pet.vitals.health = 100;
        crossing.pet.vitals.advance(40 * SATIETY_MS_PER_POINT, 'idle', 0);
        assert.strictEqual(crossing.pet.vitals.satiety, 10);
        // 31 minutes to reach 19, then 9 minutes ill.
        assert.strictEqual(crossing.pet.vitals.health, 91);

        const edge = createDog();
        edge.pet.vitals.satiety = SATIETY_LOW;
        edge.pet.vitals.health = 100;
        edge.pet.vitals.advance(SATIETY_MS_PER_POINT, 'idle', 0);
        assert.strictEqual(edge.pet.vitals.satiety, SATIETY_LOW - 1);
        assert.strictEqual(edge.pet.vitals.health, 100);
        edge.pet.vitals.advance(SATIETY_MS_PER_POINT, 'idle', 0);
        assert.strictEqual(edge.pet.vitals.satiety, SATIETY_LOW - 2);
        assert.strictEqual(edge.pet.vitals.health, 99);
    });

    test('other pets do not gain these numbers', () => {
        const image = document.createElement('img') as HTMLImageElement;
        const cat = pets.createPet(
            PetType.cat,
            image,
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            0,
            0,
            'media/cat/brown',
            0,
            'Whiskers',
        );
        assert.ok(!(cat instanceof VitalsPet));
        assert.strictEqual(cat.getState().thirst, undefined);
        assert.strictEqual(cat.getState().health, undefined);
        assert.strictEqual(cat.getState().money, undefined);
        assert.strictEqual(cat.getState().level, undefined);
    });

    test('care commands are registered', async () => {
        await vscode.extensions
            .getExtension('tonybaloney.vscode-pets')
            ?.activate();
        const commands = await vscode.commands.getCommands(true);
        for (const command of [
            'vscode-pets.feed',
            'vscode-pets.work',
            'vscode-pets.climb',
            'vscode-pets.load-content',
        ]) {
            assert.ok(commands.includes(command), command);
        }
    });

    test('a behavior file that is not JSON is ignored', () => {
        const slot = parseContentFiles([
            {
                name: 'behavior.json',
                text: 'function attack() { return 1; }',
            },
            { name: 'run.exe', text: 'not text' },
        ]);
        assert.deepStrictEqual(slot, emptyContent());
    });
});
