import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb, setIdb } from '@/utils/idb';
import type { Folder } from '@/types/folder';

export const useFolderStore = defineStore(
  'folder',
  () => {
    /** 所有資料夾清單 */
    const folderList = ref<Folder[]>([]);
    /** 目前瀏覽的資料夾 ID，null 表示根目錄 */
    const currentFolderId = ref<string | null>(null);

    /** 從目前資料夾往上追溯至根目錄的路徑（含目前資料夾）*/
    const breadcrumbs = computed(() => {
      const result: Folder[] = [];
      const folderMap = new Map(folderList.value.map(folder => [folder.folderId, folder]));
      let currentId = currentFolderId.value;

      while (currentId !== null) {
        const folder = folderMap.get(currentId);

        if (!folder) break;

        result.unshift(folder);
        currentId = folder.parentId;
      }

      return result;
    });

    /** 取得指定父層底下的資料夾（預設為目前瀏覽層）*/
    function childFolders(parentId?: string | null) {
      const pid = parentId === undefined ? currentFolderId.value : parentId;

      return folderList.value.filter(folder => folder.parentId === pid);
    }

    /** 依 ID 取得資料夾 */
    function getFolderById(id: string) {
      return folderList.value.find(folder => folder.folderId === id);
    }

    /** 從 IDB 載入資料夾清單 */
    async function getFolders() {
      const list = await getIdb<Folder[]>(IDB_KEY.FOLDER_LIST);

      if (!list) return;

      folderList.value = list;

      return list;
    }

    /** 建立資料夾 */
    function createFolder(name: string) {
      const now = Date.now();
      const folder: Folder = {
        folderId: crypto.randomUUID(),
        name,
        parentId: currentFolderId.value,
        createDate: now,
        updateDate: now,
      };

      folderList.value.unshift(folder);
      updateFolderIdb();

      return folder;
    }

    /** 重新命名資料夾 */
    function renameFolder(folderId: string, name: string) {
      const folder = folderList.value.find(f => f.folderId === folderId);

      if (!folder) return;

      folder.name = name;
      folder.updateDate = Date.now();

      return updateFolderIdb();
    }

    /** 刪除資料夾及其所有子資料夾 */
    function deleteFolder(folderId: string) {
      const idsToDelete = collectDescendantIds(folderId);

      idsToDelete.add(folderId);

      folderList.value = folderList.value.filter(f => !idsToDelete.has(f.folderId));

      return { deletedIds: idsToDelete, promise: updateFolderIdb() };
    }

    /** 批次刪除多個資料夾及其所有子資料夾（單次 IDB 寫入） */
    function batchDeleteFolders(folderIds: Set<string>) {
      const allDeletedIds = new Set<string>();

      for (const folderId of folderIds) {
        allDeletedIds.add(folderId);

        for (const id of collectDescendantIds(folderId)) {
          allDeletedIds.add(id);
        }
      }

      folderList.value = folderList.value.filter(f => !allDeletedIds.has(f.folderId));

      return { deletedIds: allDeletedIds, promise: updateFolderIdb() };
    }

    /** 導覽至指定資料夾 */
    function navigateTo(folderId: string | null) {
      currentFolderId.value = folderId;
    }

    /** 移動資料夾到另一個資料夾 */
    function moveFolder(folderId: string, targetParentId: string | null) {
      return batchMoveFolders(new Set([folderId]), targetParentId);
    }

    /** 批次移動多個資料夾到指定目標（單次 IDB 寫入），寫入失敗時還原位置 */
    function batchMoveFolders(folderIds: Set<string>, targetParentId: string | null) {
      const previous = new Map<Folder, Pick<Folder, 'parentId' | 'updateDate'>>();

      for (const folderId of folderIds) {
        const folder = folderList.value.find(f => f.folderId === folderId);
        const snapshot = folder && { parentId: folder.parentId, updateDate: folder.updateDate };

        if (folder && snapshot && applyMoveFolder(folderId, targetParentId)) {
          previous.set(folder, snapshot);
        }
      }

      if (previous.size === 0) return;

      return updateFolderIdb().catch((error: unknown) => {
        for (const [folder, snapshot] of previous) {
          if (folder.parentId === targetParentId) Object.assign(folder, snapshot);
        }

        throw error;
      });
    }

    /** 套用單個資料夾移動（不寫 IDB） */
    function applyMoveFolder(folderId: string, targetParentId: string | null): boolean {
      const folder = folderList.value.find(f => f.folderId === folderId);

      if (!folder) return false;

      // 防止移動到自己或自己的子資料夾
      if (folderId === targetParentId) return false;

      const descendants = collectDescendantIds(folderId);

      if (targetParentId !== null && descendants.has(targetParentId)) return false;

      folder.parentId = targetParentId;
      folder.updateDate = Date.now();

      return true;
    }

    /** 遞迴收集所有子資料夾 ID */
    function collectDescendantIds(folderId: string): Set<string> {
      const result = new Set<string>();
      const stack = [folderId];

      while (stack.length > 0) {
        const parentId = stack.pop();

        for (const f of folderList.value) {
          if (f.parentId === parentId && !result.has(f.folderId)) {
            result.add(f.folderId);
            stack.push(f.folderId);
          }
        }
      }

      return result;
    }

    /** 寫入 IDB */
    function updateFolderIdb() {
      return setIdb(IDB_KEY.FOLDER_LIST, folderList.value);
    }

    return {
      folderList,
      currentFolderId,
      childFolders,
      breadcrumbs,
      getFolderById,
      getFolders,
      createFolder,
      renameFolder,
      deleteFolder,
      batchDeleteFolders,
      navigateTo,
      moveFolder,
      batchMoveFolders,
      collectDescendantIds,
      updateFolderIdb,
    };
  },
  {
    persist: {
      pick: ['currentFolderId'],
    },
  },
);
