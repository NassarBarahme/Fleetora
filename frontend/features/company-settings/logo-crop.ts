/**
 * OD-215 square crop. The picture is shown in a square view that it always covers. A crop is
 * the zoom (1 = just covers the view) and the offset of the picture's top-left corner from
 * the view's top-left corner, in view pixels (never positive, never so negative that an edge
 * of the view is left empty).
 */
export type Natural = { width: number; height: number };
export type Crop = { zoom: number; x: number; y: number };
export type SourceRect = { sx: number; sy: number; size: number };

export const CROP_MIN_ZOOM = 1;
export const CROP_MAX_ZOOM = 4;
const SMALL_STEP = 10;
const LARGE_STEP = 40;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const scaleOf = (natural: Natural, view: number, zoom: number) => (view / Math.min(natural.width, natural.height)) * zoom;

function clampCrop(crop: Crop, natural: Natural, view: number): Crop {
  const scale = scaleOf(natural, view, crop.zoom);
  return {
    zoom: crop.zoom,
    x: clamp(crop.x, view - natural.width * scale, 0),
    y: clamp(crop.y, view - natural.height * scale, 0),
  };
}

export function initialCrop(natural: Natural, view: number): Crop {
  const scale = scaleOf(natural, view, CROP_MIN_ZOOM);
  return clampCrop({ zoom: CROP_MIN_ZOOM, x: (view - natural.width * scale) / 2, y: (view - natural.height * scale) / 2 }, natural, view);
}

export function moveCrop(crop: Crop, natural: Natural, view: number, dx: number, dy: number): Crop {
  return clampCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, natural, view);
}

/** Changes the zoom while the picture point under the centre of the view stays there. */
export function zoomCrop(crop: Crop, natural: Natural, view: number, zoom: number): Crop {
  const next = clamp(zoom, CROP_MIN_ZOOM, CROP_MAX_ZOOM);
  const before = scaleOf(natural, view, crop.zoom);
  const after = scaleOf(natural, view, next);
  const centreX = (view / 2 - crop.x) / before;
  const centreY = (view / 2 - crop.y) / before;
  return clampCrop({ zoom: next, x: view / 2 - centreX * after, y: view / 2 - centreY * after }, natural, view);
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;

/** An arrow key moves the picture in that direction; any other key returns the same crop. */
export function nudgeCrop(crop: Crop, natural: Natural, view: number, key: string, large: boolean): Crop {
  if (!(key in ARROWS)) return crop;
  const [x, y] = ARROWS[key as keyof typeof ARROWS];
  const step = large ? LARGE_STEP : SMALL_STEP;
  return moveCrop(crop, natural, view, x * step, y * step);
}

/** Where the view sits in the room the picture leaves it, 0 to 100 on each axis (50 when there is no room). */
export function cropPosition(crop: Crop, natural: Natural, view: number): { across: number; down: number } {
  const scale = scaleOf(natural, view, crop.zoom);
  // `|| 0` turns the -0 of an offset of 0 into 0.
  const room = (length: number, offset: number) => (length * scale - view > 0.5 ? Math.round((-offset / (length * scale - view)) * 100) || 0 : 50);
  return { across: room(natural.width, crop.x), down: room(natural.height, crop.y) };
}

/** The square of the original picture that the view shows, in the picture's own pixels. */
export function cropSourceRect(crop: Crop, natural: Natural, view: number): SourceRect {
  const scale = scaleOf(natural, view, crop.zoom);
  return { sx: -crop.x / scale, sy: -crop.y / scale, size: view / scale };
}
