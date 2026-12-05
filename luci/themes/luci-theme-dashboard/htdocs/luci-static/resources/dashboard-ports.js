'use strict';
'require baseclass';
'require fs';
'require rpc';
'require network';

/*
 * Port status column of the dashboard theme: one flat SVG port icon per
 * ethernet port with the link speed, or a dimmed icon for an unused port.
 * Port discovery follows the stock Port status block.
 */

const callGetBuiltinEthernetPorts = rpc.declare({
	object: 'luci',
	method: 'getBuiltinEthernetPorts',
	expect: { result: [] }
});

const ICON =
	'<svg viewBox="0 0 48 40" aria-hidden="true">' +
	'<path class="ds-port-body" d="M6 4h36a2 2 0 0 1 2 2v22a2 2 0 0 1-2 2h-9v5H15v-5H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>' +
	'<path class="ds-port-pins" d="M13 11v9M18.5 11v9M24 11v9M29.5 11v9M35 11v9"/>' +
	'</svg>';

function speedLabel(speed, duplex) {
	if (!(speed > 0))
		return _('Connected');

	const half = (duplex == 'half') ? '\u202f(H)' : '';

	if (speed < 1000)
		return '%d\u202fM%s'.format(speed, half);

	return '%s\u202fGbE%s'.format(speed / 1000, half);
}

function knownPorts(builtin, boardjson) {
	if (Array.isArray(builtin) && builtin.length)
		return builtin.map(p => ({ device: p.device, role: p.role }));

	let board = {};

	try { board = JSON.parse(boardjson || '{}'); } catch (e) {}

	const ports = [];

	if (L.isObject(board) && L.isObject(board.network)) {
		for (const role of [ 'lan', 'wan' ]) {
			const n = board.network[role];

			if (!L.isObject(n))
				continue;

			if (Array.isArray(n.ports))
				n.ports.forEach(p => ports.push({ device: p, role }));
			else if (typeof(n.device) == 'string')
				ports.push({ device: n.device, role });
		}
	}

	return ports;
}

return baseclass.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callGetBuiltinEthernetPorts(), []),
			L.resolveDefault(fs.read('/etc/board.json'), '{}')
		]);
	},

	render([ builtin, boardjson ]) {
		if (L.hasSystemFeature('swconfig'))
			return null;

		const ports = knownPorts(builtin, boardjson);

		if (!ports.length)
			return null;

		ports.sort((a, b) => L.naturalCompare(a.device, b.device));

		return E('div', { 'class': 'ds-pl-col' }, [
			E('h4', _('Port status')),
			E('div', { 'class': 'ds-ports' }, ports.map(port => {
				const dev = network.instantiateDevice(port.device);
				const carrier = dev.getCarrier();
				const speed = dev.getSpeed();
				const duplex = dev.getDuplex();
				const ico = E('span', { 'class': 'ds-port-ico' });

				ico.innerHTML = ICON;

				return E('div', {
					'class': 'ds-port ' + (carrier ? 'up' : 'down') + (carrier && duplex == 'half' ? ' half' : ''),
					'title': (speed > 0 && duplex) ? _('Speed: %d Mbit/s, Duplex: %s').format(speed, duplex) : null
				}, [
					E('span', { 'class': 'ds-port-name' }, '%h'.format(dev.getName())),
					ico,
					E('span', { 'class': 'ds-port-speed' }, carrier ? speedLabel(speed, duplex) : _('no link'))
				]);
			}))
		]);
	}
});
