import { VitalsPet } from './vitals';

const DRAG_PX = 6;

function pointerBottom(clientY: number, pet: VitalsPet): number {
    const box = pet.calculateSpriteWidth(pet.size);
    return Math.max(0, window.innerHeight - clientY - box);
}

/**
 * Click says a short line. A drag lifts the dog and drops it onto the
 * ledge or the floor. The press does not bubble into the ball throw.
 */
export function bindDogCare(collision: HTMLDivElement, pet: VitalsPet): void {
    let startX = 0;
    let startY = 0;
    let dragging = false;
    let suppressClick = false;

    collision.addEventListener('mousedown', (event) => {
        event.stopPropagation();
        event.preventDefault();
        startX = event.clientX;
        startY = event.clientY;
        dragging = false;

        const move = (ev: MouseEvent) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (!dragging) {
                if (pet.dragging) {
                    return;
                }
                if (Math.abs(dy) >= DRAG_PX && Math.abs(dy) > Math.abs(dx)) {
                    dragging = true;
                    pet.beginCarry(ev.clientX, pointerBottom(ev.clientY, pet));
                }
            }
            if (dragging) {
                pet.dragCarry(ev.clientX, pointerBottom(ev.clientY, pet));
            }
        };
        const up = (ev: MouseEvent) => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            if (dragging) {
                suppressClick = true;
                pet.dropCarry(ev.clientX, pointerBottom(ev.clientY, pet));
            }
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    });

    collision.addEventListener('click', () => {
        if (suppressClick) {
            suppressClick = false;
            return;
        }
        pet.speak();
    });
}
