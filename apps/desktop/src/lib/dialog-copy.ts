// Confirmation copy that must match what the sync engine does: a workspace
// deleted on the server (or a removed member's access) makes it disappear from
// each affected device on its next sync; only unsynced edits survive, as a
// local "(offline copy)". The server keeps a deleted workspace for 30 days.

export const OFFLINE_COPY_NOTE = 'Unsynced edits on other devices are kept as an offline copy.';

export function deleteWorkspaceConfirm(name: string, synced: boolean): string {
  const head = `Delete workspace "${name}"?\n\n`;
  if (!synced) {
    return `${head}All of its collections, requests, environments and history on this device will be removed. This cannot be undone.`;
  }
  return `${head}It is deleted for everyone on their next sync, and the server removes it for good after 30 days. ${OFFLINE_COPY_NOTE} This cannot be undone.`;
}

export const REMOVE_MEMBER_COPY = `They will lose access to this team's workspaces. The workspaces are removed from their devices on their next sync; their unsynced edits are kept as an offline copy.`;

export const DELETE_TEAM_COPY = `This removes the team and its shared workspaces for every member. The workspaces disappear from each device on its next sync and the server removes them for good after 30 days. ${OFFLINE_COPY_NOTE}`;

export const LEAVE_TEAM_COPY = `You will lose access to this team's workspaces. They are removed from your devices on your next sync; your unsynced edits are kept as an offline copy. You can rejoin only with a new invite.`;
