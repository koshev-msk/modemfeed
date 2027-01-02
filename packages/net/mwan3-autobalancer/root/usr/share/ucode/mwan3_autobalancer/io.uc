'use strict';

// Весь I/O в одном месте: uci, ubus, nft. Логика живёт в plan.uc / chain.uc.

import { cursor } from 'uci';
import { connect } from 'ubus';
import * as fs from 'fs';
import { DEFAULTS } from 'mwan3_autobalancer.model';

const STATE = '/var/run/mwan3-autobalancer.state';

function as_list(v) {
	return (type(v) == 'array') ? v : (v == null ? [] : [v]);
}

function as_bool(v, def) {
	if (v == null)
		return def;
	return index(['1', 'true', 'yes', 'on', 'enabled'], sprintf('%s', v)) >= 0;
}

function as_int(v, def) {
	if (v == null)
		return def;
	let s = sprintf('%s', v);
	return match(s, /^[0-9]+$/) ? int(s) : def;
}

function as_hyst(v) {
	if (v == null)
		return DEFAULTS.hyst;
	let s = sprintf('%s', v);
	if (!match(s, /^[0-9]+(\.[0-9]+)?$/))
		return DEFAULTS.hyst;
	return s * 1.0;
}

export function load_config() {
	let c = cursor(), s = c.get_all('mwan3_autobalancer', 'main') ?? {};
	let interval = as_int(s.interval, 30), total = as_int(s.total, DEFAULTS.total);
	return {
		...DEFAULTS,
		enabled:  as_bool(s.enabled, false),
		observe:  as_bool(s.observe, true),
		policy:   s.policy ?? 'balanced',
		interval: interval < 5 ? 5 : interval,
		total:    total < 2 ? DEFAULTS.total : total,
		hyst:     as_hyst(s.hyst)
	};
};

// Состояние EWMA переживает рестарт сервиса (но не перезагрузку: /var/run — tmpfs).
// Формат простой построчный, чтобы повреждённая строка не роняла демона.
export function load_state() {
	let out = {}, raw = fs.readfile(STATE);
	if (!raw)
		return out;
	for (let line in split(raw, '\n')) {
		let p = split(trim(line), ' ');
		if (length(p) != 4 || !length(p[0]))
			continue;
		let name = p[0], vals = [], ok = true;
		for (let i = 1; i < 4; i++) {
			if (p[i] == '-') {
				push(vals, null);
			} else if (match(p[i], /^[0-9]+(\.[0-9]+)?$/)) {
				push(vals, p[i] * 1.0);
			} else {
				ok = false;
				break;
			}
		}
		if (ok)
			out[name] = { lat: vals[0], base: vals[1], loss: vals[2] };
	}
	return out;
};

export function save_state(states) {
	let lines = [];
	for (let name, st in states) {
		push(lines, sprintf('%s %s %s %s', name,
			st.lat == null ? '-' : sprintf('%.6f', st.lat),
			st.base == null ? '-' : sprintf('%.6f', st.base),
			st.loss == null ? '-' : sprintf('%.6f', st.loss)));
	}
	fs.writefile(STATE, length(lines) ? join('\n', lines) + '\n' : '');
};

// порядок секций interface задаёт id интерфейсов (как в mwan3_update_iface_to_table)
function read_mwan3(policy) {
	let c = cursor(), order = [], members = {};
	c.load('mwan3');
	c.foreach('mwan3', 'interface', s => { push(order, s['.name']); });

	let pol = c.get_all('mwan3', policy);
	for (let m in as_list(pol?.use_member)) {
		let s = c.get_all('mwan3', m);
		if (s?.interface)
			members[s.interface] = int(s.weight ?? 1);
	}
	return { order, members };
}

function read_status() {
	let conn = connect();
	let r = conn ? conn.call('mwan3', 'status', { section: 'interfaces' }) : null;
	return r?.interfaces;
}

function read_chain(chain) {
	let p = fs.popen(`nft -j list chain inet mwan3 ${chain} 2>/dev/null`, 'r');
	if (!p)
		return null;
	let out = p.read('all');
	p.close();
	return length(out) ? json(out) : null;
}

// Живая цепочка всё ещё та же, что была в снимке? Защита от гонки с mwan3,
// который мог перестроить policy-chain между collect() и nft_apply().
export function chain_unchanged(chain, ref) {
	let now = read_chain(chain);
	return now != null && sprintf('%J', now) == sprintf('%J', ref);
}

// -> { order, members, status, doc, chain } или { error }
export function collect(cfg) {
	if (!match(cfg.policy, /^[A-Za-z0-9_]+$/) || length(cfg.policy) > 15)
		return { error: `wrong policy name: ${cfg.policy}` };
	let m = read_mwan3(cfg.policy);
	if (!length(m.members))
		return { error: `no members in ${cfg.policy}` };
	let status = read_status();
	if (status == null)
		return { error: 'mwan3 ubus status did not respond' };
	let chain = 'mwan3_policy_' + cfg.policy;
	let doc = read_chain(chain);
	if (doc == null)
		return { error: `${chain} does not exist` };
	return { order: m.order, members: m.members, status, doc, chain };
};

export function nft_apply(batch) {
	let pid = '0', stat = fs.readfile('/proc/self/stat');
	if (stat) {
		let p = split(trim(stat), ' ');
		if (length(p) && match(p[0], /^[0-9]+$/))
			pid = p[0];
	} else {
		pid = sprintf('%d', time());
	}
	let path = `/var/run/mwan3-autobalancer.${pid}.batch`;
	fs.writefile(path, batch);
	let rc = system(['nft', '-j', '-f', path], 5000);
	fs.unlink(path);
	return rc == 0;
};
