// The Nassau VR menu's picture of a tour: one of its 360 photos ("spots" in tour.json), kept in the tour store.
import { toursBucket } from './intus';

/** The store key of the 360 photo to show for a tour, or null. Picks the spot in the middle of the walk, which is usually inside the home. */
export async function tourCover(tourId: string): Promise<string | null> {
  const b = toursBucket();
  if (!b) return null;
  try {
    const o = await b.get(`${tourId}/tour.json`);
    if (!o) return null;
    const t = (await o.json()) as { spots?: { file?: string; off?: boolean }[] };
    const spots = (t.spots || []).filter((s) => typeof s.file === 'string' && !s.off && /^[\w./-]+\.(webp|jpe?g|png)$/i.test(s.file!) && !s.file!.includes('..'));
    if (!spots.length) return null;
    return `${tourId}/${spots[Math.floor(spots.length / 2)].file}`;
  } catch { return null; }
}
