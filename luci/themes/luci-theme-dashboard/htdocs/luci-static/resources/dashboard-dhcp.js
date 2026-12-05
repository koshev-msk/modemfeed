'use strict';
'require baseclass';
'require fs';
'require rpc';
'require network';

/*
 * DHCP leases column of the dashboard theme: hostname, IPv4 address and
 * remaining time of the active IPv4 leases, with an icon next to the address
 * telling how the client is connected. The list scrolls inside its column,
 * the full tables stay on the stock pages.
 */

const callLuciDHCPLeases = rpc.declare({
	object: 'luci-rpc',
	method: 'getDHCPLeases',
	expect: { '': {} }
});

const callWirelessDevices = rpc.declare({
	object: 'luci-rpc',
	method: 'getWirelessDevices',
	expect: { '': {} }
});

const callIwinfoAssoclist = rpc.declare({
	object: 'iwinfo',
	method: 'assoclist',
	params: [ 'device', 'mac' ],
	expect: { results: [] }
});

function ipKey(ip) {
	return String(ip || '').split('.').reduce((n, o) => n * 256 + (+o || 0), 0);
}

/* MAC addresses of the stations associated to our access point interfaces */
function stationMacs(radios) {
	const ifnames = [];

	for (const radio of Object.values(L.isObject(radios) ? radios : {}))
		for (const iface of (Array.isArray(radio?.interfaces) ? radio.interfaces : []))
			if (iface?.config?.mode == 'ap' && iface.ifname)
				ifnames.push(iface.ifname);

	return Promise.all(ifnames.map(n => L.resolveDefault(callIwinfoAssoclist(n), [])))
		.then(lists => new Set(lists.flat().map(s => String(s?.mac).toLowerCase())));
}

/* MAC addresses of the complete entries in the ARP table */
function arpMacs(text) {
	const macs = new Set();

	for (const line of String(text).split('\n').slice(1)) {
		const f = line.trim().split(/\s+/);

		if (f.length >= 4 && (parseInt(f[2], 16) & 2) && f[3] != '00:00:00:00:00:00')
			macs.add(f[3].toLowerCase());
	}

	return macs;
}

return baseclass.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callLuciDHCPLeases(), {}),
			L.resolveDefault(network.getHostHints(), null),
			L.resolveDefault(callWirelessDevices(), {}).then(stationMacs),
			L.resolveDefault(fs.read('/proc/net/arp'), '')
		]);
	},

	render([ data, hints, stations, arp ]) {
		if (!(L.hasSystemFeature('dnsmasq') || L.hasSystemFeature('odhcpd')))
			return null;

		const leases = (Array.isArray(data.dhcp_leases) ? data.dhcp_leases : []).slice();
		const machints = hints ? hints.getMACHints(false) : [];
		const wired = arpMacs(arp);

		leases.sort((a, b) => ipKey(a.ipaddr) - ipKey(b.ipaddr));

		const table = E('table', { 'class': 'table' });

		for (const lease of leases) {
			const mac = lease.macaddr ? String(lease.macaddr).toLowerCase() : null;
			const hint = mac ? machints.filter(h => String(h[0]).toLowerCase() == mac)[0] : null;
			let via = null, exp;

			/* wireless first, then the ARP table, otherwise no icon */
			if (mac && stations.has(mac))
				via = E('i', { 'class': 'ds-via ds-via-wifi', 'title': _('Wireless') });
			else if (mac && wired.has(mac))
				via = E('i', { 'class': 'ds-via ds-via-wired', 'title': _('Ethernet') });

			if (lease.expires === false)
				exp = E('em', _('unlimited'));
			else if (lease.expires <= 0)
				exp = E('em', _('expired'));
			else
				exp = '%t'.format(lease.expires);

			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left' }, '%h'.format(lease.hostname || (hint && hint[1]) || '-')),
				E('td', { 'class': 'td left' }, [ lease.ipaddr, via || E([]) ]),
				E('td', { 'class': 'td right' }, exp)
			]));
		}

		return E('div', { 'class': 'ds-pl-col ds-pl-dhcp' }, [
			E('h4', _('DHCP Leases')),
			E('div', { 'class': 'ds-scroll' }, leases.length ? table : E('em', _('No active leases found')))
		]);
	}
});
