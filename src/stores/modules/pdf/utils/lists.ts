import { getIdb } from '@/utils/idb';
import { useFolderStore } from '../../folder';
import { newestPerId } from './versions';
import type { PDF } from '@/types/pdf';
import type { Ref } from 'vue';

export interface PdfLists {
  PDFList: Ref<PDF[]>;
  archiveList: Ref<PDF[]>;
  trashList: Ref<PDF[]>;
}

export async function loadList(key: string, list: Ref<PDF[]>) {
  const stored = await getIdb<PDF[]>(key);

  if (!stored) return;

  const unique = newestPerId(stored);

  list.value = unique;

  return unique;
}

export function withoutFolder(pdf: PDF): PDF {
  return { ...pdf, folderId: undefined };
}

/** 要搬進的清單已有同一份文件的另一版時，搬進去的那份改用新的 id，兩版都保留 */
export function keepingOtherVersion(PDF: PDF, list: readonly PDF[]): PDF {
  const other = list.find(({ PDFId }) => PDFId === PDF.PDFId);

  return other && other.updateDate !== PDF.updateDate ? { ...PDF, PDFId: crypto.randomUUID() } : PDF;
}

/** 檔案原資料夾已不存在時，還原至根目錄 */
export function sanitizeFolderId(pdf: PDF): PDF {
  const folderStore = useFolderStore();

  return pdf.folderId && !folderStore.getFolderById(pdf.folderId) ? withoutFolder(pdf) : pdf;
}
