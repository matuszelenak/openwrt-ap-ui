export interface NavItem {
  id: string;
  label: string;
  icon: string;
  soon?: boolean;
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

// AP fork: an access point bridges VLANs and has no WAN, DHCP server or
// firewall of its own, so the router screens are left out of the menu (and the
// route table in Shell.svelte). Their code stays untouched to ease upstream merges.
export const nav: NavGroup[] = [
  {
    label: 'Access Point',
    items: [
      { id: 'overview', label: 'Overview', icon: 'i-map' },
      { id: 'ssids', label: 'SSIDs', icon: 'i-wifi' },
      { id: 'clients', label: 'Clients', icon: 'i-clients' },
      { id: 'radios', label: 'Radios', icon: 'i-wan' },
      { id: 'channels', label: 'Channels', icon: 'i-qos' }
    ]
  },
  {
    label: 'System',
    items: [
      { id: 'mgmt', label: 'Management IP', icon: 'i-lan' },
      { id: 'admin', label: 'Administration', icon: 'i-admin' },
      { id: 'log', label: 'System Log', icon: 'i-log' },
      { id: 'firmware', label: 'Firmware', icon: 'i-power' },
      { id: 'software', label: 'Software', icon: 'i-pkg' }
    ]
  }
];

export const titles: Record<string, string> = Object.fromEntries(
  nav.flatMap((g) => g.items.map((i) => [i.id, i.label]))
);
