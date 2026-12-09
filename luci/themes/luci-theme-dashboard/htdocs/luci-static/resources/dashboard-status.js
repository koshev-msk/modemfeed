'use strict';
'require baseclass';
'require dom';
'require fs';
'require network';
'require dashboard-memory as memory';
'require dashboard-ports as ports';
'require dashboard-dhcp as dhcp';
'require poll';

/*
 * Status overview tweaks of the dashboard theme. Everything happens in the
 * browser and only when this theme is active: the stock status includes are
 * left alone and the unwanted sections are hidden with the ds-hidden class.
 */

const HISTORY = 60;
const traffic = {};

function progressbar(value, max) {
	const pc = Math.floor((100 / (parseInt(max) || 100)) * (parseInt(value) || 0));

	return E('div', {
		'class': 'cbi-progressbar',
		'title': '%s / %s (%d%%)'.format(value, max, pc)
	}, E('div', { 'style': 'width:%.2f%%'.format(pc) }));
}

/* Keeps a rolling history of rx/tx rates (bytes/s) per L3 device. */
function sampleTraffic(dev) {
	const now = Date.now();
	const rx = dev.getRXBytes();
	const tx = dev.getTXBytes();
	const st = traffic[dev.getName()] ??= { hist: [], t: now, rx, tx };
	const dt = (now - st.t) / 1000;

	/* IPv4 and IPv6 boxes may share one device, sample it once per tick */
	if (dt >= 1) {
		st.hist.push({
			d: Math.max(0, rx - st.rx) / dt,
			u: Math.max(0, tx - st.tx) / dt
		});

		if (st.hist.length > HISTORY)
			st.hist.shift();

		st.t = now;
		st.rx = rx;
		st.tx = tx;
	}

	return st.hist;
}

function formatRate(bytes) {
	const units = [ 'bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s' ];
	let v = bytes * 8, i = 0;

	if (!v)
		return '—';

	for (; v >= 1000 && i < units.length - 1; i++)
		v /= 1000;

	return '%.1f %s'.format(v, units[i]);
}

function renderGraph(hist) {
	const W = 300, H = 60;
	const max = Math.max(1, ...hist.map(p => Math.max(p.d, p.u)));
	const step = W / (HISTORY - 1);
	const first = (HISTORY - hist.length) * step;
	const line = key => hist.map((p, i) =>
		'%.1f,%.1f'.format((HISTORY - hist.length + i) * step, H - 2 - (H - 6) * p[key] / max)).join(' ');
	const wrap = E('div', { 'class': 'ds-graph' });

	wrap.innerHTML =
		'<svg viewBox="0 0 %d %d" preserveAspectRatio="none">'.format(W, H) +
		(hist.length > 1 ?
			'<polygon class="ds-g-area" points="%.1f,%d %s %d,%d"/>'.format(first, H, line('d'), W, H) +
			'<polyline class="ds-g-up" points="%s"/>'.format(line('u')) +
			'<polyline class="ds-g-down" points="%s"/>'.format(line('d')) :
			'<line class="ds-g-idle" x1="0" y1="%d" x2="%d" y2="%d"/>'.format(H - 2, W, H - 2)) +
		'</svg>';

	return wrap;
}

return baseclass.extend({
	__init__() {
		const view = document.querySelector('#view');

		if (!view)
			return;

		this.card = E('div', { 'class': 'cbi-section ds-net', 'style': 'display:none' });
		this.memcard = E('div', { 'class': 'cbi-section ds-mem', 'style': 'display:none' });
		view.parentNode.insertBefore(this.card, view);
		this.plcard = E('div', { 'class': 'cbi-section ds-pl', 'style': 'display:none' });
		view.parentNode.insertBefore(this.memcard, view);
		view.parentNode.insertBefore(this.plcard, view);

		/* the stock includes are rebuilt on every poll tick, so keep tidying */
		new MutationObserver(() => this.tidy(view)).observe(view, { childList: true, subtree: true });

		this.refresh();
		poll.add(() => this.refresh());
	},

	tidy(view) {
		const hidden = [
			_('Network'), _('System'), _('Memory'), _('Storage'),
			_('Port status'), _('DHCP Leases'), _('Wireless')
		];

		view.querySelectorAll('.cbi-section').forEach(sec => {
			const name = sec.querySelector('.cbi-title h3')?.firstChild?.data?.trim();

			if (hidden.indexOf(name) >= 0)
				sec.classList.add('ds-hidden');
		});
	},

	refresh() {
		return network.flushCache().then(() => Promise.all([
			L.resolveDefault(fs.trimmed('/proc/sys/net/netfilter/nf_conntrack_count'), null),
			L.resolveDefault(fs.trimmed('/proc/sys/net/netfilter/nf_conntrack_max'), null),
			network.getWANNetworks(),
			network.getWAN6Networks(),
			memory.load(),
			ports.load(),
			dhcp.load()
		])).then(([ ct_count, ct_max, wan_nets, wan6_nets, meminfo, portinfo, dhcpinfo ]) => {
			dom.content(this.card, this.render(ct_count, ct_max, wan_nets, wan6_nets));
			this.card.style.display = '';

			dom.content(this.memcard, memory.render(meminfo));
			this.memcard.style.display = '';

			const cols = [ ports.render(portinfo), dhcp.render(dhcpinfo) ].filter(c => c != null);

			dom.content(this.plcard, E('div', { 'class': 'ds-pl-grid' + (cols.length > 1 ? ' ds-pl-two' : '') }, cols));
			this.plcard.style.display = cols.length ? '' : 'none';
		});
	},

	renderUpstream(ifc, ipv6) {
		const dev = ifc.getL3Device();
		const active = (dev && ifc.getProtocol() != 'none');
		const addrs = ((ipv6 ? ifc.getIP6Addrs() : ifc.getIPAddrs()) || []).map(a => a.split('/')[0]);
		const hist = dev ? sampleTraffic(dev) : [];
		const last = hist[hist.length - 1] || { d: 0, u: 0 };

		return E('div', { 'class': 'ds-up' + (active ? ' active' : '') }, [
			E('div', { 'class': 'ds-up-head' }, [
				E('span', { 'class': 'ds-up-id' }, [
					E('strong', ipv6 ? _('IPv6 Upstream') : _('IPv4 Upstream')),
					E('span', { 'class': 'ds-up-if' }, [ ifc.getName() ])
				]),
				E('span', { 'class': 'ds-up-ip' },
					addrs.length
						? addrs.flatMap((a, i) => i ? [ E('br'), a ] : [ a ])
						: E('em', _('Not connected')))
			]),
			E('div', { 'class': 'ds-up-rates' }, [
				E('span', '↓ ' + formatRate(last.d)),
				E('span', '↑ ' + formatRate(last.u))
			]),
			renderGraph(hist)
		]);
	},

	render(ct_count, ct_max, wan_nets, wan6_nets) {
		const grid = E('div', { 'class': 'ds-net-grid' });

		for (const ifc of wan_nets)
			grid.appendChild(this.renderUpstream(ifc, false));

		for (const ifc of wan6_nets)
			grid.appendChild(this.renderUpstream(ifc, true));

		return E([
			E('div', { 'class': 'cbi-title' }, E('h3', _('Network'))),
			grid,
			ct_max ? E('div', { 'class': 'ds-conn' }, [
				E('span', _('Active Connections')),
				progressbar(ct_count, ct_max)
			]) : E([])
		]);
	}
});
