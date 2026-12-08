import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDragMove, type DragMovePayload } from '.';

const moveFilesToFolder = vi.hoisted(() => vi.fn<() => Promise<void>>());
const batchMoveFolders = vi.hoisted(() => vi.fn<() => Promise<void> | undefined>());
const showToast = vi.hoisted(() => vi.fn());

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

vi.mock('@/components/common', () => ({ showToast, toSvgSymbolId: (name: string) => name }));

vi.mock('@/stores', () => ({
  useFolderStore: () => ({ batchMoveFolders, getFolderById: vi.fn() }),
  usePdfStore: () => ({
    PDFList: [
      { PDFId: 'first', folderId: undefined },
      { PDFId: 'second', folderId: undefined },
    ],
    moveFilesToFolder,
  }),
}));

function createDragEvent() {
  return { preventDefault: vi.fn(), dataTransfer: null } as unknown as DragEvent;
}

function drop(payload: DragMovePayload, onMoved: ((moved: DragMovePayload) => void) | null = null) {
  const { startDragMove, onDropTargetDrop } = useDragMove();

  startDragMove(createDragEvent(), payload, { label: 'items', icon: 'file_item' }, onMoved);

  return onDropTargetDrop(createDragEvent(), 'target');
}

function dropFile(pdfId: string) {
  return drop({ pdfIds: [pdfId], folderIds: [] });
}

describe('useDragMove：拖放寫入狀態', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    moveFilesToFolder.mockReset();
    batchMoveFolders.mockReset();
    showToast.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('兩次拖放重疊時，直到最後一次寫入結束才解除寫入中', async () => {
    const { isDropMoving } = useDragMove();

    moveFilesToFolder
      .mockReturnValueOnce(Promise.resolve())
      .mockReturnValueOnce(new Promise<void>(done => setTimeout(done, 100)));

    const firstDrop = dropFile('first');
    const secondDrop = dropFile('second');

    await firstDrop;

    expect(isDropMoving.value).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    await secondDrop;

    expect(isDropMoving.value).toBe(false);
  });

  it('只有檔案寫入失敗時，只回報已移走的資料夾並提示部分失敗', async () => {
    const onMoved = vi.fn();

    batchMoveFolders.mockReturnValueOnce(Promise.resolve());
    moveFilesToFolder.mockReturnValueOnce(Promise.reject(new Error('write failed')));

    await drop({ pdfIds: ['first'], folderIds: ['folder'] }, onMoved);

    expect(onMoved).toHaveBeenCalledExactlyOnceWith({ pdfIds: [], folderIds: ['folder'] });
    expect(showToast).toHaveBeenCalledExactlyOnceWith({ message: 'folder.move_partial', type: 'error' });
  });

  it('資料夾寫入失敗時，不回報任何移動並提示移動失敗', async () => {
    const onMoved = vi.fn();

    batchMoveFolders.mockReturnValueOnce(Promise.reject(new Error('write failed')));

    await drop({ pdfIds: ['first'], folderIds: ['folder'] }, onMoved);

    expect(onMoved).not.toHaveBeenCalled();
    expect(moveFilesToFolder).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledExactlyOnceWith({ message: 'folder.move_failed', type: 'error' });
  });
});
