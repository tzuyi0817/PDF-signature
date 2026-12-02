import { IDB_KEY } from '@/constants/idb';
import { useFolderStore, usePdfStore } from '@/stores';
import { loadImage } from '@/utils/image';
import { requestStoredReload, startStoredSync } from '@/utils/tab-sync';

const STORED_LISTS = [IDB_KEY.FOLDER_LIST, IDB_KEY.PDF_LIST, IDB_KEY.ARCHIVE_LIST, IDB_KEY.TRASH_LIST];

export async function preloadStorage() {
  const { getCurrentPDF, getPDF, getArchive, getTrash } = usePdfStore();
  const { getFolders } = useFolderStore();

  await Promise.all([getCurrentPDF(), getPDF(), getArchive(), getTrash(), getFolders()]);
  syncStorageAcrossTabs();
  requestStoredReload(STORED_LISTS);
}

/**
 * 其他分頁寫入清單後重讀；分頁從背景回到前景時也重讀一次，補上可能漏掉的通知。
 * 啟動時讀完才開始接收通知，讀取期間其他分頁的寫入會漏掉，開始接收後全部重讀一次；
 * 重讀資料夾後會接著重讀檔案清單，把資料夾已不存在的文件歸到根目錄。
 */
function syncStorageAcrossTabs() {
  const { reloadList } = usePdfStore();
  const { reloadFolders } = useFolderStore();

  startStoredSync(async key => {
    if (key !== IDB_KEY.FOLDER_LIST) return reloadList(key);

    return (await reloadFolders()) && reloadList(IDB_KEY.PDF_LIST);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;

    requestStoredReload(STORED_LISTS);
  });
}

export async function preloadImages() {
  const images = import.meta.glob<string>('@/assets/img/*', {
    eager: true,
    query: '?url',
    import: 'default',
  });
  const promises = Object.values(images).map(loadImage);

  await Promise.allSettled(promises);
}
