export interface HorizontalSurface {
    left: number;
    right: number;
    bottom: number;
}

/**
 * One extra surface. Coordinates are data, not pixels sampled from a theme.
 * bottom stays distinct from every themeInfo.floor value.
 */
export const LEDGE: HorizontalSurface = {
    left: 36,
    right: 280,
    bottom: 160,
};

const LEDGE_PETS = ['cat', 'totoro', 'squirrel'];

export function mayStandOnLedge(label: string): boolean {
    return LEDGE_PETS.includes(label);
}

export function floorSurface(floor: number): HorizontalSurface {
    return {
        left: 0,
        right: Math.floor(window.innerWidth * 0.95),
        bottom: floor,
    };
}

/**
 * The sill counts only when the pet's left edge is on it. A sprite that
 * merely crosses the near edge while clinging to the wall is not over it.
 * The floor still uses the full sprite span. Pets without climb sprites
 * never receive the ledge, and the floor is the fallback.
 */
export function nextSurfaceUnder(
    label: string,
    floor: number,
    left: number,
    right: number,
    currentBottom: number,
): HorizontalSurface {
    const candidates: HorizontalSurface[] = [floorSurface(floor)];
    if (mayStandOnLedge(label)) {
        candidates.push(LEDGE);
    }
    let landing = floorSurface(floor);
    for (const surface of candidates) {
        const overlaps =
            surface === LEDGE
                ? left >= surface.left && left < surface.right
                : left < surface.right && right > surface.left;
        if (!overlaps || surface.bottom >= currentBottom) {
            continue;
        }
        if (surface.bottom >= landing.bottom) {
            landing = surface;
        }
    }
    return landing;
}
