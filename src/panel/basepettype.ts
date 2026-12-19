import { BongoAction, spriteForPet } from '../common/bongo';
import { PetColor, PetSize, PetSpeed, PetType } from '../common/types';
import { IPetType } from './states';
import { ISequenceTree } from './sequences';
import {
    States,
    IState,
    resolveState,
    PetInstanceState,
    isStateAboveGround,
    isFloorWanderState,
    isPersistablePetState,
    BallState,
    BongoState,
    ChaseState,
    ChaseCursorState,
    HorizontalDirection,
    VerticalDirection,
    FrameResult,
    WritingNoticeState,
    EDITOR_WRITING_LINE,
    getPointerClientX,
} from './states';
import {
    floorSurface,
    HorizontalSurface,
    LEDGE,
    mayStandOnLedge,
} from './ledge';

export class InvalidStateError extends Error {
    fromState: States;
    petType: string;

    constructor(fromState: States, petType: string) {
        super(`Invalid state ${fromState} for pet type ${petType}`);
        this.fromState = fromState;
        this.petType = petType;
    }
}

export abstract class BasePetType implements IPetType {
    label: string = 'base';
    static count: number = 0;
    sequence: ISequenceTree = {
        startingState: States.sitIdle,
        sequenceStates: [],
    };
    static possibleColors: PetColor[];
    currentState: IState;
    currentStateEnum: States;
    holdState: IState | undefined;
    holdStateEnum: States | undefined;
    private wanderState: IState | undefined;
    private wanderStateEnum: States | undefined;
    private _onLedge = false;
    private el: HTMLImageElement;
    private collision: HTMLDivElement;
    private speech: HTMLDivElement;
    private _left: number;
    private _bottom: number;
    petRoot: string;
    _floor: number;
    _friend: IPetType | undefined;
    private _name: string;
    private _speed: number;
    private _size: PetSize;
    protected _climbSpeed: number = 1;
    protected _climbHeight: number = 100;
    protected _fallSpeed: number = 5;
    private speechTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(
        spriteElement: HTMLImageElement,
        collisionElement: HTMLDivElement,
        speechElement: HTMLDivElement,
        size: PetSize,
        left: number,
        bottom: number,
        petRoot: string,
        floor: number,
        name: string,
        speed: number,
    ) {
        this.el = spriteElement;
        this.collision = collisionElement;
        this.speech = speechElement;
        this.petRoot = petRoot;
        this._floor = floor;
        this._left = left;
        this._bottom = bottom;
        this.initSprite(size, left, bottom);
        this.currentStateEnum = this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);

        this._name = name;
        this._size = size;
        this._speed = this.randomizeSpeed(speed);
        if (this._name.toLowerCase() === 'debug') {
            console.log(
                `Creating pet ${this._name} of size ${this._size} at position (${this._left}, ${this._bottom}) with speed ${this._speed}`,
            );
        }

