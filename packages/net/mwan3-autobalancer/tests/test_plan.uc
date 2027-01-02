'use strict';

import { plan } from 'mwan3_autobalancer.plan';
import { DEFAULTS, new_state } from 'mwan3_autobalancer.model';

function check(cond, msg) {
	if (!cond) {
		printf('FAIL: %s\n', msg);
		exit(1);
	}
	printf('ok: %s\n', msg);
}

let doc = json('{"nftables":[' +
	'{"chain":{"family":"inet","table":"mwan3","name":"mwan3_policy_balanced","handle":1}},' +
	'{"rule":{"family":"inet","table":"mwan3","chain":"mwan3_policy_balanced","handle":5,"expr":[' +
		'{"match":{"op":"==","left":{"&":[{"meta":{"key":"mark"}},16128]},"right":0}},' +
		'{"vmap":{"key":{"numgen":{"mode":"random","mod":20}},"data":{"set":[' +
			'[{"range":[0,9]},{"jump":{"target":"mwan3_or_meta_0x100"}}],' +
			'[{"range":[10,19]},{"jump":{"target":"mwan3_or_meta_0x200"}}]' +
		']}}}' +
	']}}' +
']}');

let cfg = { ...DEFAULTS, total: 20, hyst: 1.0 };
let inp = {
	order: ['wan1', 'wan2'],
	members: { wan1: 1, wan2: 1 },
	chain: 'mwan3_policy_balanced',
	doc,
	status: {
		wan1: { status: 'online', track_ip: [{ status: 'up', latency: 20, packetloss: 0 }] },
		wan2: { status: 'offline', track_ip: [] }
	}
};

let states = { wan2: { lat: 20, base: 20, loss: 0 } };
let r = plan(inp, cfg, states);
check(r.batch == null && index(r.summary, 'skip(no data)') >= 0, 'missing telemetry skips rule and leaves chain untouched');
check(exists(states, 'wan2') && states.wan2.lat == null && states.wan2.base == null, 'offline interface state reset');

cfg.total = 1;
states = { wan1: new_state(), wan2: new_state() };
r = plan(inp, cfg, states);
check(r.batch == null && index(r.summary, 'skip(total<members)') >= 0, 'total < members skips rule');

cfg.total = 20;
inp.status.wan2 = { status: 'online', track_ip: [{ status: 'up', latency: 20, packetloss: 0 }] };
states = {
	wan1: { lat: 20, base: 20, loss: 0 },
	wan2: { lat: 20, base: 20, loss: 0 }
};
inp.status.wan1 = { status: 'online', track_ip: [{ status: 'up', latency: 100, packetloss: 0 }] };
r = plan(inp, cfg, states);
check(r.batch != null && index(r.summary, '*') >= 0, 'degraded latency produces batch');
check(index(r.summary, 'wan1=') >= 0 && index(r.summary, 'wan2=') >= 0, 'summary lists weights');
check(length(r.info) == 1 && r.info[0].apply && length(r.info[0].members) == 2 &&
	r.info[0].members[0].q != null && r.info[0].members[0].q < 1, 'diagnostics expose per-link quality');

printf('ALL PLAN TESTS PASSED: %s\n', r.summary);
