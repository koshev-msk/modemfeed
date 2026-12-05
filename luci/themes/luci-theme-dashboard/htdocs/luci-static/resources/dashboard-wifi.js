'use strict';
'require baseclass';
'require rpc';

/*
 * Wireless indicator in the top bar of the dashboard theme: one pill per
 * radio, labelled with its band, green while the radio is up. Data comes
 * from the same ubus call the network module uses, refreshed independently
 * of the page poll loop.
 */

const callWirelessDevices = rpc.declare({
	object: 'luci-rpc',
	method: 'getWirelessDevices',
	expect: { '': {} }
});

const INTERVAL = 10000;

/* returns the band in GHz, or null when it cannot be told */
function bandOf(radio) {
	const cfg = L.isObject(radio.config) ? radio.config : {};
	const ifaces = Array.isArray(radio.interfaces) ? radio.interfaces : [];

	switch (cfg.band) {
	case '2g': return 2.4;
	case '5g': return 5;
	case '6g': return 6;
	case '60g': return 60;
	}

	if (cfg.hwmode)
		return (cfg.hwmode == '11ad') ? 60 : (cfg.hwmode == '11a') ? 5 : 2.4;

	const mhz = ifaces.map(i => i?.iwinfo?.frequency).find(f => f > 0);

	if (mhz)
		return (mhz < 3000) ? 2.4 : (mhz < 5900) ? 5 : (mhz < 7200) ? 6 : 60;

	const ch = parseInt(cfg.channel);

	return (ch > 0) ? ((ch <= 14) ? 2.4 : 5) : null;
}

return baseclass.extend({
	__init__() {
		this.el = document.querySelector('#ds-wifi');

		if (!this.el)
			return;

		this.refresh();

		setInterval(() => document.hidden || this.refresh(), INTERVAL);
	},

	refresh() {
		return L.resolveDefault(callWirelessDevices(), null).then(radios => {
			if (L.isObject(radios))
				this.render(radios);
		});
	},

	render(radios) {
		const list = Object.keys(radios).map(name => ({ name, radio: radios[name], ghz: bandOf(radios[name]) }));

		list.sort((a, b) => ((a.ghz ?? 99) - (b.ghz ?? 99)) || L.naturalCompare(a.name, b.name));

		this.el.hidden = !list.length;

		this.el.querySelector('.ds-wifi-bands').replaceChildren(...list.map(({ name, radio, ghz }) => {
			const up = radio.up && !radio.disabled;
			const ssids = (Array.isArray(radio.interfaces) ? radio.interfaces : [])
				.map(i => i?.config?.ssid).filter(Boolean).join(', ');

			return E('span', {
				'class': 'ds-band' + (up ? '' : ' off'),
				'title': name + (ssids ? ': ' + ssids : '')
			}, (ghz != null) ? '%sGHz'.format(ghz) : 'Wi-Fi');
		}));
	}
});
