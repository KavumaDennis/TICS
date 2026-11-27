import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  Timestamp,
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ImagePlus,
  Images,
  Loader2,
  RefreshCw,
  Save,
  Star,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { getFirebaseFirestore, getFirebaseStorage } from '../../lib/firebase';
import type { OperatorGallery, OperatorGalleryImage } from '../../types';
import ConfirmDialog from '../ui/ConfirmDialog';

const MIN_IMAGES = 3;
const MAX_IMAGES = 10;
const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

type GalleryItem = {
  id: string;
  url: string;
  storagePath: string;
  uploadedAt?: any;
  isPrimary: boolean;
  status: 'ready' | 'uploading' | 'error';
  progress: number;
  error?: string;
  file?: File;
};

interface GalleryManagerProps {
  operatorId: string;
  initialGallery?: OperatorGallery | null;
  onSaved?: (gallery: OperatorGallery) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `img_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function toItems(gallery?: OperatorGallery | null): GalleryItem[] {
  const images = [...(gallery?.images ?? [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0)
  );
  if (images.length === 0) return [];
  const hasPrimary = images.some((image) => image.isPrimary);
  return images.map((image, index) => ({
    id: image.id || `legacy_${index}`,
    url: image.url ?? '',
    storagePath: image.storagePath ?? '',
    uploadedAt: image.uploadedAt,
    isPrimary: hasPrimary ? !!image.isPrimary : index === 0,
    status: 'ready' as const,
    progress: 100,
  }));
}

function validateFile(file: File): string | null {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    return `${file.name}: only JPEG, PNG or WebP images are supported.`;
  }
  if (file.size > MAX_BYTES) {
    return `${file.name}: larger than 5 MB. Please choose a smaller image.`;
  }
  return null;
}

export default function GalleryManager({
  operatorId,
  initialGallery,
  onSaved,
  onDirtyChange,
}: GalleryManagerProps) {
  const [items, setItems] = useState<GalleryItem[]>(() => toItems(initialGallery));
  const [issues, setIssues] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const stalePathsRef = useRef<string[]>([]);

  useEffect(() => {
    setItems(toItems(initialGallery));
    setDirty(false);
    stalePathsRef.current = [];
  }, [initialGallery]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const readyItems = useMemo(() => items.filter((item) => item.status === 'ready'), [items]);
  const uploading = items.some((item) => item.status === 'uploading');
  const readyCount = readyItems.length;
  const remaining = Math.max(0, MIN_IMAGES - readyCount);
  const minimumMet = readyCount >= MIN_IMAGES;
  const completion = Math.min(100, Math.round((readyCount / MIN_IMAGES) * 100));

  const markDirty = useCallback(() => {
    setDirty(true);
    setSavedAt(null);
  }, []);

  const patchItem = useCallback((id: string, patch: Partial<GalleryItem>) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const uploadFile = useCallback(
    (itemId: string, file: File) =>
      new Promise<{ url: string; storagePath: string; uploadedAt: Timestamp }>(
        (resolve, reject) => {
          const storage = getFirebaseStorage();
          const storagePath = `operators/${operatorId}/gallery/${itemId}`;
          const task = uploadBytesResumable(ref(storage, storagePath), file, {
            contentType: file.type,
          });

          task.on(
            'state_changed',
            (snapshot) => {
              const progress = snapshot.totalBytes
                ? Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100))
                : 0;
              patchItem(itemId, { progress });
            },
            (error) => reject(error),
            async () => {
              try {
                const url = await getDownloadURL(task.snapshot.ref);
                resolve({ url, storagePath, uploadedAt: Timestamp.now() });
              } catch (error) {
                reject(error);
              }
            }
          );
        }
      ),
    [operatorId, patchItem]
  );

  const startUpload = useCallback(
    async (itemId: string, file: File) => {
      patchItem(itemId, { status: 'uploading', progress: 0, error: undefined, file });
      try {
        const result = await uploadFile(itemId, file);
        patchItem(itemId, {
          ...result,
          status: 'ready',
          progress: 100,
          error: undefined,
          file: undefined,
        });
        markDirty();
      } catch (error: any) {
        patchItem(itemId, {
          status: 'error',
          progress: 0,
          error:
            error?.code === 'storage/unauthorized'
              ? 'Upload rejected: you can only manage your own gallery.'
              : error?.message || 'Upload failed. Check your connection and try again.',
        });
      }
    },
    [markDirty, patchItem, uploadFile]
  );

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const incoming = Array.from(files);
      if (incoming.length === 0) return;

      const nextIssues: string[] = [];
      const valid: File[] = [];
      const errorItems = items.filter((item) => item.status === 'error');
      const slots = MAX_IMAGES - (items.length - errorItems.length);

      for (const file of incoming) {
        const issue = validateFile(file);
        if (issue) {
          nextIssues.push(issue);
          continue;
        }
        if (valid.length >= slots) {
          nextIssues.push(`A gallery can hold up to ${MAX_IMAGES} images. Extra files were skipped.`);
          break;
        }
        valid.push(file);
      }

      setIssues(nextIssues);
      if (valid.length === 0) return;

      const created = valid.map((file) => ({
        id: newId(),
        url: '',
        storagePath: '',
        isPrimary: false,
        status: 'uploading' as const,
        progress: 0,
        file,
      }));

      setItems((prev) => {
        const primaryExists = prev.some((item) => item.isPrimary && item.status !== 'error');
        const merged = [...prev, ...created];
        if (!primaryExists && merged.length > 0) {
          merged[0] = { ...merged[0], isPrimary: true };
        }
        return merged;
      });

      markDirty();
      created.forEach((item) => {
        void startUpload(item.id, item.file);
      });
    },
    [items, markDirty, startUpload]
  );

  const handlePickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = '';
  };

  const requestReplace = (id: string) => {
    replaceTargetRef.current = id;
    if (replaceInputRef.current) {
      replaceInputRef.current.value = '';
      replaceInputRef.current.click();
    }
  };

  const handleReplaceFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const targetId = replaceTargetRef.current;
    event.target.value = '';
    replaceTargetRef.current = null;
    if (!file || !targetId) return;

    const issue = validateFile(file);
    if (issue) {
      setIssues([issue]);
      return;
    }
    setIssues([]);

    const target = items.find((item) => item.id === targetId);
    const replacementId = newId();
    if (target?.storagePath) stalePathsRef.current.push(target.storagePath);

    setItems((prev) =>
      prev.map((item) =>
        item.id === targetId
          ? {
              ...item,
              id: replacementId,
              url: '',
              storagePath: '',
              uploadedAt: undefined,
              status: 'uploading',
              progress: 0,
              error: undefined,
              file,
            }
          : item
      )
    );
    markDirty();
    void startUpload(replacementId, file);
  };

  const setPrimary = (id: string) => {
    setItems((prev) => prev.map((item) => ({ ...item, isPrimary: item.id === id })));
    markDirty();
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    setItems((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    markDirty();
  };

  const removeItem = (id: string) => {
    const item = items.find((entry) => entry.id === id);
    if (item?.storagePath) stalePathsRef.current.push(item.storagePath);

    setItems((prev) => {
      const next = prev.filter((entry) => entry.id !== id);
      if (item?.isPrimary && next.length > 0) {
        const fallbackIndex = Math.max(
          0,
          next.findIndex((entry) => entry.status === 'ready')
        );
        return next.map((entry, index) => ({
          ...entry,
          isPrimary: index === fallbackIndex,
        }));
      }
      return next;
    });
    markDirty();
  };

  const handleSave = async () => {
    if (!operatorId) return;
    const uploadsPending = items.some((item) => item.status === 'uploading');
    if (uploadsPending) {
      setSaveError('Wait for the current uploads to finish, then save.');
      return;
    }

    const ready = items.filter((item) => item.status === 'ready' && item.url);
    const primary = ready.find((item) => item.isPrimary) ?? ready[0];

    const images: OperatorGalleryImage[] = ready.map((item, index) => ({
      id: item.id,
      url: item.url,
      storagePath: item.storagePath,
      order: index,
      isPrimary: item.id === primary?.id,
      uploadedAt: item.uploadedAt ?? Timestamp.now(),
    }));

    const coverImageUrl = images.find((image) => image.isPrimary)?.url ?? '';

    setSaving(true);
    setSaveError(null);
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'users', operatorId), {
        gallery: {
          images,
          coverImageUrl,
          imageCount: images.length,
          updatedAt: serverTimestamp(),
        },
      });

      // The legacy operators/{uid} mirror is optional: only update when the
      // document already exists so this never creates a second profile record.
      try {
        const operatorRef = doc(db, 'operators', operatorId);
        const snapshot = await getDoc(operatorRef);
        if (snapshot.exists()) {
          await updateDoc(operatorRef, {
            gallery: {
              images,
              coverImageUrl,
              imageCount: images.length,
              updatedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        /* legacy mirror is best-effort */
      }

      if (stalePathsRef.current.length > 0) {
        const storage = getFirebaseStorage();
        const paths = [...new Set(stalePathsRef.current)];
        stalePathsRef.current = [];
        await Promise.allSettled(paths.map((path) => deleteObject(ref(storage, path))));
      }

      setItems((prev) => prev.map((item) => ({ ...item, isPrimary: item.id === primary?.id })));
      setDirty(false);
      setSavedAt(Date.now());
      onSaved?.({
        images,
        coverImageUrl,
        imageCount: images.length,
        updatedAt: null,
      });
    } catch (error: any) {
      setSaveError(
        error?.code === 'permission-denied'
          ? 'Firestore rejected the save. Publish the updated security rules, then retry.'
          : error?.message || 'Could not save the gallery.'
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmRemoveItem = items.find((item) => item.id === confirmRemoveId);

  return (
    <section className="card" aria-labelledby="gallery-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <Images className="mt-0.5 h-4 w-4 shrink-0 text-accent-400" />
          <div className="min-w-0">
            <h2 id="gallery-heading" className="section-title text-base">
              Showcase Your Place
            </h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-ink-muted">
              Add {MIN_IMAGES}–{MAX_IMAGES} photos of your vehicles, lodge and team. Travelers
              see these across TICS when choosing an operator.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className={minimumMet ? 'badge-green' : 'badge-yellow'}>
            {minimumMet ? (
              <>
                <CheckCircle2 className="h-3 w-3" /> Minimum met
              </>
            ) : (
              <>
                <AlertCircle className="h-3 w-3" />
                {remaining} more needed
              </>
            )}
          </span>
          <span className="badge-gray font-data">
            {readyCount} / {MAX_IMAGES}
          </span>
        </div>
      </div>

      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${
            minimumMet ? 'bg-success-500' : 'bg-brand-500'
          }`}
          style={{ width: `${completion}%` }}
        />
      </div>
      <p className="mt-2 text-[11px] text-ink-subtle">
        {minimumMet
          ? `Your gallery is ready. ${readyCount} of ${MAX_IMAGES} slots used.`
          : `Add ${remaining} more ${remaining === 1 ? 'photo' : 'photos'} to complete your gallery. You can save before then and finish later.`}
      </p>

      {issues.length > 0 && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning-500/25 bg-warning-500/10 p-3 text-warning-400" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            {issues.map((issue) => (
              <p key={issue} className="text-xs leading-relaxed">
                {issue}
              </p>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setIssues([])}
            aria-label="Dismiss upload warnings"
            className="icon-btn h-6 w-6 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {saveError && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-danger-500/25 bg-danger-500/10 p-3 text-danger-400" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="text-xs leading-relaxed">{saveError}</p>
        </div>
      )}

      {savedAt && !dirty && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-success-500/25 bg-success-500/10 p-3 text-success-400" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <p className="text-xs">Gallery saved. Travelers will see the updated photos.</p>
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {items.map((item, index) => (
          <div
            key={item.id}
            className={`group overflow-hidden rounded-xl border bg-navy-800/60 ${
              item.isPrimary ? 'border-brand-500/50 ring-1 ring-brand-500/30' : 'border-white/[0.08]'
            }`}
          >
            <div className="relative aspect-[4/3] bg-navy-900">
              {item.status === 'ready' && item.url ? (
                <img
                  src={item.url}
                  alt={`Gallery image ${index + 1}`}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                  onError={(event) => {
                    (event.target as HTMLImageElement).style.visibility = 'hidden';
                  }}
                />
              ) : item.status === 'uploading' ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3">
                  <Loader2 className="h-5 w-5 animate-spin text-brand-300" />
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-brand-500 transition-[width] duration-200"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  <span className="text-2xs text-ink-subtle">Uploading {item.progress}%</span>
                </div>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center">
                  <AlertCircle className="h-5 w-5 text-danger-400" />
                  <span className="text-2xs leading-relaxed text-danger-400">
                    {item.error || 'Upload failed'}
                  </span>
                </div>
              )}

              {item.isPrimary && item.status === 'ready' && (
                <span className="badge-blue absolute left-2 top-2 border-white/20 bg-navy-900/85 text-brand-200 shadow-sm">
                  <Star className="h-3 w-3 fill-current" /> Cover
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-1 border-t border-white/[0.06] px-1.5 py-1">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => setPrimary(item.id)}
                  disabled={item.status !== 'ready' || item.isPrimary}
                  aria-label={`Set image ${index + 1} as cover`}
                  title="Set as cover"
                  className="icon-btn h-7 w-7 disabled:opacity-40"
                >
                  <Star className={`h-3.5 w-3.5 ${item.isPrimary ? 'fill-current text-brand-300' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => moveItem(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move image ${index + 1} earlier`}
                  title="Move earlier"
                  className="icon-btn h-7 w-7 disabled:opacity-30"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveItem(index, 1)}
                  disabled={index === items.length - 1}
                  aria-label={`Move image ${index + 1} later`}
                  title="Move later"
                  className="icon-btn h-7 w-7 disabled:opacity-30"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex items-center">
                {item.status === 'error' && item.file ? (
                  <button
                    type="button"
                    onClick={() => void startUpload(item.id, item.file!)}
                    aria-label={`Retry upload for image ${index + 1}`}
                    title="Retry upload"
                    className="icon-btn h-7 w-7"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => requestReplace(item.id)}
                    disabled={item.status === 'uploading'}
                    aria-label={`Replace image ${index + 1}`}
                    title="Replace image"
                    className="icon-btn h-7 w-7 disabled:opacity-30"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmRemoveId(item.id)}
                  disabled={item.status === 'uploading'}
                  aria-label={`Remove image ${index + 1}`}
                  title="Remove image"
                  className="icon-btn h-7 w-7 text-danger-400 hover:text-danger-400 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}

        {items.length < MAX_IMAGES && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              addFiles(event.dataTransfer.files);
            }}
            className={`flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-3 text-center transition-colors ${
              dragging
                ? 'border-brand-500 bg-brand-500/10 text-brand-200'
                : 'border-white/15 text-ink-subtle hover:border-brand-500/50 hover:bg-white/[0.03] hover:text-ink-muted'
            }`}
          >
            <ImagePlus className="h-6 w-6" />
            <span className="text-xs font-medium">Add photos</span>
            <span className="text-2xs leading-relaxed">
              Drag &amp; drop or browse
              <br />
              JPEG, PNG, WebP · max 5 MB
            </span>
          </button>
        )}
      </div>

      {items.length === 0 && (
        <p className="mt-4 rounded-xl border border-white/[0.06] bg-navy-800/50 p-4 text-center text-xs leading-relaxed text-ink-subtle">
          No photos yet. Operators with a complete gallery are more likely to be selected by
          travelers.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
        <p className="text-[11px] leading-relaxed text-ink-subtle">
          {dirty
            ? 'You have unsaved gallery changes.'
            : 'Order, cover and photos are saved separately from the profile fields.'}
        </p>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || uploading || !dirty}
          className="btn-primary"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? 'Saving gallery…' : 'Save gallery'}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        multiple
        className="sr-only"
        onChange={handlePickFiles}
        aria-label="Add gallery photos"
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(',')}
        className="sr-only"
        onChange={handleReplaceFile}
        aria-label="Choose a replacement photo"
      />

      <ConfirmDialog
        open={confirmRemoveId !== null}
        title="Remove this photo?"
        description={
          confirmRemoveItem?.isPrimary
            ? 'This is your cover photo. Removing it will promote the next photo as the cover when you save.'
            : 'The photo is removed from your gallery when you save. The stored file is deleted at the same time.'
        }
        confirmLabel="Remove photo"
        busy={false}
        onClose={() => setConfirmRemoveId(null)}
        onConfirm={() => {
          if (confirmRemoveId) removeItem(confirmRemoveId);
          setConfirmRemoveId(null);
        }}
      />
    </section>
  );
}
