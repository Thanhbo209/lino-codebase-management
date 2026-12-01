export const ACTIVE_WORKSPACE_COOKIE = "lino-active-workspace";

export type Workspace = {
  id: string;
  name: string;
  slug: string;
  is_personal: boolean;
  created_at: string;
};
