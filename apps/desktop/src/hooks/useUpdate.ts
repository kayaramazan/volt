// Self-update status (GitHub Releases). Main pushes `update:status` events on
// every transition; we mirror them into the query cache so every consumer
// (banner, Settings) re-renders without polling.

import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { onVoltEvent, voltApi } from '@/lib/volt-api';

export type UpdateStatus = Awaited<ReturnType<(typeof voltApi)['update:status']>>;

const KEY = ['update-status'];

export function useUpdateStatus() {
  const qc = useQueryClient();
  useEffect(
    () =>
      onVoltEvent((event) => {
        const e = event as { kind?: string; status?: UpdateStatus };
        if (e.kind === 'update:status' && e.status) qc.setQueryData(KEY, e.status);
      }),
    [qc],
  );
  return useQuery({ queryKey: KEY, queryFn: () => voltApi['update:status']({}) });
}

export function useUpdateActions() {
  const qc = useQueryClient();
  const set = (s: UpdateStatus) => qc.setQueryData(KEY, s);
  return {
    check: useMutation({ mutationFn: () => voltApi['update:check']({}), onSuccess: set }),
    download: useMutation({ mutationFn: () => voltApi['update:download']({}), onSuccess: set }),
    install: useMutation({ mutationFn: () => voltApi['update:install']({}) }),
    setAuto: useMutation({
      mutationFn: (enabled: boolean) => voltApi['update:setAuto']({ enabled }),
      onSuccess: set,
    }),
  };
}
