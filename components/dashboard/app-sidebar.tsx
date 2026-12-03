// components/dashboard/app-sidebar.tsx
"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  LayoutDashboard,
  Network,
  ChevronsUpDown,
  LogOut,
  Plus,
  UserRound,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { LinoLogo } from "@/components/brand/lino-logo";
import { CreateWorkspaceDialog } from "@/components/dashboard/create-workspace-dialog";
import { logOut } from "@/lib/auth/actions";
import { useWorkspace } from "@/components/dashboard/workspace-context";

interface AppSidebarProps {
  user: {
    email: string;
    name: string;
    avatarUrl: string;
  };
}

const navItems = [
  { title: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { title: "Repository map", href: "/dashboard/preview", icon: Network },
];

export function AppSidebar({ user }: AppSidebarProps) {
  const pathname = usePathname();
  const initials = user.name.slice(0, 2).toUpperCase();
  const {
    workspaces,
    selectedWorkspace,
    selectWorkspace,
    isSwitching,
    error: workspaceError,
  } = useWorkspace();
  const [logoutState, logoutAction, isLoggingOut] = useActionState(logOut, {});
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 pb-3 pt-4 group-data-[collapsible=icon]:px-2">
        <DropdownMenu>
          <SidebarMenuButton
            render={<DropdownMenuTrigger />}
            size="lg"
            className="h-17 rounded-md p-2 border border-transparent hover:border-sidebar-border data-popup-open:border-sidebar-border data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
            aria-label="Lino workspace menu"
          >
            <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:flex-none">
              <LinoLogo size={28} showWordmark />
              <span className="mt-1 truncate text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                {selectedWorkspace?.name ?? "No workspace"}
              </span>
            </div>
            <ChevronsUpDown className="ml-auto size-4 group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
          <DropdownMenuContent
            className="w-64 rounded-xl"
            side="bottom"
            align="start"
            sideOffset={8}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>Switch workspace</DropdownMenuLabel>
              {workspaces.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">
                  No workspaces yet.
                </p>
              ) : (
                <DropdownMenuRadioGroup
                  value={selectedWorkspace?.id ?? ""}
                  onValueChange={(value) => void selectWorkspace(value)}
                >
                  {workspaces.map((workspace) => (
                    <DropdownMenuRadioItem
                      disabled={isSwitching}
                      key={workspace.id}
                      value={workspace.id}
                    >
                      {workspace.is_personal ? (
                        <UserRound aria-hidden="true" />
                      ) : (
                        <Building2 aria-hidden="true" />
                      )}
                      <span>{workspace.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              )}
              {workspaceError && (
                <p className="px-2 py-1.5 text-xs text-destructive" role="alert">
                  {workspaceError}
                </p>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setCreateWorkspaceOpen(true)}
              >
                <Plus aria-hidden="true" />
                <span>Create Workspace</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <CreateWorkspaceDialog
          open={createWorkspaceOpen}
          onOpenChange={setCreateWorkspaceOpen}
        />
      </SidebarHeader>

      <SidebarContent className="px-1 group-data-[collapsible=icon]:px-0">
        <SidebarGroup className="px-2 py-2 group-data-[collapsible=icon]:px-0">
          <SidebarGroupLabel className="text-[11px] font-semibold uppercase tracking-[0.12em]">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-3 group-data-[collapsible=icon]:items-center">
              {navItems.map((item) => {
                const isActive =
                  item.href === "/dashboard"
                    ? pathname === "/dashboard"
                    : pathname.startsWith(item.href);

                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      render={
                        <Link
                          href={item.href}
                          aria-label={item.title}
                          aria-current={isActive ? "page" : undefined}
                        />
                      }
                      isActive={isActive}
                      tooltip={item.title}
                      className="h-7 rounded-md data-active:bg-primary data-active:text-primary-foreground data-active:hover:bg-primary data-active:hover:text-primary-foreground"
                    >
                      <item.icon aria-hidden="true" />
                      <span className="group-data-[collapsible=icon]:hidden">
                        {item.title}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-3 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <SidebarMenuButton
                render={<DropdownMenuTrigger />}
                size="lg"
                className="h-12 rounded-xl border border-transparent hover:border-sidebar-border data-popup-open:border-sidebar-border data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
              >
                <Avatar className="size- rounded-xl group-data-[collapsible=icon]:size-7">
                  <AvatarImage src={user.avatarUrl} alt={user.name} />
                  <AvatarFallback className="rounded-xl bg-sidebar-accent text-sidebar-accent-foreground">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate font-semibold">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {user.email}
                  </span>
                </div>
                <ChevronsUpDown className="ml-auto size-4 group-data-[collapsible=icon]:hidden" />
              </SidebarMenuButton>

              <DropdownMenuContent
                className="w-64 rounded-xl"
                side="top"
                align="end"
                sideOffset={8}
              >
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-medium leading-none">
                        {user.name}
                      </p>
                      <p className="text-xs leading-none text-muted-foreground">
                        {user.email}
                      </p>
                    </div>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <form action={logoutAction} className="w-full">
                  <DropdownMenuItem
                    variant="destructive"
                    nativeButton
                    render={<button type="submit" />}
                    disabled={isLoggingOut}
                    className="w-full text-left"
                  >
                    <LogOut aria-hidden="true" />
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </form>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
        {logoutState.error && (
          <p className="px-2 pt-2 text-xs text-destructive" role="alert">
            {logoutState.error}
          </p>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}
