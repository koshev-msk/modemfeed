'use strict';
'require baseclass';
'require rpc';

/*
 * Memory card of the dashboard theme: RAM donut chart on the left, storage
 * progress bars on the right. Uses the same data sources as the stock Memory
 * and Storage status blocks.
 */

const callSystemInfo = rpc.declare({
	object: 'system',
	method: 'info'
});

const callMountPoints = rpc.declare({
	object: 'luci',
	method: 'getMountPoints',
	expect: { result: [] }
});

/* same list as the stock Storage block */
const MountSkipList = [ '/rom', '/tmp', '/dev', '/overlay', '/' ];

const R = 48;
const C = 2 * Math.PI * R;

function bytes(v) {
	return String.format('%1024.2mB', v);
}

function progressbar(value, max) {
	const vn = parseInt(value) || 0;
	const mn = parseInt(max) || 100;
	const pc = Math.floor((100 / mn) * vn);

	return E('div', {
		'class': 'cbi-progressbar',
		'title': '%s / %s (%d%%)'.format(bytes(value), bytes(max), pc)
	}, E('div', { 'style': 'width:%.2f%%'.format(pc) }));
}

function renderDonut(parts, total) {
	const wrap = E('div', { 'class': 'ds-donut-wrap' });
	let offset = 0;

	const circles = parts.filter(p => p.value > 0).map(p => {
		const len = C * p.value / total;
		const svg = '<circle class="ds-seg ds-seg-%s" cx="60" cy="60" r="%d" stroke-dasharray="%.2f %.2f" stroke-dashoffset="%.2f"/>'
			.format(p.id, R, len, C - len, -offset);

		offset += len;

		return svg;
	});

	wrap.innerHTML = '<svg class="ds-donut" viewBox="0 0 120 120"><g transform="rotate(-90 60 60)">%s</g></svg>'
		.format(circles.join(''));

	wrap.appendChild(E('div', { 'class': 'ds-donut-total' }, String.format('%1024.1mB', total)));

	return wrap;
}

function renderMemory(mem) {
	if (!mem.total)
		return E('em', '?');

	const free = mem.free || 0;
	const buffered = mem.buffered || 0;
	const cached = mem.cached || 0;
	const used = Math.max(0, mem.total - free - buffered - cached);

	const parts = [
		{ id: 'used', label: _('Used'), value: used },
		{ id: 'buffered', label: _('Buffered'), value: buffered },
		{ id: 'cached', label: _('Cached'), value: cached },
		{ id: 'free', label: _('Free'), value: free }
	];

	const legend = E('ul', { 'class': 'ds-legend' }, parts
		.filter(p => p.id == 'used' || p.id == 'free' || p.value > 0)
		.map(p => E('li', [
			E('i', { 'class': 'ds-dot ds-dot-' + p.id }),
			E('span', p.label),
			E('b', bytes(p.value)),
			E('em', '%d%%'.format(Math.round(100 * p.value / mem.total)))
		])));

	return E('div', { 'class': 'ds-mem-body' }, [ renderDonut(parts, mem.total), legend ]);
}

function renderStorage(root, mounts) {
	/* rows are keyed by their name like in the stock Storage block: /proc/mounts
	   may list one mount twice (/boot on x86), and the list from rpcd is not filtered */
	const rows = new Map();

	if (root.total)
		rows.set(_('Disk space'), [ root.used * 1024, root.total * 1024 ]);

	for (const m of mounts) {
		if (MountSkipList.includes(m.mount))
			continue;

		const label = '%h (%h)'.format(m.device, m.mount);

		if (!rows.has(label))
			rows.set(label, [ m.size - m.free, m.size ]);
	}

	const table = E('table', { 'class': 'table' });

	for (const [ label, [ used, size ] ] of rows)
		table.appendChild(E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left', 'width': '33%' }, label),
			E('td', { 'class': 'td left' }, progressbar(used, size))
		]));

	return table;
}

return baseclass.extend({
	load() {
		return Promise.all([
			L.resolveDefault(callSystemInfo(), {}),
			L.resolveDefault(callMountPoints(), [])
		]);
	},

	render([ info, mounts ]) {
		const mem = L.isObject(info.memory) ? info.memory : {};
		const root = L.isObject(info.root) ? info.root : {};

		return E('div', { 'class': 'ds-mem-grid' }, [
			E('div', { 'class': 'ds-mem-col' }, [ E('h4', _('Memory')), renderMemory(mem) ]),
			E('div', { 'class': 'ds-mem-col' }, [ E('h4', _('Storage')), renderStorage(root, mounts) ])
		]);
	}
});
