/**
 * Helpers for reading an operator's gallery with backward compatibility.
 * Operators without a gallery (or with partially-written legacy data) must
 * keep rendering exactly as before, so every helper accepts a missing gallery.
 */

import type {
  OperatorDoc,
  OperatorGallery,
  OperatorGalleryImage,
} from '@/src/firebase/lastMileTypes';

type GallerySource =
  | (Pick<OperatorDoc, 'gallery'> & Pick<Partial<OperatorDoc>, 'logoUrl' | 'profileImage'>)
  | null
  | undefined;

/** Gallery images in display order, ignoring entries without a usable URL. */
export function getOperatorGalleryImages(source: GallerySource): OperatorGalleryImage[] {
  const images = source?.gallery?.images;
  if (!Array.isArray(images) || images.length === 0) return [];

  return images
    .filter((image) => !!image && typeof image.url === 'string' && image.url.length > 0)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Primary/cover image, falling back to the operator logo for legacy profiles. */
export function getOperatorCoverUrl(source: GallerySource): string | undefined {
  const images = getOperatorGalleryImages(source);
  const cover = source?.gallery?.coverImageUrl;
  if (cover) return cover;
  const primary = images.find((image) => image.isPrimary);
  return primary?.url ?? images[0]?.url ?? source?.logoUrl ?? source?.profileImage ?? undefined;
}

/** Index of the photo shown as the cover, used to open the viewer in place. */
export function getCoverIndex(images: OperatorGalleryImage[]): number {
  if (images.length === 0) return 0;
  const index = images.findIndex((image) => image.isPrimary);
  return index >= 0 ? index : 0;
}

/** First non-empty gallery across docs (users and operators stores). */
export function pickOperatorGallery(
  ...galleries: (OperatorGallery | undefined | null)[]
): OperatorGallery | undefined {
  for (const gallery of galleries) {
    if (gallery && Array.isArray(gallery.images) && gallery.images.length > 0) return gallery;
  }
  return galleries.find((gallery) => !!gallery?.coverImageUrl) ?? undefined;
}

/** Compact "3 photos" label for cards; null when there is nothing to show. */
export function galleryCountLabel(source: GallerySource): string | null {
  const count = getOperatorGalleryImages(source).length;
  if (count === 0) return null;
  return `${count} ${count === 1 ? 'photo' : 'photos'}`;
}
