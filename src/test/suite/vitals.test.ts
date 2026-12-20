import * as assert from 'assert';
import { PetColor, PetSize, PetType } from '../../common/types';
import { BallState, IPetType, States } from '../../panel/states';
import * as pets from '../../panel/pets';
import { BlackDog } from '../../panel/pets/blackdog';
import { Cat } from '../../panel/pets/cat';
import { PuddingDog } from '../../panel/pets/puddingdog';
import {
    ENERGY_LIVE_MS,
    ENERGY_MS_PER_POINT,
    formatRollCall,
    rollCallLine,
    PetVitals,
    SATIETY_MS_PER_POINT,
    VITAL_MAX,
    VITAL_MIN,
    VITAL_START,
    VitalsPet,
} from '../../panel/vitals';

function mockPanelWindow() {
    const html = `<!DOCTYPE html><html><body>
        <div id="petsContainer"></div>
        </body></html>`;
    const jsdom = require('jsdom');
    const window = new jsdom.JSDOM(html).window;
    global.document = window.document;
    global.window = window;
    window.console = global.console;
}

mockPanelWindow();

const BLACK_HELLO = 'Woof! Exclusive companion for Zane and Luna! 🐾';
const PUDDING_HELLO = 'Purin~ Exclusive companion for Zane and Luna! 🍮';

function createPet(type: PetType, color: PetColor, name: string) {
    const image = document.createElement('img') as HTMLImageElement;
    const speech = document.createElement('div') as HTMLDivElement;
    const pet = pets.createPet(
        type,
        image,
        document.createElement('div') as HTMLDivElement,
        speech,
        PetSize.small,
        100,
        0,
        `media/${type}/${color}`,
        0,
        name,
    );
    return { pet, image };
}

function asDog(pet: IPetType): VitalsPet {
    if (pet instanceof VitalsPet) {
        return pet;
    }
    throw new Error('expected 小黑狗 or 布丁狗');
}

function playedSprite(pet: VitalsPet, setup: () => void): string {
    const original = pet.vitals.observe.bind(pet.vitals);
    let sprite = '';
    pet.vitals.observe = (next: string, now?: number) => {
        sprite = next;
        original(next, now);
    };
    setup();
    pet.nextFrame();
    pet.vitals.observe = original;
    return sprite;
}

