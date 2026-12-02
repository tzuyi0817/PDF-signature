import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startStoredSync, STORED_CHANNEL, trackStoredWrite, watchStoredWrites } from '.';

function deferred() {
  const handle: { resolve: () => void; reject: (error: Error) => void; promise: Promise<void> } = {
    resolve: () => {},
    reject: () => {},
    promise: Promise.resolve(),
  };

  handle.promise = new Promise<void>((resolve, reject) => {
    handle.resolve = resolve;
    handle.reject = reject;
  });

  return handle;
}

describe('跨分頁同步', () => {
  let otherTab: BroadcastChannel;
  let received: unknown[];
  let stop: (() => void) | undefined;

  beforeEach(() => {
    received = [];
    otherTab = new BroadcastChannel(STORED_CHANNEL);
    otherTab.addEventListener('message', event => received.push(event.data));
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    otherTab.close();
  });

  describe('通知其他分頁', () => {
    it('寫入成功後通知是哪一份清單變了', async () => {
      await trackStoredWrite('files', () => Promise.resolve());

      await vi.waitFor(() => expect(received).toEqual(['files']));
    });

    it('寫入失敗時不通知，並把錯誤往外丟', async () => {
      await expect(trackStoredWrite('files', () => Promise.reject(new Error('QuotaExceededError')))).rejects.toThrow(
        'QuotaExceededError',
      );
      await trackStoredWrite('trash', () => Promise.resolve());

      await vi.waitFor(() => expect(received).toEqual(['trash']));
    });
  });

  describe('收到其他分頁的通知', () => {
    it('重讀那一份清單', async () => {
      const reload = vi.fn(() => Promise.resolve(true));

      stop = startStoredSync(reload);
      otherTab.postMessage('files');

      await vi.waitFor(() => expect(reload).toHaveBeenCalledWith('files'));
    });

    it('本分頁有寫入進行中時，等寫入結束才重讀', async () => {
      const reload = vi.fn(() => Promise.resolve(true));
      const write = deferred();

      stop = startStoredSync(reload);

      const writing = trackStoredWrite('files', () => write.promise);

      otherTab.postMessage('files');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(reload).not.toHaveBeenCalled();

      write.resolve();
      await writing;

      await vi.waitFor(() => expect(reload).toHaveBeenCalledWith('files'));
    });

    it('重讀沒有套用時，下一次寫入結束後再試一次', async () => {
      const reload = vi.fn(() => Promise.resolve(true));

      reload.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
      stop = startStoredSync(reload);
      otherTab.postMessage('files');
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(3));

      await trackStoredWrite('trash', () => Promise.resolve());

      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(4));
      expect(reload).toHaveBeenLastCalledWith('files');
    });

    it('重讀期間陸續到達的通知，超過重試輪數後仍會重讀', async () => {
      const keys = ['files', 'folders', 'archive', 'trash'];
      const reload = vi.fn(async (key: string) => {
        const next = keys[keys.indexOf(key) + 1];

        if (next) otherTab.postMessage(next);
        await new Promise(resolve => setTimeout(resolve, 20));

        return true;
      });

      stop = startStoredSync(reload);
      otherTab.postMessage('files');

      await vi.waitFor(() => expect(reload).toHaveBeenCalledWith('trash'));
    });

    it('重讀失敗不影響之後的通知', async () => {
      const reload = vi.fn(() => Promise.resolve(true));

      reload.mockRejectedValue(new Error('read failed'));
      stop = startStoredSync(reload);
      otherTab.postMessage('files');
      await vi.waitFor(() => expect(reload).toHaveBeenCalled());

      reload.mockReset();
      reload.mockResolvedValue(true);
      otherTab.postMessage('trash');

      await vi.waitFor(() => expect(reload).toHaveBeenCalledWith('trash'));
    });

    it('停止後不再重讀', async () => {
      const reload = vi.fn(() => Promise.resolve(true));

      startStoredSync(reload)();
      otherTab.postMessage('files');
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('讀取期間本分頁是否寫入過', () => {
    it('沒有寫入時回報未變動', () => {
      expect(watchStoredWrites()()).toBe(true);
    });

    it('讀取期間開始了寫入就回報已變動', async () => {
      const isUnchanged = watchStoredWrites();

      await trackStoredWrite('files', () => Promise.resolve());

      expect(isUnchanged()).toBe(false);
    });

    it('還有寫入進行中時回報已變動', async () => {
      const write = deferred();
      const writing = trackStoredWrite('files', () => write.promise);

      expect(watchStoredWrites()()).toBe(false);

      write.resolve();
      await writing;
    });
  });
});
