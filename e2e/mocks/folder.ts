import { importModule } from './common';
import type { Page } from '@playwright/test';

interface FolderStoreModule {
  useFolderStore: () => {
    createFolder: (name: string) => { promise: Promise<void> };
    deleteFolder: (folderId: string) => { promise: Promise<void> };
    moveFolder: (folderId: string, targetParentId: string | null) => Promise<void> | undefined;
    navigateTo: (folderId: string | null) => void;
    folderList: Array<{ folderId: string; name: string; parentId: string | null }>;
  };
}

export async function createMockFolder(page: Page, name: string) {
  await page.addScriptTag({ content: String(importModule) });

  return page.evaluate(async folderName => {
    const { useFolderStore } = await importModule<FolderStoreModule>('/src/stores');
    const store = useFolderStore();

    await store.createFolder(folderName).promise;

    return store.folderList[0];
  }, name);
}

export async function createMockFolders(page: Page, names: string[]) {
  await page.addScriptTag({ content: String(importModule) });

  return page.evaluate(async folderNames => {
    const { useFolderStore } = await importModule<FolderStoreModule>('/src/stores');
    const store = useFolderStore();

    await Promise.all(folderNames.map(name => store.createFolder(name).promise));

    return store.folderList;
  }, names);
}

export async function deleteMockFolder(page: Page, folderId: string) {
  await page.addScriptTag({ content: String(importModule) });

  await page.evaluate(async id => {
    const { useFolderStore } = await importModule<FolderStoreModule>('/src/stores');

    await useFolderStore().deleteFolder(id).promise;
  }, folderId);
}

export async function moveMockFolder(page: Page, folderId: string, targetParentId: string | null) {
  await page.addScriptTag({ content: String(importModule) });

  await page.evaluate(
    async ({ id, targetId }) => {
      const { useFolderStore } = await importModule<FolderStoreModule>('/src/stores');

      await useFolderStore().moveFolder(id, targetId);
    },
    { id: folderId, targetId: targetParentId },
  );
}