suite('Dog vitals', () => {
    test('飽食 falls with time, 精力 follows the playing animation, 好感 stays stored', () => {
        const resting = new PetVitals(0);
        resting.advance(SATIETY_MS_PER_POINT, 'lie', ENERGY_MS_PER_POINT);
        assert.strictEqual(resting.satiety, VITAL_START - 1);
        assert.strictEqual(resting.energy, VITAL_START + 1);
        assert.strictEqual(resting.affection, VITAL_START);

        for (const sprite of ['walk', 'walk_fast', 'run']) {
            const moving = new PetVitals(0);
            moving.advance(0, sprite, ENERGY_MS_PER_POINT);
            assert.strictEqual(moving.energy, VITAL_START - 1, sprite);
            assert.strictEqual(moving.satiety, VITAL_START, sprite);
            assert.strictEqual(moving.affection, VITAL_START, sprite);
        }

        const paused = new PetVitals(0);
        const step = 1_000;
        const steps = ENERGY_MS_PER_POINT / step;
        for (let i = 1; i < steps; i++) {
            paused.observe('walk', i * step);
        }
        let clock = (steps - 1) * step;
        for (const sprite of ['idle', 'swipe', 'with_ball']) {
            clock += step;
            paused.observe(sprite, clock);
            assert.strictEqual(paused.energy, VITAL_START, sprite);
        }
        paused.observe('walk', clock + step);
        assert.strictEqual(paused.energy, VITAL_START - 1);
        assert.strictEqual(paused.affection, VITAL_START);

        const capped = new PetVitals(5_000);
        capped.observe('run', 5_000 + SATIETY_MS_PER_POINT);
        assert.strictEqual(capped.satiety, VITAL_START - 1);
        assert.strictEqual(capped.energy, VITAL_START);
        const continued = new PetVitals(0);
        continued.restore(capped.snapshot(), 5_000 + SATIETY_MS_PER_POINT);
        continued.advance(0, 'run', ENERGY_MS_PER_POINT - ENERGY_LIVE_MS);
        assert.strictEqual(continued.energy, VITAL_START - 1);

        const drained = new PetVitals(0);
        drained.advance(SATIETY_MS_PER_POINT * (VITAL_START + 10), 'idle', 0);
        assert.strictEqual(drained.satiety, VITAL_MIN);
        const rested = new PetVitals(0);
        rested.advance(0, 'lie', ENERGY_MS_PER_POINT * (VITAL_MAX + 5));
        assert.strictEqual(rested.energy, VITAL_MAX);
        const tired = new PetVitals(0);
        tired.advance(0, 'run', ENERGY_MS_PER_POINT * (VITAL_START + 5));
        assert.strictEqual(tired.energy, VITAL_MIN);

        // lie lasts about five seconds, then the dog walks. Leftover time
        // from each animation still counts.
        const bursts = new PetVitals(0);
        const lieBurst = 5_000;
        for (let i = 0; i < ENERGY_MS_PER_POINT / lieBurst; i++) {
            bursts.advance(0, 'lie', lieBurst);
            bursts.advance(0, 'walk', 1_000);
        }
        assert.strictEqual(bursts.energy, VITAL_START + 1);
        bursts.advance(0, 'idle', 0);
        bursts.advance(0, 'swipe', 0);
        bursts.advance(0, 'with_ball', 0);
        bursts.advance(0, 'walk_fast', ENERGY_MS_PER_POINT - 6_000);
        assert.strictEqual(bursts.energy, VITAL_START);
        bursts.advance(0, 'run', 1_000);
        assert.strictEqual(bursts.energy, VITAL_START);
        assert.strictEqual(bursts.affection, VITAL_START);
    });

    test('a closed panel lowers 飽食 only, and 好感 round-trips', () => {
        const start = 1_000_000;
        const saved = new PetVitals(start);
        saved.restore(
            {
                satiety: 40,
                energy: 70,
                affection: 15,
                vitalsUpdatedAt: start,
            },
            start,
        );
        saved.advance(0, 'run', 10_000);
        const later = start + 2 * SATIETY_MS_PER_POINT + 500;
        const loaded = new PetVitals(0);
        loaded.restore(saved.snapshot(), later);
        assert.strictEqual(loaded.satiety, 38);
        assert.strictEqual(loaded.energy, 70);
        assert.strictEqual(loaded.affection, 15);
        loaded.advance(0, 'run', ENERGY_MS_PER_POINT - 10_000);
        assert.strictEqual(loaded.energy, 69);
        assert.strictEqual(loaded.affection, 15);

        const invalid = new PetVitals(0);
        invalid.restore(
            {
                satiety: 150,
                energy: -4,
                affection: Number.POSITIVE_INFINITY,
                vitalsUpdatedAt: 0,
            },
            0,
        );
        assert.strictEqual(invalid.satiety, VITAL_MAX);
        assert.strictEqual(invalid.energy, VITAL_MIN);
        assert.strictEqual(invalid.affection, VITAL_START);

        const kept = new PetVitals(0);
        kept.advance(SATIETY_MS_PER_POINT, 'lie', ENERGY_MS_PER_POINT);
        kept.restore({});
        assert.strictEqual(kept.satiety, VITAL_START - 1);
        assert.strictEqual(kept.energy, VITAL_START + 1);
        assert.strictEqual(kept.affection, VITAL_START);
    });

    test('roll call shows the three numbers and keeps both greetings', () => {
        const black = createPet(PetType.blackDog, PetColor.black, 'Zane');
        const pudding = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        assert.ok(black.pet instanceof BlackDog);
        assert.ok(pudding.pet instanceof PuddingDog);
        assert.ok(black.pet instanceof VitalsPet);
        assert.ok(pudding.pet instanceof VitalsPet);
        assert.strictEqual(black.pet.hello, BLACK_HELLO);
        assert.strictEqual(pudding.pet.hello, PUDDING_HELLO);
        assert.strictEqual(asDog(black.pet).vitals.satiety, VITAL_START);
        assert.strictEqual(asDog(black.pet).vitals.energy, VITAL_START);
        assert.strictEqual(asDog(black.pet).vitals.affection, VITAL_START);
        assert.strictEqual(
            formatRollCall({
                color: PetColor.black,
                type: PetType.blackDog,
                pet: black.pet,
            }),
            `🐶 Zane (black black-dog): ${BLACK_HELLO} 飽食 50 精力 50 好感 50 口渴 50 健康 100 金錢 0 等級 1`,
        );
        assert.strictEqual(
            formatRollCall({
                color: PetColor.yellow,
                type: PetType.puddingDog,
                pet: pudding.pet,
            }),
            `🍮 Luna (yellow pudding-dog): ${PUDDING_HELLO} 飽食 50 精力 50 好感 50 口渴 50 健康 100 金錢 0 等級 1`,
        );

        const now = Date.now();
        black.pet.recoverState({
            currentStateEnum: States.lie,
            satiety: 40,
            energy: 60,
            affection: 80,
            vitalsUpdatedAt: now,
        });
        assert.strictEqual(black.pet.hello, BLACK_HELLO);
        assert.strictEqual(asDog(black.pet).vitals.satiety, 40);
        assert.strictEqual(asDog(black.pet).vitals.energy, 60);
        assert.strictEqual(asDog(black.pet).vitals.affection, 80);
        assert.strictEqual(
            formatRollCall({
                color: PetColor.black,
                type: PetType.blackDog,
                pet: black.pet,
            }),
            `🐶 Zane (black black-dog): ${BLACK_HELLO} 飽食 40 精力 60 好感 80 口渴 50 健康 100 金錢 0 等級 1`,
        );

        const restored = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        restored.pet.recoverState(black.pet.getState());
        assert.strictEqual(restored.pet.hello, PUDDING_HELLO);
        assert.strictEqual(asDog(restored.pet).vitals.satiety, 40);
        assert.strictEqual(asDog(restored.pet).vitals.energy, 60);
        assert.strictEqual(asDog(restored.pet).vitals.affection, 80);
        restored.pet.nextFrame();
        assert.ok(restored.image.src.endsWith('yellow_lie_8fps.gif'));
        assert.strictEqual(asDog(restored.pet).vitals.affection, 80);

        black.pet.recoverState({ currentStateEnum: States.walkRight });
        assert.strictEqual(asDog(black.pet).vitals.satiety, 40);
        assert.strictEqual(asDog(black.pet).vitals.energy, 60);
        assert.strictEqual(asDog(black.pet).vitals.affection, 80);
        assert.strictEqual(black.pet.hello, BLACK_HELLO);

        const cat = createPet(PetType.cat, PetColor.brown, 'Whiskers');
        assert.ok(cat.pet instanceof Cat);
        assert.strictEqual(cat.pet.getState().satiety, undefined);
        assert.strictEqual(cat.pet.getState().energy, undefined);
        assert.strictEqual(cat.pet.getState().affection, undefined);
        assert.strictEqual(
            formatRollCall({
                color: PetColor.brown,
                type: PetType.cat,
                pet: cat.pet,
            }),
            '🐱 Whiskers (brown cat): brrr... Meow!',
        );
    });

    test('roll call counts 飽食 for the time the panel was hidden', () => {
        const start = 2_000_000;
        const hidden = new PetVitals(start);
        hidden.advance(0, 'lie', 5_000);
        hidden.catchUpSatiety(start + 2 * SATIETY_MS_PER_POINT);
        assert.strictEqual(hidden.satiety, VITAL_START - 2);
        assert.strictEqual(hidden.energy, VITAL_START);
        assert.strictEqual(hidden.affection, VITAL_START);
        hidden.catchUpSatiety(start + 2 * SATIETY_MS_PER_POINT);
        assert.strictEqual(hidden.satiety, VITAL_START - 2);
        hidden.advance(0, 'lie', ENERGY_MS_PER_POINT - 5_000);
        assert.strictEqual(hidden.energy, VITAL_START + 1);

        const black = createPet(PetType.blackDog, PetColor.black, 'Zane');
        const view = {
            color: PetColor.black,
            type: PetType.blackDog,
            pet: black.pet,
        };
        const storedAt = asDog(black.pet).vitals.snapshot().vitalsUpdatedAt;
        if (storedAt === undefined) {
            throw new Error('missing vitals clock');
        }
        const line = rollCallLine(view, storedAt + 3 * SATIETY_MS_PER_POINT);
        assert.strictEqual(asDog(black.pet).vitals.satiety, VITAL_START - 3);
        assert.strictEqual(asDog(black.pet).vitals.energy, VITAL_START);
        assert.strictEqual(asDog(black.pet).vitals.affection, VITAL_START);
        assert.strictEqual(black.pet.hello, BLACK_HELLO);
        assert.strictEqual(
            line,
            `🐶 Zane (black black-dog): ${BLACK_HELLO} 飽食 47 精力 50 好感 50 口渴 53 健康 100 金錢 0 等級 1`,
        );
        assert.strictEqual(
            rollCallLine(view, storedAt + 3 * SATIETY_MS_PER_POINT),
            line,
        );

        const cat = createPet(PetType.cat, PetColor.brown, 'Whiskers');
        assert.strictEqual(
            rollCallLine(
                {
                    color: PetColor.brown,
                    type: PetType.cat,
                    pet: cat.pet,
                },
                storedAt + 3 * SATIETY_MS_PER_POINT,
            ),
            '🐱 Whiskers (brown cat): brrr... Meow!',
        );
    });

    test('each dog animation reports the sprite that changes 精力', () => {
        const ball = new BallState(0, 0, 0, 0);
        ball.paused = true;
        const canvas = document.createElement('canvas') as HTMLCanvasElement;
        for (const type of [PetType.blackDog, PetType.puddingDog]) {
            const color =
                type === PetType.blackDog ? PetColor.black : PetColor.yellow;
            const { pet } = createPet(type, color, 'Tester');
            const dog = asDog(pet);
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.sitIdle });
                }),
                'idle',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.lie });
                }),
                'lie',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.walkRight });
                }),
                'walk',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.walkLeft });
                }),
                'walk',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.runRight });
                }),
                'walk_fast',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({ currentStateEnum: States.runLeft });
                }),
                'walk_fast',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.recoverState({
                        currentStateEnum: States.idleWithBall,
                    });
                }),
                'with_ball',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.swipe();
                }),
                'swipe',
            );
            assert.strictEqual(
                playedSprite(dog, () => {
                    dog.chase(ball, canvas);
                }),
                'run',
            );
            assert.strictEqual(dog.vitals.satiety, VITAL_START);
            assert.strictEqual(dog.vitals.energy, VITAL_START);
            assert.strictEqual(dog.vitals.affection, VITAL_START);
            assert.strictEqual(
                dog.hello,
                type === PetType.blackDog ? BLACK_HELLO : PUDDING_HELLO,
            );
        }
    });
});
