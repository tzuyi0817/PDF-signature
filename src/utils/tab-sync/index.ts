import { isString } from '../check-type';

type Reload = (key: string) => Promise<boolean>;

export const STORED_CHANNEL = 'pdf_signature_stored_lists';

const MAX_ATTEMPTS = 3;

const outdated = new Set<string>();
let channel: BroadcastChannel | undefined;
let reloadStored: Reload | undefined;
let pendingWrites = 0;
let writeCount = 0;
let isReloading = false;
let hasMissedRequest = false;

function openChannel() {
  if (typeof BroadcastChannel === 'undefined') return;

  channel ??= new BroadcastChannel(STORED_CHANNEL);

  return channel;
}

async function reloadOutdated() {
  if (!reloadStored) return;

  if (isReloading) {
    hasMissedRequest = true;
    return;
  }

  isReloading = true;
  hasMissedRequest = false;

  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS && outdated.size > 0 && pendingWrites === 0; attempt += 1) {
      for (const key of new Set(outdated)) {
        outdated.delete(key);

        const isApplied = await reloadStored(key).catch(() => false);

        if (!isApplied) outdated.add(key);
      }
    }
  } finally {
    isReloading = false;
  }

  if (hasMissedRequest) void reloadOutdated();
}

/** 執行一次清單寫入：成功後通知其他分頁，並在本分頁的寫入都結束時補上延後的重讀 */
export async function trackStoredWrite(key: string, write: () => Promise<void>) {
  pendingWrites += 1;
  writeCount += 1;

  try {
    await write();
    openChannel()?.postMessage(key);
  } finally {
    pendingWrites -= 1;

    if (pendingWrites === 0) {
      void reloadOutdated();
    }
  }
}

/**
 * 在讀取已存清單前呼叫，回傳的函式用來在讀完後確認本分頁這段期間沒有寫入；
 * 有寫入就不該套用讀回的內容。
 */
export function watchStoredWrites() {
  const startedAt = writeCount;

  return () => pendingWrites === 0 && startedAt === writeCount;
}

/** 把清單標成需要重讀，本分頁沒有寫入進行中時立刻重讀 */
export function requestStoredReload(keys: Iterable<string>) {
  for (const key of keys) outdated.add(key);

  void reloadOutdated();
}

/**
 * 開始接收其他分頁的寫入通知。
 *
 * @param reload 重讀一份清單的函式
 * @returns 停止接收的函式
 */
export function startStoredSync(reload: Reload) {
  const opened = openChannel();
  const onMessage = ({ data }: MessageEvent<unknown>) => {
    if (isString(data)) requestStoredReload([data]);
  };

  reloadStored = reload;
  opened?.addEventListener('message', onMessage);

  return () => {
    opened?.removeEventListener('message', onMessage);
    outdated.clear();
    reloadStored = undefined;
  };
}
