import { networkInterfaces } from 'node:os';

const VIRTUAL = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|Tailscale|ZeroTier|Bluetooth|TAP|TUN/i;
/** Addresses a phone could reach, best first: Wi-Fi, then cable, then the rest. */
export function localAddresses(all = networkInterfaces()): Array<{ address: string; label: string }> {
  const rank = (label: string): number => (/wi-?fi|wlan|wireless/i.test(label) ? 0 : /ethernet/i.test(label) ? 1 : 2);
  return Object.entries(all)
    .flatMap(([label, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => ({ address: a.address, label })))
    .filter((a) => !VIRTUAL.test(a.label))
    .sort((a, b) => rank(a.label) - rank(b.label));
}
