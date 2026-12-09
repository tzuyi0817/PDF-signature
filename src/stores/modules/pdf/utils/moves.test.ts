import { describe, expect, it } from 'vitest';
import { createDocument } from '@/stores/test-helpers';
import { moveInto, undoMoves, type ListMove } from './moves';
import { replacements } from './versions';

function moveOf(overrides: Partial<ListMove> = {}): ListMove {
  const original = createDocument();

  return { original, moved: original, ...overrides };
}

describe('moveInto', () => {
  it('依序排到目的清單最前面，並回報被取代的同 id 項目', () => {
    const parked = createDocument({ name: 'parked' });
    const other = createDocument({ PDFId: 'other' });
    const first = moveOf();
    const second = moveOf({ moved: createDocument({ PDFId: 'doc-2' }) });

    const { list, displaced } = moveInto([parked, other], [first, second]);

    expect(list).toEqual([second.moved, first.moved, other]);
    expect(displaced).toEqual([parked]);
  });
});

describe('undoMoves', () => {
  it('仍在目的清單的那份移回來源清單，被取代的項目放回原位', () => {
    const parked = createDocument({ name: 'parked' });
    const other = createDocument({ PDFId: 'other' });
    const move = moveOf();

    const undone = undoMoves([other, move.moved], [move], [parked]);

    expect(undone.relisted).toEqual([move.original]);
    expect(undone.target).toEqual([other, parked]);
  });

  it('搬進去時改用新 id 的那份，以原本的 id 放回來源清單', () => {
    const original = createDocument({ updateDate: 5 });
    const move = moveOf({ original, moved: { ...original, PDFId: 'renamed' } });

    const undone = undoMoves([move.moved], [move], []);

    expect(undone.relisted).toEqual([original]);
    expect(undone.target).toEqual([]);
  });

  it('寫入期間被換成新物件的那份也會移回', () => {
    const move = moveOf();
    const replaced = { ...move.moved, folderId: undefined };

    replacements.set(move.moved, replaced);

    const undone = undoMoves([replaced], [move], []);

    expect(undone.relisted).toEqual([replaced]);
    expect(undone.target).toEqual([]);
  });

  it('已被其他動作搬走的那份不動', () => {
    const move = moveOf();
    const other = createDocument({ PDFId: 'other' });

    const undone = undoMoves([other], [move], []);

    expect(undone.relisted).toEqual([]);
    expect(undone.target).toEqual([other]);
  });

  it('丟進垃圾桶的那份以搬移前的物件放回，不帶 trashDate', () => {
    const original = createDocument();
    const move = moveOf({ original, moved: { ...original, trashDate: 10 } });

    const undone = undoMoves([move.moved], [move], []);

    expect(undone.relisted[0]).toBe(original);
  });

  it('寫入期間被換成新物件的那份放回時不帶 trashDate', () => {
    const original = createDocument({ folderId: 'f1' });
    const move = moveOf({ original, moved: { ...original, trashDate: 10 } });
    const replaced = { ...move.moved, folderId: undefined };

    replacements.set(move.moved, replaced);

    const undone = undoMoves([replaced], [move], []);

    expect(undone.relisted).toEqual([{ ...original, folderId: undefined }]);
  });
});
