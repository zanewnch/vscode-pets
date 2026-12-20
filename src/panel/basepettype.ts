import { PetColor, PetSize, PetSpeed, PetType } from '../common/types';
import {
    BUBBLE_MS,
    fixedReactionLine,
    LINE_FOCUS_DONE,
    LINE_TEST,
    normalizeReminder,
} from '../common/reactions';
import { IPetType } from './states';
import { ISequenceTree } from './sequences';
import {
    States,
    IState,
    resolveState,
    PetInstanceState,
    isStateAboveGround,
    isFloorWanderState,
    BallState,
    ChaseState,
    ChaseCursorState,
    FocusState,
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
    private focusActive = false;
    private focusHeld: IState | undefined;
    private focusHeldEnum: States | undefined;
    private speechTimer: ReturnType<typeof setTimeout> | undefined;
    pendingTreats = 0;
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

    savedPosition(): { left: number; bottom: number } {
        // Chase is not stored. Persist the floor or ledge the pet returns to,
        // so a reload does not treat the in-air sprite as its home surface.
        if (this.currentStateEnum !== States.chaseCursor) {
            return { left: this._left, bottom: this._bottom };
        }
        return this.surfaceAnchor();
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
        // Swipe keeps the interrupted state in holdStateEnum.
        // Cursor chase keeps the wander state and is not in the sequence.
        const wandered =
            this.currentStateEnum === States.chaseCursor
                ? this.wanderStateEnum
                : undefined;
        const focused =
            this.currentStateEnum === States.focus
                ? this.focusHeldEnum
                : undefined;
        const underFocus =
            focused === States.chaseCursor ? this.wanderStateEnum : focused;
        return {
            currentStateEnum:
                this.holdStateEnum ??
                wandered ??
                underFocus ??
                this.currentStateEnum,
            pendingTreats:
                this.pendingTreats > 0 ? this.pendingTreats : undefined,
            ...(this._onLedge ? { onLedge: true } : {}),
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

    occupyLedge(): void {
        this._onLedge = true;
        this.positionBottom(LEDGE.bottom);
        const maxLeft = Math.max(LEDGE.left, LEDGE.right - this.width);
        if (this._left < LEDGE.left) {
            this.positionLeft(LEDGE.left);
        } else if (this._left > maxLeft) {
            this.positionLeft(maxLeft);
        }
    }

    leaveLedge(): void {
        this._onLedge = false;
    }

    get isOnLedge(): boolean {
        return this._onLedge;
    }

    protected renderFrame(): void {
        this.faceCurrentFrame();
        this.setAnimation(this.currentState.spriteLabel);
    }

    protected stepHeldFrame(): FrameResult {
        this.renderFrame();
        return this.currentState.nextFrame();
    }

    recoverState(state: PetInstanceState) {
        // Older saves have no flag. considerLedge already kept a cat,
        // totoro, or squirrel that was standing on the ledge.
        if (state.onLedge === true) {
            this._onLedge = true;
        }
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
        if (
            typeof state.pendingTreats === 'number' &&
            Number.isFinite(state.pendingTreats) &&
            state.pendingTreats > 0
        ) {
            this.pendingTreats = Math.trunc(state.pendingTreats);
        }
    }

    get canSwipe() {
        return (
            !this.focusActive &&
            this.currentStateEnum !== States.writingNotice &&
            !isStateAboveGround(this.currentStateEnum) &&
            this.currentStateEnum !== States.chaseCursor
        );
    }

    get canChase() {
        return !isStateAboveGround(this.currentStateEnum) && this.isMoving;
    }

    get hasLie(): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === States.lie,
        );
    }

    private clearSpeechTimer() {
        if (this.speechTimer !== undefined) {
            clearTimeout(this.speechTimer);
            this.speechTimer = undefined;
        }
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

    /** User-written lines are text, not HTML. */
    showSpeechText(message: string, duration: number = 3000) {
        this.speech.textContent = message;
        this.speech.style.display = 'block';
        setTimeout(() => {
            this.hideSpeechBubble();
        }, duration);
    }

    hideSpeechBubble() {
        this.clearSpeechTimer();
        this.speech.style.display = 'none';
    }

    protected showFixedLine(line: string, duration: number) {
        this.clearSpeechTimer();
        this.speech.textContent = line;
        this.speech.style.display = 'block';
        if (duration <= 0) {
            return;
        }
        const timer = setTimeout(() => {
            if (this.speechTimer === timer) {
                this.speechTimer = undefined;
                if (this.speech.textContent === line) {
                    this.speech.style.display = 'none';
                }
            }
        }, duration);
        this.speechTimer = timer;
    }

    private isExclusive(): boolean {
        return (
            this.label === PetType.blackDog || this.label === PetType.puddingDog
        );
    }

    showLocalReaction(reaction: string): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        if (reaction === 'clear') {
            if (this.speech.textContent === LINE_TEST) {
                this.hideSpeechBubble();
            }
            return true;
        }
        const line = fixedReactionLine(reaction);
        if (line === undefined) {
            return false;
        }
        this.showFixedLine(line, reaction === 'test' ? 0 : BUBBLE_MS);
        return true;
    }

    showReminder(text: string): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        const line = normalizeReminder(text);
        if (line === undefined) {
            return false;
        }
        this.showFixedLine(line, BUBBLE_MS);
        return true;
    }

    protected swipeBlocked(): boolean {
        return (
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice ||
            this.focusActive
        );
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
     * A ball or a running friend replaces a cursor chase, including one
     * the writing pause is holding. Land on the floor or ledge first.
     * The pause still resumes that chase when it ends by itself.
     */
    private endCursorChaseForTakeover() {
        const chasingCursor =
            this.currentStateEnum === States.chaseCursor ||
            (this.currentStateEnum === States.writingNotice &&
                this.holdStateEnum === States.chaseCursor);
        this.abandonWritingNotice();
        if (chasingCursor) {
            this.landOnSurface();
        }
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
        if (this.focusActive) {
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
        if (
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
        if (this.swipeBlocked()) {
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
        this.endCursorChaseForTakeover();
        this.currentStateEnum = States.chase;
        this.currentState = new ChaseState(this, ballState, canvas);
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

    beginFocus(): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        this.focusActive = true;
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return true;
        }
        this.enterFocusPose();
        return true;
    }

    endFocus(completed: boolean): boolean {
        if (!this.focusActive) {
            return false;
        }
        this.focusActive = false;
        if (this.currentStateEnum === States.focus) {
            this.resumeFocusHeld();
        }
        this.focusHeld = undefined;
        this.focusHeldEnum = undefined;
        if (completed) {
            this.showFixedLine(LINE_FOCUS_DONE, BUBBLE_MS);
        }
        return true;
    }

    rewardFocus(): boolean {
        return false;
    }

    giveTreat(): boolean {
        return false;
    }

    feedTreat(): boolean {
        return false;
    }

    dropTreat(): boolean {
        return false;
    }

    private enterFocusPose(): void {
        if (this.currentStateEnum === States.focus) {
            return;
        }
        if (
            this.currentStateEnum !== States.chase &&
            this.currentStateEnum !== States.chaseFriend
        ) {
            if (
                (this.currentStateEnum === States.swipe ||
                    this.currentStateEnum === States.writingNotice) &&
                this.holdState &&
                this.holdStateEnum
            ) {
                this.focusHeld = this.holdState;
                this.focusHeldEnum = this.holdStateEnum;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                if (this.currentStateEnum === States.writingNotice) {
                    this.hideSpeechBubble();
                }
            } else if (this.currentStateEnum !== States.writingNotice) {
                this.focusHeld = this.currentState;
                this.focusHeldEnum = this.currentStateEnum;
            }
        }
        this.poseFocus();
    }

    private poseFocus(): void {
        this.currentStateEnum = States.focus;
        this.currentState = new FocusState(this);
        this.setAnimation('idle');
    }

    private resumeFocusHeld(): void {
        const saved = this.focusHeld;
        const savedEnum = this.focusHeldEnum;
        if (saved && savedEnum === States.chaseCursor) {
            this.currentState = saved;
            this.currentStateEnum = savedEnum;
            return;
        }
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
                this.endCursorChaseForTakeover();
                this.currentState = resolveState(States.chaseFriend, this);
                this.currentStateEnum = States.chaseFriend;
                return;
            }
        }

        if (this.focusActive) {
            if (
                this.currentStateEnum !== States.focus &&
                this.currentStateEnum !== States.chase &&
                this.currentStateEnum !== States.chaseFriend
            ) {
                this.enterFocusPose();
            }
        } else {
            this.maybeStartCursorChase();
        }

        var frameResult = this.currentState.nextFrame();
        if (
            this.focusActive &&
            frameResult !== FrameResult.stateContinue &&
            (this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend)
        ) {
            this.poseFocus();
            return;
        }
        if (frameResult === FrameResult.stateComplete) {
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
            this.currentStateEnum === States.writingNotice
        ) {
            return;
        }
        this.wanderState = this.currentState;
        this.wanderStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.chaseCursor;
        this.currentState = new ChaseCursorState(this);
    }

    private resumeWander() {
        this.landOnSurface();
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

    private surfaceAnchor(): { left: number; bottom: number } {
        const surface = this.surface;
        const maxLeft = Math.max(surface.left, surface.right - this.width);
        return {
            left: Math.min(Math.max(this._left, surface.left), maxLeft),
            bottom: surface.bottom,
        };
    }

    private landOnSurface() {
        const anchor = this.surfaceAnchor();
        this.positionBottom(anchor.bottom);
        if (anchor.left !== this.left) {
            this.positionLeft(anchor.left);
        }
    }

    private faceCurrentFrame() {
        const override = this.currentState.facingOverride;
        if (override === HorizontalDirection.left) {
            this.faceLeft();
            return;
        }
        if (override === HorizontalDirection.right) {
            this.faceRight();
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
