'use strict';

// Один проход без I/O: статус + живая цепочка + uci -> решение.
// inp = { order, members: { iface: base_weight }, status: { iface: {...} }, doc, chain }

import { DEFAULTS, new_state, quality, targets, integerize, needs_apply } from 'mwan3_autobalancer.model';
import { vmap_rules, widths, name_by_id, rebuild_batch } from 'mwan3_autobalancer.chain';

// Усредняем живые track_ip. Мёртвые цели учитываем как 100% потерь,
// иначе потеря одного из нескольких track_ip выглядела бы как здоровый линк.
// Если живых замеров нет -> null.
export function sample_of(st) {
	if (st == null || st.status != 'online')
		return null;
	let tracks = st.track_ip ?? [];
	if (!length(tracks))
		return null;
	let n = 0, lat = 0.0, loss = 0.0;
	for (let t in tracks) {
		if (t.status == 'up' && t.latency > 0) {
			n++;
			lat += t.latency;
			loss += (t.packetloss ?? 0);
		} else {
			loss += 100;
		}
	}
	return n ? { latency: lat / n, loss: loss / length(tracks) } : null;
};

function rule_members(inp, vr) {
	let names = [], list = [];
	for (let e in vr.entries) {
		let name = name_by_id(inp.order, e.id);
		let base = (name != null) ? inp.members[name] : null;
		if (base == null)
			return { error: `id ${e.id}: iface not exist in this policy` };
		push(names, name);
		push(list, { base });
	}
	return { names, list };
}

function fq(q) { return (q == null) ? '-' : sprintf('%.2f', q); }

export function plan(inp, cfg, states) {
	cfg = cfg ?? DEFAULTS;
	let status = inp.status ?? {};
	let vrs = vmap_rules(inp.doc), lines = [], parts = [], weights = {}, any = false, q = {}, info = [];

	if (!length(vrs))
		return { batch: null, lines: ['rule not found in numgen/vmap (one member or unknown form)'], summary: 'no vmap', info: [] };

	// Сбросить накопленное EWMA у интерфейсов, которые сейчас не online:
	// после возврата линка baseline не должен опираться на старые замеры.
	let stale = [];
	for (let name, st in states)
		if (status[name]?.status != 'online')
			push(stale, name);
	for (let name in stale)
		delete states[name];

	for (let n = 0; n < length(vrs); n++) {
		let vr = vrs[n], rm = rule_members(inp, vr);
		if (rm.error) {
			push(lines, `rule ${n}: ${rm.error}`);
			push(parts, `${n}:пропуск`);
			push(info, { rule: n, error: rm.error });
			continue;
		}
		if (cfg.total < length(rm.names)) {
			push(lines, sprintf('rule %d: total %d < %d members, rule skipped', n, cfg.total, length(rm.names)));
			push(parts, `${n}:skip(total<members)`);
			push(info, { rule: n, skipped: 'total < members', total: cfg.total, members: length(rm.names) });
			continue;
		}
		let missing = [];
		for (let i = 0; i < length(rm.names); i++) {
			let name = rm.names[i];
			if (!exists(q, name)) {
				if (!exists(states, name))
					states[name] = new_state();
				q[name] = quality(sample_of(status[name]), states[name], cfg);
			}
			if (q[name] == null && index(missing, name) < 0)
				push(missing, name);
			rm.list[i].q = q[name];
		}
		if (length(missing)) {
			for (let name in missing)
				push(lines, sprintf('rule %d: %s has no telemetry, rule skipped', n, name));
			push(parts, `${n}:skip(no data)`);
			push(info, { rule: n, skipped: 'no data', missing });
			continue;
		}

		let t = targets(rm.list, cfg.total), w = integerize(t, cfg.total), cur = widths(vr);
		if (t == null || w == null) {
			push(lines, sprintf('rule %d: cannot build integer weights, rule skipped', n));
			push(parts, `${n}:skip(weights)`);
			push(info, { rule: n, skipped: 'cannot build weights' });
			continue;
		}
		let members_info = [];
		for (let i = 0; i < length(rm.names); i++) {
			push(lines, sprintf('rule %d: %s weight %d (target %.1f of %d) q=%s', n, rm.names[i], cur[i], t[i], cfg.total, fq(rm.list[i].q)));
			push(members_info, { iface: rm.names[i], weight: w[i], target: t[i], q: rm.list[i].q, current: cur[i] });
		}

		let apply = (vr.mod != cfg.total) || needs_apply(cur, t, cfg.total, cfg.hyst);
		push(parts, `${n}:` + join(',', map(rm.names, (nm, i) => `${nm}=${w[i]}`)) + (apply ? '*' : ''));
		push(info, { rule: n, apply, members: members_info });
		if (apply) {
			weights[n] = w;
			any = true;
		}
	}

	return {
		batch: any ? rebuild_batch(inp.doc, inp.chain, weights) : null,
		lines,
		summary: join(' ', parts),
		info
	};
};

// Откат к «стоку»: ширины диапазонов = базовые веса из uci
export function restore_plan(inp) {
	let vrs = vmap_rules(inp.doc), weights = {}, any = false;
	for (let n = 0; n < length(vrs); n++) {
		let rm = rule_members(inp, vrs[n]);
		if (rm.error)
			continue;
		weights[n] = map(rm.list, x => x.base);
		any = true;
	}
	return any ? rebuild_batch(inp.doc, inp.chain, weights) : null;
};
