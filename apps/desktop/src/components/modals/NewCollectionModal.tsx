import { useState, type FormEvent } from 'react';
import { FolderPlus } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { useCreateCollection } from '@/hooks/useData';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';

export function NewCollectionModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'new-collection';
  const parentId = current.kind === 'new-collection' ? current.parentId : null;
  const { workspaceId } = useSelection();

  const create = useCreateCollection();
  const [name, setName] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!workspaceId || !name.trim()) return;
    try {
      await create.mutateAsync({ workspaceId, parentId, name: name.trim() });
      setName('');
      close();
    } catch {
      // Hook already toasts the error; keep the modal open so the user can retry.
    }
  }

  const FORM_ID = 'new-collection-form';
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title={parentId ? 'New folder' : 'New collection'}
      description={
        parentId
          ? 'A folder groups requests inside this collection.'
          : 'A collection groups related requests, with folders, shared auth and docs.'
      }
      icon={<FolderPlus size={17} />}
      className="max-w-md"
      footer={
        <>
          <span />
          <div className="flex gap-2">
            <Button variant="ghost" type="button" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={FORM_ID} disabled={!name.trim() || create.isPending}>
              {parentId ? 'Create folder' : 'Create collection'}
            </Button>
          </div>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={submit}>
        <label htmlFor="new-collection-name" className="mb-1.5 block text-xs font-medium text-text-muted">
          Name
        </label>
        <Input
          id="new-collection-name"
          data-autofocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="bg-bg"
          placeholder={parentId ? 'Invoices' : 'Payments API'}
          required
        />
      </form>
    </Dialog>
  );
}