        // Increment the static count of the Pet class that the constructor belongs to
        (this.constructor as any).count += 1;
    }

    initSprite(petSize: PetSize, left: number, bottom: number) {
        this.el.style.left = `${left}px`;
        this.el.style.bottom = `${bottom}px`;
        this.el.style.width = 'auto';
        this.el.style.height = 'auto';
        this.el.style.maxWidth = `${this.calculateSpriteWidth(petSize)}px`;
        this.el.style.maxHeight = `${this.calculateSpriteWidth(petSize)}px`;
        this.collision.style.left = `${left}px`;
        this.collision.style.bottom = `${bottom}px`;
        this.collision.style.width = `${this.calculateSpriteWidth(petSize)}px`;
        this.collision.style.height = `${this.calculateSpriteWidth(petSize)}px`;
        this.speech.style.left = `${left}px`;
        this.speech.style.bottom = `${
            bottom + this.calculateSpriteWidth(petSize)
        }px`;
        this.hideSpeechBubble();
    }

    get left(): number {
        return this._left;
    }

    get bottom(): number {
        return this._bottom;
    }

    private repositionAccompanyingElements() {
        this.collision.style.left = `${this._left}px`;
        this.collision.style.bottom = `${this._bottom}px`;
        this.speech.style.left = `${this._left}px`;
        this.speech.style.bottom = `${
            this._bottom + this.calculateSpriteWidth(this._size)
        }px`;
    }

    calculateSpriteWidth(size: PetSize): number {
        if (size === PetSize.nano) {
            return 30;
        } else if (size === PetSize.small) {
            return 40;
        } else if (size === PetSize.medium) {
            return 55;
        } else if (size === PetSize.large) {
            return 110;
        } else {
            return 30; // Shrug
        }
    }

    positionBottom(bottom: number): void {
        this._bottom = bottom;
        this.el.style.bottom = `${this._bottom}px`;
        this.repositionAccompanyingElements();
    }

    positionLeft(left: number): void {
        this._left = left;
        this.el.style.left = `${this._left}px`;
        this.repositionAccompanyingElements();
    }

    get width(): number {
        return this.el.width;
    }

    get floor(): number {
        return this._floor;
    }

    get bodyWidth(): number {
        return Math.max(this.width, this.calculateSpriteWidth(this._size));
    }

    get ceiling(): number {
        const top = window.innerHeight - this.calculateSpriteWidth(this._size);
        return Math.max(this._floor, top);
    }

    get surface() {
        if (this._onLedge) {
            return LEDGE;
        }
        return floorSurface(this._floor);
    }

    considerLedge(allowInitialPlacement: boolean): void {
        if (!mayStandOnLedge(this.label)) {
            return;
        }
        const inside =
            allowInitialPlacement &&
            this._left >= LEDGE.left &&
            this._left < LEDGE.right;
        if (this._bottom === LEDGE.bottom || inside) {
            this._onLedge = true;
            this.positionBottom(LEDGE.bottom);
        }
    }

    landOn(surface: HorizontalSurface): void {
        this._onLedge =
            mayStandOnLedge(this.label) &&
            surface.left === LEDGE.left &&
            surface.right === LEDGE.right &&
            surface.bottom === LEDGE.bottom;
        const maxLeft = Math.max(surface.left, surface.right - this.bodyWidth);
        const clamped = Math.min(Math.max(this._left, surface.left), maxLeft);
        this.positionLeft(clamped);
        this.positionBottom(surface.bottom);
    }

    get hello(): string {
        // return the sound of the name of the animal
        return ` says hello 👋!`;
    }

    getState(): PetInstanceState {
        // Hold is the action a wave or bongo pose will resume. A chase also
        // keeps the action it interrupted in wanderState, because a hover
        // swipe replaces hold with the chase itself. Chase, cursor chase,
        // bongo, and the writing pause are not rebuilt by resolveState.
        const hold = this.persistableEnum(this.holdStateEnum);
        const wandered = this.readsPinnedFloor()
            ? this.persistableEnum(this.wanderStateEnum)
            : undefined;
        const current = this.persistableEnum(this.currentStateEnum);
        return {
            currentStateEnum:
                hold ?? wandered ?? current ?? this.sequence.startingState,
        };
    }

    get speed(): number {
        return this._speed;
    }

    randomizeSpeed(speed: number): number {
        const min = speed * 0.7;
        const max = speed * 1.3;
        const newSpeed = Math.random() * (max - min) + min;
        return newSpeed;
    }

    /**
     * The speed at which the pet can climb.
     * Default is 1.
     */
    get climbSpeed(): number {
        return this._climbSpeed;
    }

    /**
     * The height to which a pet can climb.
     * Default is 100.
     */
    get climbHeight(): number {
        return this._climbHeight;
    }

    /**
     * The speed at which the pet falls when it is in the air.
     * Default is 5.
     */
    get fallSpeed(): number {
        return this._fallSpeed;
    }

    get isMoving(): boolean {
        return this._speed !== PetSpeed.still;
    }

    recoverFriend(friend: IPetType) {
        // Recover friends..
        this._friend = friend;
    }

    recoverState(state: PetInstanceState) {
        // Pet may not have the recovered state in its sequence, leading to an invalid state
        const recoveredStateEnum =
            state.currentStateEnum ?? this.sequence.startingState;
        const hasRecoveredStateInSequence = this.sequence.sequenceStates.some(
            (s) => s.state === recoveredStateEnum,
        );
        this.currentStateEnum = hasRecoveredStateInSequence
            ? recoveredStateEnum
            : this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);

        if (!isStateAboveGround(this.currentStateEnum)) {
            // Floor pets follow the theme floor. A pet already on the ledge
            // keeps that surface instead of dropping.
            this.positionBottom(this.surface.bottom);
        }
    }

    get canSwipe() {
        return (
            this.currentStateEnum !== States.writingNotice &&
            !isStateAboveGround(this.currentStateEnum) &&
            this.currentStateEnum !== States.chaseCursor &&
            this.currentStateEnum !== States.bongo
        );
    }

    get canChase() {
        return !isStateAboveGround(this.currentStateEnum) && this.isMoving;
    }

    private clearSpeechTimer() {
        if (this.speechTimer !== undefined) {
            clearTimeout(this.speechTimer);
            this.speechTimer = undefined;
        }
    }

    get hasLie(): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === States.lie,
        );
    }

    showSpeechBubble(message: string, duration: number = 3000) {
        if (this.currentStateEnum === States.writingNotice) {
            this.showWritingBubble();
            return;
        }
        this.clearSpeechTimer();
        this.speech.innerHTML = message;
        this.speech.style.display = 'block';
        const timer = setTimeout(() => {
            if (this.speechTimer === timer) {
                this.speechTimer = undefined;
                this.speech.style.display = 'none';
            }
        }, duration);
        this.speechTimer = timer;
    }

    hideSpeechBubble() {
        this.clearSpeechTimer();
        this.speech.style.display = 'none';
    }

    private showWritingBubble() {
        this.clearSpeechTimer();
        this.speech.textContent = EDITOR_WRITING_LINE;
        this.speech.style.display = 'block';
    }

    private abandonWritingNotice() {
        if (this.currentStateEnum !== States.writingNotice) {
            return;
        }
        this.holdState = undefined;
        this.holdStateEnum = undefined;
        this.hideSpeechBubble();
    }

    /**
     * Editor text changed. Only 小黑狗 and 布丁狗 pause.
     * Ball chase and friend chase keep going. A cursor chase is held
     * and resumed. The bubble is only the fixed line.
     */
    noticeEditorWriting(): boolean {
        if (
            this.label !== PetType.blackDog &&
            this.label !== PetType.puddingDog
        ) {
            return false;
        }
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return false;
        }
        if (
            this.hasFriend &&
            this.friend?.isPlaying &&
            this.isMoving &&
            !isStateAboveGround(this.currentStateEnum)
        ) {
            return false;
        }
        if (this.currentState instanceof WritingNoticeState) {
            this.currentState.idleCounter = 0;
            this.showWritingBubble();
            this.setAnimation('idle');
            return true;
        }
        if (this.currentStateEnum === States.bongo) {
            if (
                (this.holdState === undefined ||
                    this.holdStateEnum === undefined) &&
                this.wanderState &&
                this.wanderStateEnum
            ) {
                this.holdState = this.wanderState;
                this.holdStateEnum = this.wanderStateEnum;
            }
            this.wanderState = undefined;
            this.wanderStateEnum = undefined;
            if (
                this.holdState === undefined ||
                this.holdStateEnum === undefined
            ) {
                this.holdStateEnum = this.sequence.startingState;
                this.holdState = resolveState(this.holdStateEnum, this);
            }
        } else if (
            this.currentStateEnum !== States.swipe ||
            this.holdState === undefined ||
            this.holdStateEnum === undefined
        ) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
        }
        this.currentStateEnum = States.writingNotice;
        this.currentState = resolveState(this.currentStateEnum, this);
        this.showWritingBubble();
        this.setAnimation('idle');
        return true;
    }

    swipe() {
        if (
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice
        ) {
            return;
        }
        this.holdState = this.currentState;
        this.holdStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.swipe;
        this.currentState = resolveState(this.currentStateEnum, this);
        this.showSpeechBubble('👋');
    }

    /// Other pets ignore a double-tap. Black dog and pudding dog override this.
    waveInPlace(): boolean {
        return false;
    }

    /// Play the existing swipe GIF in place, then resume the same floor action.
    /// Does not open a bubble, and does not start during chase or a script.
    /// A hover wave already uses that GIF; a double-tap during it replays the
    /// GIF without replacing the floor action or opening another bubble.
    protected waveOnFloor(): boolean {
        if (this.hasFriend && this.friend?.isPlaying) {
            return false;
        }
        if (isFloorWanderState(this.currentStateEnum)) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
            this.currentStateEnum = States.swipe;
            this.currentState = resolveState(this.currentStateEnum, this);
            return true;
        }
        if (
            this.currentStateEnum === States.swipe &&
            this.holdState !== undefined &&
            this.holdStateEnum !== undefined &&
            isFloorWanderState(this.holdStateEnum)
        ) {
            this.currentState = resolveState(States.swipe, this);
            return true;
        }
        return false;
    }

    chase(ballState: BallState, canvas: HTMLCanvasElement) {
        this.pinFloorForChase();
        this.abandonWritingNotice();
        this.currentStateEnum = States.chase;
        this.currentState = new ChaseState(this, ballState, canvas);
    }

    playBongo(action: BongoAction): void {
        if (
            isStateAboveGround(this.currentStateEnum) ||
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return;
        }
        if (this.currentStateEnum === States.writingNotice) {
            this.hideSpeechBubble();
        }
        const pose = new BongoState(
            this,
            spriteForPet(this.label, action.sprite),
            action.facing,
            action.holdFrames,
        );
        if (this.currentStateEnum === States.bongo) {
            this.currentState = pose;
            return;
        }
        if (this.currentStateEnum !== States.chaseCursor && !this.holdState) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
        }
        this.currentState = pose;
        this.currentStateEnum = States.bongo;
    }

    faceLeft() {
        this.applyHorizontalScale(-1);
    }

    faceRight() {
        this.applyHorizontalScale(1);
    }

    private applyHorizontalScale(scaleX: number) {
        const inverted =
            this.currentState.verticalDirection === VerticalDirection.inverted;
        this.el.style.transform = inverted
            ? `scaleX(${scaleX}) scaleY(-1)`
            : `scaleX(${scaleX})`;
    }

    setAnimation(face: string) {
        if (this.el.src.endsWith(`_${face}_8fps.gif`)) {
            return;
        }
        this.el.src = `${this.petRoot}_${face}_8fps.gif`;
    }

    chooseNextState(fromState: States): States {
        // Work out next state
        var possibleNextStates: States[] | undefined = undefined;
        for (var i = 0; i < this.sequence.sequenceStates.length; i++) {
            if (this.sequence.sequenceStates[i].state === fromState) {
                possibleNextStates =
                    this.sequence.sequenceStates[i].possibleNextStates;
                break;
            }
        }
        if (!possibleNextStates) {
            throw new InvalidStateError(fromState, this.label);
        }
        // randomly choose the next state
        const idx = Math.floor(Math.random() * possibleNextStates.length);
        return possibleNextStates[idx];
    }

    nextFrame() {
        this.faceCurrentFrame();
        this.setAnimation(this.currentState.spriteLabel);

        // What's my buddy doing?
        if (
            this.hasFriend &&
            this.currentStateEnum !== States.chaseFriend &&
            this.isMoving
        ) {
            if (
                this.friend?.isPlaying &&
                !isStateAboveGround(this.currentStateEnum)
            ) {
                this.pinFloorForChase();
                this.abandonWritingNotice();
                this.currentState = resolveState(States.chaseFriend, this);
                this.currentStateEnum = States.chaseFriend;
                return;
            }
        }

        this.maybeStartCursorChase();

        var frameResult = this.currentState.nextFrame();
        if (frameResult === FrameResult.stateComplete) {
            if (this.currentStateEnum === States.bongo) {
                this.finishBongo();
                return;
            }
            // A double-tap or hover wave, and the writing pause, hold the
            // interrupted action and resume it. Ball chase and friend chase
            // follow their own sequence instead of restoring that held action.
            const leavingWriting =
                this.currentStateEnum === States.writingNotice;
            if (
                (this.currentStateEnum === States.swipe || leavingWriting) &&
                this.holdState &&
                this.holdStateEnum
            ) {
                this.currentState = this.holdState;
                this.currentStateEnum = this.holdStateEnum;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                if (leavingWriting) {
                    this.hideSpeechBubble();
                }
                return;
            }
            this.holdState = undefined;
            this.holdStateEnum = undefined;
            if (
                this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend
            ) {
                this.wanderState = undefined;
                this.wanderStateEnum = undefined;
            }

            var nextState = this.nextStateAfter(this.currentStateEnum);
            this.currentState = resolveState(nextState, this);
            this.currentStateEnum = nextState;
        } else if (frameResult === FrameResult.stateCancel) {
            this.holdState = undefined;
            this.holdStateEnum = undefined;
            if (
                this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend
            ) {
                this.wanderState = undefined;
                this.wanderStateEnum = undefined;
                var nextState = this.chooseNextState(States.idleWithBall);
                this.currentState = resolveState(nextState, this);
                this.currentStateEnum = nextState;
            } else if (this.currentStateEnum === States.chaseCursor) {
                this.resumeWander();
            }
        }
    }

    private nextStateAfter(fromState: States): States {
        if (
            this.isGroundLocomotion(fromState) &&
            this.reachedLedgeEndAwayFromLeftWall()
        ) {
            return this.sitOrTurn(fromState);
        }
        const aerial = this.aerialSuccessor(fromState);
        if (aerial) {
            return aerial;
        }
        return this.chooseNextState(fromState);
    }

    private hasSequenceState(state: States): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === state,
        );
    }

    private aerialSuccessor(fromState: States): States | undefined {
        if (
            (fromState === States.climbWallLeft ||
                fromState === States.climbWallRight) &&
            this.bottom >= this.ceiling
        ) {
            const across =
                fromState === States.climbWallLeft
                    ? States.ceilingCrawlRight
                    : States.ceilingCrawlLeft;
            if (this.hasSequenceState(across)) {
                return across;
            }
        }
        if (
            fromState !== States.ceilingCrawlLeft &&
            fromState !== States.ceilingCrawlRight
        ) {
            return undefined;
        }
        const movingRight = fromState === States.ceilingCrawlRight;
        const fall = movingRight ? States.jumpDownRight : States.jumpDownLeft;
        const hang = movingRight ? States.wallHangRight : States.wallHangLeft;
        if (this.aboveLedge() && this.hasSequenceState(fall)) {
            return fall;
        }
        if (this.hasSequenceState(hang)) {
            return hang;
        }
        if (this.hasSequenceState(fall)) {
            return fall;
        }
        return undefined;
    }

    private aboveLedge(): boolean {
        if (!mayStandOnLedge(this.label) || this.bottom <= LEDGE.bottom) {
            return false;
        }
        return this.left >= LEDGE.left && this.left < LEDGE.right;
    }

    private isGroundLocomotion(state: States): boolean {
        return (
            state === States.walkLeft ||
            state === States.walkRight ||
            state === States.runLeft ||
            state === States.runRight
        );
    }

    private reachedLedgeEndAwayFromLeftWall(): boolean {
        if (!this._onLedge) {
            return false;
        }
        const surface = this.surface;
        const atLeft = this.left <= surface.left;
        const atRight = this.left + this.width >= surface.right;
        if (atLeft && surface.left <= 0) {
            return false;
        }
        return atLeft || atRight;
    }

    private sitOrTurn(fromState: States): States {
        const goingLeft =
            fromState === States.walkLeft || fromState === States.runLeft;
        const candidates = [
            States.sitIdle,
            goingLeft ? States.walkRight : States.walkLeft,
            goingLeft ? States.runRight : States.runLeft,
        ];
        const options = candidates.filter((state) =>
            this.sequence.sequenceStates.some((node) => node.state === state),
        );
        if (options.length === 0) {
            return this.sequence.startingState;
        }
        const idx = Math.floor(Math.random() * options.length);
        return options[idx];
    }

    private maybeStartCursorChase() {
        if (getPointerClientX() === undefined || !this.canChase) {
            return;
        }
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.chaseCursor ||
            this.currentStateEnum === States.writingNotice ||
            this.currentStateEnum === States.bongo
        ) {
            return;
        }
        this.wanderState = this.currentState;
        this.wanderStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.chaseCursor;
        this.currentState = new ChaseCursorState(this);
    }

    private resumeWander() {
        const saved = this.wanderState;
        const savedEnum = this.wanderStateEnum;
        this.wanderState = undefined;
        this.wanderStateEnum = undefined;
        if (
            saved &&
            savedEnum &&
            this.sequence.sequenceStates.some(
                (node) => node.state === savedEnum,
            )
        ) {
            this.currentState = saved;
            this.currentStateEnum = savedEnum;
            return;
        }
        this.currentStateEnum = this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);
    }

    private persistableEnum(state: States | undefined): States | undefined {
        if (state !== undefined && isPersistablePetState(state)) {
            return state;
        }
        return undefined;
    }

    private readsPinnedFloor(): boolean {
        return (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.chaseCursor ||
            this.currentStateEnum === States.bongo ||
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice
        );
    }

    /// Remember the action this chase interrupted. Standing, holding the
    /// ball, and a sequence swipe count, not only the sit/lie/walk/run loop.
    /// The copy lives in wanderState so a later hover swipe can replace hold
    /// without erasing it. A newer floor action wins over an older cursor chase.
    private pinFloorForChase(): void {
        const held = this.persistableEnum(this.holdStateEnum);
        const current = this.persistableEnum(this.currentStateEnum);
        const wandered = this.persistableEnum(this.wanderStateEnum);
        if (held && this.holdState) {
            this.wanderState = this.holdState;
            this.wanderStateEnum = held;
            return;
        }
        if (current) {
            this.wanderState = this.currentState;
            this.wanderStateEnum = current;
            return;
        }
        if (wandered && this.wanderState) {
            this.wanderStateEnum = wandered;
            return;
        }
        this.wanderState = undefined;
        this.wanderStateEnum = undefined;
    }

    private finishBongo() {
        if (this.holdState && this.holdStateEnum) {
            this.currentState = this.holdState;
            this.currentStateEnum = this.holdStateEnum;
            this.holdState = undefined;
            this.holdStateEnum = undefined;
            return;
        }
        if (getPointerClientX() !== undefined && this.canChase) {
            this.currentStateEnum = States.chaseCursor;
            this.currentState = new ChaseCursorState(this);
            return;
        }
        this.resumeWander();
    }

    private faceCurrentFrame() {
        if (
            this.currentStateEnum === States.bongo &&
            this.currentState.horizontalDirection !==
                HorizontalDirection.natural
        ) {
            if (
                this.currentState.horizontalDirection ===
                HorizontalDirection.left
            ) {
                this.faceLeft();
            } else {
                this.faceRight();
            }
            return;
        }
        const pointerX = getPointerClientX();
        if (
            pointerX !== undefined &&
            this.currentStateEnum !== States.chase &&
            this.currentStateEnum !== States.chaseFriend
        ) {
            if (this.left > pointerX) {
                this.faceLeft();
            } else {
                this.faceRight();
            }
            return;
        }
        if (
            this.currentState.horizontalDirection === HorizontalDirection.left
        ) {
            this.faceLeft();
        } else if (
            this.currentState.horizontalDirection === HorizontalDirection.right
        ) {
            this.faceRight();
        }
    }

    get hasFriend(): boolean {
        return this._friend !== undefined;
    }

    get friend(): IPetType | undefined {
        return this._friend;
    }

    get name(): string {
        return this._name;
    }

    makeFriendsWith(friend: IPetType): boolean {
        this._friend = friend;
        console.log(this.name, ": I'm now friends ❤️ with ", friend.name);
        return true;
    }

    get isPlaying(): boolean {
        return (
            this.isMoving &&
            (this.currentStateEnum === States.runRight ||
                this.currentStateEnum === States.runLeft)
        );
    }

    get emoji(): string {
        return '🐶';
    }

    get size(): PetSize {
        return this._size;
    }

    remove(): void {}
}
