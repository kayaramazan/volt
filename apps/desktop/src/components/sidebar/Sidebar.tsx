import type { ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Download, FileText, FolderPlus, Plus, Radio } from 'lucide-react';

import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { CollectionTree } from './CollectionTree';
import { ChainsPane } from './ChainsPane';
import { HistoryPane } from './HistoryPane';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';

interface Props {
  workspaceId: string;
}

/**
 * Left sidebar — tabbed between Collections, Chains and History.
 * On top: the create bar (new request / collection / WebSocket, import).
 */
export function Sidebar({ workspaceId }: Props) {
  // Controlled + persisted so the pane survives workspace switches / restarts.
  const sidebarTab = useSelection((s) => s.sidebarTab);
  const setSidebarTab = useSelection((s) => s.setSidebarTab);
  // F1-02: viewers get no create/import actions.
  const readOnly = useWorkspaceReadOnly(workspaceId);

  return (
    <div className="flex h-full flex-col border-r border-border bg-bg">
      {!readOnly && <CreateBar />}

      {/* Tabs */}
      <Tabs
        value={sidebarTab}
        onValueChange={(v) => setSidebarTab(v === 'history' ? 'history' : v === 'chains' ? 'chains' : 'collections')}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <TabsList>
          <TabsTrigger value="collections">Collections</TabsTrigger>
          <TabsTrigger value="chains">Chains</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="collections" className="min-h-0 flex-1 overflow-y-auto">
          <CollectionTree workspaceId={workspaceId} />
        </TabsContent>
        <TabsContent value="chains" className="min-h-0 flex-1 overflow-y-auto">
          <ChainsPane workspaceId={workspaceId} />
        </TabsContent>
        <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto">
          <HistoryPane workspaceId={workspaceId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
const SEGMENT =
  'flex h-8 items-center text-13 outline-none transition-colors hover:bg-border/50 focus-visible:bg-border/50 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60';

/**
 * Create bar: a split button (main action "New request", the arrow lists
 * everything that can be created) next to Import. Labels and the shortcut
 * hint drop out as the sidebar gets narrower (container queries), down to
 * icons only.
 */
function CreateBar() {
  const { open } = useModals();
  const newRequest = () => open({ kind: 'new-request', collectionId: null });
  const importData = () => open({ kind: 'import' });
  const shortcut = IS_MAC ? '⌘N' : 'Ctrl+N';

  return (
    <div className="border-b border-border p-2 [container-type:inline-size]">
      <div className="flex items-center gap-1.5">
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-md border border-border bg-bg-elevated">
          <button
            type="button"
            onClick={newRequest}
            title={`New request (${shortcut})`}
            className={`${SEGMENT} min-w-0 flex-1 gap-2 pl-2.5 pr-2 font-medium text-text`}
          >
            <Plus size={14} strokeWidth={2.25} className="flex-shrink-0 text-accent" aria-hidden />
            <span className="hidden truncate [@container(min-width:130px)]:inline">
              New<span className="hidden [@container(min-width:250px)]:inline"> request</span>
            </span>
            <kbd className="ml-auto hidden flex-shrink-0 font-sans text-[11px] font-normal text-text-muted [@container(min-width:300px)]:inline">
              {shortcut}
            </kbd>
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              aria-label="More to create"
              title="More to create"
              className={`${SEGMENT} group w-7 flex-shrink-0 justify-center border-l border-border text-text-muted hover:text-text data-[state=open]:bg-border/50 data-[state=open]:text-text`}
            >
              <ChevronDown size={13} className="transition-transform duration-150 group-data-[state=open]:rotate-180" aria-hidden />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                collisionPadding={8}
                className="volt-select-content z-[60] min-w-[220px] rounded-lg border border-border bg-bg-elevated p-1 text-13 shadow-xl shadow-black/20"
              >
                <DropdownMenu.Label className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-text-muted">
                  Create
                </DropdownMenu.Label>
                <CreateItem icon={<FileText size={14} />} label="HTTP request" hint={shortcut} onSelect={newRequest} />
                <CreateItem
                  icon={<FolderPlus size={14} />}
                  label="Collection"
                  onSelect={() => open({ kind: 'new-collection', parentId: null })}
                />
                <CreateItem icon={<Radio size={14} />} label="WebSocket" onSelect={() => open({ kind: 'websocket' })} />
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <CreateItem icon={<Download size={14} />} label="Import…" onSelect={importData} />
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        <button
          type="button"
          onClick={importData}
          title="Import from Postman, Insomnia, OpenAPI, HAR or cURL"
          aria-label="Import"
          className={`${SEGMENT} flex-shrink-0 gap-1.5 rounded-md border border-border px-2 text-text-muted hover:text-text [@container(min-width:215px)]:px-2.5`}
        >
          <Download size={14} aria-hidden />
          <span className="hidden [@container(min-width:215px)]:inline">Import</span>
        </button>
      </div>
    </div>
  );
}

function CreateItem({ icon, label, hint, onSelect }: { icon: ReactNode; label: string; hint?: string; onSelect: () => void }) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className="flex cursor-pointer select-none items-center gap-2.5 rounded-md px-2 py-1.5 text-text outline-none data-[highlighted]:bg-accent/15"
    >
      <span className="text-text-muted" aria-hidden>
        {icon}
      </span>
      {label}
      {hint && <span className="ml-auto pl-6 text-[11px] text-text-muted">{hint}</span>}
    </DropdownMenu.Item>
  );
}
