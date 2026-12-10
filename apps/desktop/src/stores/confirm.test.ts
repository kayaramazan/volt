import { describe, expect, it } from 'vitest';
import { confirmDialog, useConfirm } from './confirm';

describe('confirmDialog', () => {
  it('resolves with the answer and clears the question', async () => {
    const p = confirmDialog({ title: 'Delete?', confirmLabel: 'Delete' });
    expect(useConfirm.getState().pending?.options.title).toBe('Delete?');
    useConfirm.getState().answer(true);
    await expect(p).resolves.toBe(true);
    expect(useConfirm.getState().pending).toBeNull();
  });
  it('a new question cancels the one still open', async () => {
    const first = confirmDialog({ title: 'First', confirmLabel: 'OK' });
    const second = confirmDialog({ title: 'Second', confirmLabel: 'OK' });
    await expect(first).resolves.toBe(false);
    useConfirm.getState().answer(false);
    await expect(second).resolves.toBe(false);
  });
});
