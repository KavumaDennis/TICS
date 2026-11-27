import {
  LayoutDashboard,
  Users,
  Car,
  Radio,
  Map,
  Clock,
  Mail,
  Inbox,
  LifeBuoy,
  UserCog,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      {
        path: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        description: 'Today at a glance, arrivals board and quick actions',
      },
      {
        path: '/live-map',
        label: 'Live Map',
        icon: Map,
        description: 'Driver and traveler positions on the map',
      },
      {
        path: '/live',
        label: 'Live Operations',
        icon: Radio,
        description: 'Active rides and dispatch status',
      },
    ],
  },
  {
    label: 'Guests & fleet',
    items: [
      {
        path: '/travelers',
        label: 'Travelers',
        icon: Users,
        description: 'Traveler directory, assignments and locations',
      },
      {
        path: '/ride-requests',
        label: 'Ride Requests',
        icon: Inbox,
        description: 'Pending pickup requests to assign',
      },
      {
        path: '/ride-history',
        label: 'Ride History',
        icon: Clock,
        description: 'Completed and cancelled rides',
      },
      {
        path: '/drivers',
        label: 'Drivers',
        icon: Car,
        description: 'Driver roster and availability',
      },
    ],
  },
  {
    label: 'Travel desk',
    items: [
      {
        path: '/travel-requests',
        label: 'Requests & Bookings',
        icon: Mail,
        description: 'Standalone and trip-linked requests to quote and complete',
      },
      {
        path: '/recovery',
        label: 'Trip Recovery',
        icon: LifeBuoy,
        description: 'Disruption plans needing operator input',
      },
    ],
  },
  {
    label: 'Account',
    items: [
      {
        path: '/profile',
        label: 'My Profile',
        icon: UserCog,
        description: 'Operator details and contact information',
      },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export function isActivePath(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function findNavItem(pathname: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((item) => isActivePath(pathname, item.path));
}
