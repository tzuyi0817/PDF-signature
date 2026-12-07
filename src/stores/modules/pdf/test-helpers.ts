import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, vi } from 'vitest';
import { isArray, isObject, isString } from '@/utils/check-type';
import type { PDF, StoredOverlay } from '@/types/pdf';

export const idb = new Map<unknown, unknown>();
export const setIdbValue = vi.fn((key: unknown, value: unknown) => Promise.resolve(void idb.set(key, value)));

export const idbKeyvalMock = {
  get: (key: unknown) => Promise.resolve(idb.get(key)),
  set: setIdbValue,
  update: (key: unknown, updater: (stored: unknown) => unknown) => {
    try {
      return setIdbValue(key, updater(idb.get(key)));
    } catch (error) {
      return Promise.reject(error);
    }
  },
  del: (key: unknown) => Promise.resolve(void idb.delete(key)),
};

export function readStoredList<T>(key: unknown, isItem: (value: unknown) => value is T) {
  const value = idb.get(key);

  if (value === undefined) return;

  if (!isArray(value) || !value.every(isItem)) {
    throw new TypeError(`${String(key)} holds an unexpected value`);
  }

  return value;
}

function isPDF(value: unknown): value is PDF {
  return isObject(value) && isString(value.PDFId);
}

export function storedIds(key: string) {
  return readStoredList(key, isPDF)?.map(({ PDFId }) => PDFId);
}

export function storedList(key: string) {
  return readStoredList(key, isPDF) ?? [];
}

export function writeFromOtherTab(key: string, change: (list: PDF[]) => PDF[]) {
  idb.set(key, change(storedList(key)));
}

export function setupPdfStoreTest() {
  beforeEach(() => {
    idb.clear();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}

export function createOriginal() {
  return new File(['%PDF-1.7 original'], 'contract.pdf', { type: 'application/pdf' });
}

export function createOverlay(page: number): StoredOverlay {
  return { page, x: 0.1, y: 0.2, width: 0.3, height: 0.1, image: new Blob([`overlay-${page}`], { type: 'image/png' }) };
}

export function createDocument(overrides: Partial<PDF> = {}): PDF {
  return { PDFId: 'doc-1', name: 'contract', updateDate: 1, pages: 3, data: createOriginal(), ...overrides };
}

export function holdNextWrite() {
  const held: { release?: () => void } = {};

  setIdbValue.mockImplementationOnce((storeKey, value) => {
    idb.set(storeKey, value);

    return new Promise<undefined>(resolve => {
      held.release = () => resolve(undefined);
    });
  });

  return held;
}
