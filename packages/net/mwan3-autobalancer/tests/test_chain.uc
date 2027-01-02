'use strict';

import { vmap_rules, widths, name_by_id, rebuild_batch } from 'mwan3_autobalancer.chain';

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
	']}},' +
	'{"rule":{"family":"inet","table":"mwan3","chain":"mwan3_policy_balanced","handle":6,"expr":[' +
		'{"match":{"op":"==","left":{"&":[{"meta":{"key":"mark"}},16128]},"right":0}},' +
		'{"immediate":{"op":"set","dreg":1,"data":{"value":16256}}}' +
	']}}' +
']}');

let vrs = vmap_rules(doc);
check(length(vrs) == 1, 'one vmap rule parsed');
let cw = widths(vrs[0]);
check(cw[0] == 10 && cw[1] == 10, 'widths parsed');
check(name_by_id(['wan1', 'wan2'], vrs[0].entries[0].id) == 'wan1', 'mark -> iface id');
check(length(vmap_rules(json('{"nftables":[]}'))) == 0, 'empty doc -> no vmap rules');

let batch = rebuild_batch(doc, 'mwan3_policy_balanced', { '0': [8, 12] });
let b = json(batch);
check(batch != null && length(b.nftables) == 1, 'batch contains one replace operation');
check(b.nftables[0].replace != null && b.nftables[0].replace.rule.handle == 5, 'replace targets rule handle');
check(b.nftables[0].flush == null && b.nftables[0].add == null, 'no flush/add of the whole chain');
let set = b.nftables[0].replace.rule.expr[1].vmap.data.set;
check(length(set) == 2 &&
	set[0][0].range[0] == 0 && set[0][0].range[1] == 7 &&
	set[1][0].range[0] == 8 && set[1][0].range[1] == 19, 'vmap ranges rebuilt');
check(b.nftables[0].replace.rule.expr[1].vmap.key.numgen.mod == 20, 'mod updated');
check(b.nftables[0].replace.rule.expr[0].match.left['&'][1] == 16128, 'match expression preserved');

check(rebuild_batch(doc, 'mwan3_policy_balanced', {}) == null, 'empty weights -> null');
check(rebuild_batch(doc, 'mwan3_policy_balanced', { '0': [8] }) == null, 'weight count mismatch -> null');

let nohandle = json('{"nftables":[{"rule":{"family":"inet","table":"mwan3","chain":"mwan3_policy_balanced","expr":[' +
	'{"match":{"op":"==","left":{"&":[{"meta":{"key":"mark"}},16128]},"right":0}},' +
	'{"vmap":{"key":{"numgen":{"mode":"random","mod":20}},"data":{"set":[' +
		'[{"range":[0,9]},{"jump":{"target":"mwan3_or_meta_0x100"}}],' +
		'[{"range":[10,19]},{"jump":{"target":"mwan3_or_meta_0x200"}}]' +
	']}}}' +
']}}]}');
check(rebuild_batch(nohandle, 'mwan3_policy_balanced', { '0': [8, 12] }) == null, 'rule without handle -> null');

printf('ALL CHAIN TESTS PASSED\n');
