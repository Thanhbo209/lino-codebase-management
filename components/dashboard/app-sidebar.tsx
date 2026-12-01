// components/dashboard/app-sidebar.tsx
"use client";

import { useActionState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  LayoutDashboard,
  FolderGit2,
  Users,
  Settings,
  ChevronsUpDown,
  LogOut,
  UserRound,
  User as UserIcon,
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
  { title: "Repositories", href: "/dashboard/repositories", icon: FolderGit2 },
  { title: "Members", href: "/dashboard/members", icon: Users },
  { title: "Settings", href: "/dashboard/settings", icon: Settings },
];

export function AppSidebar({ user }: AppSidebarProps) {
  const pathname = usePathname();
  const initials = user.name.slice(0, 2).toUpperCase();
  const { selectedWorkspace, selectWorkspace } = useWorkspace();
  const [logoutState, logoutAction, isLoggingOut] = useActionState(logOut, {});

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 pb-3 pt-4 group-data-[collapsible=icon]:px-2">
        <DropdownMenu>
          <SidebarMenuButton
            render={<DropdownMenuTrigger />}
            size="lg"
            className="h-12 rounded-xl border border-transparent hover:border-sidebar-border data-popup-open:border-sidebar-border data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
          >
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground shadow-sm group-data-[collapsible=icon]:size-8">
              L
            </div>
            <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate text-sm font-semibold">Lino</span>
              <span className="mt-1 truncate text-xs text-muted-foreground">
                {selectedWorkspace.name}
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
              <DropdownMenuRadioGroup
                value={selectedWorkspace.id}
                onValueChange={(value) => {
                  if (value === "personal" || value === "codebase") {
                    selectWorkspace(value);
                  }
                }}
              >
                <DropdownMenuRadioItem value="personal">
                  <UserRound aria-hidden="true" />
                  <span>Personal Workspace</span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="codebase">
                  <Building2 aria-hidden="true" />
                  <span>Codebase Workspace</span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarHeader>

      <SidebarContent className="px-1 group-data-[collapsible=icon]:px-0">
        <SidebarGroup className="px-2 py-2 group-data-[collapsible=icon]:px-0">
          <SidebarGroupLabel className="px-3 text-[11px] font-semibold uppercase tracking-[0.12em]">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1 group-data-[collapsible=icon]:items-center">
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
                          aria-current={isActive ? "page" : undefined}
                        />
                      }
                      isActive={isActive}
                      tooltip={item.title}
                      className="h-10 rounded-lg data-active:bg-primary data-active:text-primary-foreground data-active:hover:bg-primary data-active:hover:text-primary-foreground"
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
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    render={<Link href="/dashboard/settings" />}
                  >
                    <UserIcon aria-hidden="true" />
                    <span>Profile</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive">
                  <form action={logoutAction} className="w-full">
                    <button
                      type="submit"
                      disabled={isLoggingOut}
                      className="flex w-full items-center text-left disabled:opacity-50"
                    >
                      <LogOut aria-hidden="true" />
                      <span>{isLoggingOut ? "Signing out..." : "Sign out"}</span>
                    </button>
                  </form>
                </DropdownMenuItem>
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
