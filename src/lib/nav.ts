export interface NavItem {
  id: string;
  label: string;
  icon: string;
  soon?: boolean;
}
export interface NavGroup {
  label: string;
  items: NavItem[];
  bottom?: boolean;        // pinned to the bottom of the sidebar
}

// An access point bridges VLANs and has no WAN, DHCP server or firewall of its
// own, so the menu follows what an AP does: who is on it, the Wi-Fi it
// broadcasts, the wired side, and the device itself. The upstream router
// screens are not routed (see Shell.svelte); their code is left in the tree.
export const nav: NavGroup[] = [
  {
    label: 'Access point',
    items: [
      { id: 'overview', label: 'Overview', icon: 'i-map' },
      { id: 'clients', label: 'Clients', icon: 'i-clients' },
      { id: 'events', label: 'Events', icon: 'i-bell' }
    ]
  },
  {
    label: 'Wi-Fi',
    items: [
      { id: 'ssids', label: 'SSIDs', icon: 'i-wifi' },
      { id: 'radios', label: 'Radios', icon: 'i-wan' },
      { id: 'channels', label: 'Channels', icon: 'i-qos' }
    ]
  },
  {
    label: 'Network',
    items: [
      { id: 'networks', label: 'Networks', icon: 'i-layers' },
      { id: 'mgmt', label: 'Management IP', icon: 'i-lan' }
    ]
  },
  {
    label: 'System',
    bottom: true,
    items: [
      { id: 'admin', label: 'Administration', icon: 'i-admin' },
      { id: 'firmware', label: 'Firmware', icon: 'i-power' },
      { id: 'software', label: 'Software', icon: 'i-pkg' },
      { id: 'log', label: 'System Log', icon: 'i-log' },
      { id: 'diag', label: 'Diagnostics', icon: 'i-pulse' }
    ]
  }
];

export const titles: Record<string, string> = Object.fromEntries(
  nav.flatMap((g) => g.items.map((i) => [i.id, i.label]))
);
