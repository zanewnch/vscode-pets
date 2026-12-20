import { PetColor } from '../../common/types';
import { isFocusRunning } from '../dyber';
import { resolveState, States } from '../states';
import { VitalsPet } from '../vitals';

export class PuddingDog extends VitalsPet {
    label = 'pudding-dog';
    static possibleColors = [PetColor.yellow];
    sequence = {
        startingState: States.sitIdle,
        sequenceStates: [
            {
                state: States.sitIdle,
                possibleNextStates: [
                    States.walkRight,
                    States.runRight,
                    States.lie,
                ],
            },
            {
                state: States.lie,
                possibleNextStates: [States.walkRight, States.runRight],
            },
            {
                state: States.walkRight,
                possibleNextStates: [States.walkLeft, States.runLeft],
            },
            {
                state: States.runRight,
                possibleNextStates: [States.walkLeft, States.runLeft],
            },
            {
                state: States.walkLeft,
                possibleNextStates: [
                    States.sitIdle,
                    States.lie,
                    States.walkRight,
                    States.runRight,
                ],
            },
            {
                state: States.runLeft,
                possibleNextStates: [
                    States.sitIdle,
                    States.lie,
                    States.walkRight,
                    States.runRight,
                ],
            },
            {
                state: States.chase,
                possibleNextStates: [States.idleWithBall],
            },
            {
                state: States.idleWithBall,
                possibleNextStates: [
                    States.walkRight,
                    States.walkLeft,
                    States.runLeft,
                    States.runRight,
                ],
            },
            {
                state: States.lookAround,
                possibleNextStates: [States.sitIdle],
            },
            {
                state: States.yawn,
                possibleNextStates: [States.sitIdle],
            },
            {
                state: States.stepInPlace,
                possibleNextStates: [States.sitIdle],
            },
        ],
    };
    get emoji(): string {
        return '🍮';
    }
    get hello(): string {
        return 'Purin~ Exclusive companion for Zane and Luna! 🍮';
    }

    swipe() {
        if (this.swipeBlocked()) {
            return;
        }
        this.holdState = this.currentState;
        this.holdStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.swipe;
        this.currentState = resolveState(this.currentStateEnum, this);
        this.showSpeechBubble('🍮❤️');
    }

    waveInPlace(): boolean {
        if (isFocusRunning()) {
            return false;
        }
        return this.waveOnFloor();
    }
}

export const PUDDING_DOG_NAMES: ReadonlyArray<string> = [
    'Luna',
    'Pudding',
    'Purin',
    'Caramel',
];
