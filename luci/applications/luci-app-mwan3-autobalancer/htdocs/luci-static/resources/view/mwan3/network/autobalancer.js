'use strict';
'require form';
'require view';
'require uci';
'require rpc';
'require ui';

var callInitAction = rpc.declare({
	object: 'luci',
	method: 'setInitAction',
	params: ['name', 'action'],
	expect: { result: false }
});

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('mwan3'),
			uci.load('mwan3_autobalancer')
		]);
	},

	render: function() {
		var m, s, o;

		m = new form.Map('mwan3_autobalancer', _('MWAN3 Autobalancer'),
			_('Adaptive weight controller for mwan3-nft based on link latency and loss. Saving settings restarts the service.'));

		s = m.section(form.NamedSection, 'main', 'autoweight');

		o = s.option(form.Flag, 'enabled', _('Enable'),
			_('Start the autobalancer daemon.'));
		o.default = o.disabled;
		o.rmempty = false;

		o = s.option(form.Flag, 'observe', _('Observe only'),
			_('Log decisions without changing nft weights.'));
		o.default = o.enabled;
		o.rmempty = false;

		var policies = (uci.sections('mwan3', 'policy') || []).map(function(p) {
			return p['.name'];
		});
		var current = uci.get('mwan3_autobalancer', 'main', 'policy');
		if (current && policies.indexOf(current) < 0)
			policies.push(current);
		if (!policies.length)
			policies.push('balanced');
		policies.sort();

		o = s.option(form.ListValue, 'policy', _('Policy'),
			_('mwan3 policy to balance. It should have at least two members with check_quality enabled.'));
		policies.forEach(function(name) {
			o.value(name, name);
		});
		o.default = 'balanced';
		o.rmempty = false;

		o = s.option(form.Value, 'interval', _('Interval (seconds)'),
			_('Seconds between passes (minimum 5).'));
		o.datatype = 'range(5, 86400)';
		o.default = '30';
		o.placeholder = '30';

		o = s.option(form.Value, 'total', _('Total weight'),
			_('Sum of integer weights in the nft chain. Must be at least the number of members in each rule.'));
		o.datatype = 'range(2, 1000)';
		o.default = '20';
		o.placeholder = '20';

		o = s.option(form.Value, 'hyst', _('Hysteresis'),
			_('Apply a new weight only when the target deviates by at least this many weight steps.'));
		o.datatype = 'ufloat';
		o.default = '1.0';
		o.placeholder = '1.0';

		return m.render();
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(L.bind(function() {
			ui.changes.apply(mode == '0');
			window.setTimeout(L.bind(function() {
				callInitAction('mwan3-autobalancer', 'restart').catch(function(err) {
					ui.addNotification(null, E('p', {},
						_('Failed to restart mwan3-autobalancer: %s').format((err && err.message) || err)), 'warning');
				});
			}, this), 3000);
		}, this));
	}
});
