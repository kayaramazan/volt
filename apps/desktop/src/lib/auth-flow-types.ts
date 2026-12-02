export type { AuthExtResponse } from './auth-ext-types';
export interface InviteMailLike {
  mail?: 'sent' | 'failed' | 'disabled';
  link?: string;
  code?: string;
}
