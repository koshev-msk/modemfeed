'use strict';
'require poll';
'require view';
'require rpc';
'require dom';
'require ui';
'require mwan3.components as components';

var callStatus = rpc.declare({
	object: 'mwan3_autobalancer',
	method: 'status',
	expect: {}
});

function fmtTime(ts) {
	if (!ts)
		return '-';
	return new Date(ts * 1000).toLocaleString();
}

function qSeverity(q) {
	if (q == null)
		return 'muted';
	if (q >= 0.9)
		return 'success';
	if (q >= 0.6)
		return 'warning';
	return 'danger';
}

function skipText(r) {
	if (r.error)
		return r.error;
	if (r.skipped === 'no data')
		return _('No telemetry for: %s').format((r.missing || []).join(', '));
	if (r.skipped === 'total < members')
		return _('Total weight (%d) is less than the number of members (%d).').format(r.total, r.members);
	if (r.skipped === 'cannot build weights')
		return _('Unable to build integer weights.');
	return r.skipped || _('Skipped');
}

function renderOverview(data) {
	if (!data) {
		return E('div', { 'class': 'alert-message warning' }, [
			_('Autobalancer status is unavailable. Make sure the service is running.'),
			' ',
			E('a', { 'href': L.url('admin/network/mwan3/autobalancer') }, _('Open settings'))
		]);
	}

	var nodes = [];

	if (data.observe) {
		nodes.push(E('div', { 'class': 'alert-message warning' },
			_('Observe mode: decisions are logged only; nft weights are not changed.')));
	}
	if (data.error) {
		nodes.push(E('div', { 'class': 'alert-message danger' }, [
			E('strong', {}, _('Last error') + ': '),
			components.text(data.error)
		]));
	}

	nodes.push(components.kvBlock([
		[ _('Mode'), data.observe ? _('Observe only') : _('Active') ],
		[ _('Policy'), components.text(data.policy || '-') ],
		[ _('Interval'), data.interval != null ? data.interval + ' s' : '-' ],
		[ _('Total weight'), data.total != null ? String(data.total) : '-' ],
		[ _('Hysteresis'), data.hyst != null ? Number(data.hyst).toFixed(2) : '-' ],
		[ _('Last apply'), fmtTime(data.last_apply) ],
		[ _('Applied count'), data.apply_count != null ? String(data.apply_count) : '-' ],
		[ _('Last decision'), components.mono(data.summary || '-') ]
	]));

	return E('div', {}, nodes);
}

function renderRules(data) {
	if (!data)
		return E('div', {});

	var rules = data.rules || [];
	if (!rules.length) {
		if (data.summary === 'no vmap')
			return E('div', { 'class': 'alert-message warning' },
				_('No numgen/vmap rules found in the policy chain.'));
		return E('div', {}, components.emptyHint(_('No decision has been made yet.')));
	}

	var out = [];
	rules.forEach(function(r) {
		if (r.error || r.skipped) {
			out.push(E('div', { 'class': 'alert-message warning' }, [
				E('strong', {}, _('Rule %d').format(r.rule) + ': '),
				components.text(skipText(r))
			]));
			return;
		}

		var applyLabel = r.apply ? (data.observe ? _('Would apply') : _('Apply')) : _('No change');
		var applySeverity = r.apply ? (data.observe ? 'warning' : 'info') : 'success';
		var table = new ui.Table(
			[ _('Interface'), _('Quality (q)'), _('Current weight'), _('Target weight'), _('New weight') ],
			{
				id: 'ab-rule-' + r.rule,
				sortable: false,
				classes: 'table'
			},
			components.emptyHint(_('No members'))
		);

		table.update((r.members || []).map(function(m) {
			return [
				components.text(m.iface),
				components.statusText(m.q == null ? '-' : Number(m.q).toFixed(2), qSeverity(m.q), true),
				components.text(m.current),
				components.text(m.target != null ? Number(m.target).toFixed(1) : '-'),
				components.text(m.weight)
			];
		}));

		out.push(E('div', { 'class': 'mwan3-section-gap' }, [
			E('h4', {}, [
				_('Rule %d').format(r.rule) + ': ',
				components.statusText(applyLabel, applySeverity, true)
			]),
			table.render()
		]));
	});

	return E('div', {}, out);
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(callStatus(), null)
		]);
	},

	render: function(data) {
		components.loadStyle();

		var statusRegion = E('div');
		var rulesRegion = E('div');

		function update(result) {
			dom.content(statusRegion, renderOverview(result));
			dom.content(rulesRegion, renderRules(result));
		}

		update(data[0]);

		poll.add(function() {
			return callStatus().then(update).catch(function() {
				update(null);
			});
		}, 5);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('MultiWAN Manager - Autobalancer')),

			E('div', { 'class': 'cbi-section mwan3-section-gap' }, [
				E('h3', {}, _('Status')),
				statusRegion
			]),

			E('div', { 'class': 'cbi-section mwan3-section-gap' }, [
				E('h3', {}, _('Rules')),
				rulesRegion
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
