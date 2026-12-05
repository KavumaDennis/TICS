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
  MessageSquare,
  Smartphone,
  Building2,
  Sparkles,
  Wallet,
  Star,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  description: string;
  adminOnly?: boolean;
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
      {
        path: '/inbox',
        label: 'Traveler Inbox',
        icon: MessageSquare,
        description: 'Contextual traveler & pickup coordination threads',
      },
      {
        path: '/driver',
        label: 'Driver Companion',
        icon: Smartphone,
        description: 'Live driver dispatch & 4-digit Pickup PIN handshake',
      },
      {
        path: '/payments',
        label: 'Payments & Escrow',
        icon: Wallet,
        description: 'Traveler deposits held in escrow and completed payouts',
      },
      {
        path: '/reviews',
        label: 'Reviews & Trust',
        icon: Star,
        description: 'Verified post-trip ratings, tags and Premier tier status',
      },
    ],
  },
  {
    label: 'Account',
    items: [
      {
        path: '/wrapped',
        label: 'Year Wrapped',
        icon: Sparkles,
        description: 'Annual operator impact showcase & shareable award card',
      },
      {
        path: '/organization',
        label: 'Organization & B2B',
        icon: Building2,
        description: 'Agency, hotel concierge & corporate duty-of-care desk',
      },
      {
        path: '/profile',
        label: 'My Profile',
        icon: UserCog,
        description: 'Operator details and contact information',
      },
      {
        path: '/admin/applications',
        label: 'Approval Queue',
        icon: ShieldCheck,
        description: 'Admin-only operator onboarding review and claims approval',
        adminOnly: true,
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
