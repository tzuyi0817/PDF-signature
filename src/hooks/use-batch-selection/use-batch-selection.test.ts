import { describe, expect, it } from 'vitest';
import { ref } from 'vue';
import { useBatchSelection } from '.';

function setup(initialFiles: string[], initialFolders: string[] = []) {
  const fileIds = ref(initialFiles);
  const folderIds = ref(initialFolders);
  const selection = useBatchSelection({ fileIds, folderIds });

  return { fileIds, folderIds, ...selection };
}

describe('useBatchSelection', () => {
  it('is unchecked when nothing is selected', () => {
    const { isSelectAll, hasSelection } = setup(['a', 'b']);

    expect(isSelectAll.value).toBe(false);
    expect(hasSelection.value).toBe(false);
  });

  it('is mixed when only some visible items are selected', () => {
    const { isSelectAll, selectFile } = setup(['a', 'b'], ['f']);

    selectFile('a', true);

    expect(isSelectAll.value).toBe('mixed');
  });

  it('is checked when every visible file and folder is selected', () => {
    const { isSelectAll, selectFile, selectFolder } = setup(['a'], ['f']);

    selectFile('a', true);
    selectFolder('f', true);

    expect(isSelectAll.value).toBe(true);
  });

  it('stays checked when one of several selected documents leaves the list', () => {
    const { fileIds, isSelectAll, selectFile } = setup(['a', 'b', 'x']);

    isSelectAll.value = true;
    selectFile('x', false);
    expect(isSelectAll.value).toBe('mixed');

    fileIds.value = ['a', 'b'];

    expect(isSelectAll.value).toBe(true);
  });

  it('stays checked when a selected folder is deleted without being deselected', () => {
    const { folderIds, isSelectAll } = setup(['a'], ['f', 'g']);

    isSelectAll.value = true;
    folderIds.value = ['g'];

    expect(isSelectAll.value).toBe(true);
  });

  it('is mixed when a deleted selected folder is followed by selecting another folder', () => {
    const { folderIds, isSelectAll, selectFolder } = setup(['x'], ['a', 'b']);

    selectFolder('a', true);
    folderIds.value = ['b'];
    selectFolder('b', true);

    expect(isSelectAll.value).toBe('mixed');
  });

  it('does not treat a selection hidden elsewhere as selecting the visible items', () => {
    const { fileIds, folderIds, isSelectAll, selectFile } = setup(['y', 'z']);

    selectFile('y', true);
    selectFile('z', true);
    fileIds.value = ['a'];
    folderIds.value = ['f'];

    expect(isSelectAll.value).toBe(false);

    selectFile('a', true);

    expect(isSelectAll.value).toBe('mixed');
  });

  it('keeps the header mixed when one of two search matches is selected', () => {
    const { fileIds, isSelectAll, selectFile } = setup(['bar', 'foo1', 'foo2']);

    selectFile('bar', true);
    fileIds.value = ['foo1', 'foo2'];
    selectFile('foo1', true);

    expect(isSelectAll.value).toBe('mixed');
  });

  it('keeps a selected item in the batch while a search hides it', () => {
    const { fileIds, batch, isSelectAll, selectFile } = setup(['a', 'b', 'c']);

    selectFile('a', true);
    fileIds.value = ['b'];
    selectFile('b', true);
    fileIds.value = ['a', 'b', 'c'];

    expect(batch.has('a')).toBe(true);
    expect(isSelectAll.value).toBe('mixed');
  });

  it('selects only the visible items when set to true', () => {
    const { batch, folderBatch, isSelectAll } = setup(['a'], ['f']);

    isSelectAll.value = true;

    expect([...batch]).toEqual(['a']);
    expect([...folderBatch]).toEqual(['f']);
    expect(isSelectAll.value).toBe(true);
  });

  it('stays unchecked when set to true with nothing visible', () => {
    const { isSelectAll, hasSelection } = setup([]);

    isSelectAll.value = true;

    expect(isSelectAll.value).toBe(false);
    expect(hasSelection.value).toBe(false);
  });

  it('keeps the selections hidden by the search when set to false', () => {
    const { fileIds, batch, isSelectAll, hasSelection, selectFile } = setup(['a', 'b']);

    selectFile('a', true);
    fileIds.value = ['b'];
    selectFile('b', true);
    isSelectAll.value = false;

    expect([...batch]).toEqual(['a']);
    expect(hasSelection.value).toBe(true);
  });

  it('clearBatch removes files and folders', () => {
    const { clearBatch, hasSelection, isSelectAll } = setup(['a'], ['f']);

    isSelectAll.value = true;
    clearBatch();

    expect(hasSelection.value).toBe(false);
    expect(isSelectAll.value).toBe(false);
  });

  it('exposes only the selected items that are visible', () => {
    const { fileIds, folderIds, visibleBatch, visibleFolderBatch, selectFile, selectFolder } = setup(['a', 'b'], ['f']);

    selectFile('a', true);
    selectFolder('f', true);
    fileIds.value = ['b'];
    folderIds.value = [];
    selectFile('b', true);

    expect([...visibleBatch.value]).toEqual(['b']);
    expect([...visibleFolderBatch.value]).toEqual([]);
  });

  it('clearVisible keeps the selections hidden by the search', () => {
    const { fileIds, folderIds, batch, folderBatch, isSelectAll, selectFile, selectFolder, clearVisible } = setup(
      ['a', 'b'],
      ['f', 'g'],
    );

    selectFile('a', true);
    selectFolder('f', true);
    fileIds.value = ['b'];
    folderIds.value = ['g'];
    isSelectAll.value = true;
    clearVisible();

    expect([...batch]).toEqual(['a']);
    expect([...folderBatch]).toEqual(['f']);
    expect(isSelectAll.value).toBe(false);
  });
});
